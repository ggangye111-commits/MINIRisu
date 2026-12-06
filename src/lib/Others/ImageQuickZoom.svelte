<script lang="ts">
    import { onMount } from 'svelte';
    import { DownloadIcon, XIcon, CheckIcon } from '@lucide/svelte';
    import BackLayer from 'src/lib/UI/BackLayer.svelte';
    import { closeImageQuickZoom, imageQuickZoom, openImageQuickZoom } from 'src/ts/gui/imageQuickZoom.svelte';
    import { saveChatImageLossless } from 'src/ts/android/nativeFiles';

    const HOLD_MS = 420
    const MOVE_LIMIT_PX = 12

    let scale = $state(1)
    let tx = $state(0)
    let ty = $state(0)
    let saving = $state(false)
    let savedOk = $state(false)
    let saveError = $state('')

    function resetTransform() {
        scale = 1
        tx = 0
        ty = 0
        saving = false
        savedOk = false
        saveError = ''
    }

    $effect(() => {
        if (imageQuickZoom.open) {
            resetTransform()
        }
    })

    // Global long-press listener on chat images (including Asset Maid illustrations).
    // Short taps are completely untouched so Asset Maid's tap controls keep working normally.
    onMount(() => {
        let timer: ReturnType<typeof setTimeout> | undefined
        let startX = 0
        let startY = 0
        let activeImg: HTMLImageElement | null = null
        let suppressNextClick = false

        const clearHold = () => {
            clearTimeout(timer)
            timer = undefined
            activeImg = null
        }

        const onPointerDown = (e: PointerEvent) => {
            if (imageQuickZoom.open || e.button > 0) return
            const target = e.target as HTMLElement | null
            const img = target?.closest?.('.default-chat-screen img') as HTMLImageElement | null
            if (!img) return
            const src = img.currentSrc || img.src
            if (!src) return
            // Skip tiny UI/icon images
            const rect = img.getBoundingClientRect()
            if (rect.width < 48 || rect.height < 48) return

            activeImg = img
            startX = e.clientX
            startY = e.clientY
            clearTimeout(timer)
            timer = setTimeout(() => {
                if (!activeImg) return
                const name = activeImg.getAttribute('data-am-asset') || activeImg.getAttribute('alt') || ''
                const finalSrc = activeImg.currentSrc || activeImg.src
                suppressNextClick = true
                navigator.vibrate?.(15)
                openImageQuickZoom(finalSrc, name)
                activeImg = null
                setTimeout(() => { suppressNextClick = false }, 400)
            }, HOLD_MS)
        }

        const onPointerMove = (e: PointerEvent) => {
            if (!activeImg) return
            if (Math.abs(e.clientX - startX) > MOVE_LIMIT_PX || Math.abs(e.clientY - startY) > MOVE_LIMIT_PX) {
                clearHold()
            }
        }

        const onClickCapture = (e: MouseEvent) => {
            if (suppressNextClick) {
                suppressNextClick = false
                e.preventDefault()
                e.stopPropagation()
            }
        }

        const onContextMenu = (e: MouseEvent) => {
            const target = e.target as HTMLElement | null
            if (target?.closest?.('.default-chat-screen img')) {
                e.preventDefault()
            }
        }

        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('pointermove', onPointerMove, true)
        document.addEventListener('pointerup', clearHold, true)
        document.addEventListener('pointercancel', clearHold, true)
        document.addEventListener('click', onClickCapture, true)
        document.addEventListener('contextmenu', onContextMenu, true)

        return () => {
            clearHold()
            document.removeEventListener('pointerdown', onPointerDown, true)
            document.removeEventListener('pointermove', onPointerMove, true)
            document.removeEventListener('pointerup', clearHold, true)
            document.removeEventListener('pointercancel', clearHold, true)
            document.removeEventListener('click', onClickCapture, true)
            document.removeEventListener('contextmenu', onContextMenu, true)
        }
    })

    // Pinch-zoom & pan inside the overlay
    let pointers = new Map<number, { x: number; y: number }>()
    let pinchStartDist = 0
    let pinchStartScale = 1
    let panStart = { x: 0, y: 0, tx: 0, ty: 0 }
    let movedInOverlay = false
    let lastTapTime = 0

    function distance(a: { x: number; y: number }, b: { x: number; y: number }) {
        return Math.hypot(a.x - b.x, a.y - b.y)
    }

    function onStagePointerDown(e: PointerEvent) {
        ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
        movedInOverlay = false
        if (pointers.size === 2) {
            const [p1, p2] = Array.from(pointers.values())
            pinchStartDist = Math.max(1, distance(p1, p2))
            pinchStartScale = scale
        } else if (pointers.size === 1) {
            panStart = { x: e.clientX, y: e.clientY, tx, ty }
        }
    }

    function onStagePointerMove(e: PointerEvent) {
        if (!pointers.has(e.pointerId)) return
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
        if (pointers.size === 2) {
            movedInOverlay = true
            const [p1, p2] = Array.from(pointers.values())
            const ratio = distance(p1, p2) / pinchStartDist
            scale = Math.max(1, Math.min(5, pinchStartScale * ratio))
            if (scale <= 1.02) {
                scale = 1
                tx = 0
                ty = 0
            }
        } else if (pointers.size === 1 && scale > 1) {
            const dx = e.clientX - panStart.x
            const dy = e.clientY - panStart.y
            if (Math.abs(dx) > 4 || Math.abs(dy) > 4) movedInOverlay = true
            tx = panStart.tx + dx
            ty = panStart.ty + dy
        }
    }

    function onStagePointerUp(e: PointerEvent) {
        pointers.delete(e.pointerId)
        if (pointers.size === 1) {
            const [remaining] = Array.from(pointers.values())
            panStart = { x: remaining.x, y: remaining.y, tx, ty }
        }
    }

    function onImageTap(e: MouseEvent) {
        e.stopPropagation()
        if (movedInOverlay) return
        const now = Date.now()
        if (now - lastTapTime < 280) {
            lastTapTime = 0
            if (scale > 1.1) {
                scale = 1
                tx = 0
                ty = 0
            } else {
                scale = 2.4
            }
        } else {
            lastTapTime = now
        }
    }

    async function handleSave(e: MouseEvent) {
        e.stopPropagation()
        if (saving) return
        saving = true
        saveError = ''
        try {
            await saveChatImageLossless(imageQuickZoom.src, imageQuickZoom.suggestedName)
            savedOk = true
            setTimeout(() => { savedOk = false }, 1800)
        } catch (err) {
            saveError = err instanceof Error ? err.message : '저장 실패'
        } finally {
            saving = false
        }
    }
</script>

{#if imageQuickZoom.open}
    <BackLayer onback={closeImageQuickZoom} />
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
        class="fixed inset-0 z-[120] bg-black/92 flex flex-col items-center justify-center touch-none select-none overflow-hidden"
        onclick={() => { if (!movedInOverlay) closeImageQuickZoom() }}
        onpointerdown={onStagePointerDown}
        onpointermove={onStagePointerMove}
        onpointerup={onStagePointerUp}
        onpointercancel={onStagePointerUp}
    >
        <button
            type="button"
            class="fixed top-4 right-4 z-[121] w-10 h-10 rounded-full bg-black/60 text-white/90 flex items-center justify-center active:scale-95"
            aria-label="닫기"
            onclick={(e) => { e.stopPropagation(); closeImageQuickZoom() }}
        >
            <XIcon size={20} />
        </button>

        <img
            src={imageQuickZoom.src}
            alt={imageQuickZoom.suggestedName || '이미지 확대'}
            class="max-w-[96vw] max-h-[82vh] object-contain will-change-transform"
            style="transform: translate3d({tx}px, {ty}px, 0) scale({scale});"
            draggable="false"
            onclick={onImageTap}
        />

        <div
            class="fixed bottom-6 left-1/2 -translate-x-1/2 z-[121] flex flex-col items-center gap-1.5"
            onclick={(e) => e.stopPropagation()}
        >
            {#if saveError}
                <span class="text-xs text-red-300 bg-black/70 px-3 py-1 rounded-full">{saveError}</span>
            {/if}
            <button
                type="button"
                class="flex items-center gap-2 px-5 py-2.5 rounded-full bg-white/15 hover:bg-white/25 active:scale-95 text-white text-sm font-medium backdrop-blur-md border border-white/20 shadow-lg transition-all"
                disabled={saving}
                onclick={handleSave}
            >
                {#if savedOk}
                    <CheckIcon size={17} />
                    <span>원본 저장 완료</span>
                {:else}
                    <DownloadIcon size={17} />
                    <span>{saving ? '저장 중…' : '원본 그대로 저장'}</span>
                {/if}
            </button>
        </div>
    </div>
{/if}
