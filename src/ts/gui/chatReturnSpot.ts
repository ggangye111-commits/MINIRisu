// Remembers where you were reading in each chat room while the chat screen is not on screen.
//
// MINIRisu: opening Settings (and the mobile chat list, bot settings, ...) does not hide the chat
// screen, it removes it. Coming back builds a new one: it renders only the first few messages and
// a column-reverse list starts at the bottom, so you landed at the newest message every time.
// The chat screen writes its reading spot here while you scroll and reads it back once when it is
// built again for the same room.
//
// Only kept in memory: after an app restart the newest message is the right place to start, and
// the flower bookmark (readingBookmark.ts) is the one that survives restarts on purpose.

import {
    CHAT_MESSAGE_SELECTOR,
    findChatMessageElement,
    registerActiveScrollRestore,
} from './chatScrollSpot'

const AT_BOTTOM_PX = 2

export interface ChatReturnSpot {
    chatId: string
    messageIndex: number
    /** How far the top of the view is below the top of that message, in pixels. */
    offsetPx: number
    /** How many messages the screen had rendered, so the message exists again right away. */
    loadPages: number
}

const spots = new Map<string, ChatReturnSpot>()

/** Records the spot at the top of the view, or forgets it when you are at the newest message. */
export function rememberChatSpot(roomKey: string, scroller: HTMLElement | null, loadPages: number): void {
    if (!roomKey || !scroller || !scroller.isConnected) return
    if (scroller.scrollTop > -AT_BOTTOM_PX) {
        spots.delete(roomKey)
        return
    }
    const top = scroller.getBoundingClientRect().top
    let best: HTMLElement | null = null
    let bestScore = Infinity
    for (const el of scroller.querySelectorAll<HTMLElement>(CHAT_MESSAGE_SELECTOR)) {
        const r = el.getBoundingClientRect()
        if (r.height === 0 || r.bottom <= top) continue
        const score = r.top <= top ? -1 : r.top - top
        if (score < bestScore) { bestScore = score; best = el }
    }
    if (!best) return
    spots.set(roomKey, {
        chatId: best.dataset.chatId || '',
        messageIndex: Number(best.dataset.chatIndex),
        offsetPx: top - best.getBoundingClientRect().top,
        loadPages,
    })
}

/** Hands back the remembered spot once; the new screen records its own from then on. */
export function takeChatSpot(roomKey: string): ChatReturnSpot | null {
    const spot = spots.get(roomKey) ?? null
    spots.delete(roomKey)
    return spot
}

/** Frames in a row the spot must already be in place before the restore counts as settled. */
const SETTLED_FRAMES = 4
/** Bubbles parse in the background; past this the scroll anchor keeper holds the place alone. */
const RESTORE_LIMIT_MS = 3000

/**
 * Brings the remembered message back to the top of the view. The bubbles of a new screen fill in
 * over the next frames, so it keeps aligning until the place has stayed put for a few frames.
 * Any touch, wheel, key, or manual bookmark jump ends it so it never fights your scrolling.
 */
export function restoreChatSpot(scroller: HTMLElement, spot: ChatReturnSpot): () => void {
    let frame = 0
    let settled = 0
    let stopped = false
    const started = performance.now()

    let release = () => {}
    const stop = () => {
        if (stopped) return
        stopped = true
        cancelAnimationFrame(frame)
        for (const type of ['touchstart', 'wheel', 'pointerdown', 'keydown'] as const) {
            scroller.removeEventListener(type, release)
        }
    }
    release = registerActiveScrollRestore(stop)
    for (const type of ['touchstart', 'wheel', 'pointerdown', 'keydown'] as const) {
        scroller.addEventListener(type, release, { passive: true })
    }

    const step = () => {
        frame = 0
        if (stopped || !scroller.isConnected) { release(); return }
        const el = findChatMessageElement(scroller, spot)
        if (el) {
            const delta = (el.getBoundingClientRect().top - scroller.getBoundingClientRect().top) + spot.offsetPx
            if (Math.abs(delta) >= 1) {
                scroller.scrollTop += delta
                settled = 0
            } else {
                settled++
            }
        }
        if (settled >= SETTLED_FRAMES || performance.now() - started > RESTORE_LIMIT_MS) { release(); return }
        frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return release
}
