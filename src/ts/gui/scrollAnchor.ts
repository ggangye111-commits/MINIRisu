// Keeps the message you are reading in place while bubbles change size.
// The chat list is a column-reverse scroller (scrollTop 0 = bottom). When a bubble below the
// one you read grows or shrinks (an image loads, an inlay is added, a message is edited or
// re-parsed), everything above it moves. This remembers which message sits at the top of the
// view and where, and after any size change scrolls by exactly how far it moved.
// When you are at the very bottom nothing is done, so new replies keep following as before.
//
// MINIRisu notes on why it works this way:
// - The correction runs inside the ResizeObserver callback. That callback comes after layout and
//   before paint, so the moved frame is never drawn. Waiting for the next animation frame drew
//   one frame at the wrong place: the "jumps and comes back" flicker.
// - "Following the newest message" is decided from where you were before the change, not after.
//   A bubble that shrinks can pull the list down to the bottom by itself; that must not switch
//   the keeper off, or the place is lost when the bubble grows back.
// - The remembered place is only replaced when you scroll yourself. If a shrink made the place
//   unreachable for a moment (the list became too short), it is reached again once the bubble
//   grows back, instead of the keeper settling for wherever the browser clamped the scroll.

const AT_BOTTOM_PX = 2

export interface ScrollAnchorKeeper {
    observe(element: Element): void
    unobserve(element: Element): void
    destroy(): void
}

interface Anchor {
    element: Element
    /** Distance from the top of the view to the top of the element when it was taken. */
    top: number
    /** The view was at the newest message when the anchor was taken. */
    atBottom: boolean
}

export function createScrollAnchorKeeper(getScroller: () => HTMLElement | null): ScrollAnchorKeeper {
    let anchor: Anchor | null = null
    let scroller: HTMLElement | null = null
    let captureFrame = 0
    /** The scrollTop this keeper last set; its own scroll events are not the reader moving. */
    let ownScrollTop: number | null = null
    const observed = new Set<Element>()

    const viewTop = (sc: HTMLElement) => sc.getBoundingClientRect().top

    /** The message crossing the top edge of the view, or the first one below it. */
    function capture() {
        const sc = scroller
        if (!sc) return
        const top = viewTop(sc)
        let best: Element | null = null
        let bestTop = Infinity
        for (const el of observed) {
            const rect = el.getBoundingClientRect()
            if (rect.bottom <= top || rect.height === 0) continue
            const crossing = rect.top <= top
            const score = crossing ? -1 : rect.top - top
            if (score < bestTop) { bestTop = score; best = el }
        }
        anchor = best
            ? { element: best, top: best.getBoundingClientRect().top - top, atBottom: sc.scrollTop > -AT_BOTTOM_PX }
            : null
    }

    function restore() {
        const sc = scroller
        if (!sc) return
        if (!anchor || anchor.atBottom || !anchor.element.isConnected) { capture(); return }
        const moved = (anchor.element.getBoundingClientRect().top - viewTop(sc)) - anchor.top
        if (Math.abs(moved) < 0.5) return
        sc.scrollTop += moved
        ownScrollTop = sc.scrollTop
    }

    const resizeObserver = new ResizeObserver(() => {
        cancelAnimationFrame(captureFrame)
        captureFrame = 0
        restore()
    })

    const onScroll = () => {
        const sc = scroller
        if (!sc) return
        if (ownScrollTop !== null && Math.abs(sc.scrollTop - ownScrollTop) < 1) {
            ownScrollTop = null
            return
        }
        ownScrollTop = null
        // The reader moved. Once per frame is enough.
        if (captureFrame) return
        captureFrame = requestAnimationFrame(() => { captureFrame = 0; capture() })
    }

    function attach() {
        const sc = getScroller()
        if (sc === scroller) return
        scroller?.removeEventListener('scroll', onScroll)
        scroller = sc
        scroller?.addEventListener('scroll', onScroll, { passive: true })
    }

    return {
        observe(element) {
            attach()
            observed.add(element)
            resizeObserver.observe(element)
        },
        unobserve(element) {
            observed.delete(element)
            resizeObserver.unobserve(element)
            if (anchor?.element === element) anchor = null
        },
        destroy() {
            cancelAnimationFrame(captureFrame)
            resizeObserver.disconnect()
            scroller?.removeEventListener('scroll', onScroll)
            observed.clear()
            anchor = null
        },
    }
}
