<script lang="ts">
    // Jeongmin's NaviGod plugin (r003), built in. Four plain dots on the right edge:
    //   ① previous message         · hold: the very first message   (added)
    //   ② next message             · hold: the end of the newest message (NaviGod)
    //   ③ top of the current message
    //   ④ bottom of the current message
    // Quick taps chain: each tap moves on from where the last one went, even before the screen
    // settles. The dots only move after "위치 이동" in settings, for one drag, like NaviGod.
    // Being part of the app, they read the chat directly instead of through the plugin bridge,
    // so each tap is immediate.
    import { tick } from "svelte";
    import { chatNavigatorMove as move, chatNavigatorSettings as settings, saveChatNavigatorSettings } from "src/ts/gui/chatNavigator.svelte";

    let {
        totalMessages,
        requestLoad,
    }: {
        totalMessages: number
        /** Makes sure the message with this index is rendered (loads older pages if needed). */
        requestLoad: (index: number) => Promise<void> | void
    } = $props()

    // Same timings as NaviGod.
    const HOLD_MS = 650
    const DRAG_THRESHOLD_PX = 12
    const CHAIN_MS = 450
    const SELECTOR = '.default-chat-screen .risu-chat[data-chat-index]'

    let root: HTMLDivElement = $state()
    let cursor: number | null = null
    let cursorTimer: ReturnType<typeof setTimeout> | undefined
    let queue: Promise<void> = Promise.resolve()

    const scroller = () => document.querySelector('.default-chat-screen') as HTMLElement | null
    const messageAt = (index: number) => document.querySelector(`.default-chat-screen .risu-chat[data-chat-index="${index}"]`) as HTMLElement | null

    /** The message crossing the top of the chat view, or the nearest one below it (NaviGod's rule). */
    function currentIndex(): number | null {
        const sc = scroller()
        if (!sc) return null
        const box = sc.getBoundingClientRect()
        const top = box.top + 1, bottom = box.bottom - 1
        let best: number | null = null
        let bestScore = Infinity
        for (const el of document.querySelectorAll<HTMLElement>(SELECTOR)) {
            const rect = el.getBoundingClientRect()
            if (rect.bottom <= top || rect.top >= bottom) continue
            const score = rect.top <= top ? Math.abs(rect.top - top) * 0.001 : Math.abs(rect.top - top) + 10
            if (score < bestScore) { bestScore = score; best = Number(el.dataset.chatIndex) }
        }
        return best
    }

    async function show(index: number, block: ScrollLogicalPosition) {
        let el = messageAt(index)
        if (!el) {
            await requestLoad(index)
            await tick()
            for (let i = 0; i < 30 && !el; i++) {
                await new Promise(r => setTimeout(r, 50))
                el = messageAt(index)
            }
        }
        if (!el) return
        el.scrollIntoView({ behavior: 'instant', block, inline: 'nearest' })
        cursor = index
        clearTimeout(cursorTimer)
        cursorTimer = setTimeout(() => { cursor = null }, CHAIN_MS)
    }

    // The greeting is index -1; messages are 0..total-1.
    const first = -1
    const last = () => totalMessages - 1
    const base = () => cursor ?? currentIndex()

    const actions = {
        previous: async () => { const b = base(); if (b !== null && b > first) await show(b - 1, 'start') },
        next: async () => { const b = base(); if (b !== null && b < last()) await show(b + 1, 'start') },
        top: async () => { const b = base(); if (b !== null) await show(b, 'start') },
        bottom: async () => { const b = base(); if (b !== null) await show(b, 'end') },
        first: async () => { await show(first, 'start') },
        // The very bottom of the chat, below the newest message (the chat scrolls bottom-up: 0 = bottom).
        latest: async () => { await show(last(), 'end'); scroller()?.scrollTo({ top: 0, behavior: 'instant' }) },
    }
    type Action = keyof typeof actions

    function run(action: Action) {
        queue = queue.then(actions[action]).catch(e => console.error('[ChatNavigator]', e))
    }

    // ---- presses: tap, hold, or (after "위치 이동") one drag ----
    let pressed: { tap: Action, hold?: Action } | null = null
    let holdTimer: ReturnType<typeof setTimeout> | undefined
    let held = false
    let moved = false
    let start = { x: 0, y: 0, left: 0, top: 0 }

    function down(e: PointerEvent, tap: Action, hold?: Action) {
        if (e.button > 0) return
        e.preventDefault()
        pressed = { tap, hold }
        held = false
        moved = false
        const rect = root.getBoundingClientRect()
        start = { x: e.clientX, y: e.clientY, left: rect.left, top: rect.top }
        root.setPointerCapture(e.pointerId)
        clearTimeout(holdTimer)
        if (hold && !move.armed) {
            holdTimer = setTimeout(() => { held = true; navigator.vibrate?.(15); run(hold) }, HOLD_MS)
        }
    }

    function pointerMove(e: PointerEvent) {
        if (!pressed) return
        const dx = e.clientX - start.x, dy = e.clientY - start.y
        if (!moved && (Math.abs(dx) > DRAG_THRESHOLD_PX || Math.abs(dy) > DRAG_THRESHOLD_PX)) {
            moved = true
            clearTimeout(holdTimer)
        }
        if (!moved || !move.armed) return
        settings.position = {
            left: Math.min(Math.max(0, start.left + dx), window.innerWidth - root.offsetWidth),
            top: Math.min(Math.max(0, start.top + dy), window.innerHeight - root.offsetHeight),
        }
    }

    function up(cancelled: boolean) {
        if (!pressed) return
        clearTimeout(holdTimer)
        const action = pressed.tap
        pressed = null
        if (move.armed) {
            // NaviGod: moving is a one-shot action; the press that moves (or doesn't) ends it.
            move.armed = false
            if (moved) saveChatNavigatorSettings()
            return
        }
        if (!cancelled && !held && !moved) run(action)
    }

    // Pressing anywhere else ends a tap chain.
    function outside(e: PointerEvent) {
        if (root && !root.contains(e.target as Node)) { cursor = null; clearTimeout(cursorTimer) }
    }

    // Keep the dots on screen after rotation or a smaller window.
    let viewport = $state({ w: window.innerWidth, h: window.innerHeight })
    let place = $derived.by(() => {
        const w = settings.buttonSize + 8
        const h = (settings.buttonSize + settings.buttonMargin * 2) * 4 + 8
        const p = settings.position ?? { left: viewport.w - w - 20, top: (viewport.h - h) / 2 }
        return { left: Math.max(0, Math.min(p.left, viewport.w - w)), top: Math.max(0, Math.min(p.top, viewport.h - h)) }
    })
    let dot = $derived(Math.max(8, Math.round(settings.buttonSize * 0.4)))
</script>

<svelte:window onpointerdown={outside} onresize={() => { viewport = { w: window.innerWidth, h: window.innerHeight } }} />

{#if settings.visible}
    <div
        bind:this={root}
        class="minirisu-chat-nav"
        class:armed={move.armed}
        style="left: {place.left}px; top: {place.top}px; --size: {settings.buttonSize}px; --gap: {settings.buttonMargin}px;"
        role="toolbar"
        tabindex="-1"
        aria-label="채팅 이동"
        onpointermove={pointerMove}
        onpointerup={() => up(false)}
        onpointercancel={() => up(true)}
    >
        {#each [['previous', 'first', '이전 메시지 (길게: 맨 처음)'], ['next', 'latest', '다음 메시지 (길게: 최신 메시지 끝)'], ['top', undefined, '이 메시지 맨 위'], ['bottom', undefined, '이 메시지 맨 아래']] as [tap, hold, label]}
            <button aria-label={label} onpointerdown={(e) => down(e, tap as Action, hold as Action | undefined)}>
                <svg width={dot} height={dot} viewBox="0 0 24 24" fill={settings.dotColor}><circle cx="12" cy="12" r="4" /></svg>
            </button>
        {/each}
    </div>
{/if}

<style>
    .minirisu-chat-nav {
        position: fixed; z-index: 40; display: flex; flex-direction: column; align-items: center;
        padding: 4px; background: transparent; touch-action: none; user-select: none; -webkit-user-select: none;
    }
    .minirisu-chat-nav.armed { cursor: move; outline: 1px dashed var(--risu-theme-textcolor2); border-radius: 999px; }
    .minirisu-chat-nav button {
        width: var(--size); height: var(--size); margin: var(--gap) 0; border-radius: 50%;
        display: flex; align-items: center; justify-content: center; background: transparent;
        opacity: 0.6; transition: opacity 0.2s; -webkit-tap-highlight-color: transparent;
    }
    .minirisu-chat-nav button:active { opacity: 1; }
    .minirisu-chat-nav svg { pointer-events: none; }
</style>
