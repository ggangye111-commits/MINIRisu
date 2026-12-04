// Keeps the message you are reading in place while bubbles change size.
// The chat list is a column-reverse scroller (scrollTop 0 = bottom). When a bubble below the
// one you read grows or shrinks (an image loads, an inlay is added, a message is edited or
// re-parsed), everything above it moves. Browsers' own scroll anchoring does not cover
// column-reverse lists, so this does the same job: remember which message sits at the top of
// the view and where, and after any size change scroll by exactly how far it moved.
// When you are at the very bottom nothing is done, so new replies keep following as before.

const AT_BOTTOM_PX = 2

export interface ScrollAnchorKeeper {
    observe(element: Element): void
    unobserve(element: Element): void
    destroy(): void
}

export function createScrollAnchorKeeper(getScroller: () => HTMLElement | null): ScrollAnchorKeeper {
    let anchor: { element: Element, top: number } | null = null
    let scroller: HTMLElement | null = null
    let frame = 0
    let captureFrame = 0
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
        anchor = best ? { element: best, top: best.getBoundingClientRect().top - top } : null
    }

    function restore() {
        frame = 0
        cancelAnimationFrame(captureFrame)
        captureFrame = 0
        const sc = scroller
        if (!sc || !anchor) { capture(); return }
        if (sc.scrollTop > -AT_BOTTOM_PX) { capture(); return } // following the newest message
        if (!anchor.element.isConnected) { capture(); return }
        const moved = (anchor.element.getBoundingClientRect().top - viewTop(sc)) - anchor.top
        if (Math.abs(moved) >= 0.5) sc.scrollTop += moved
        capture()
    }

    const resizeObserver = new ResizeObserver(() => {
        if (!frame) frame = requestAnimationFrame(restore)
    })

    const onScroll = () => {
        // Once per frame is enough. A waiting size-change correction uses the anchor from before
        // the change, so it is not replaced here.
        if (frame || captureFrame) return
        captureFrame = requestAnimationFrame(() => { captureFrame = 0; if (!frame) capture() })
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
            cancelAnimationFrame(frame)
            cancelAnimationFrame(captureFrame)
            resizeObserver.disconnect()
            scroller?.removeEventListener('scroll', onScroll)
            observed.clear()
            anchor = null
        },
    }
}
