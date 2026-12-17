/**
 * Persistent Singleton Chat Store for Developer Persona `A` (알파)
 *
 * - Lives outside modal mount/unmount lifecycle so closing the `A` window NEVER aborts an in-flight
 *   reply or wipes the conversation.
 * - Persists history to `localStorage` across sessions (migrating any legacy `sessionStorage` data).
 * - Tracks background completion (`unreadReply`) so home/settings banners can notify Jeongmin when
 *   `A` finishes answering while the chat sheet is closed.
 */

import { get } from 'svelte/store'
import { devLogState } from '../devlog.svelte'
import { minirisuPanels } from '../gui/minirisuPanels.svelte'
import { DBState, selectedCharID } from '../stores.svelte'
import {
    askAlphaAssistant,
    executeAlphaAction,
    undoAlphaAction,
    type AlphaChatMessage,
} from './alphaAssistant'
import { buildAlphaIntroText } from './alphaLines'

const PERSIST_HISTORY_KEY = 'minirisu_alpha_chat_history_v2'
const LEGACY_SESSION_KEY = 'minirisu_alpha_chat_session_v1'
const PERSIST_DRAFT_KEY = 'minirisu_alpha_chat_draft_v1'
export const ALPHA_SEEN_ERRORS_KEY = 'minirisu_alpha_seen_errors'

let activeAbortCtrl: AbortController | null = null
let elapsedTimer: ReturnType<typeof setInterval> | null = null

export function getActiveRoomName(): string | null {
    const idx = get(selectedCharID)
    const ch = idx >= 0 ? DBState.db?.characters?.[idx] : null
    return ch?.name || null
}

export function getUnseenErrorCount(): number {
    const errCount = (devLogState.entries ?? []).filter((e) => e.level === 'error').length
    let seen = Number(localStorage.getItem(ALPHA_SEEN_ERRORS_KEY) ?? 0)
    if (seen > errCount) seen = errCount
    return Math.max(0, errCount - seen)
}

export function markAllErrorsSeenByAlpha(): void {
    const errCount = (devLogState.entries ?? []).filter((e) => e.level === 'error').length
    try {
        localStorage.setItem(ALPHA_SEEN_ERRORS_KEY, String(errCount))
    } catch {
        // Ignore storage errors
    }
}

export function makeAlphaIntroMessage(markSeen = false): AlphaChatMessage {
    const who = DBState.db?.username && DBState.db.username !== 'User' ? DBState.db.username : '정민'
    const unseen = getUnseenErrorCount()
    if (markSeen && unseen > 0) {
        markAllErrorsSeenByAlpha()
    }
    return {
        id: 'alpha-intro',
        role: 'assistant',
        text: buildAlphaIntroText({ now: new Date(), who, roomName: getActiveRoomName(), unseenErrors: unseen }),
        timestamp: Date.now(),
    }
}

function sanitizeRestoredMessages(rawList: unknown): AlphaChatMessage[] | null {
    if (!Array.isArray(rawList) || rawList.length === 0) return null
    const hasUserTurn = rawList.some((m: any) => m && m.role === 'user' && typeof m.text === 'string')
    if (!hasUserTurn) return null

    return rawList
        .filter((m: any) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string')
        .map((m: AlphaChatMessage) => ({
            ...m,
            actions: (m.actions ?? []).map((a) => ({
                ...a,
                // Undo closures cannot survive full app restarts; keep safe re-runnable state
                status: a.status === 'applied' ? 'idle' : a.status,
                undo: undefined,
            })),
        }))
}

function loadPersistedMessages(): AlphaChatMessage[] {
    try {
        const raw = localStorage.getItem(PERSIST_HISTORY_KEY)
        if (raw) {
            const restored = sanitizeRestoredMessages(JSON.parse(raw))
            if (restored) return restored
        }
        const legacy = sessionStorage.getItem(LEGACY_SESSION_KEY)
        if (legacy) {
            const restored = sanitizeRestoredMessages(JSON.parse(legacy))
            sessionStorage.removeItem(LEGACY_SESSION_KEY)
            if (restored) return restored
        }
    } catch {
        // Ignore corrupt cache
    }
    return [makeAlphaIntroMessage(false)]
}

function loadPersistedDraft(): string {
    try {
        return localStorage.getItem(PERSIST_DRAFT_KEY) ?? ''
    } catch {
        return ''
    }
}

function loadPersistedUnreadReply(): boolean {
    if (typeof localStorage === 'undefined') return false
    try {
        return localStorage.getItem('minirisu_alpha_unread_reply_v1') === '1'
    } catch {
        return false
    }
}

function persistUnreadReply(unread: boolean): void {
    if (typeof localStorage === 'undefined') return
    try {
        if (unread) localStorage.setItem('minirisu_alpha_unread_reply_v1', '1')
        else localStorage.removeItem('minirisu_alpha_unread_reply_v1')
    } catch {
        // Ignore storage errors
    }
}

export const alphaChatState = $state({
    messages: loadPersistedMessages(),
    inputDraft: loadPersistedDraft(),
    sending: false,
    elapsedTenths: 0,
    busyActionId: null as string | null,
    portraitIdx: 0,
    unreadReply: loadPersistedUnreadReply(),
})

export function persistAlphaMessages(): void {
    try {
        const serializable = alphaChatState.messages.slice(-40).map((m) => ({
            id: m.id,
            role: m.role,
            text: m.text,
            jumps: m.jumps,
            actions: (m.actions ?? []).map(({ undo: _u, ...rest }) => rest),
            usedFallback: m.usedFallback,
            modelLabel: m.modelLabel,
            timestamp: m.timestamp,
        }))
        localStorage.setItem(PERSIST_HISTORY_KEY, JSON.stringify(serializable))
    } catch {
        // Ignore quota errors
    }
}

export function setAlphaDraft(next: string): void {
    alphaChatState.inputDraft = next
    try {
        if (next) localStorage.setItem(PERSIST_DRAFT_KEY, next)
        else localStorage.removeItem(PERSIST_DRAFT_KEY)
    } catch {
        // Ignore storage errors
    }
}

export function onAlphaModalOpened(): void {
    alphaChatState.unreadReply = false
    persistUnreadReply(false)
    const hasUserTurn = alphaChatState.messages.some((m) => m.role === 'user')
    if (!hasUserTurn && !alphaChatState.sending) {
        alphaChatState.messages = [makeAlphaIntroMessage(true)]
    } else {
        markAllErrorsSeenByAlpha()
    }
}

export function openAlphaChatWithQuery(prefillOrSend?: string, autoSend = false): void {
    minirisuPanels.alphaChat = true
    onAlphaModalOpened()
    if (prefillOrSend && prefillOrSend.trim()) {
        if (autoSend && !alphaChatState.sending) {
            void sendAlphaMessage(prefillOrSend.trim())
        } else {
            setAlphaDraft(prefillOrSend)
        }
    }
}

function startElapsedTicker(): void {
    stopElapsedTicker()
    const started = Date.now()
    alphaChatState.elapsedTenths = 0
    elapsedTimer = setInterval(() => {
        alphaChatState.elapsedTenths = Math.floor((Date.now() - started) / 100)
    }, 200)
}

function stopElapsedTicker(): void {
    if (elapsedTimer) {
        clearInterval(elapsedTimer)
        elapsedTimer = null
    }
}

export async function sendAlphaMessage(customQuery?: string): Promise<void> {
    const q = (customQuery ?? alphaChatState.inputDraft).trim()
    if (!q || alphaChatState.sending) return
    if (customQuery === undefined) {
        setAlphaDraft('')
    }

    const priorHistory = [...alphaChatState.messages]
    const userMsg: AlphaChatMessage = {
        id: `alpha-u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        text: q,
        timestamp: Date.now(),
    }
    alphaChatState.messages = [...alphaChatState.messages, userMsg]
    persistAlphaMessages()

    alphaChatState.sending = true
    alphaChatState.portraitIdx = (alphaChatState.portraitIdx + 1) % 3
    startElapsedTicker()
    const ctrl = new AbortController()
    activeAbortCtrl = ctrl

    try {
        const reply = await askAlphaAssistant(priorHistory, q, ctrl.signal)
        alphaChatState.messages = [...alphaChatState.messages, reply]
        persistAlphaMessages()
        if (!minirisuPanels.alphaChat) {
            alphaChatState.unreadReply = true
            persistUnreadReply(true)
        }
    } catch (err: any) {
        const aborted = ctrl.signal.aborted || err?.name === 'AbortError' || err?.message === 'ALPHA_ABORTED'
        if (!aborted) {
            alphaChatState.messages = [
                ...alphaChatState.messages,
                {
                    id: `alpha-err-${Date.now()}`,
                    role: 'assistant',
                    text: `…응답을 가져오다 문제가 생겼어 (${err?.message || String(err)}). 다시 보내 볼래?`,
                    usedFallback: true,
                    modelLabel: '오류',
                    timestamp: Date.now(),
                },
            ]
            persistAlphaMessages()
        }
    } finally {
        if (activeAbortCtrl === ctrl) {
            activeAbortCtrl = null
        }
        stopElapsedTicker()
        alphaChatState.sending = false
    }
}

export function stopAlphaMessage(): void {
    if (!alphaChatState.sending || !activeAbortCtrl) return
    activeAbortCtrl.abort()
    activeAbortCtrl = null
    stopElapsedTicker()
    alphaChatState.sending = false
}

export async function retryLastAlphaTurn(targetMsgIndex?: number): Promise<void> {
    if (alphaChatState.sending) return
    const list = alphaChatState.messages
    let userIdx = -1
    if (typeof targetMsgIndex === 'number') {
        if (list[targetMsgIndex]?.role === 'user') {
            userIdx = targetMsgIndex
        } else {
            for (let i = targetMsgIndex - 1; i >= 0; i--) {
                if (list[i]?.role === 'user') {
                    userIdx = i
                    break
                }
            }
        }
    } else {
        for (let i = list.length - 1; i >= 0; i--) {
            if (list[i]?.role === 'user') {
                userIdx = i
                break
            }
        }
    }
    if (userIdx < 0) return
    const query = list[userIdx].text
    alphaChatState.messages = list.slice(0, userIdx)
    persistAlphaMessages()
    await sendAlphaMessage(query)
}

export function deleteAlphaTurn(msgId: string): void {
    if (alphaChatState.sending) return
    const next = alphaChatState.messages.filter((m) => m.id !== msgId)
    alphaChatState.messages = next.length > 0 ? next : [makeAlphaIntroMessage(false)]
    persistAlphaMessages()
}

export function resetAlphaConversation(): void {
    if (alphaChatState.sending) {
        stopAlphaMessage()
    }
    try {
        localStorage.removeItem(PERSIST_HISTORY_KEY)
        sessionStorage.removeItem(LEGACY_SESSION_KEY)
    } catch {
        // Ignore storage errors
    }
    alphaChatState.unreadReply = false
    persistUnreadReply(false)
    alphaChatState.messages = [makeAlphaIntroMessage(true)]
}

export async function runAlphaMessageAction(msgIdx: number, actIdx: number): Promise<void> {
    const act = alphaChatState.messages[msgIdx]?.actions?.[actIdx]
    if (!act || alphaChatState.busyActionId) return
    alphaChatState.busyActionId = act.id
    try {
        await executeAlphaAction(act)
        alphaChatState.messages[msgIdx].actions![actIdx] = { ...act }
        alphaChatState.messages = [...alphaChatState.messages]
        persistAlphaMessages()
    } finally {
        alphaChatState.busyActionId = null
    }
}

export async function undoAlphaMessageAction(msgIdx: number, actIdx: number): Promise<void> {
    const act = alphaChatState.messages[msgIdx]?.actions?.[actIdx]
    if (!act || !act.undo || alphaChatState.busyActionId) return
    alphaChatState.busyActionId = act.id
    try {
        await undoAlphaAction(act)
        alphaChatState.messages[msgIdx].actions![actIdx] = { ...act }
        alphaChatState.messages = [...alphaChatState.messages]
        persistAlphaMessages()
    } finally {
        alphaChatState.busyActionId = null
    }
}
