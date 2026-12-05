import {
    CHAT_MESSAGE_SELECTOR,
    cancelActiveScrollRestore,
    getReadingAnchorOffset,
} from './chatScrollSpot'

export interface ReadingBookmark {
    chatId: string
    messageIndex: number
    /** 0 = top of message, 1 = bottom of message */
    offsetRatio: number
    updatedAt: number
}

const STORAGE_KEY = 'minirisu:reading-bookmarks:v1'
const MAX_STORED_ROOMS = 200

function clamp01(value: number): number {
    if (!Number.isFinite(value)) return 0
    return Math.max(0, Math.min(1, value))
}

function loadMap(): Record<string, ReadingBookmark> {
    try {
        const raw = localStorage.getItem(STORAGE_KEY)
        if (!raw) return {}
        const parsed = JSON.parse(raw)
        return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
        return {}
    }
}

function saveMap(map: Record<string, ReadingBookmark>): void {
    try {
        const keys = Object.keys(map)
        if (keys.length > MAX_STORED_ROOMS) {
            keys.sort((a, b) => (map[b]?.updatedAt ?? 0) - (map[a]?.updatedAt ?? 0))
            for (const k of keys.slice(MAX_STORED_ROOMS)) {
                delete map[k]
            }
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
    } catch {
        // Ignore storage quota errors
    }
}

export function getReadingBookmark(roomKey: string): ReadingBookmark | null {
    if (!roomKey) return null
    const map = loadMap()
    const item = map[roomKey]
    if (!item || typeof item.messageIndex !== 'number') return null
    return {
        chatId: typeof item.chatId === 'string' ? item.chatId : '',
        messageIndex: item.messageIndex,
        offsetRatio: clamp01(item.offsetRatio),
        updatedAt: Number(item.updatedAt) || 0,
    }
}

export function setReadingBookmark(roomKey: string, spot: ReadingBookmark): void {
    if (!roomKey) return
    const map = loadMap()
    map[roomKey] = {
        chatId: spot.chatId || '',
        messageIndex: spot.messageIndex,
        offsetRatio: clamp01(spot.offsetRatio),
        updatedAt: spot.updatedAt || Date.now(),
    }
    saveMap(map)
}

export function clearReadingBookmark(roomKey: string): void {
    if (!roomKey) return
    const map = loadMap()
    if (roomKey in map) {
        delete map[roomKey]
        saveMap(map)
    }
}

/**
 * Computes which message and exact vertical ratio (0..1 inside that message)
 * is currently sitting at the top reading line of the chat scroller.
 */
export function computeReadingSpotFromRects(
    scrollerTop: number,
    scrollerBottom: number,
    elements: { index: number; chatId: string; top: number; bottom: number; height: number }[]
): ReadingBookmark | null {
    const anchorY = scrollerTop + getReadingAnchorOffset(scrollerBottom - scrollerTop)
    let best: { index: number; chatId: string; top: number; bottom: number; height: number } | null = null
    let bestScore = Infinity

    for (const el of elements) {
        if (el.bottom <= scrollerTop || el.top >= scrollerBottom) continue
        const containsAnchor = el.top <= anchorY && el.bottom >= anchorY
        const score = containsAnchor ? Math.abs(el.top - anchorY) * 0.0001 : Math.abs(el.top - anchorY) + 100
        if (score < bestScore) {
            bestScore = score
            best = el
        }
    }

    if (!best) return null
    const safeHeight = Math.max(1, best.height)
    const offsetRatio = clamp01((anchorY - best.top) / safeHeight)
    return {
        chatId: best.chatId,
        messageIndex: best.index,
        offsetRatio,
        updatedAt: Date.now(),
    }
}

export function captureReadingSpot(scroller: HTMLElement | null): ReadingBookmark | null {
    if (!scroller) return null
    const box = scroller.getBoundingClientRect()
    const nodes = Array.from(scroller.querySelectorAll<HTMLElement>(CHAT_MESSAGE_SELECTOR))
    const rects = nodes.map((el) => {
        const r = el.getBoundingClientRect()
        return {
            index: Number(el.dataset.chatIndex),
            chatId: el.dataset.chatId || '',
            top: r.top,
            bottom: r.bottom,
            height: r.height,
        }
    }).filter((item) => Number.isFinite(item.index))
    return computeReadingSpotFromRects(box.top, box.bottom, rects)
}

export function isNearReadingSpot(
    current: ReadingBookmark | null,
    saved: ReadingBookmark | null
): boolean {
    if (!current || !saved) return false
    const sameMsg = (saved.chatId && current.chatId && saved.chatId === current.chatId)
        || current.messageIndex === saved.messageIndex
    if (!sameMsg) return false
    return Math.abs(current.offsetRatio - saved.offsetRatio) < 0.08
}

/**
 * Scrolls the chat container so the saved reading ratio inside `targetEl`
 * lands right at the top reading line of `scroller`.
 */
export function applyReadingSpotScroll(
    scroller: HTMLElement,
    targetEl: HTMLElement,
    offsetRatio: number
): void {
    cancelActiveScrollRestore()
    const ratio = clamp01(offsetRatio)
    const scRect = scroller.getBoundingClientRect()
    const elRect = targetEl.getBoundingClientRect()
    const anchorOffset = getReadingAnchorOffset(scRect.height)
    const desiredElTop = scRect.top + anchorOffset - elRect.height * ratio
    const deltaY = elRect.top - desiredElTop
    scroller.scrollTop += deltaY
}
