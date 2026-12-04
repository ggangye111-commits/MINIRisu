// MINIRisu: lazy chat offloading ("책장 정리") to cut resident JS heap on Android.
//
// Risu normally keeps every chat of every character hydrated inside Svelte's deep $state proxy
// tree, which pushes JS memory past 800MB and causes Android to kill the app in split-screen.
// Here, inactive chats (>= 4 messages, untouched for 5 minutes or on Android onTrimMemory) are
// written atomically to `AppData/lazychats/<key>.json`, verified by reading back, and replaced
// in memory with a tiny placeholder message. Opening a chat, exporting a backup, or reading
// through plugin APIs transparently hydrates the chat back from disk.

import { BaseDirectory, exists, mkdir } from '@tauri-apps/plugin-fs'
import { get } from 'svelte/store'
import { registerMemoryTrimHandler } from '../android/memoryTrim'
import { isTauri } from '../platform'
import { isChatQueued } from '../process/chatQueue.svelte'
import { chatKey, isGenerating } from '../process/chatTarget'
import { coldStorageHeader } from '../process/coldstorageData'
import { DBState, selectedCharID } from '../stores.svelte'
import { readAppData, writeAppData } from './appDataFs'
import type { Chat, Database, character, groupChat } from './database.svelte'

export const LAZY_CHAT_HEADER = '\uEF01MINIRISU_LAZYCHAT\uEF01'
const LAZY_DIR = 'lazychats'
const DEFAULT_IDLE_MS = 5 * 60 * 1000
const MIN_MESSAGES_TO_OFFLOAD = 4

export interface LazyChatPayload {
    v: 1
    message: Chat['message']
    hypaV2Data?: Chat['hypaV2Data']
    hypaV3Data?: Chat['hypaV3Data']
    scriptstate?: Chat['scriptstate']
    localLore?: Chat['localLore']
}

export interface LazyChatStorageAdapter {
    read(fileKey: string): Promise<LazyChatPayload | null>
    write(fileKey: string, payload: LazyChatPayload): Promise<boolean>
}

const defaultAdapter: LazyChatStorageAdapter = {
    async read(fileKey: string): Promise<LazyChatPayload | null> {
        if (!isTauri) return null
        try {
            const bytes = await readAppData(`${LAZY_DIR}/${fileKey}.json`)
            const parsed = JSON.parse(new TextDecoder().decode(bytes)) as LazyChatPayload
            if (!parsed || !Array.isArray(parsed.message)) return null
            return parsed
        } catch (err) {
            console.warn('[lazyChats] read failed:', fileKey, err)
            return null
        }
    },
    async write(fileKey: string, payload: LazyChatPayload): Promise<boolean> {
        if (!isTauri) return false
        try {
            if (!(await exists(LAZY_DIR, { baseDir: BaseDirectory.AppData }))) {
                await mkdir(LAZY_DIR, { recursive: true, baseDir: BaseDirectory.AppData })
            }
            const bytes = new TextEncoder().encode(JSON.stringify(payload))
            await writeAppData(`${LAZY_DIR}/${fileKey}.json`, bytes)
            // Verify the file can be read back cleanly before shedding memory.
            const verifyBytes = await readAppData(`${LAZY_DIR}/${fileKey}.json`)
            const verified = JSON.parse(new TextDecoder().decode(verifyBytes)) as LazyChatPayload
            return !!verified && Array.isArray(verified.message) && verified.message.length === payload.message.length
        } catch (err) {
            console.warn('[lazyChats] write/verify failed:', fileKey, err)
            return false
        }
    },
}

let storageAdapter: LazyChatStorageAdapter = defaultAdapter

export function setLazyChatAdapterForTest(adapter: LazyChatStorageAdapter | null) {
    storageAdapter = adapter ?? defaultAdapter
}

export function isLazyChat(chat: Chat | undefined | null): boolean {
    return typeof chat?.message?.[0]?.data === 'string' && chat.message[0].data.startsWith(LAZY_CHAT_HEADER)
}

export function getLazyChatKey(chat: Chat | undefined | null): string | null {
    if (!isLazyChat(chat)) return null
    return chat!.message[0].data.slice(LAZY_CHAT_HEADER.length)
}

function safeFileKey(chaId: string, chatId: string): string {
    const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)
    return `${clean(chaId)}__${clean(chatId)}`
}

const lastTouchedAt = new Map<string, number>()
const inFlightHydrate = new Map<string, Promise<boolean>>()

export function touchChatRoom(charIndex: number, chatIndex: number, now = Date.now()) {
    const key = chatKey({ charIndex, chatIndex })
    lastTouchedAt.set(key, now)
}

/** Hydrates a single lazy-offloaded chat back into memory. Safe to call repeatedly. */
export async function hydrateChat(chat: Chat | undefined | null): Promise<boolean> {
    const fileKey = getLazyChatKey(chat)
    if (!fileKey || !chat) return false

    const pending = inFlightHydrate.get(fileKey)
    if (pending) return pending

    const work = (async () => {
        const payload = await storageAdapter.read(fileKey)
        if (!payload) return false
        chat.message = payload.message
        chat.hypaV2Data = payload.hypaV2Data
        chat.hypaV3Data = payload.hypaV3Data
        chat.scriptstate = payload.scriptstate
        chat.localLore = payload.localLore ?? []
        return true
    })().finally(() => {
        inFlightHydrate.delete(fileKey)
    })

    inFlightHydrate.set(fileKey, work)
    return work
}

export async function hydrateCharacterChats(char: character | groupChat | undefined | null): Promise<number> {
    if (!char?.chats?.length) return 0
    let hydrated = 0
    for (const chat of char.chats) {
        if (isLazyChat(chat) && (await hydrateChat(chat))) {
            hydrated++
        }
    }
    return hydrated
}

export async function hydrateAllLazyChats(db: Pick<Database, 'characters'> = DBState.db): Promise<number> {
    if (!db?.characters?.length) return 0
    let hydrated = 0
    for (const char of db.characters) {
        hydrated += await hydrateCharacterChats(char)
    }
    return hydrated
}

function isProtectedRoom(charIndex: number, chatIndex: number): boolean {
    const viewedChar = get(selectedCharID)
    if (charIndex === viewedChar) {
        const viewedPage = DBState.db?.characters?.[viewedChar]?.chatPage ?? 0
        if (chatIndex === viewedPage) return true
    }
    const target = { charIndex, chatIndex }
    if (isGenerating(target)) return true
    if (isChatQueued(chatKey(target))) return true
    return false
}

/**
 * Offloads eligible inactive chats to disk and sheds their heavy bodies from JS memory.
 * - `aggressive = false`: only chats untouched for at least `idleMs` (default 5 min).
 * - `aggressive = true`: all unprotected chats immediately (used on Android `onTrimMemory`).
 */
export async function evictInactiveChats(options: {
    aggressive?: boolean
    idleMs?: number
    now?: number
    db?: Pick<Database, 'characters'>
} = {}): Promise<number> {
    const db = options.db ?? DBState.db
    if (!db?.characters?.length) return 0
    const aggressive = options.aggressive ?? false
    const idleMs = options.idleMs ?? DEFAULT_IDLE_MS
    const now = options.now ?? Date.now()

    let evicted = 0
    for (let ci = 0; ci < db.characters.length; ci++) {
        const char = db.characters[ci]
        if (!char || !char.chaId || !Array.isArray(char.chats) || char.coldstorage) continue

        for (let chi = 0; chi < char.chats.length; chi++) {
            const chat = char.chats[chi]
            if (!chat || !chat.id || !Array.isArray(chat.message)) continue
            if (chat.message.length < MIN_MESSAGES_TO_OFFLOAD) continue
            if (isLazyChat(chat)) continue
            if (chat.message[0]?.data?.startsWith(coldStorageHeader)) continue
            if (isProtectedRoom(ci, chi)) continue

            const roomKey = chatKey({ charIndex: ci, chatIndex: chi })
            const touched = lastTouchedAt.get(roomKey) ?? 0
            if (!aggressive && now - touched < idleMs) continue

            const fileKey = safeFileKey(char.chaId, chat.id)
            const payload: LazyChatPayload = {
                v: 1,
                message: chat.message,
                hypaV2Data: chat.hypaV2Data,
                hypaV3Data: chat.hypaV3Data,
                scriptstate: chat.scriptstate,
                localLore: chat.localLore,
            }
            const ok = await storageAdapter.write(fileKey, payload)
            if (!ok) continue

            // Re-check protection after async I/O in case the user opened or queued this room meanwhile.
            if (isProtectedRoom(ci, chi)) continue

            const lastMsgTime = chat.message[chat.message.length - 1]?.time ?? chat.lastDate ?? now
            chat.message = [{
                time: lastMsgTime,
                data: LAZY_CHAT_HEADER + fileKey,
                role: 'char',
            }]
            chat.hypaV2Data = { chunks: [], mainChunks: [], lastMainChunkID: 0 }
            chat.hypaV3Data = { summaries: [] }
            chat.scriptstate = {}
            chat.localLore = []
            evicted++
        }
    }
    return evicted
}

let installed = false

export function installLazyChats() {
    if (installed || !isTauri) return
    installed = true

    selectedCharID.subscribe((charIndex) => {
        if (charIndex < 0) return
        const char = DBState.db?.characters?.[charIndex]
        const chatIndex = char?.chatPage ?? 0
        touchChatRoom(charIndex, chatIndex)
        const chat = char?.chats?.[chatIndex]
        if (isLazyChat(chat)) {
            void hydrateChat(chat)
        }
    })

    // Periodic 5-minute check to offload long-untouched chats.
    setInterval(() => {
        void evictInactiveChats({ aggressive: false })
    }, 60 * 1000)

    // On Android split-screen / low-memory trim, offload unprotected chats immediately.
    registerMemoryTrimHandler(async (aggressive) => {
        if (aggressive) {
            await evictInactiveChats({ aggressive: true })
        }
    })
}
