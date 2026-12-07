// MINIRisu: Simple character list activity badge tracker.
// Tracks three lightweight, event-driven states per character (`chaId`):
// - `unread`: a new reply arrived while Jeongmin was not actively viewing that bot's chat.
// - `replying`: a reply is currently generating for that bot.
// - `queued`: an input was queued in that bot while another bot was replying.
// Clears `unread` automatically the moment Jeongmin opens that bot's chat screen.

import { get } from 'svelte/store'
import { DBState, MobileSideBar, selectedCharID, settingsOpen } from '../stores.svelte'
import { chatQueueState } from './chatQueue.svelte'
import { onReplyProgress, type ReplyProgressEvent } from './replyProgress'
import { CHAR_REPLY_INSERTED_EVENT, type IllustrationBatchSettledDetail } from '../gui/replyAutoJump'

export type CharActivityState = 'unread' | 'replying' | 'queued' | null

export const charActivityState = $state({
    unread: {} as Record<string, boolean>,
    replying: {} as Record<string, boolean>,
})

let initialized = false

function extractChaIdFromKey(key: string, charIndex?: number): string {
    const idx = key.indexOf('::')
    if (idx > 0) return key.slice(0, idx)
    if (typeof charIndex === 'number' && charIndex >= 0) {
        return DBState.db.characters?.[charIndex]?.chaId ?? ''
    }
    return ''
}

export function isActivelyViewingChar(chaId: string, charIndex?: number): boolean {
    if (!chaId) return false
    const sel = get(selectedCharID)
    if (sel < 0) return false
    if (get(settingsOpen)) return false
    if (get(MobileSideBar) > 0) return false
    const viewedChaId = DBState.db.characters?.[sel]?.chaId ?? ''
    if (viewedChaId && viewedChaId === chaId) return true
    if (typeof charIndex === 'number' && sel === charIndex) return true
    return false
}

export function markCharActivitySeen(chaId: string | undefined | null): void {
    if (!chaId) return
    if (charActivityState.unread[chaId]) {
        delete charActivityState.unread[chaId]
    }
}

function clearViewedCharIfActive(): void {
    const sel = get(selectedCharID)
    if (sel < 0) return
    if (get(settingsOpen)) return
    if (get(MobileSideBar) > 0) return
    const chaId = DBState.db.characters?.[sel]?.chaId
    if (chaId) {
        markCharActivitySeen(chaId)
    }
}

export function handleReplyProgressForActivity(event: ReplyProgressEvent): void {
    const chaId = extractChaIdFromKey(event.reply.key, event.reply.target.charIndex)
    if (!chaId) return
    if (event.type === 'start') {
        charActivityState.replying[chaId] = true
        return
    }
    if (event.type === 'end') {
        delete charActivityState.replying[chaId]
        if (event.outcome === 'done' && !isActivelyViewingChar(chaId, event.reply.target.charIndex)) {
            charActivityState.unread[chaId] = true
        }
    }
}

export function ensureCharActivityTracking(): void {
    if (initialized) return
    initialized = true

    onReplyProgress((event) => {
        handleReplyProgressForActivity(event)
    })

    if (typeof window !== 'undefined') {
        window.addEventListener(CHAR_REPLY_INSERTED_EVENT, (ev: Event) => {
            const detail = (ev as CustomEvent<IllustrationBatchSettledDetail>).detail
            if (!detail) return
            const chaId = DBState.db.characters?.[detail.characterIndex]?.chaId ?? ''
            if (chaId && !isActivelyViewingChar(chaId, detail.characterIndex)) {
                charActivityState.unread[chaId] = true
            }
        })
    }

    selectedCharID.subscribe(() => clearViewedCharIfActive())
    settingsOpen.subscribe(() => clearViewedCharIfActive())
    MobileSideBar.subscribe(() => clearViewedCharIfActive())
}

export function resolveCharActivityPriority(states: CharActivityState[]): CharActivityState {
    if (states.includes('unread')) return 'unread'
    if (states.includes('replying')) return 'replying'
    if (states.includes('queued')) return 'queued'
    return null
}

export function getCharActivityBadge(chaId: string | undefined | null): CharActivityState {
    if (!chaId) return null
    ensureCharActivityTracking()
    if (charActivityState.unread[chaId]) return 'unread'
    if (charActivityState.replying[chaId]) return 'replying'
    const prefix = `${chaId}::`
    if (chatQueueState.items.some((item) => item.key.startsWith(prefix))) {
        return 'queued'
    }
    return null
}

export function getFolderActivityBadge(chaIds: Array<string | undefined | null>): CharActivityState {
    if (!chaIds || chaIds.length === 0) return null
    ensureCharActivityTracking()
    return resolveCharActivityPriority(chaIds.map((id) => getCharActivityBadge(id)))
}

export function getCharActivityLabel(state: CharActivityState): string {
    if (state === 'unread') return '새 답장 미확인'
    if (state === 'replying') return '답장 받는 중'
    if (state === 'queued') return '전송 대기 중'
    return ''
}

// Auto-wire once in browser/app context so replies arriving before the sidebar renders are still tracked.
if (typeof window !== 'undefined') {
    ensureCharActivityTracking()
}
