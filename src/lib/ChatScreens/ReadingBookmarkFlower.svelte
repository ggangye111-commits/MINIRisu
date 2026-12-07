<script lang="ts">
    import { tick } from 'svelte';
    import {
        applyReadingSpotScroll,
        captureReadingSpot,
        clearReadingBookmark,
        getReadingBookmark,
        isNearReadingSpot,
        setReadingBookmark,
        type ReadingBookmark,
    } from 'src/ts/gui/readingBookmark';
    import { findChatMessageElement } from 'src/ts/gui/chatScrollSpot';
    import { READING_BOOKMARK_UPDATED_EVENT } from 'src/ts/gui/replyAutoJump';
    import { sleep } from 'src/ts/util';

    let {
        roomKey,
        messages,
        requestLoad,
    }: {
        roomKey: string
        messages: { chatId?: string }[]
        requestLoad: (index: number) => Promise<void> | void
    } = $props()

    const HOLD_MS = 550
    const DRAG_THRESHOLD_PX = 12
    const scroller = () => document.querySelector('.default-chat-screen') as HTMLElement | null

    let savedSpot = $state<ReadingBookmark | null>(null)
    let toast = $state('')
    let toastTimer: ReturnType<typeof setTimeout> | undefined

    $effect(() => {
        savedSpot = getReadingBookmark(roomKey)
    })

    $effect(() => {
        const curRoom = roomKey
        const onUpdated = (ev: Event) => {
            const detail = (ev as CustomEvent)?.detail
            if (!detail || detail.roomKey !== curRoom) return
            savedSpot = getReadingBookmark(curRoom)
            if (detail.spot) {
                showToast(
                    detail.reason === 'illustration'
                        ? '삽화 완료 · 읽던 곳을 책갈피에 꽂고 처음으로 왔어요'
                        : '읽던 곳을 책갈피에 꽂고 새 응답 처음으로 왔어요'
                )
            }
        }
        window.addEventListener(READING_BOOKMARK_UPDATED_EVENT, onUpdated)
        return () => window.removeEventListener(READING_BOOKMARK_UPDATED_EVENT, onUpdated)
    })

    function showToast(msg: string) {
        toast = msg
        clearTimeout(toastTimer)
        toastTimer = setTimeout(() => { toast = '' }, 1600)
    }

    function resolveIndex(spot: ReadingBookmark): number {
        if (spot.chatId) {
            const byId = messages.findIndex((m) => m?.chatId === spot.chatId)
            if (byId !== -1) return byId
        }
        return Math.max(-1, Math.min(spot.messageIndex, messages.length - 1))
    }

    function findMessageEl(index: number, chatId: string): HTMLElement | null {
        return findChatMessageElement(scroller(), { chatId, messageIndex: index })
    }

    async function jumpToSaved() {
        const spot = savedSpot
        if (!spot) return
        const targetIndex = resolveIndex(spot)
        if (targetIndex < -1) return

        let el = findMessageEl(targetIndex, spot.chatId)
        if (!el) {
            await requestLoad(targetIndex)
            await tick()
            for (let i = 0; i < 30 && !el; i++) {
                await sleep(50)
                el = findMessageEl(targetIndex, spot.chatId)
            }
        }
        const sc = scroller()
        if (!sc || !el) return

        applyReadingSpotScroll(sc, el, spot.offsetRatio)
        await sleep(60)
        // Re-align once after any lazy images/layout settle
        const freshEl = findMessageEl(targetIndex, spot.chatId)
        if (freshEl) {
            applyReadingSpotScroll(sc, freshEl, spot.offsetRatio)
        }
        showToast('읽던 자리로 이동했어요')
    }

    function pinCurrentSpot() {
        const spot = captureReadingSpot(scroller())
        if (!spot) return
        setReadingBookmark(roomKey, spot)
        savedSpot = spot
        showToast('읽던 자리에 꽃 책갈피를 꽂았어요')
    }

    function handleHold() {
        navigator.vibrate?.(15)
        const current = captureReadingSpot(scroller())
        if (savedSpot && isNearReadingSpot(current, savedSpot)) {
            clearReadingBookmark(roomKey)
            savedSpot = null
            showToast('꽃 책갈피를 뺐어요')
        } else if (current) {
            setReadingBookmark(roomKey, current)
            savedSpot = current
            showToast('꽃 책갈피 자리를 옮겼어요')
        }
    }

    function handleTap() {
        if (!savedSpot) {
            pinCurrentSpot()
        } else {
            void jumpToSaved()
        }
    }

    let holdTimer: ReturnType<typeof setTimeout> | undefined
    let held = false
    let moved = false
    let pressed = false
    let start = { x: 0, y: 0 }

    function onPointerDown(e: PointerEvent) {
        if (e.button > 0) return
        e.preventDefault()
        pressed = true
        held = false
        moved = false
        start = { x: e.clientX, y: e.clientY }
        ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
        clearTimeout(holdTimer)
        holdTimer = setTimeout(() => {
            held = true
            handleHold()
        }, HOLD_MS)
    }

    function onPointerMove(e: PointerEvent) {
        if (!pressed) return
        if (Math.abs(e.clientX - start.x) > DRAG_THRESHOLD_PX || Math.abs(e.clientY - start.y) > DRAG_THRESHOLD_PX) {
            moved = true
            clearTimeout(holdTimer)
        }
    }

    function onPointerUp(cancelled: boolean) {
        if (!pressed) return
        clearTimeout(holdTimer)
        pressed = false
        if (!cancelled && !held && !moved) {
            handleTap()
        }
    }
</script>

<button
    type="button"
    class="minirisu-flower-bookmark"
    class:pinned={savedSpot !== null}
    aria-label={savedSpot ? '읽던 자리로 이동 (길게: 위치 변경 또는 해제)' : '지금 읽던 자리에 꽃 책갈피 꽂기'}
    title={savedSpot ? '탭: 읽던 자리로 이동 · 길게: 위치 변경/해제' : '탭: 읽던 자리에 책갈피 꽂기'}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={() => onPointerUp(false)}
    onpointercancel={() => onPointerUp(true)}
>
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
        {#if savedSpot}
            <!-- Filled 5-petal blossom when pinned -->
            <path
                fill="currentColor"
                d="M12 2.4c1.65 0 2.9 1.6 2.55 3.45 1.75-.7 3.7.25 4.05 1.95.35 1.7-.95 3.35-2.75 3.55 1.3 1.4 1.05 3.6-.5 4.65-1.55 1.05-3.6.45-4.35-1.15-.75 1.6-2.8 2.2-4.35 1.15-1.55-1.05-1.8-3.25-.5-4.65-1.8-.2-3.1-1.85-2.75-3.55.35-1.7 2.3-2.65 4.05-1.95C9.1 4 10.35 2.4 12 2.4Z"
            />
            <circle cx="12" cy="11.2" r="2.3" fill="var(--risu-theme-bgcolor, #1e1e24)" />
        {:else}
            <!-- Minimal translucent flower outline when not pinned -->
            <path
                fill="none"
                stroke="currentColor"
                stroke-width="1.65"
                stroke-linejoin="round"
                d="M12 3c1.5 0 2.6 1.45 2.3 3.1 1.6-.6 3.35.25 3.65 1.8.3 1.5-.85 3-2.45 3.2 1.15 1.25.95 3.25-.45 4.2-1.4.95-3.25.4-3.95-1.05-.7 1.45-2.55 2-3.95 1.05-1.4-.95-1.6-2.95-.45-4.2-1.6-.2-2.75-1.7-2.45-3.2.3-1.55 2.05-2.4 3.65-1.8C9.4 4.45 10.5 3 12 3Z"
            />
            <circle cx="12" cy="11.2" r="1.9" fill="none" stroke="currentColor" stroke-width="1.5" />
        {/if}
    </svg>
</button>

{#if toast}
    <div class="minirisu-flower-toast" role="status" aria-live="polite">{toast}</div>
{/if}

<style>
    /* Hugs the right wall below the Provider Manager popup, zero box/padding like ChatNavigator dots */
    .minirisu-flower-bookmark {
        position: fixed;
        top: 108px;
        right: 2px;
        z-index: 40;
        padding: 0;
        margin: 0;
        width: 24px;
        height: 24px;
        border: 0;
        background: transparent;
        display: flex;
        align-items: center;
        justify-content: center;
        color: var(--risu-theme-textcolor2, #9ca3af);
        opacity: 0.48;
        touch-action: none;
        user-select: none;
        -webkit-user-select: none;
        -webkit-tap-highlight-color: transparent;
        transition: opacity 0.2s, transform 0.15s, color 0.2s;
    }

    .minirisu-flower-bookmark.pinned {
        color: #f4a8b8;
        opacity: 0.85;
        filter: drop-shadow(0 1px 4px rgba(0, 0, 0, 0.35));
    }

    .minirisu-flower-bookmark:active {
        opacity: 1;
        transform: scale(1.12);
    }

    .minirisu-flower-bookmark svg {
        pointer-events: none;
    }

    .minirisu-flower-toast {
        position: fixed;
        top: 64px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 60;
        padding: 6px 14px;
        border-radius: 999px;
        background: rgba(20, 20, 26, 0.86);
        color: #f8fafc;
        font-size: 12px;
        white-space: nowrap;
        pointer-events: none;
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
    }
</style>
