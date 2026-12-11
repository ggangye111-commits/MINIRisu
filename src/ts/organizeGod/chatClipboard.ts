// MINIRisu built-in OrganizeGod: copying chat rooms from one bot and pasting them into another
// (what the OrganizeGod plugin's chat tab did with "복사" / "📌 붙여넣기").
//
// The plugin stored whole chats in plugin storage. Here the clipboard only remembers where the chats are
// (bot chaId + chat id); the chat is read when pasting. That keeps big chats out of storage and works with lazy
// chats (inactive chats moved to disk): the source chat is hydrated only for the paste.

import { v4 } from 'uuid'
import type { character, Chat, groupChat } from '../storage/database.svelte'
import { hydrateChat, isLazyChat } from '../storage/lazyChats.svelte'
import { safeStructuredClone } from '../polyfill'
import { nextPartName, parseChatName } from '../chatNames'

const CLIPBOARD_KEY = 'minirisu_og_chat_clipboard_v1'

export interface ChatClipEntry {
    chaId: string
    chatId: string
    name: string
}

export function readChatClipboard(): ChatClipEntry[] {
    try {
        const parsed = JSON.parse(localStorage.getItem(CLIPBOARD_KEY) ?? '[]')
        return Array.isArray(parsed) ? parsed.filter((e) => e?.chaId && e?.chatId) : []
    } catch {
        return []
    }
}

function writeChatClipboard(entries: ChatClipEntry[]) {
    try {
        localStorage.setItem(CLIPBOARD_KEY, JSON.stringify(entries))
    } catch {
        // storage unavailable: nothing is remembered
    }
}

/** Remembers the chosen chats of `char`. Chats without an id get one first, so they can be found again. */
export function copyChatsToClipboard(char: character, indices: number[]): ChatClipEntry[] {
    const entries: ChatClipEntry[] = []
    for (const index of [...indices].sort((a, b) => a - b)) {
        const chat = char.chats?.[index]
        if (!chat) continue
        if (!chat.id) chat.id = v4()
        entries.push({ chaId: char.chaId, chatId: chat.id, name: chat.name || `채팅 #${index + 1}` })
    }
    writeChatClipboard(entries)
    return entries
}

export function clearChatClipboard() {
    writeChatClipboard([])
}

/**
 * Pastes the remembered chats at the end of `target`'s chat list as independent copies (new chat ids, no folder).
 * A pasted chat keeps its name unless the target already has that name; then it becomes the next part
 * ("도쿄 생활 ▸ 2", src/ts/chatNames.ts). Chats whose bot or chat is gone are skipped and counted.
 */
export async function pasteChatsInto(
    target: character,
    characters: Array<character | groupChat>,
): Promise<{ pasted: number; missing: number }> {
    let pasted = 0
    let missing = 0
    for (const entry of readChatClipboard()) {
        const source = characters.find((c) => c?.chaId === entry.chaId)
        const chat = source?.chats?.find((c) => c?.id === entry.chatId)
        if (!chat) {
            missing++
            continue
        }
        // A chat moved to disk must come back first, or the copy would have no messages.
        if (isLazyChat(chat) && !(await hydrateChat(chat))) {
            missing++
            continue
        }
        const copy: Chat = safeStructuredClone(chat)
        copy.id = v4()
        copy.folderId = undefined
        const names = target.chats.map((c) => c.name)
        const wanted = chat.name || parseChatName(entry.name).base || 'Chat'
        copy.name = names.includes(wanted) ? nextPartName(wanted, names) : wanted
        target.chats.push(copy)
        pasted++
    }
    return { pasted, missing }
}
