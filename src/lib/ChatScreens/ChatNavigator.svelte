<script lang="ts">
    // Floating dots for moving around the chat, built in (replaces the NaviGod plugin).
    //   ▲ previous message      · hold: very first message
    //   ▼ next message          · hold: the very bottom (newest message)
    //   ⤒ top of this message
    //   ⤓ bottom of this message
    // Quick taps chain: each tap moves on from where the last one went, even before the screen
    // settles. Drag the grip at the top to move the dots; the place is remembered.
    import { ChevronDownIcon, ChevronUpIcon, ArrowUpToLineIcon, ArrowDownToLineIcon, GripHorizontalIcon } from "@lucide/svelte";
    import { tick } from "svelte";
    import { chatNavigatorSettings as settings, saveChatNavigatorSettings } from "src/ts/gui/chatNavigator.svelte";

    let {
        totalMessages,
        requestLoad,
    }: {
        totalMessages: number
        /** Makes sure the message with this index is rendered (loads older pages if needed). */
        requestLoad: (index: number) => Promise<void> | void
    } = $props()

    const HOLD_MS = 600
    const CHAIN_MS = 450
    const SELECTOR = '.default-chat-screen .risu-chat[data-chat-index]'

    let root: HTMLDivElement = $state()
    let cursor: number | null = null
    let cursorTimer: ReturnType<typeof setTimeout> | undefined
    let queue: Promise<void> = Promise.resolve()

    const scroller = () => document.querySelector('.default-chat-screen') as HTMLElement | null
    const messageAt = (index: number) => document.querySelector(`.default-chat-screen .risu-chat[data-chat-index="${index}"]`) as HTMLElement | null

    /** The message crossing the top of the chat view, or the first one below it. */
    function currentIndex(): number | null {
        const sc = scroller()
        if (!sc) return null
        const top = sc.getBoundingClientRect().top + 1
        let best: number | null = null
        let bestScore = Infinity
        for (const el of document.querySelectorAll<HTMLElement>(SELECTOR)) {
            const rect = el.getBoundingClientRect()
            if (rect.bottom <= top || rect.height === 0) continue
            const score = rect.top <= top ? -1 : rect.top - top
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

    const actions = {
        previous: async () => { const base = cursor ?? currentIndex(); if (base !== null && base > first) await show(base - 1, 'start') },
        next: async () => { const base = cursor ?? currentIndex(); if (base !== null && base < last()) await show(base + 1, 'start') },
        top: async () => { const base = cursor ?? currentIndex(); if (base !== null) await show(base, 'start') },
        bottom: async () => { const base = cursor ?? currentIndex(); if (base !== null) await show(base, 'end') },
        first: async () => { await show(first, 'start') },
        // The very bottom of the chat (the newest message and the input bar), like Risu's own button.
        latest: async () => {
            await show(last(), 'end')
            scroller()?.scrollTo({ top: 0, behavior: 'instant' })
        },
    }
    type Action = keyof typeof actions

    function run(action: Action) {
        queue = queue.then(actions[action]).catch(e => console.error('[ChatNavigator]', e))
    }

    // ---- press handling: tap or hold ----
    let holdTimer: ReturnType<typeof setTimeout> | undefined
    let held = false
    function press(tapAction: Action, holdAction?: Action) {
        return {
            onpointerdown: (e: PointerEvent) => {
                e.preventDefault()
                held = false
                clearTimeout(holdTimer)
                if (holdAction) holdTimer = setTimeout(() => { held = true; navigator.vibrate?.(15); run(holdAction) }, HOLD_MS)
            },
            onpointerup: () => {
                clearTimeout(holdTimer)
                if (!held) run(tapAction)
            },
            onpointerleave: () => clearTimeout(holdTimer),
            onpointercancel: () => clearTimeout(holdTimer),
        }
    }

    // ---- moving the dots with the grip ----
    let dragging = $state(false)
    let dragOffset = { x: 0, y: 0 }
    function startDrag(e: PointerEvent) {
        e.preventDefault()
        const rect = root.getBoundingClientRect()
        dragOffset = { x: e.clientX - rect.left, y: e.clientY - rect.top }
        dragging = true
        ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    }
    function moveDrag(e: PointerEvent) {
        if (!dragging) return
        const w = root.offsetWidth, h = root.offsetHeight
        const left = Math.min(Math.max(0, e.clientX - dragOffset.x), window.innerWidth - w)
        const top = Math.min(Math.max(0, e.clientY - dragOffset.y), window.innerHeight - h)
        settings.position = { x: left / Math.max(1, window.innerWidth - w), y: top / Math.max(1, window.innerHeight - h) }
    }
    function endDrag() {
        if (!dragging) return
        dragging = false
        saveChatNavigatorSettings()
    }

    let place = $derived(settings.position
        ? `left: calc((100vw - var(--nav-w)) * ${settings.position.x}); top: calc((100dvh - var(--nav-h)) * ${settings.position.y});`
        : 'right: 12px; top: 50%; transform: translateY(-50%);')
</script>

{#if settings.visible}
    <div
        bind:this={root}
        class="minirisu-chat-nav"
        class:dragging
        style="{place} --dot: {settings.size}px; --nav-w: {settings.size + 8}px; --nav-h: {settings.size * 4 + 34}px; opacity: {dragging ? 1 : settings.opacity};"
        role="toolbar"
        aria-label="채팅 이동"
    >
        <button class="grip" aria-label="이동 버튼 옮기기"
            onpointerdown={startDrag} onpointermove={moveDrag} onpointerup={endDrag} onpointercancel={endDrag}>
            <GripHorizontalIcon size={14} />
        </button>
        <button aria-label="이전 메시지 (길게: 맨 처음)" {...press('previous', 'first')}><ChevronUpIcon size={settings.size * 0.5} /></button>
        <button aria-label="다음 메시지 (길게: 맨 끝)" {...press('next', 'latest')}><ChevronDownIcon size={settings.size * 0.5} /></button>
        <button aria-label="이 메시지 맨 위" {...press('top')}><ArrowUpToLineIcon size={settings.size * 0.45} /></button>
        <button aria-label="이 메시지 맨 아래" {...press('bottom')}><ArrowDownToLineIcon size={settings.size * 0.45} /></button>
    </div>
{/if}

<style>
    .minirisu-chat-nav {
        position: fixed; z-index: 40; display: flex; flex-direction: column; align-items: center;
        padding: 2px 4px 4px; border-radius: 999px; touch-action: none; user-select: none; -webkit-user-select: none;
        background: color-mix(in srgb, var(--risu-theme-darkbg) 70%, transparent);
        border: 1px solid var(--risu-theme-darkborderc);
        transition: opacity 0.2s;
    }
    .minirisu-chat-nav button {
        width: var(--dot); height: var(--dot); display: flex; align-items: center; justify-content: center;
        border-radius: 999px; color: var(--risu-theme-textcolor); -webkit-tap-highlight-color: transparent;
    }
    .minirisu-chat-nav button:active { background: var(--risu-theme-selected); }
    .minirisu-chat-nav .grip { height: 18px; color: var(--risu-theme-textcolor2); cursor: grab; }
    .minirisu-chat-nav.dragging .grip { cursor: grabbing; }
</style>
