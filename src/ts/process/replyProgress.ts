// MINIRisu: one record of how each chat reply is going.
//
// A reply starts in sendChat, receives text while streaming, and ends as done / failed / aborted.
// Before this file nothing outside sendChat could see those steps, so the Android notification only ever
// said "응답 받아오는 중…" and vanished at the end, and plugin events (chatSent, streamingTick,
// messageUpdated for model replies) were never sent. Now sendChat reports the steps here, and every
// consumer (Android notification in android/keepAlive.ts, plugin events in apiV3/minirisuPluginBridge)
// listens to this one source.

import { DBState } from '../stores.svelte'
import { chatKey, type ChatTarget } from './chatTarget'

export type ReplyOutcome = 'done' | 'failed' | 'aborted'

export interface ReplyProgress {
    /** chatKey(target): stays the same while bots are added, removed or reordered. */
    key: string
    target: ChatTarget
    charName: string
    startedAt: number
    /** Characters of reply text received so far (0 until the first streamed piece, and for non-streaming models). */
    receivedChars: number
    /** Index of the message being written, once known. */
    messageIndex: number
}

export type ReplyProgressEvent =
    | { type: 'start'; reply: ReplyProgress }
    | { type: 'tick'; reply: ReplyProgress }
    | { type: 'end'; reply: ReplyProgress; outcome: ReplyOutcome }

const active = new Map<string, ReplyProgress>()
const listeners = new Set<(event: ReplyProgressEvent) => void>()

function emit(event: ReplyProgressEvent) {
    for (const listener of [...listeners]) {
        try {
            listener(event)
        } catch (error) {
            console.warn('[MINIRisu replyProgress] listener error:', error)
        }
    }
}

export function onReplyProgress(listener: (event: ReplyProgressEvent) => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

/** Replies being written right now, oldest first. */
export function activeReplies(): ReplyProgress[] {
    return [...active.values()]
}

export function beginReply(target: ChatTarget) {
    const key = chatKey(target)
    const reply: ReplyProgress = {
        key,
        target: { ...target },
        charName: DBState.db.characters?.[target.charIndex]?.name ?? '',
        startedAt: Date.now(),
        receivedChars: 0,
        messageIndex: -1,
    }
    active.set(key, reply)
    emit({ type: 'start', reply })
}

export function tickReply(target: ChatTarget, messageIndex: number, receivedChars: number) {
    const reply = active.get(chatKey(target))
    if (!reply) return
    reply.messageIndex = messageIndex
    reply.receivedChars = receivedChars
    emit({ type: 'tick', reply })
}

export function endReply(target: ChatTarget, outcome: ReplyOutcome) {
    const key = chatKey(target)
    const reply = active.get(key)
    if (!reply) return
    active.delete(key)
    if (outcome === 'done') {
        // The finished reply is the chat's last message (also for non-streaming models, which never ticked).
        const messages = DBState.db.characters?.[reply.target.charIndex]?.chats?.[reply.target.chatIndex]?.message
        if (messages?.length) reply.messageIndex = messages.length - 1
    }
    emit({ type: 'end', reply, outcome })
}
