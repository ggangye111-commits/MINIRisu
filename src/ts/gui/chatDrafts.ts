// Keeps what you were typing in each chat room's input box until you send it.
//
// MINIRisu: the chat screen (DefaultChatScreen) is removed whenever Settings, the mobile chat list,
// bot settings or another full page opens, and the input text lived only inside that screen, so it
// was gone when you came back. The same box was also shared by every room, so switching rooms
// carried a half-written message into the wrong chat. Now each room (chatRoomKey: bot chaId + chat
// id, the same key chatReturnSpot uses) has its own draft.
//
// Drafts are also written to this device's localStorage (not the save file: no sync, no backup
// size), so a draft survives Android closing the app in the background. A keystroke only updates
// the in-memory copy; the storage write waits until typing pauses for PERSIST_IDLE_MS (each
// keystroke pushes it back), so typing never writes mid-sentence. Leaving the chat screen or
// hiding the app writes right away, so nothing is lost by waiting.

export interface ChatDraft {
    input: string
    translate: string
}

interface StoredDraft extends ChatDraft {
    updatedAt: number
}

const STORAGE_KEY = 'minirisu_chat_drafts_v1'
/** Rooms with a draft kept at once; the least recently typed ones go first. */
export const MAX_DRAFT_ROOMS = 100
/** A draft untouched this long is dropped on load (the room was most likely left behind). */
export const DRAFT_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000
/** Quiet time after the last keystroke before the drafts are written to storage. */
export const PERSIST_IDLE_MS = 1500

const EMPTY: ChatDraft = { input: '', translate: '' }

let drafts: Map<string, StoredDraft> | null = null
let persistTimer: ReturnType<typeof setTimeout> | null = null
let flushHooked = false

function storage(): Storage | null {
    try {
        return typeof localStorage === 'undefined' ? null : localStorage
    } catch {
        return null
    }
}

/** Reads the stored drafts, keeping only well-formed, recent, non-empty ones (newest last). */
export function parseStoredDrafts(raw: string | null, now: number): Map<string, StoredDraft> {
    const out = new Map<string, StoredDraft>()
    if (!raw) return out
    let data: unknown
    try {
        data = JSON.parse(raw)
    } catch {
        return out
    }
    if (!data || typeof data !== 'object') return out
    const entries: [string, StoredDraft][] = []
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
        if (!key || !value || typeof value !== 'object') continue
        const v = value as Partial<StoredDraft>
        const input = typeof v.input === 'string' ? v.input : ''
        const translate = typeof v.translate === 'string' ? v.translate : ''
        const updatedAt = typeof v.updatedAt === 'number' ? v.updatedAt : 0
        if (!input && !translate) continue
        if (now - updatedAt > DRAFT_MAX_AGE_MS) continue
        entries.push([key, { input, translate, updatedAt }])
    }
    entries.sort((a, b) => a[1].updatedAt - b[1].updatedAt)
    for (const [key, value] of entries.slice(-MAX_DRAFT_ROOMS)) out.set(key, value)
    return out
}

function load(): Map<string, StoredDraft> {
    if (!drafts) {
        let raw: string | null = null
        try {
            raw = storage()?.getItem(STORAGE_KEY) ?? null
        } catch {
            raw = null
        }
        drafts = parseStoredDrafts(raw, Date.now())
    }
    return drafts
}

/** Writes pending drafts to localStorage now. */
export function flushChatDrafts(): void {
    if (persistTimer) {
        clearTimeout(persistTimer)
        persistTimer = null
    }
    if (!drafts) return
    const store = storage()
    if (!store) return
    try {
        if (drafts.size === 0) store.removeItem(STORAGE_KEY)
        else store.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(drafts)))
    } catch {
        // Storage full or blocked: the in-memory drafts still work for this run.
    }
}

function hookFlushOnHide() {
    if (flushHooked || typeof window === 'undefined') return
    flushHooked = true
    window.addEventListener('pagehide', flushChatDrafts)
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushChatDrafts()
    })
}

function persistWhenIdle() {
    hookFlushOnHide()
    if (persistTimer) clearTimeout(persistTimer)
    persistTimer = setTimeout(() => {
        persistTimer = null
        flushChatDrafts()
    }, PERSIST_IDLE_MS)
}

/** The draft for a room, or empty boxes when there is none. */
export function readChatDraft(roomKey: string): ChatDraft {
    if (!roomKey) return { ...EMPTY }
    const d = load().get(roomKey)
    return d ? { input: d.input, translate: d.translate } : { ...EMPTY }
}

/** Stores (or, when both boxes are empty, forgets) a room's draft. */
export function saveChatDraft(roomKey: string, input: string, translate: string): void {
    if (!roomKey) return
    const map = load()
    const prev = map.get(roomKey)
    if (!input && !translate) {
        if (!prev) return
        map.delete(roomKey)
    } else {
        if (prev && prev.input === input && prev.translate === translate) return
        // Re-insert so the map stays ordered from least to most recently typed.
        map.delete(roomKey)
        map.set(roomKey, { input, translate, updatedAt: Date.now() })
        while (map.size > MAX_DRAFT_ROOMS) {
            const oldest = map.keys().next().value
            if (oldest === undefined) break
            map.delete(oldest)
        }
    }
    persistWhenIdle()
}

/** Tests only: forget the in-memory copy so the next read loads from storage again. */
export function resetChatDraftsForTest(): void {
    if (persistTimer) clearTimeout(persistTimer)
    persistTimer = null
    drafts = null
}
