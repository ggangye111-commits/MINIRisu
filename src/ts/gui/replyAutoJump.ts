// MINIRisu: Automatic Reading Bookmark & Jump-to-Reply-Start controller
// - When a new AI reply completes (or when Asset Maid finishes generating & committing an entire
//   batch of illustrations for a message), captures the reader's current spot into the flower
//   reading bookmark (`ReadingBookmarkFlower`) and scrolls to the very top (`offsetRatio = 0`)
//   of the new message so the reader can start from the beginning.
// - NEVER triggers on Memory Note background updates (`localLore`/`scriptstate` only),
//   Asset Maid analysis-only completion, or single-slot illustration regeneration.

import { findChatMessageElement } from './chatScrollSpot'
import {
    applyReadingSpotScroll,
    captureReadingSpot,
    setReadingBookmark,
    type ReadingBookmark,
} from './readingBookmark'

export const READING_BOOKMARK_UPDATED_EVENT = 'minirisu:reading-bookmark-updated'
export const ILLUSTRATION_BATCH_SETTLED_EVENT = 'minirisu:illustration-batch-settled'
export const CHAR_REPLY_INSERTED_EVENT = 'minirisu:char-reply-inserted'

export interface IllustrationBatchSettledDetail {
    characterIndex: number
    chatIndex: number
    messageIndex: number
    messageId?: string
}

export interface BookmarkJumpOptions {
    roomKey: string
    scroller: HTMLElement | null
    targetMessageIndex: number
    targetChatId?: string
    reason: 'reply' | 'illustration'
    waitForImages?: boolean
}

/**
 * Emits a notification that a full illustration batch has been generated and committed to a message.
 * Called by Asset Maid's official bridge API (`notifyIllustrationBatchSettled`) after `Gt` finishes
 * for non-single-slot (`!xt`) batch generations.
 */
export function emitIllustrationBatchSettled(detail: IllustrationBatchSettledDetail): void {
    if (typeof window === 'undefined') return
    window.dispatchEvent(new CustomEvent<IllustrationBatchSettledDetail>(ILLUSTRATION_BATCH_SETTLED_EVENT, { detail }))
}

export function emitCharReplyInserted(detail: IllustrationBatchSettledDetail): void {
    if (typeof window === 'undefined') return
    window.dispatchEvent(new CustomEvent<IllustrationBatchSettledDetail>(CHAR_REPLY_INSERTED_EVENT, { detail }))
}

/**
 * Decides whether `currentSpot` should be saved into the temporary reading bookmark before jumping
 * to the top (`offsetRatio = 0`) of `targetMessageIndex`.
 * Preserves an existing bookmark if the reader is ALREADY looking at the very top of that same message.
 */
export function shouldSaveBookmarkBeforeJump(
    currentSpot: ReadingBookmark | null,
    targetMessageIndex: number,
    targetChatId?: string
): boolean {
    if (!currentSpot) return false
    const sameMessage = (targetChatId && currentSpot.chatId && currentSpot.chatId === targetChatId)
        || currentSpot.messageIndex === targetMessageIndex
    if (sameMessage && currentSpot.offsetRatio < 0.08) {
        return false
    }
    return true
}

async function waitMessageImages(el: HTMLElement, timeoutMs = 1500): Promise<void> {
    const imgs = Array.from(el.querySelectorAll<HTMLImageElement>('img'))
    const pending = imgs.filter((img) => !img.complete)
    if (pending.length === 0) return
    await Promise.race([
        Promise.all(
            pending.map(
                (img) =>
                    new Promise<void>((resolve) => {
                        const done = () => resolve()
                        img.addEventListener('load', done, { once: true })
                        img.addEventListener('error', done, { once: true })
                    })
            )
        ),
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ])
}

export async function bookmarkAndJumpToMessageStart(opts: BookmarkJumpOptions): Promise<boolean> {
    const { roomKey, scroller, targetMessageIndex, targetChatId, reason, waitForImages } = opts
    if (!scroller || targetMessageIndex < 0) return false

    // 1. Capture where the reader was before moving, and pin it to the flower bookmark if distinct.
    const currentSpot = captureReadingSpot(scroller)
    let savedBookmark = false
    if (roomKey && shouldSaveBookmarkBeforeJump(currentSpot, targetMessageIndex, targetChatId)) {
        setReadingBookmark(roomKey, currentSpot!)
        savedBookmark = true
        if (typeof window !== 'undefined') {
            window.dispatchEvent(
                new CustomEvent(READING_BOOKMARK_UPDATED_EVENT, {
                    detail: { roomKey, spot: currentSpot, reason },
                })
            )
        }
    }

    // 2. Locate target message element (wait briefly if Svelte is flushing DOM)
    let el = findChatMessageElement(scroller, { chatId: targetChatId, messageIndex: targetMessageIndex })
    for (let i = 0; !el && i < 12; i++) {
        await new Promise((r) => setTimeout(r, 40))
        el = findChatMessageElement(scroller, { chatId: targetChatId, messageIndex: targetMessageIndex })
    }
    if (!el) return false

    if (waitForImages) {
        await waitMessageImages(el, 1500)
    }

    // 3. Scroll cleanly to the very start (offsetRatio = 0) of the target message + 1 settle pass
    applyReadingSpotScroll(scroller, el, 0)
    await new Promise((r) => setTimeout(r, 70))
    const freshEl = findChatMessageElement(scroller, { chatId: targetChatId, messageIndex: targetMessageIndex })
    if (freshEl) {
        applyReadingSpotScroll(scroller, freshEl, 0)
    }

    if (!savedBookmark && roomKey && typeof window !== 'undefined') {
        window.dispatchEvent(
            new CustomEvent(READING_BOOKMARK_UPDATED_EVENT, {
                detail: { roomKey, spot: null, reason, jumpedOnly: true },
            })
        )
    }
    return true
}

const ASSET_MAID_IMG_SELECTOR = 'img[data-am-asset], [data-am-slot-id] img'

/**
 * Fallback watcher for older Asset Maid builds (before r95 bridge call):
 * Observes a freshly completed message element and fires ONCE when Asset Maid illustrations
 * transition from 0 -> >=1 committed images (batch completion).
 * - Does NOT fire during analysis (`분석중`, 0 images).
 * - Does NOT fire when regenerating a single illustration in a message that already had slots.
 * - Automatically disconnects after firing once or after 10 minutes.
 */
export function watchFirstAssetMaidBatchCommit(
    scroller: HTMLElement | null,
    ref: { messageIndex: number; chatId?: string },
    onBatchReady: () => void,
    timeoutMs = 10 * 60 * 1000
): () => void {
    if (!scroller || typeof MutationObserver === 'undefined') return () => {}
    let stopped = false
    let settleTimer: ReturnType<typeof setTimeout> | null = null
    let hadCommittedInitially = false

    const getTarget = () => findChatMessageElement(scroller, ref)
    const initialEl = getTarget()
    if (initialEl && initialEl.querySelectorAll(ASSET_MAID_IMG_SELECTOR).length > 0) {
        hadCommittedInitially = true
    }

    const cleanup = () => {
        if (stopped) return
        stopped = true
        if (settleTimer) clearTimeout(settleTimer)
        clearTimeout(expireTimer)
        obs.disconnect()
    }

    const expireTimer = setTimeout(cleanup, timeoutMs)

    const obs = new MutationObserver(() => {
        if (stopped || hadCommittedInitially) return
        const el = getTarget()
        if (!el) return
        const imgs = el.querySelectorAll(ASSET_MAID_IMG_SELECTOR)
        if (imgs.length > 0) {
            // Debounce slightly so all slots in the batch commit before we jump once
            if (settleTimer) clearTimeout(settleTimer)
            settleTimer = setTimeout(() => {
                if (stopped) return
                cleanup()
                onBatchReady()
            }, 350)
        }
    })

    obs.observe(scroller, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-am-asset'] })
    return cleanup
}
