// Shared chat scroll-spot primitives used by both the manual flower bookmark
// (readingBookmark.ts) and the automatic in-memory return spot (chatReturnSpot.ts).
// Keeps DOM lookup, anchor math, and active-restore cancellation in one place so
// auto-return and manual bookmark jumps never fight each other.

export const CHAT_MESSAGE_SELECTOR = '.risu-chat[data-chat-index]'

export interface ChatMessageRef {
    chatId?: string
    messageIndex: number
}

let activeRestoreStop: (() => void) | null = null

/** Stops any in-flight scroll restore loop (e.g. when the user taps the flower bookmark). */
export function cancelActiveScrollRestore(): void {
    if (!activeRestoreStop) return
    const stop = activeRestoreStop
    activeRestoreStop = null
    stop()
}

/** Registers a new scroll restore loop, cancelling any previous one first. */
export function registerActiveScrollRestore(stop: () => void): () => void {
    cancelActiveScrollRestore()
    activeRestoreStop = stop
    return () => {
        if (activeRestoreStop === stop) {
            activeRestoreStop = null
        }
        stop()
    }
}

export function findChatMessageElement(
    scroller: HTMLElement | null,
    ref: ChatMessageRef
): HTMLElement | null {
    if (!scroller) return null
    if (ref.chatId) {
        const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(ref.chatId)
            : ref.chatId.replace(/["\\]/g, '\\$&')
        const byId = scroller.querySelector<HTMLElement>(`.risu-chat[data-chat-id="${escaped}"]`)
        if (byId) return byId
    }
    return scroller.querySelector<HTMLElement>(`.risu-chat[data-chat-index="${ref.messageIndex}"]`)
}

export function getReadingAnchorOffset(scrollerHeight: number): number {
    if (!Number.isFinite(scrollerHeight) || scrollerHeight <= 0) return 8
    return Math.min(48, Math.max(8, scrollerHeight * 0.08))
}
