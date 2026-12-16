/**
 * Svelte action that automatically triggers `onLoadMore` when the sentinel element
 * approaches the visible viewport (works seamlessly whether scrolling inside a modal,
 * sidebar overflow container, or the main viewport).
 */
export interface AutoLoadMoreParams {
    hasMore: boolean
    onLoadMore: () => void
    rootMargin?: string
}

export function autoLoadMore(node: HTMLElement, initialParams: AutoLoadMoreParams) {
    let params = initialParams
    let observer: IntersectionObserver | null = null
    let rafId: number | null = null

    function isNearViewport(): boolean {
        if (typeof window === 'undefined' || !node.isConnected) return false
        const rect = node.getBoundingClientRect()
        if (rect.width === 0 && rect.height === 0) return false
        return rect.top <= (window.innerHeight || document.documentElement.clientHeight) + 320
    }

    function scheduleCheckIfStillVisible() {
        if (rafId !== null || typeof requestAnimationFrame !== 'function') return
        rafId = requestAnimationFrame(() => {
            rafId = null
            if (params.hasMore && isNearViewport()) {
                params.onLoadMore()
            }
        })
    }

    function setupObserver() {
        observer?.disconnect()
        observer = null
        if (!params.hasMore || typeof IntersectionObserver === 'undefined') return

        observer = new IntersectionObserver(
            (entries) => {
                if (!params.hasMore) return
                for (const entry of entries) {
                    if (entry.isIntersecting) {
                        params.onLoadMore()
                        scheduleCheckIfStillVisible()
                        break
                    }
                }
            },
            {
                root: null,
                rootMargin: params.rootMargin ?? '360px 0px',
            },
        )
        observer.observe(node)
    }

    setupObserver()

    return {
        update(nextParams: AutoLoadMoreParams) {
            const prevHasMore = params.hasMore
            params = nextParams
            if (params.hasMore !== prevHasMore) {
                setupObserver()
            } else if (params.hasMore) {
                scheduleCheckIfStillVisible()
            }
        },
        destroy() {
            observer?.disconnect()
            if (rafId !== null && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(rafId)
            }
        },
    }
}
