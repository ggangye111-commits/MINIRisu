// MINIRisu: persistent per-room reroll history & automatic rollback on cancel/error.
//
// In stock RisuAI, `rerolls` lived as a component-local array inside DefaultChatScreen.svelte:
// - Leaving the chat screen (Settings, bot switch) wiped reroll history immediately.
// - Pressing reroll popped the original reply before calling the model; if the user stopped
//   an accidental reroll (or the model errored), the original reply was permanently gone.
//
// This store keeps each room's current turn variants (persisted to localStorage) and tracks
// `pendingRestore` while a reroll is in flight so abort/error automatically puts the original
// reply back without ever overwriting a user message.

import type { Message } from '../storage/database.svelte'

export interface RoomRerollState {
    baseLength: number
    variants: Message[][]
    index: number
    pendingRestore: Message[] | null
    updatedAt: number
}

const STORAGE_KEY = 'minirisu:reroll-history:v1'
const MAX_ROOMS = 20
const MAX_VARIANTS_PER_ROOM = 10

const memoryStore = new Map<string, RoomRerollState>()
let hydrated = false

function clone<T>(value: T): T {
    return typeof structuredClone === 'function'
        ? structuredClone(value)
        : JSON.parse(JSON.stringify(value))
}

function loadFromStorage() {
    if (hydrated) return
    hydrated = true
    try {
        if (typeof localStorage === 'undefined') return
        const raw = localStorage.getItem(STORAGE_KEY)
        if (!raw) return
        const parsed = JSON.parse(raw) as Record<string, RoomRerollState>
        if (!parsed || typeof parsed !== 'object') return
        for (const [key, val] of Object.entries(parsed)) {
            if (val && Array.isArray(val.variants) && typeof val.baseLength === 'number') {
                memoryStore.set(key, {
                    baseLength: val.baseLength,
                    variants: val.variants,
                    index: typeof val.index === 'number' ? val.index : val.variants.length - 1,
                    pendingRestore: null,
                    updatedAt: Number(val.updatedAt) || Date.now(),
                })
            }
        }
    } catch {
        // Ignore corrupt or unavailable storage
    }
}

function persistToStorage() {
    try {
        if (typeof localStorage === 'undefined') return
        const entries = Array.from(memoryStore.entries())
            .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
            .slice(0, MAX_ROOMS)
        const obj: Record<string, Omit<RoomRerollState, 'pendingRestore'>> = {}
        for (const [k, v] of entries) {
            obj[k] = {
                baseLength: v.baseLength,
                variants: v.variants.slice(-MAX_VARIANTS_PER_ROOM),
                index: Math.min(v.index, Math.max(0, v.variants.length - 1)),
                updatedAt: v.updatedAt,
            }
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(obj))
    } catch {
        // Ignore quota errors
    }
}

export function getRerollState(roomKey: string): RoomRerollState | null {
    if (!roomKey) return null
    loadFromStorage()
    return memoryStore.get(roomKey) ?? null
}

/**
 * Records the original assistant turn right before popping it for a reroll.
 * Also arms `pendingRestore` so if the reroll is aborted or fails, the original reply returns.
 */
export function beginRerollTurn(roomKey: string, baseLength: number, poppedMessages: Message[]): void {
    if (!roomKey || poppedMessages.length === 0) return
    loadFromStorage()
    const snapshot = clone(poppedMessages)
    const existing = memoryStore.get(roomKey)

    if (existing && existing.baseLength === baseLength && existing.variants.length > 0) {
        existing.pendingRestore = snapshot
        existing.updatedAt = Date.now()
    } else {
        memoryStore.set(roomKey, {
            baseLength,
            variants: [snapshot],
            index: 0,
            pendingRestore: snapshot,
            updatedAt: Date.now(),
        })
    }
    persistToStorage()
}

/** Records a newly generated reply as the latest variant for the current turn. */
export function completeRerollTurn(roomKey: string, baseLength: number, newMessages: Message[]): void {
    if (!roomKey) return
    loadFromStorage()
    const existing = memoryStore.get(roomKey)
    if (!existing) return
    existing.pendingRestore = null
    if (existing.baseLength !== baseLength || newMessages.length === 0) {
        persistToStorage()
        return
    }
    existing.variants.push(clone(newMessages))
    if (existing.variants.length > MAX_VARIANTS_PER_ROOM) {
        existing.variants.splice(0, existing.variants.length - MAX_VARIANTS_PER_ROOM)
    }
    existing.index = existing.variants.length - 1
    existing.updatedAt = Date.now()
    persistToStorage()
}

/**
 * If a reroll was aborted or failed before producing a new reply, restores the popped original
 * messages back onto `messages` and returns the restored array (or null if nothing to restore).
 */
export function restorePendingRerollTurn(roomKey: string, currentMessages: Message[]): Message[] | null {
    if (!roomKey) return null
    loadFromStorage()
    const existing = memoryStore.get(roomKey)
    if (!existing?.pendingRestore || existing.pendingRestore.length === 0) return null
    const restore = clone(existing.pendingRestore)
    existing.pendingRestore = null
    existing.updatedAt = Date.now()
    persistToStorage()

    // Only restore if we are still right at the popped baseLength (no new reply was produced)
    if (currentMessages.length !== existing.baseLength) {
        return null
    }
    return [...currentMessages, ...restore]
}

/**
 * Steps backward (`-1`) or forward (`+1`) through saved turn variants without calling the API.
 * Returns the updated full message array, or null when no variant exists in that direction.
 */
export function stepRerollTurn(roomKey: string, delta: -1 | 1, currentMessages: Message[]): Message[] | null {
    if (!roomKey) return null
    loadFromStorage()
    const existing = memoryStore.get(roomKey)
    if (!existing || existing.variants.length === 0) return null
    const nextIndex = existing.index + delta
    if (nextIndex < 0 || nextIndex >= existing.variants.length) return null
    if (currentMessages.length < existing.baseLength) return null

    existing.index = nextIndex
    existing.pendingRestore = null
    existing.updatedAt = Date.now()
    persistToStorage()

    const prefix = currentMessages.slice(0, existing.baseLength)
    return [...prefix, ...clone(existing.variants[nextIndex])]
}

export function clearRerollHistory(roomKey: string): void {
    if (!roomKey) return
    loadFromStorage()
    if (memoryStore.delete(roomKey)) {
        persistToStorage()
    }
}

export function resetRerollHistoryForTest(): void {
    memoryStore.clear()
    hydrated = false
}
