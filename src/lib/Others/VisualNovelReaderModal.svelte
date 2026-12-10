<script lang="ts">
    import { onDestroy, tick, untrack } from "svelte";
    import {
        ChevronLeftIcon,
        XIcon,
    } from "@lucide/svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import {
        closeVnSession,
        getSavedVnStep,
        markMessageCompleted,
        readingModeState,
        saveVnStep,
        setVnTypewriterSpeed,
        type ActiveVnSession,
        type VnTypewriterSpeed,
    } from "src/ts/spark/sparkReadingMode.svelte";
    import { extractVnStepsFromRenderedHtml, type VnStep } from "src/ts/spark/sparkVnParser";
    import { getSparkWorldPack, type CutinKind } from "src/ts/spark/sparkWorldPacks";

    let { session }: { session: ActiveVnSession } = $props()

    let worldPack = $derived(getSparkWorldPack(session.skinId))

    /** Maps each of the 38 Spark WorldPacks to a distinct Visual Novel dialogue-box architecture! */
    type VnBoxStyle = 'glass' | 'slash' | 'specimen' | 'ornate' | 'game' | 'cyber'

    function resolveVnBoxStyle(kind: CutinKind): VnBoxStyle {
        switch (kind) {
            case 'slash':
            case 'trial':
            case 'windchime':
            case 'eclipse':
            case 'blade':
                return 'slash'
            case 'specimen':
            case 'shoji':
            case 'talisman':
            case 'crow':
            case 'ember':
            case 'window':
            case 'bento':
            case 'ledger':
                return 'specimen'
            case 'velvet':
            case 'candles':
            case 'marble':
            case 'salon':
            case 'curtain':
            case 'rose':
            case 'fan':
            case 'seal':
                return 'ornate'
            case 'signpost':
            case 'pokedex':
            case 'ferris':
            case 'compass':
                return 'game'
            case 'hologram':
            case 'radar':
            case 'redlight':
            case 'spider':
            case 'crack':
                return 'cyber'
            default:
                return 'glass'
        }
    }

    function hexToRgb(hex: string): { r: number; g: number; b: number } {
        const clean = hex.replace('#', '').trim()
        const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean
        const n = parseInt(full.slice(0, 6), 16)
        if (Number.isNaN(n)) return { r: 16, g: 20, b: 30 }
        return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
    }

    function isLightColor(hex: string): boolean {
        const { r, g, b } = hexToRgb(hex)
        return (r * 299 + g * 587 + b * 114) / 1000 > 152
    }

    function escapeCssUrl(url: string): string {
        return url.replace(/["\\\r\n]/g, '\\$&')
    }

    function advanceSurrogateSafe(text: string, cur: number, delta: number): number {
        let next = Math.min(text.length, cur + delta)
        if (next < text.length) {
            const code = text.charCodeAt(next - 1)
            if (code >= 0xd800 && code <= 0xdbff) {
                next += 1
            }
        }
        return next
    }

    let boxStyle = $derived(resolveVnBoxStyle(worldPack.cutinKind))
    let isLightTheme = $derived(isLightColor(worldPack.surface))
    let surfaceRgb = $derived(hexToRgb(worldPack.surface))
    let surfaceAltRgb = $derived(hexToRgb(worldPack.surfaceAlt))
    let accentRgb = $derived(hexToRgb(worldPack.accent))

    let parsed = $derived(
        extractVnStepsFromRenderedHtml(session.renderedHtml, {
            roomKey: session.roomKey,
            userName: session.userName,
            defaultCharName: session.charName,
        })
    )

    let steps = $derived(parsed.steps)
    let stepIdx = $state(0)
    let revealedMainChars = $state(0)
    let revealedSubChars = $state(0)
    let typingDone = $state(false)
    let autoPlay = $state(false)
    let showBacklog = $state(false)
    let lastSessionKey = ''

    let typeTimer: ReturnType<typeof setInterval> | null = null
    let autoTimer: ReturnType<typeof setTimeout> | null = null
    let backlogScrollEl = $state<HTMLDivElement | null>(null)

    function clearTimers() {
        if (typeTimer) {
            clearInterval(typeTimer)
            typeTimer = null
        }
        if (autoTimer) {
            clearTimeout(autoTimer)
            autoTimer = null
        }
    }

    function getCurrentRoomMessages() {
        const curChar = DBState.db?.characters?.[$selectedCharID]
        const curChat = curChar?.chats?.[curChar?.chatPage ?? 0]
        return curChat?.message
    }

    function scheduleAutoAdvanceIfNeeded(step: VnStep | undefined) {
        if (autoTimer) {
            clearTimeout(autoTimer)
            autoTimer = null
        }
        if (!autoPlay || !step) return
        const charLen = (step.mainText?.length ?? 0) + (step.subText?.length ?? 0)
        const waitMs = Math.min(4200, Math.max(1500, 1100 + charLen * 24))
        autoTimer = setTimeout(() => {
            if (autoPlay && typingDone && !showBacklog) {
                advanceOrFinish()
            }
        }, waitMs)
    }

    function startStepTyping(targetIdx: number) {
        clearTimers()
        const list = steps
        if (list.length === 0) {
            typingDone = true
            return
        }
        const clamped = Math.max(0, Math.min(list.length - 1, targetIdx))
        stepIdx = clamped
        saveVnStep(session.roomKey, session.msgKey, clamped, getCurrentRoomMessages())

        const step = list[clamped]
        const speed = readingModeState.settings.vnSpeed
        if (!step || step.kind === 'widget' || speed === 'instant') {
            revealedMainChars = step?.mainText.length ?? 0
            revealedSubChars = step?.subText?.length ?? 0
            typingDone = true
            scheduleAutoAdvanceIfNeeded(step)
            return
        }

        const mainLen = step.mainText.length
        const subLen = step.subText?.length ?? 0
        revealedMainChars = 0
        revealedSubChars = 0
        typingDone = false

        const intervalMs = speed === 'fast' ? 16 : 28
        const stepSize = mainLen + subLen > 140 ? 2 : 1

        typeTimer = setInterval(() => {
            if (revealedMainChars < mainLen) {
                revealedMainChars = advanceSurrogateSafe(step.mainText, revealedMainChars, stepSize)
            } else if (revealedSubChars < subLen && step.subText) {
                revealedSubChars = advanceSurrogateSafe(step.subText, revealedSubChars, stepSize + 1)
            } else {
                if (typeTimer) {
                    clearInterval(typeTimer)
                    typeTimer = null
                }
                typingDone = true
                scheduleAutoAdvanceIfNeeded(step)
            }
        }, intervalMs)
    }

    function finishCurrentTypingImmediately() {
        const step = steps[stepIdx]
        if (!step) return
        if (typeTimer) {
            clearInterval(typeTimer)
            typeTimer = null
        }
        revealedMainChars = step.mainText.length
        revealedSubChars = step.subText?.length ?? 0
        typingDone = true
        scheduleAutoAdvanceIfNeeded(step)
    }

    function completeAndClose() {
        clearTimers()
        markMessageCompleted(session.roomKey, session.msgKey, getCurrentRoomMessages())
        closeVnSession()
    }

    function pauseAndClose() {
        clearTimers()
        saveVnStep(session.roomKey, session.msgKey, stepIdx, getCurrentRoomMessages())
        closeVnSession(session.msgKey)
    }

    function advanceOrFinish() {
        if (!typingDone) {
            finishCurrentTypingImmediately()
            return
        }
        if (stepIdx + 1 < steps.length) {
            startStepTyping(stepIdx + 1)
        } else {
            completeAndClose()
        }
    }

    function goPrevStep(e?: Event) {
        e?.stopPropagation()
        if (stepIdx > 0) {
            startStepTyping(stepIdx - 1)
        }
    }

    function cycleSpeed(e: Event) {
        e.stopPropagation()
        const cur = readingModeState.settings.vnSpeed
        const next: VnTypewriterSpeed = cur === 'fast' ? 'normal' : cur === 'normal' ? 'instant' : 'fast'
        setVnTypewriterSpeed(next)
        if (next === 'instant' && !typingDone) {
            finishCurrentTypingImmediately()
        }
    }

    function toggleAutoPlay(e: Event) {
        e.stopPropagation()
        autoPlay = !autoPlay
        if (autoPlay && typingDone) {
            scheduleAutoAdvanceIfNeeded(steps[stepIdx])
        } else if (!autoPlay && autoTimer) {
            clearTimeout(autoTimer)
            autoTimer = null
        }
    }

    async function openBacklogOverlay(e: Event) {
        e.stopPropagation()
        showBacklog = true
        await tick()
        if (backlogScrollEl) {
            backlogScrollEl.scrollTop = backlogScrollEl.scrollHeight
        }
    }

    function handleKeydown(e: KeyboardEvent) {
        if (showBacklog) {
            if (e.key === 'Escape') {
                e.preventDefault()
                showBacklog = false
            }
            return
        }
        if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') {
            e.preventDefault()
            advanceOrFinish()
        } else if (e.key === 'ArrowLeft') {
            e.preventDefault()
            goPrevStep()
        } else if (e.key === 'Escape') {
            e.preventDefault()
            pauseAndClose()
        }
    }

    $effect(() => {
        const key = `${session.roomKey}::${session.msgKey}`
        const count = steps.length
        if (key !== lastSessionKey && count > 0) {
            lastSessionKey = key
            untrack(() => {
                const saved = getSavedVnStep(session.roomKey, session.msgKey)
                startStepTyping(Math.min(saved, count - 1))
            })
        }
    })

    onDestroy(() => {
        clearTimers()
    })

    let currentStep = $derived(steps[stepIdx])
    let activeSpeakerColor = $derived(currentStep?.speakerColor || worldPack.accent)
    let speakerTabInk = $derived(isLightColor(activeSpeakerColor) ? '#111622' : '#ffffff')
    let speedLabel = $derived(
        readingModeState.settings.vnSpeed === 'fast'
            ? 'FAST'
            : readingModeState.settings.vnSpeed === 'normal'
                ? '1×'
                : 'INST'
    )
    let progressPct = $derived(steps.length > 0 ? Math.round(((stepIdx + 1) / steps.length) * 100) : 100)
</script>

<svelte:window onkeydown={handleKeydown} />

<BackLayer onback={() => {
    if (showBacklog) showBacklog = false
    else pauseAndClose()
}} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
    class="vn-root vn-style-{boxStyle}"
    class:vn-light={isLightTheme}
    style="
        --vn-surface: {worldPack.surface};
        --vn-surface-alt: {worldPack.surfaceAlt};
        --vn-surface-rgb: {surfaceRgb.r}, {surfaceRgb.g}, {surfaceRgb.b};
        --vn-surface-alt-rgb: {surfaceAltRgb.r}, {surfaceAltRgb.g}, {surfaceAltRgb.b};
        --vn-accent-rgb: {accentRgb.r}, {accentRgb.g}, {accentRgb.b};
        --vn-border: {worldPack.border};
        --vn-accent: {worldPack.accent};
        --vn-accent-text: {worldPack.accentText};
        --vn-text: {worldPack.text};
        --vn-muted: {worldPack.muted};
        --vn-speaker: {activeSpeakerColor};
        --vn-speaker-ink: {speakerTabInk};
    "
    onclick={advanceOrFinish}
>
    <!-- Ambient blurred CG backdrop (main CG image stays 100% original color & ratio!) -->
    {#if currentStep?.imageUrl}
        <div
            class="vn-ambient-bg"
            style="background-image: url(&quot;{escapeCssUrl(currentStep.imageUrl)}&quot;);"
            aria-hidden="true"
        ></div>
    {:else}
        <div class="vn-theme-bg" aria-hidden="true"></div>
    {/if}

    <!-- Ultra-Clean Top Bar: only Back, Step Counter, Scene Ribbon, and Close -->
    <header class="vn-topbar" onclick={(e) => e.stopPropagation()}>
        <button
            type="button"
            class="vn-top-pill"
            disabled={stepIdx <= 0}
            onclick={goPrevStep}
            title="이전 줄"
            aria-label="이전 줄"
        >
            <ChevronLeftIcon size={15} />
            <span class="vn-step-num"><b>{steps.length > 0 ? stepIdx + 1 : 0}</b>/{steps.length}</span>
        </button>

        {#if currentStep?.sceneCaption}
            <div class="vn-top-scene" title={currentStep.sceneCaption}>
                <span class="vn-scene-mark" aria-hidden="true">✦</span>
                <span>{currentStep.sceneCaption}</span>
            </div>
        {:else}
            <div class="vn-top-spacer"></div>
        {/if}

        <button
            type="button"
            class="vn-top-close"
            onclick={(e) => { e.stopPropagation(); pauseAndClose() }}
            aria-label="읽던 위치 저장하고 닫기"
            title="읽던 위치 저장하고 닫기"
        >
            <XIcon size={17} />
        </button>
    </header>

    <!-- Hairline Progress Track -->
    <div class="vn-progress-track" aria-hidden="true">
        <div class="vn-progress-fill" style="width: {progressPct}%;"></div>
    </div>

    <!-- Center CG / Character Stage -->
    <main class="vn-stage">
        {#if currentStep?.kind === 'widget' && currentStep.widgetHtml}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="vn-widget-card" onclick={(e) => e.stopPropagation()}>
                {@html currentStep.widgetHtml}
            </div>
        {:else if currentStep?.imageUrl}
            <figure class="vn-cg-frame" class:vn-cg-fresh={currentStep.isNewIllustration}>
                <img
                    src={currentStep.imageUrl}
                    alt=""
                    class="vn-cg-img"
                    draggable="false"
                />
            </figure>
        {:else}
            <div class="vn-no-cg" aria-hidden="true">
                <span class="vn-no-cg-mark">✦</span>
                <span class="vn-no-cg-name">{session.charName}</span>
            </div>
        {/if}
    </main>

    <!-- Authentic Visual Novel Lower Dialogue Assembly: Floating Nameplate Tab + Integrated System Chips + Styled Dialogue Box -->
    <section class="vn-dock">
        {#if currentStep}
            <!-- Top Edge Rail sitting ON the dialogue box upper border (just like authentic VN / Otome UI!) -->
            <div class="vn-edge-rail">
                <div class="vn-name-slot">
                    {#if currentStep.speaker}
                        <div class="vn-name-tab">
                            <span class="vn-name-tab-text">{currentStep.speaker}</span>
                            {#if currentStep.kind === 'thought'}
                                <span class="vn-thought-pill">속마음</span>
                            {/if}
                        </div>
                    {:else if currentStep.kind === 'widget'}
                        <div class="vn-name-tab">
                            <span class="vn-name-tab-text">상태 · 기록</span>
                        </div>
                    {/if}
                </div>

                <!-- Right-aligned Game System Mini Chips (LOG / AUTO / SPEED / SKIP) -->
                <div class="vn-sys-chips" onclick={(e) => e.stopPropagation()}>
                    <button
                        type="button"
                        class="vn-sys-chip"
                        class:vn-sys-on={autoPlay}
                        onclick={toggleAutoPlay}
                    ><span>AUTO</span></button>
                    <button
                        type="button"
                        class="vn-sys-chip"
                        onclick={openBacklogOverlay}
                    ><span>LOG</span></button>
                    <button
                        type="button"
                        class="vn-sys-chip"
                        onclick={cycleSpeed}
                        title="출력 속도 전환"
                    ><span>{speedLabel}</span></button>
                    <button
                        type="button"
                        class="vn-sys-chip vn-sys-skip"
                        onclick={(e) => { e.stopPropagation(); completeAndClose() }}
                        title="끝까지 스킵 (다 읽음 처리)"
                    ><span>SKIP</span></button>
                </div>
            </div>

            <!-- Themed Dialogue Box Body -->
            <div
                class="vn-box"
                class:vn-box-narration={currentStep.kind === 'narration'}
                class:vn-box-thought={currentStep.kind === 'thought'}
            >
                <div class="vn-box-deco" aria-hidden="true"></div>

                <div class="vn-copy">
                    {#if currentStep.kind === 'widget'}
                        <p class="vn-narration-p vn-widget-hint">
                            위쪽 상태 · 기록 카드를 확인한 뒤 대사창을 탭하면 다음으로 넘어가요.
                        </p>
                    {:else if currentStep.kind === 'dialogue' || currentStep.kind === 'thought'}
                        <p class="vn-dialogue-main" class:vn-thought-p={currentStep.kind === 'thought'}>
                            {currentStep.mainText.slice(0, revealedMainChars)}
                        </p>
                        {#if currentStep.subText && revealedSubChars > 0}
                            <p class="vn-dialogue-sub">
                                {currentStep.subText.slice(0, revealedSubChars)}
                            </p>
                        {/if}
                    {:else}
                        <p class="vn-narration-p">
                            {currentStep.mainText.slice(0, revealedMainChars)}
                        </p>
                    {/if}
                </div>

                <div class="vn-box-caret" aria-hidden="true">
                    {#if !typingDone}
                        <span class="vn-caret-typing">…</span>
                    {:else if stepIdx + 1 < steps.length}
                        <span class="vn-caret-next">▼</span>
                    {:else}
                        <span class="vn-caret-done">✦ END</span>
                    {/if}
                </div>
            </div>
        {/if}
    </section>

    <!-- Backlog Overlay -->
    {#if showBacklog}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="vn-backlog-backdrop" onclick={(e) => { e.stopPropagation(); showBacklog = false }}>
            <div class="vn-backlog-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="vn-backlog-head">
                    <h4>백로그 · 탭하면 그 장면으로 이동</h4>
                    <button type="button" class="vn-top-close" onclick={() => { showBacklog = false }}>
                        <XIcon size={17} />
                    </button>
                </div>
                <div class="vn-backlog-list" bind:this={backlogScrollEl}>
                    {#each steps.slice(0, stepIdx + 1) as item, bIdx (bIdx)}
                        <button
                            type="button"
                            class="vn-backlog-item"
                            class:vn-backlog-current={bIdx === stepIdx}
                            onclick={() => {
                                showBacklog = false
                                startStepTyping(bIdx)
                            }}
                        >
                            <div class="vn-backlog-meta">
                                <span class="vn-backlog-num">#{bIdx + 1}</span>
                                {#if item.speaker}
                                    <span class="vn-backlog-who" style="color: {item.speakerColor || worldPack.accent};">
                                        {item.speaker}
                                    </span>
                                {:else if item.kind === 'widget'}
                                    <span class="vn-backlog-who">[상태 · 기록 카드]</span>
                                {/if}
                            </div>
                            <p class="vn-backlog-main">{item.mainText}</p>
                            {#if item.subText}
                                <p class="vn-backlog-sub">{item.subText}</p>
                            {/if}
                        </button>
                    {/each}
                </div>
            </div>
        </div>
    {/if}
</div>

<style>
    .vn-root {
        position: fixed;
        inset: 0;
        z-index: 9100;
        background: var(--vn-surface, #0c0f16);
        color: var(--vn-text, #f1f5f9);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        user-select: none;
        -webkit-tap-highlight-color: transparent;
    }
    .vn-ambient-bg {
        position: absolute;
        inset: -24px;
        background-size: cover;
        background-position: center;
        filter: blur(28px) brightness(0.32) saturate(0.95);
        opacity: 0.9;
        pointer-events: none;
        z-index: 0;
        transition: background-image 0.35s ease;
    }
    .vn-light .vn-ambient-bg {
        filter: blur(30px) brightness(0.75) saturate(0.85);
        opacity: 0.55;
    }
    .vn-theme-bg {
        position: absolute;
        inset: 0;
        background: radial-gradient(circle at 50% 25%, rgba(var(--vn-accent-rgb), 0.14), transparent 65%),
                    linear-gradient(180deg, var(--vn-surface), var(--vn-surface-alt));
        pointer-events: none;
        z-index: 0;
    }

    /* Clean Top Bar */
    .vn-topbar {
        position: relative;
        z-index: 2;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: calc(8px + env(safe-area-inset-top, 0px)) 10px 7px;
        background: rgba(var(--vn-surface-rgb), 0.72);
        backdrop-filter: blur(10px);
        flex-shrink: 0;
    }
    .vn-top-pill {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        height: 28px;
        padding: 0 9px 0 6px;
        border-radius: 999px;
        background: rgba(var(--vn-surface-alt-rgb), 0.78);
        border: 1px solid var(--vn-border);
        color: var(--vn-text);
        font-size: 11px;
        flex-shrink: 0;
    }
    .vn-top-pill:disabled {
        opacity: 0.45;
    }
    .vn-step-num {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        color: var(--vn-muted);
    }
    .vn-step-num b {
        color: var(--vn-text);
    }
    .vn-top-scene {
        flex: 1;
        min-width: 0;
        display: flex;
        align-items: center;
        gap: 5px;
        overflow-x: auto;
        scrollbar-width: none;
        font-size: 11.5px;
        color: var(--vn-text);
        opacity: 0.86;
        white-space: nowrap;
        padding: 0 4px;
    }
    .vn-top-scene::-webkit-scrollbar {
        display: none;
    }
    .vn-scene-mark {
        color: var(--vn-accent);
        font-size: 10px;
        flex-shrink: 0;
    }
    .vn-top-spacer {
        flex: 1;
    }
    .vn-top-close {
        width: 28px;
        height: 28px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: rgba(var(--vn-surface-alt-rgb), 0.78);
        border: 1px solid var(--vn-border);
        color: var(--vn-text);
        flex-shrink: 0;
    }

    .vn-progress-track {
        position: relative;
        z-index: 2;
        width: 100%;
        height: 2px;
        background: rgba(var(--vn-accent-rgb), 0.14);
        flex-shrink: 0;
    }
    .vn-progress-fill {
        height: 100%;
        background: var(--vn-accent);
        transition: width 0.22s ease;
    }

    /* Center CG Stage */
    .vn-stage {
        position: relative;
        z-index: 1;
        flex: 1;
        min-height: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 10px 12px 4px;
        overflow: hidden;
    }
    .vn-cg-frame {
        margin: 0;
        width: 100%;
        height: 100%;
        max-width: 780px;
        display: flex;
        align-items: center;
        justify-content: center;
    }
    .vn-cg-fresh {
        animation: vnCgFade 0.3s ease-out;
    }
    @keyframes vnCgFade {
        from { opacity: 0.35; transform: scale(0.985); }
        to { opacity: 1; transform: scale(1); }
    }
    .vn-cg-img {
        max-width: 100%;
        max-height: 100%;
        width: auto;
        height: auto;
        object-fit: contain;
        border-radius: 6px;
        box-shadow: 0 14px 40px rgba(0, 0, 0, 0.48);
        filter: none;
    }
    .vn-no-cg {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        opacity: 0.35;
    }
    .vn-no-cg-mark {
        font-size: 24px;
        color: var(--vn-accent);
    }
    .vn-no-cg-name {
        font-size: 13px;
        letter-spacing: 0.16em;
    }
    .vn-widget-card {
        width: 100%;
        max-width: 640px;
        max-height: 100%;
        overflow-y: auto;
        padding: 12px;
        border-radius: 8px;
        background: rgba(var(--vn-surface-rgb), 0.94);
        border: 1px solid var(--vn-border);
        user-select: text;
    }

    /* =====================================================================
       Authentic Visual Novel Lower Dialogue Assembly (Name Tab + Sys Chips + Box)
       ===================================================================== */
    .vn-dock {
        position: relative;
        z-index: 3;
        width: 100%;
        max-width: 780px;
        margin: 0 auto;
        padding: 4px 10px calc(12px + env(safe-area-inset-bottom, 0px));
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
    }

    .vn-edge-rail {
        display: flex;
        align-items: flex-end;
        justify-content: space-between;
        gap: 8px;
        padding: 0 10px;
        margin-bottom: -1px;
        position: relative;
        z-index: 2;
        min-height: 28px;
    }
    .vn-name-slot {
        display: flex;
        align-items: flex-end;
        min-width: 0;
    }

    /* Floating Speaker Nameplate Tab sitting directly on top of the dialogue box border */
    .vn-name-tab {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5px 16px 5px 14px;
        background: var(--vn-speaker);
        color: var(--vn-speaker-ink);
        font-size: 13.5px;
        font-weight: 800;
        letter-spacing: 0.03em;
        line-height: 1.2;
        border-radius: 8px 8px 0 0;
        box-shadow: 0 -2px 12px rgba(0, 0, 0, 0.25);
        max-width: 185px;
    }
    .vn-name-tab-text {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .vn-thought-pill {
        font-size: 9.5px;
        font-weight: 700;
        padding: 1px 5px;
        border-radius: 3px;
        background: rgba(0, 0, 0, 0.22);
        color: inherit;
        flex-shrink: 0;
    }

    /* Integrated Game System Mini Chips (AUTO · LOG · FAST · SKIP) on the right upper border */
    .vn-sys-chips {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding-bottom: 3px;
        flex-shrink: 0;
    }
    .vn-sys-chip {
        height: 21px;
        padding: 0 7px;
        border-radius: 999px;
        font-size: 9.5px;
        font-weight: 800;
        letter-spacing: 0.05em;
        background: rgba(var(--vn-surface-rgb), 0.88);
        border: 1px solid rgba(var(--vn-accent-rgb), 0.45);
        color: var(--vn-text);
        white-space: nowrap;
        transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
    }
    .vn-sys-on {
        background: var(--vn-accent);
        border-color: var(--vn-accent);
        color: var(--vn-accent-text);
    }
    .vn-sys-skip {
        border-color: var(--vn-speaker);
    }

    /* Base Dialogue Box */
    .vn-box {
        position: relative;
        min-height: 148px;
        max-height: 36dvh;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        padding: 15px 16px 10px;
        border-radius: 12px;
        background: linear-gradient(
            180deg,
            rgba(var(--vn-surface-rgb), 0.9),
            rgba(var(--vn-surface-alt-rgb), 0.95)
        );
        backdrop-filter: blur(16px);
        border: 1.5px solid rgba(var(--vn-accent-rgb), 0.45);
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.12);
        overflow: hidden;
    }
    .vn-box-narration {
        border-color: var(--vn-border);
    }
    .vn-box-deco {
        position: absolute;
        inset: 0;
        pointer-events: none;
        z-index: 0;
    }

    /* =====================================================================
       6 Theme-Specific Visual Novel Box Architectures (Driven by Spark WorldPack!)
       ===================================================================== */

    /* 1. GLASS (별 · 꽃 · 펜시브 · 달빛 · 별자리) — luminous translucent glass + soft diagonal sheen */
    .vn-style-glass .vn-box {
        border-radius: 14px;
        border: 1.5px solid rgba(var(--vn-accent-rgb), 0.52);
        box-shadow: 0 10px 32px rgba(0, 0, 0, 0.36), 0 0 18px rgba(var(--vn-accent-rgb), 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.22);
    }
    .vn-style-glass .vn-box-deco {
        background: linear-gradient(125deg, rgba(var(--vn-accent-rgb), 0.12) 0%, transparent 45%, rgba(var(--vn-accent-rgb), 0.08) 100%);
    }
    .vn-style-glass .vn-name-tab {
        border-radius: 10px 10px 0 0;
        box-shadow: 0 -2px 14px rgba(var(--vn-accent-rgb), 0.3);
    }

    /* 2. SLASH (페르소나 · 코마에다 · 고죠 일식 · 주술 옥절 · 블레이드) — angled dynamic VN nameplate + diagonal stripes */
    .vn-style-slash .vn-name-tab {
        border-radius: 3px 3px 0 0;
        transform: skewX(-14deg);
        margin-left: 4px;
        padding: 5px 18px;
    }
    .vn-style-slash .vn-name-tab > * {
        transform: skewX(14deg);
        display: inline-block;
    }
    .vn-style-slash .vn-box {
        border-radius: 4px 14px 4px 14px;
        border: 2px solid var(--vn-accent);
        box-shadow: 4px 4px 0 rgba(var(--vn-accent-rgb), 0.28), 0 12px 28px rgba(0, 0, 0, 0.45);
    }
    .vn-style-slash .vn-box-deco {
        background: repeating-linear-gradient(
            -45deg,
            rgba(var(--vn-accent-rgb), 0.055) 0 10px,
            transparent 10px 22px
        );
    }
    .vn-style-slash .vn-sys-chip {
        border-radius: 3px;
        transform: skewX(-12deg);
    }
    .vn-style-slash .vn-sys-chip > span {
        display: inline-block;
        transform: skewX(12deg);
    }

    /* 3. SPECIMEN (카즈키 수집함 · 젠인 · 사신흉 · 우치하 · 긴토키 · 이오리) — razor right-angled specimen frame */
    .vn-style-specimen .vn-name-tab {
        border-radius: 0;
        border: 1px solid var(--vn-accent);
        border-bottom: 0;
        padding: 5px 16px;
        letter-spacing: 0.08em;
    }
    .vn-style-specimen .vn-box {
        border-radius: 0;
        border: 1px solid rgba(var(--vn-accent-rgb), 0.55);
        outline: 1px solid rgba(var(--vn-accent-rgb), 0.2);
        outline-offset: -5px;
    }
    .vn-style-specimen .vn-sys-chip {
        border-radius: 0;
    }

    /* 4. ORNATE (조엘 벨벳 · 호그와트 대연회장 · 올림포스 · 살롱 · 로즈) — classic otome double-gilded frame */
    .vn-style-ornate .vn-name-tab {
        border-radius: 12px 12px 0 0;
        border: 1.5px solid var(--vn-accent);
        border-bottom: 0;
        padding: 5px 20px;
    }
    .vn-style-ornate .vn-box {
        border-radius: 10px;
        border: 1.5px solid var(--vn-accent);
        box-shadow: inset 0 0 0 3px rgba(var(--vn-surface-rgb), 0.8), inset 0 0 0 4px rgba(var(--vn-accent-rgb), 0.35), 0 12px 32px rgba(0, 0, 0, 0.45);
    }
    .vn-style-ornate .vn-box-deco {
        background: radial-gradient(ellipse at top, rgba(var(--vn-accent-rgb), 0.14), transparent 70%);
    }

    /* 5. GAME (포켓몬 모험의 길 · 포켓몬 도감 · N · 원신 테이바트) — crisp handheld RPG / visual novel dialog frame */
    .vn-style-game .vn-name-tab {
        border-radius: 10px 10px 0 0;
        border: 2px solid var(--vn-border);
        border-bottom: 0;
        padding: 5px 16px;
    }
    .vn-style-game .vn-box {
        border-radius: 14px;
        border: 2.5px solid var(--vn-accent);
        box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.28), 0 8px 24px rgba(0, 0, 0, 0.38);
    }
    .vn-style-game .vn-sys-chip {
        border-width: 1.5px;
    }

    /* 6. CYBER (홀로그램 · 레이더 · 레드라이트 · 거미줄) — chamfered HUD terminal frame */
    .vn-style-cyber .vn-name-tab {
        border-radius: 0;
        clip-path: polygon(0 0, calc(100% - 10px) 0, 100% 100%, 0 100%);
        padding: 5px 20px 5px 14px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .vn-style-cyber .vn-box {
        border-radius: 2px;
        border: 1.5px solid var(--vn-accent);
        box-shadow: 0 0 20px rgba(var(--vn-accent-rgb), 0.22), inset 0 0 18px rgba(var(--vn-accent-rgb), 0.08);
    }
    .vn-style-cyber .vn-sys-chip {
        border-radius: 2px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }

    /* Dialogue Copy Typography */
    .vn-copy {
        position: relative;
        z-index: 1;
        flex: 1;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 6px;
    }
    .vn-dialogue-main {
        margin: 0;
        font-size: 16px;
        line-height: 1.62;
        font-weight: 500;
        color: var(--vn-text);
        word-break: keep-all;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
    }
    .vn-thought-p {
        opacity: 0.86;
    }
    .vn-dialogue-sub {
        margin: 0;
        padding-top: 6px;
        border-top: 1px solid rgba(var(--vn-accent-rgb), 0.2);
        font-size: 13.5px;
        line-height: 1.54;
        color: var(--vn-muted);
        word-break: keep-all;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
    }
    .vn-narration-p {
        margin: 0;
        font-size: 15px;
        line-height: 1.68;
        color: var(--vn-text);
        word-break: keep-all;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
    }
    .vn-widget-hint {
        font-size: 13px;
        color: var(--vn-muted);
    }

    .vn-box-caret {
        position: relative;
        z-index: 1;
        display: flex;
        justify-content: flex-end;
        margin-top: 6px;
        font-size: 11px;
        font-weight: 800;
        color: var(--vn-speaker);
    }
    .vn-caret-next {
        display: inline-block;
        animation: vnCaretBob 0.9s ease-in-out infinite;
    }
    @keyframes vnCaretBob {
        0%, 100% { transform: translateY(0); opacity: 0.55; }
        50% { transform: translateY(2.5px); opacity: 1; }
    }
    .vn-caret-typing {
        opacity: 0.6;
    }
    .vn-caret-done {
        font-size: 10.5px;
        letter-spacing: 0.08em;
    }

    /* Backlog Overlay */
    .vn-backlog-backdrop {
        position: absolute;
        inset: 0;
        z-index: 10;
        background: rgba(4, 6, 10, 0.76);
        backdrop-filter: blur(6px);
        display: flex;
        align-items: flex-end;
        justify-content: center;
    }
    .vn-backlog-sheet {
        width: 100%;
        max-width: 680px;
        height: 78dvh;
        background: var(--vn-surface);
        color: var(--vn-text);
        border: 1px solid var(--vn-border);
        border-radius: 14px 14px 0 0;
        display: flex;
        flex-direction: column;
        overflow: hidden;
    }
    .vn-backlog-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 11px 14px;
        border-bottom: 1px solid var(--vn-border);
        background: var(--vn-surface-alt);
    }
    .vn-backlog-head h4 {
        margin: 0;
        font-size: 13.5px;
        font-weight: 700;
    }
    .vn-backlog-list {
        flex: 1;
        overflow-y: auto;
        padding: 10px 12px calc(14px + env(safe-area-inset-bottom, 0px));
        display: flex;
        flex-direction: column;
        gap: 8px;
    }
    .vn-backlog-item {
        text-align: left;
        padding: 9px 11px;
        border-radius: 8px;
        background: rgba(var(--vn-surface-alt-rgb), 0.75);
        border: 1px solid var(--vn-border);
        display: flex;
        flex-direction: column;
        gap: 4px;
    }
    .vn-backlog-current {
        border-color: var(--vn-accent);
        background: rgba(var(--vn-accent-rgb), 0.12);
    }
    .vn-backlog-meta {
        display: flex;
        align-items: center;
        gap: 7px;
        font-size: 11.5px;
    }
    .vn-backlog-num {
        font-family: ui-monospace, monospace;
        color: var(--vn-muted);
        font-size: 10.5px;
    }
    .vn-backlog-who {
        font-weight: 700;
    }
    .vn-backlog-main {
        margin: 0;
        font-size: 13.5px;
        line-height: 1.52;
        color: var(--vn-text);
        white-space: pre-wrap;
    }
    .vn-backlog-sub {
        margin: 0;
        font-size: 12px;
        line-height: 1.45;
        color: var(--vn-muted);
        white-space: pre-wrap;
    }
</style>
