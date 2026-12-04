import { v4 } from 'uuid'
import { DBState, selectedCharID } from 'src/ts/stores.svelte'
import { get } from 'svelte/store'
import { onReplyProgress, type ReplyProgress } from 'src/ts/process/replyProgress'

export type MinirisuPluginEventName =
    | 'roomChanged'
    | 'messageUpdated'
    | 'streamingTick'
    | 'chatSent'
    | 'replyEnded'

export const pluginContainerState = $state<{
    open: boolean
    pluginName: string
    close: (() => void) | null
}>({
    open: false,
    pluginName: '',
    close: null,
})

export function registerOpenPluginContainer(pluginName: string, close: () => void) {
    if (pluginContainerState.open && pluginContainerState.close && pluginContainerState.close !== close) {
        try {
            pluginContainerState.close()
        } catch {
            // Ignore close errors from previous container
        }
    }
    pluginContainerState.open = true
    pluginContainerState.pluginName = pluginName
    pluginContainerState.close = close
}

export function clearOpenPluginContainer(close?: () => void) {
    if (close && pluginContainerState.close !== close) return
    pluginContainerState.open = false
    pluginContainerState.pluginName = ''
    pluginContainerState.close = null
}

type ListenerRecord = {
    id: string
    pluginName: string
    eventName: MinirisuPluginEventName
    callback: (payload: any) => void
}

const listeners: ListenerRecord[] = []

export function addMinirisuPluginEventListener(
    pluginName: string,
    eventName: MinirisuPluginEventName,
    callback: (payload: any) => void
): string {
    const id = v4()
    listeners.push({ id, pluginName, eventName, callback })
    return id
}

export function removeMinirisuPluginEventListener(id: string): void {
    const idx = listeners.findIndex((item) => item.id === id)
    if (idx !== -1) listeners.splice(idx, 1)
}

export function cleanupMinirisuPluginEventListeners(pluginName: string): void {
    for (let i = listeners.length - 1; i >= 0; i--) {
        if (listeners[i].pluginName === pluginName) {
            listeners.splice(i, 1)
        }
    }
}

export function emitMinirisuPluginEvent(eventName: MinirisuPluginEventName, payload: any): void {
    for (const record of [...listeners]) {
        if (record.eventName !== eventName) continue
        try {
            record.callback(payload)
        } catch (err) {
            console.warn(`[MINIRisu Plugin Event] ${record.pluginName} (${eventName}) error:`, err)
        }
    }
}

let roomWatcherInstalled = false
export function ensureMinirisuRoomWatcher(): void {
    if (roomWatcherInstalled) return
    roomWatcherInstalled = true
    let lastKey = ''
    $effect.root(() => {
        $effect(() => {
            const charIndex = get(selectedCharID)
            const char = charIndex >= 0 ? DBState.db?.characters?.[charIndex] : null
            const chatIndex = char ? (char.chatPage ?? 0) : -1
            const chatId = char?.chats?.[chatIndex]?.id ?? ''
            const key = `${charIndex}:${chatIndex}:${chatId}`
            if (key !== lastKey) {
                lastKey = key
                emitMinirisuPluginEvent('roomChanged', {
                    characterIndex: charIndex,
                    chatIndex,
                    chaId: char?.chaId ?? '',
                    chatId,
                })
            }
        })
    })
}

/** Shortest gap between two streamingTick events of one chat, so plugin RPC is not flooded by every piece. */
export const STREAMING_TICK_INTERVAL_MS = 200

function replyPayload(reply: ReplyProgress) {
    return {
        characterIndex: reply.target.charIndex,
        chatIndex: reply.target.chatIndex,
        messageIndex: reply.messageIndex,
    }
}

let replyEventsInstalled = false
/**
 * Model replies -> plugin events, from the one reply record (src/ts/process/replyProgress.ts):
 * chatSent when a reply starts, streamingTick while text arrives (at most every STREAMING_TICK_INTERVAL_MS
 * per chat, always one last tick before the end), messageUpdated when the reply is finished, and replyEnded
 * (outcome done / failed / aborted) once for every reply.
 */
export function ensureMinirisuReplyEvents(): void {
    if (replyEventsInstalled) return
    replyEventsInstalled = true
    const lastTickAt = new Map<string, number>()
    const sentLength = new Map<string, number>()
    const sendTick = (reply: ReplyProgress) => {
        lastTickAt.set(reply.key, Date.now())
        sentLength.set(reply.key, reply.receivedChars)
        emitMinirisuPluginEvent('streamingTick', { ...replyPayload(reply), length: reply.receivedChars })
    }
    onReplyProgress((event) => {
        const { reply } = event
        if (event.type === 'start') {
            emitMinirisuPluginEvent('chatSent', { characterIndex: reply.target.charIndex, chatIndex: reply.target.chatIndex })
            return
        }
        if (event.type === 'tick') {
            if (Date.now() - (lastTickAt.get(reply.key) ?? 0) >= STREAMING_TICK_INTERVAL_MS) sendTick(reply)
            return
        }
        if (reply.receivedChars > 0 && sentLength.get(reply.key) !== reply.receivedChars) sendTick(reply)
        lastTickAt.delete(reply.key)
        sentLength.delete(reply.key)
        if (event.outcome === 'done') {
            emitMinirisuPluginEvent('messageUpdated', { ...replyPayload(reply), source: 'reply' })
        }
        // Every reply ends exactly once, also when it failed or was stopped, so plugins never wait forever.
        emitMinirisuPluginEvent('replyEnded', { ...replyPayload(reply), outcome: event.outcome })
    })
}

/** Heavy per-chat fields left out of getCharacterDirectory (and what lazy chats keep on disk). */
export const DIRECTORY_CHAT_OMIT = ['message', 'hypaV2Data', 'hypaV3Data', 'scriptstate', 'localLore'] as const

/**
 * Every character with all its own fields, but each chat without its messages and other heavy data.
 * For plugins that need the bot list with assets, lorebooks or settings (Asset Maid's source rail):
 * getDatabase(['characters']) has to bring every offloaded chat back into memory and copy all messages.
 */
export function buildCharacterDirectory(characters: any[] | undefined, snapshot: <T>(value: T) => T = (v) => v): any[] {
    if (!Array.isArray(characters)) return []
    const omit = new Set<string>(DIRECTORY_CHAT_OMIT)
    // Copy only the light fields first, then snapshot them: snapshotting a whole character would deep-copy every
    // message of every in-memory chat just to throw it away.
    const pick = (source: any, skip: (key: string) => boolean) => {
        const out: Record<string, any> = {}
        for (const key of Object.keys(source)) if (!skip(key)) out[key] = source[key]
        return snapshot(out)
    }
    return characters.map((character) => {
        if (!character || typeof character !== 'object') return character
        const light = pick(character, (key) => key === 'chats')
        const chats = character.chats
        light.chats = Array.isArray(chats)
            ? chats.map((chat: any) => (chat && typeof chat === 'object' ? pick(chat, (key) => omit.has(key)) : chat))
            : chats
        return light
    })
}

/**
 * Messages [start, end) of a chat, with the chat's length, like Array.slice (negative start counts from the end).
 * For plugins that only need a message or two: getChatFromIndex copies the whole chat on every call.
 */
export function sliceChatMessages(messages: any[] | undefined, start?: number, end?: number, snapshot: <T>(value: T) => T = (v) => v) {
    const list = Array.isArray(messages) ? messages : []
    const length = list.length
    const from = Number.isInteger(start) ? (start! < 0 ? Math.max(0, length + start!) : Math.min(start!, length)) : 0
    const to = Number.isInteger(end) ? (end! < 0 ? Math.max(0, length + end!) : Math.min(end!, length)) : length
    return { length, start: from, messages: to > from ? list.slice(from, to).map((m) => snapshot(m)) : [] }
}

export interface CharacterLiteSummary {
    index: number
    chaId: string
    name: string
    type: string
    image: string
    trashTime?: number
    chatCount: number
    chatPage: number
    lastInteraction: number
}

export function buildCharacterListLite(characters: any[] | undefined): CharacterLiteSummary[] {
    if (!Array.isArray(characters)) return []
    return characters.map((c, index) => ({
        index,
        chaId: c?.chaId ?? '',
        name: c?.name ?? '',
        type: c?.type ?? 'character',
        image: c?.image ?? '',
        trashTime: c?.trashTime,
        chatCount: Array.isArray(c?.chats) ? c.chats.length : 0,
        chatPage: typeof c?.chatPage === 'number' ? c.chatPage : 0,
        lastInteraction: typeof c?.lastInteraction === 'number' ? c.lastInteraction : 0,
    }))
}

export function applyMessagePatch(
    messages: any[],
    messageIndex: number,
    patch: Record<string, any>
): boolean {
    if (!Array.isArray(messages) || messageIndex < 0 || messageIndex >= messages.length) {
        return false
    }
    const target = messages[messageIndex]
    if (!target || typeof target !== 'object') return false
    const allowedFields = ['data', 'disabled', 'role', 'saying', 'time', 'name', 'generationInfo', 'isComment']
    for (const key of allowedFields) {
        if (Object.hasOwn(patch, key)) {
            target[key] = patch[key]
        }
    }
    return true
}

export function upsertLorebookEntryInList(
    list: any[],
    entry: Record<string, any>
): { action: 'updated' | 'inserted'; index: number } {
    const matchComment = typeof entry.comment === 'string' && entry.comment.trim() !== '' ? entry.comment.trim() : null
    const matchKey = typeof entry.key === 'string' && entry.key.trim() !== '' ? entry.key.trim() : null

    const existingIdx = list.findIndex((item) => {
        if (!item || typeof item !== 'object') return false
        if (matchComment && item.comment === matchComment) return true
        if (!matchComment && matchKey && item.key === matchKey) return true
        return false
    })

    if (existingIdx !== -1) {
        list[existingIdx] = { ...list[existingIdx], ...entry }
        return { action: 'updated', index: existingIdx }
    }

    const newEntry = {
        key: '',
        comment: '',
        content: '',
        mode: 'normal',
        insertorder: 100,
        alwaysActive: false,
        secondkey: '',
        selective: false,
        ...entry,
    }
    list.push(newEntry)
    return { action: 'inserted', index: list.length - 1 }
}
