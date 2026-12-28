// MINIRisu Android keep-alive bridge.
// Holds a foreground service (KeepAliveService.kt) only while a chat reply or asset sync is running, so
// Android does not block DNS / sockets when Jeongmin briefly leaves the app.
//
// Its notification shows how the reply is going (bot name, characters received, time waited) from the
// reply record in process/replyProgress.ts, and when a reply finishes while the app is in the background,
// MainActivity posts a separate "답장 도착" notification so she can tell it came without opening the app.

import { hasAnyGenerating, onGeneratingChange } from '../process/chatTarget'
import { activeReplies, onReplyProgress, type ReplyProgress } from '../process/replyProgress'
import { notifySandboxesBackgroundMode, pingSandboxesBackgroundTick } from '../plugins/apiV3/factory'
import { devLog } from '../devlog.svelte'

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
        __minirisuBgTick?: () => void
    }
}

const activeKeepAliveReasons = new Map<string, string>()

export function hasActiveKeepAlive(): boolean {
    return activeKeepAliveReasons.size > 0
}

export function getActiveKeepAliveReasons(): { reason: string; label: string }[] {
    return Array.from(activeKeepAliveReasons.entries()).map(([reason, label]) => ({ reason, label }))
}

function syncSandboxBackgroundMode() {
    const hidden = typeof document !== 'undefined' && document.hidden
    notifySandboxesBackgroundMode(hidden && hasActiveKeepAlive())
}

function bridge(): KeepAliveBridge | null {
    const b = typeof window !== 'undefined' ? window.MINIRisuKeepAlive : undefined
    return typeof b?.acquire === 'function' ? b : null
}

export function acquireKeepAlive(reason: string, label: string) {
    const key = reason || 'default'
    const text = label || '작업 중…'
    const wasEmpty = activeKeepAliveReasons.size === 0
    activeKeepAliveReasons.set(key, text)
    if (wasEmpty) {
        devLog('info', 'keepalive', `백그라운드 유지 시작 (${key}: ${text})`)
    }
    syncSandboxBackgroundMode()
    try {
        bridge()?.acquire(key, text)
    } catch {}
}

export function releaseKeepAlive(reason: string) {
    const key = reason || 'default'
    activeKeepAliveReasons.delete(key)
    syncSandboxBackgroundMode()
    if (activeKeepAliveReasons.size === 0) {
        devLog('info', 'keepalive', `백그라운드 유지 해제 (${key})`)
    }
    try {
        bridge()?.release(key)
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

// ------------------------------------------------------------------ plugin holds
//
// A plugin that keeps working after a reply (illustration, TTS, summary) asks for a hold, so Android does not cut
// its network when Jeongmin has left the app. Android 12+ refuses to *start* the foreground service from the
// background, so plugins should take the hold while the service is already running: at `chatSent`, or within
// REPLY_HANDOFF_MS after the reply ends (the chat hold lingers that long so a `messageUpdated` listener can take over).

/** How long the chat hold stays after a reply ends, so a plugin reacting to it can take over the keep-alive. */
export const REPLY_HANDOFF_MS = 25_000
/** A plugin hold ends by itself after this long unless released or renewed (guards against a plugin that forgets). */
export const PLUGIN_HOLD_DEFAULT_MS = 10 * 60_000
export const PLUGIN_HOLD_MAX_MS = 30 * 60_000
/** Grace window after a plugin network/LLM call finishes so back-to-back uploads/chunks keep the service alive seamlessly. */
export const PLUGIN_AUTO_IO_GRACE_MS = 20_000

interface PluginHold {
    pluginName: string
    reason: string
    timer: ReturnType<typeof setTimeout>
}

interface PluginAutoIoHold {
    count: number
    reason: string
    graceTimer: ReturnType<typeof setTimeout> | null
    safetyTimer: ReturnType<typeof setTimeout> | null
}

const pluginHolds = new Map<string, PluginHold>()
const pluginAutoIoHolds = new Map<string, PluginAutoIoHold>()
let holdCounter = 0

function holdLabel(pluginName: string, label: string | undefined): string {
    const text = (label ?? '').trim()
    return text || `${pluginName} 작업 중…`
}

function holdTimeout(timeoutMs: number | undefined): number {
    const ms = Number(timeoutMs)
    if (!Number.isFinite(ms) || ms <= 0) return PLUGIN_HOLD_DEFAULT_MS
    return Math.min(ms, PLUGIN_HOLD_MAX_MS)
}

/** Start keeping the app alive for `pluginName`'s work. Returns the hold id ('' when not on Android). */
export function holdKeepAliveForPlugin(pluginName: string, label?: string, timeoutMs?: number): string {
    if (!bridge()) return ''
    const id = `${pluginName}#${++holdCounter}`
    const reason = `plugin:${id}`
    const timer = setTimeout(() => dropHold(id), holdTimeout(timeoutMs))
    pluginHolds.set(id, { pluginName, reason, timer })
    acquireKeepAlive(reason, holdLabel(pluginName, label))
    return id
}

/** Change a hold's notification text and/or extend its time limit. */
export function updatePluginKeepAlive(pluginName: string, id: string, label?: string, timeoutMs?: number): boolean {
    const hold = pluginHolds.get(id)
    if (!hold || hold.pluginName !== pluginName) return false
    if (timeoutMs !== undefined) {
        clearTimeout(hold.timer)
        hold.timer = setTimeout(() => dropHold(id), holdTimeout(timeoutMs))
    }
    if (label !== undefined) {
        try {
            bridge()?.update?.(hold.reason, hold.pluginName, holdLabel(hold.pluginName, label))
        } catch {}
    }
    return true
}

export function releasePluginKeepAlive(pluginName: string, id: string): boolean {
    const hold = pluginHolds.get(id)
    if (!hold || hold.pluginName !== pluginName) return false
    return dropHold(id)
}

function dropHold(id: string): boolean {
    const hold = pluginHolds.get(id)
    if (!hold) return false
    clearTimeout(hold.timer)
    pluginHolds.delete(id)
    releaseKeepAlive(hold.reason)
    return true
}

/** Plugin unloaded: drop every hold it still has. */
export function releaseAllPluginKeepAlives(pluginName: string) {
    for (const [id, hold] of [...pluginHolds]) {
        if (hold.pluginName === pluginName) dropHold(id)
    }
    const autoHold = pluginAutoIoHolds.get(pluginName)
    if (autoHold) {
        if (autoHold.graceTimer !== null) clearTimeout(autoHold.graceTimer)
        if (autoHold.safetyTimer !== null) clearTimeout(autoHold.safetyTimer)
        pluginAutoIoHolds.delete(pluginName)
        releaseKeepAlive(autoHold.reason)
    }
}

/**
 * Automatically holds Android keep-alive while a plugin runs network or LLM work
 * (`nativeFetch`, `risuFetch`, `runLLMModel`), plus a short grace period (`PLUGIN_AUTO_IO_GRACE_MS`)
 * so multi-step jobs (e.g. DiaryLog image compression + upload, lore summarizer chunks, TTS)
 * stay uninterrupted when the user switches to the home screen.
 */
export function withPluginAutoKeepAlive<T>(
    pluginName: string,
    label: string,
    work: () => Promise<T>
): Promise<T> {
    if (!bridge()) {
        return work()
    }
    const name = (pluginName || 'plugin').trim() || 'plugin'
    const reason = `plugin-auto:${name}`
    let entry = pluginAutoIoHolds.get(name)
    if (!entry) {
        entry = { count: 0, reason, graceTimer: null, safetyTimer: null }
        pluginAutoIoHolds.set(name, entry)
    }
    const wasAlreadyHeld = entry.count > 0 || entry.graceTimer !== null
    if (entry.graceTimer !== null) {
        clearTimeout(entry.graceTimer)
        entry.graceTimer = null
    }
    entry.count++
    if (!wasAlreadyHeld) {
        acquireKeepAlive(reason, holdLabel(name, label))
    }
    if (entry.safetyTimer !== null) {
        clearTimeout(entry.safetyTimer)
    }
    entry.safetyTimer = setTimeout(() => {
        const cur = pluginAutoIoHolds.get(name)
        if (!cur) return
        if (cur.graceTimer !== null) clearTimeout(cur.graceTimer)
        pluginAutoIoHolds.delete(name)
        releaseKeepAlive(cur.reason)
    }, PLUGIN_HOLD_DEFAULT_MS)

    const finish = () => {
        const cur = pluginAutoIoHolds.get(name)
        if (!cur) return
        cur.count = Math.max(0, cur.count - 1)
        if (cur.count === 0) {
            if (cur.graceTimer !== null) clearTimeout(cur.graceTimer)
            cur.graceTimer = setTimeout(() => {
                const latest = pluginAutoIoHolds.get(name)
                if (!latest || latest.count > 0) return
                if (latest.safetyTimer !== null) clearTimeout(latest.safetyTimer)
                pluginAutoIoHolds.delete(name)
                releaseKeepAlive(latest.reason)
            }, PLUGIN_AUTO_IO_GRACE_MS)
        }
    }

    let promise: Promise<T>
    try {
        promise = Promise.resolve(work())
    } catch (err) {
        finish()
        throw err
    }
    return promise.finally(finish)
}

let installed = false

export function installKeepAlive() {
    if (installed) return
    installed = true

    if (typeof window !== 'undefined') {
        window.__minirisuBgTick = () => {
            if (!hasActiveKeepAlive()) return
            pingSandboxesBackgroundTick()
        }
    }
    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', syncSandboxBackgroundMode)
    }

    if (!bridge()) return

    let chatHeld = false
    let refreshTimer: ReturnType<typeof setInterval> | null = null
    let handoffTimer: ReturnType<typeof setTimeout> | null = null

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
            if (handoffTimer !== null) clearTimeout(handoffTimer)
            handoffTimer = null
            acquireKeepAlive('chat', '응답 받아오는 중…')
            refreshNotification()
            refreshTimer ??= setInterval(refreshNotification, NOTIFICATION_REFRESH_MS)
        } else {
            if (refreshTimer !== null) clearInterval(refreshTimer)
            refreshTimer = null
            // Keep the service up a little longer so a plugin reacting to the finished reply can take over.
            try {
                bridge()?.update?.('chat', '답장 완료', '이어서 할 일이 있는지 확인하는 중…')
            } catch {}
            handoffTimer = setTimeout(() => {
                handoffTimer = null
                if (!chatHeld) releaseKeepAlive('chat')
            }, REPLY_HANDOFF_MS)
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
