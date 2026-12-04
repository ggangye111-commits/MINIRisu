// MINIRisu: sequential send queue across bots.
//
// While bot A is waiting for a reply, Jeongmin can switch to bot B, write her message and press
// send. Her message appears in bot B's chat right away and waits in this queue. When bot A's reply
// finishes cleanly (after its output hooks hand bot A's room to plugins like Asset Maid and
// 기억 노트), the next queued bot starts automatically. If bot A fails, errors or is aborted, queued
// sends are held back instead of firing while her messages stay safely in their chats.

import { chatKey, type ChatTarget } from './chatTarget'
import { DBState } from '../stores.svelte'

export interface QueuedChatSend {
    key: string
    target: ChatTarget
    continued: boolean
    botName: string
    enqueuedAt: number
}

export type ChatQueueRunner = (item: QueuedChatSend) => void | Promise<void>

export class ChatSendQueue {
    items: QueuedChatSend[] = []
    private runner: ChatQueueRunner | null = null
    private onChange?: () => void
    private onHold?: (held: QueuedChatSend[]) => void

    constructor(hooks: { onChange?: () => void; onHold?: (held: QueuedChatSend[]) => void } = {}) {
        this.onChange = hooks.onChange
        this.onHold = hooks.onHold
    }

    setRunner(runner: ChatQueueRunner | null) {
        this.runner = runner
    }

    enqueue(item: QueuedChatSend): boolean {
        const existing = this.items.find((entry) => entry.key === item.key)
        if (existing) {
            existing.continued = item.continued
            existing.target = item.target
            this.onChange?.()
            return false
        }
        this.items.push(item)
        this.onChange?.()
        return true
    }

    cancel(key: string): boolean {
        const idx = this.items.findIndex((entry) => entry.key === key)
        if (idx === -1) return false
        this.items.splice(idx, 1)
        this.onChange?.()
        return true
    }

    isQueued(key: string): boolean {
        return this.items.some((entry) => entry.key === key)
    }

    position(key: string): number {
        const idx = this.items.findIndex((entry) => entry.key === key)
        return idx === -1 ? 0 : idx + 1
    }

    /**
     * Called when an active reply finishes.
     * - Clean completion (`succeeded && !aborted`): starts the next queued send on the next microtask.
     * - Error / retry failure / abort: holds back all queued sends without firing them.
     */
    onGenerationFinished(succeeded: boolean, aborted: boolean): QueuedChatSend | null {
        if (this.items.length === 0) return null
        if (!succeeded || aborted) {
            const held = this.items.splice(0)
            this.onChange?.()
            this.onHold?.(held)
            return null
        }
        const next = this.items.shift()!
        this.onChange?.()
        if (this.runner) {
            queueMicrotask(() => {
                void this.runner?.(next)
            })
        }
        return next
    }
}

export const chatQueueState = $state({
    items: [] as QueuedChatSend[],
    holdNotice: '',
})

const queue = new ChatSendQueue({
    onChange: () => {
        chatQueueState.items = [...queue.items]
    },
    onHold: (held) => {
        const names = held.map((h) => h.botName).filter(Boolean)
        const label = names.length > 0 ? names.join(', ') : `${held.length}개 방`
        chatQueueState.holdNotice = `앞선 응답이 완료되지 않아 대기 전송(${label})을 보류했어요. 입력한 메시지는 채팅방에 그대로 남아 있어요.`
    },
})

export function setChatQueueRunner(runner: ChatQueueRunner | null) {
    queue.setRunner(runner)
}

export function enqueueChatSend(target: ChatTarget, continued: boolean): boolean {
    chatQueueState.holdNotice = ''
    const char = DBState.db.characters?.[target.charIndex]
    const botName = (char?.name || '봇').trim()
    return queue.enqueue({
        key: chatKey(target),
        target: { ...target },
        continued,
        botName,
        enqueuedAt: Date.now(),
    })
}

export function cancelQueuedChatSend(key: string): boolean {
    return queue.cancel(key)
}

export function isChatQueued(key: string): boolean {
    return queue.isQueued(key)
}

export function queuedChatPosition(key: string): number {
    return queue.position(key)
}

export function clearChatQueueNotice() {
    chatQueueState.holdNotice = ''
}

export function notifyChatGenerationFinished(succeeded: boolean, aborted: boolean) {
    queue.onGenerationFinished(succeeded, aborted)
}
