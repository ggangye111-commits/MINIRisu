// MINIRisu Android keep-alive bridge.
// Holds a foreground service (KeepAliveService.kt) only while a chat reply or asset sync is running, so
// Android does not block DNS / sockets when Jeongmin briefly leaves the app.
//
// Its notification shows how the reply is going (bot name, characters received, time waited) from the
// reply record in process/replyProgress.ts, and when a reply finishes while the app is in the background,
// MainActivity posts a separate "답장 도착" notification so she can tell it came without opening the app.

import { hasAnyGenerating, onGeneratingChange } from '../process/chatTarget'
import { activeReplies, onReplyProgress, type ReplyProgress } from '../process/replyProgress'

interface KeepAliveBridge {
    acquire(reason: string, label: string): void
    release(reason: string): void
    /** Rewrite the ongoing notification of `reason` (title + one line). */
    update?(reason: string, title: string, text: string): void
    /** Post a reply-finished notification (only shown while the app is in the background). */
    notifyReply?(key: string, title: string, text: string): void
}

declare global {
    interface Window {
        MINIRisuKeepAlive?: KeepAliveBridge
    }
}

function bridge(): KeepAliveBridge | null {
    const b = typeof window !== 'undefined' ? window.MINIRisuKeepAlive : undefined
    return typeof b?.acquire === 'function' ? b : null
}

export function acquireKeepAlive(reason: string, label: string) {
    try {
        bridge()?.acquire(reason, label)
    } catch {}
}

export function releaseKeepAlive(reason: string) {
    try {
        bridge()?.release(reason)
    } catch {}
}

/** How often the ongoing notification is rewritten (elapsed time ticks by the second). */
const NOTIFICATION_REFRESH_MS = 1000

function elapsedText(since: number): string {
    const seconds = Math.max(0, Math.floor((Date.now() - since) / 1000))
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    return `${m}:${String(s).padStart(2, '0')}`
}

function botName(reply: ReplyProgress): string {
    return reply.charName || '봇'
}

function replyLine(reply: ReplyProgress): string {
    const received = reply.receivedChars > 0
        ? `${reply.receivedChars.toLocaleString('ko-KR')}자 받음`
        : '모델 응답 기다리는 중'
    return `${received} · ${elapsedText(reply.startedAt)}`
}

function progressNotification(replies: ReplyProgress[]): { title: string; text: string } {
    if (replies.length === 1) {
        return { title: `${botName(replies[0])} 답장 받는 중`, text: replyLine(replies[0]) }
    }
    return {
        title: `답장 ${replies.length}개 받는 중`,
        text: replies.map((reply) => `${botName(reply)} ${replyLine(reply)}`).join(' / '),
    }
}

let installed = false

export function installKeepAlive() {
    if (installed || !bridge()) return
    installed = true

    let chatHeld = false
    let refreshTimer: ReturnType<typeof setInterval> | null = null

    const refreshNotification = () => {
        const replies = activeReplies()
        if (!chatHeld || replies.length === 0) return
        const { title, text } = progressNotification(replies)
        try {
            bridge()?.update?.('chat', title, text)
        } catch {}
    }

    const syncChatKeepAlive = () => {
        const active = hasAnyGenerating()
        if (active === chatHeld) return
        chatHeld = active
        if (active) {
            acquireKeepAlive('chat', '응답 받아오는 중…')
            refreshNotification()
            refreshTimer ??= setInterval(refreshNotification, NOTIFICATION_REFRESH_MS)
        } else {
            if (refreshTimer !== null) clearInterval(refreshTimer)
            refreshTimer = null
            releaseKeepAlive('chat')
        }
    }
    onGeneratingChange(syncChatKeepAlive)
    syncChatKeepAlive()

    onReplyProgress((event) => {
        if (event.type === 'start') {
            refreshNotification()
            return
        }
        if (event.type !== 'end' || event.outcome === 'aborted') return
        const { reply } = event
        const name = botName(reply)
        const title = event.outcome === 'done' ? `${name} 답장 도착` : `${name} 답장이 오지 않았어요`
        const text = event.outcome === 'done'
            ? (reply.receivedChars > 0 ? `${reply.receivedChars.toLocaleString('ko-KR')}자 · ` : '') + `${elapsedText(reply.startedAt)} 걸림`
            : '오류가 났거나 트리거가 전송을 멈췄어요. 앱에서 확인해 주세요.'
        try {
            bridge()?.notifyReply?.(reply.key, title, text)
        } catch {}
    })
}
