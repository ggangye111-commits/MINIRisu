<script lang="ts">
    import { onDestroy, tick, untrack } from "svelte";
    import {
        ChevronLeftIcon,
        FastForwardIcon,
        GaugeIcon,
        ListIcon,
        PlayIcon,
        PauseIcon,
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
    import { getSparkWorldPack } from "src/ts/spark/sparkWorldPacks";

    let { session }: { session: ActiveVnSession } = $props()

    let worldPack = $derived(getSparkWorldPack(session.skinId))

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
        // Scale chars-per-tick slightly for long sentences so typing never feels sluggish
        const stepSize = mainLen + subLen > 140 ? 2 : 1

        typeTimer = setInterval(() => {
            if (revealedMainChars < mainLen) {
                revealedMainChars = Math.min(mainLen, revealedMainChars + stepSize)
            } else if (revealedSubChars < subLen) {
                revealedSubChars = Math.min(subLen, revealedSubChars + stepSize + 1)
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

    // Initialize or switch when session changes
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
    let speedLabel = $derived(
        readingModeState.settings.vnSpeed === 'fast'
            ? '빠름'
            : readingModeState.settings.vnSpeed === 'normal'
                ? '보통'
                : '즉시'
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
    class="vn-root"
    style="
        --vn-surface: {worldPack.surface};
        --vn-surface-alt: {worldPack.surfaceAlt};
        --vn-border: {worldPack.border};
        --vn-accent: {worldPack.accent};
        --vn-text: {worldPack.text};
        --vn-muted: {worldPack.muted};
    "
    onclick={advanceOrFinish}
>
    <!-- Subtle ambient blurred backdrop from the active CG / portrait (keeps main image 100% original color & aspect!) -->
    {#if currentStep?.imageUrl}
        <div
            class="vn-ambient-bg"
            style="background-image: url('{currentStep.imageUrl}');"
            aria-hidden="true"
        ></div>
    {/if}

    <!-- Top Slim HUD Bar (Controls only — never overflows on narrow phones!) -->
    <header class="vn-hud" onclick={(e) => e.stopPropagation()}>
        <div class="vn-hud-left">
            <button
                type="button"
                class="vn-hud-btn vn-hud-icon-only"
                disabled={stepIdx <= 0}
                onclick={goPrevStep}
                title="이전 줄"
                aria-label="이전 줄"
            >
                <ChevronLeftIcon size={15} />
            </button>
            <span class="vn-step-counter">
                <b>{steps.length > 0 ? stepIdx + 1 : 0}</b>/{steps.length}
            </span>
        </div>

        <div class="vn-hud-right">
            <button type="button" class="vn-hud-btn" onclick={openBacklogOverlay} title="지나간 대사록 (백로그)">
                <ListIcon size={12} />
                <span>로그</span>
            </button>
            <button
                type="button"
                class="vn-hud-btn"
                class:vn-hud-active={autoPlay}
                onclick={toggleAutoPlay}
                title="자동 넘김"
            >
                {#if autoPlay}
                    <PauseIcon size={11} />
                {:else}
                    <PlayIcon size={11} />
                {/if}
                <span>AUTO</span>
            </button>
            <button type="button" class="vn-hud-btn" onclick={cycleSpeed} title="타자기 출력 속도">
                <GaugeIcon size={11} />
                <span>{speedLabel}</span>
            </button>
            <button
                type="button"
                class="vn-hud-btn vn-hud-skip"
                onclick={(e) => { e.stopPropagation(); completeAndClose() }}
                title="이 응답 다 읽음 처리하고 원래 본문으로 돌아가기"
            >
                <FastForwardIcon size={11} />
                <span>스킵</span>
            </button>
            <button
                type="button"
                class="vn-hud-close"
                onclick={(e) => { e.stopPropagation(); pauseAndClose() }}
                aria-label="읽던 위치 저장하고 닫기"
                title="읽던 위치 저장하고 닫기"
            >
                <XIcon size={17} />
            </button>
        </div>
    </header>

    <!-- Thin Top Progress Line -->
    <div class="vn-progress-track" aria-hidden="true">
        <div class="vn-progress-fill" style="width: {progressPct}%;"></div>
    </div>

    <!-- Dedicated Slim Scene / Chapter Ribbon (scrollable if long, never crowds HUD buttons) -->
    {#if currentStep?.sceneCaption}
        <div class="vn-scene-ribbon" onclick={(e) => e.stopPropagation()}>
            <span class="vn-scene-ribbon-dot" aria-hidden="true">✦</span>
            <span class="vn-scene-ribbon-text">{currentStep.sceneCaption}</span>
        </div>
    {/if}

    <!-- Center Visual Stage (CG Illustration / Character Card / Rich Status Widget) -->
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

    <!-- Bottom Visual Novel Dialogue Box (Spark Theme & Speaker Color Synced) -->
    <section
        class="vn-textbox-wrap"
        style="--vn-speaker-color: {currentStep?.speakerColor || worldPack.accent};"
    >
        {#if currentStep}
            <div class="vn-textbox" class:vn-textbox-dialogue={currentStep.kind === 'dialogue' || currentStep.kind === 'thought'}>
                {#if currentStep.speaker}
                    <div class="vn-nameplate">
                        <span class="vn-name-gem"></span>
                        <span class="vn-name-text">{currentStep.speaker}</span>
                        {#if currentStep.kind === 'thought'}
                            <span class="vn-thought-tag">속마음</span>
                        {/if}
                    </div>
                {:else if currentStep.kind === 'widget'}
                    <div class="vn-nameplate">
                        <span class="vn-name-gem"></span>
                        <span class="vn-name-text">상태 · 기록 카드</span>
                    </div>
                {/if}

                <div class="vn-copy-area">
                    {#if currentStep.kind === 'widget'}
                        <p class="vn-narration-text vn-widget-hint">
                            위쪽 카드를 확인한 뒤 아래 대사창을 탭하면 다음으로 넘어가요.
                        </p>
                    {:else if currentStep.kind === 'dialogue' || currentStep.kind === 'thought'}
                        <p class="vn-dialogue-main" class:vn-thought-main={currentStep.kind === 'thought'}>
                            {currentStep.mainText.slice(0, revealedMainChars)}
                        </p>
                        {#if currentStep.subText && revealedSubChars > 0}
                            <p class="vn-dialogue-sub">
                                {currentStep.subText.slice(0, revealedSubChars)}
                            </p>
                        {/if}
                    {:else}
                        <p class="vn-narration-text">
                            {currentStep.mainText.slice(0, revealedMainChars)}
                        </p>
                    {/if}
                </div>

                <div class="vn-textbox-foot">
                    <span class="vn-tap-hint">
                        {#if !typingDone}
                            탭하여 문장 완성
                        {:else if stepIdx + 1 < steps.length}
                            탭하여 다음 ▾
                        {:else}
                            탭하여 읽기 완료 ✓
                        {/if}
                    </span>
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
                    <h4>백로그 (지나간 장면 · 탭하면 그 줄로 이동)</h4>
                    <button type="button" class="vn-hud-close" onclick={() => { showBacklog = false }}>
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
                                    <span class="vn-backlog-who">[상태 · 요약 카드]</span>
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
        background: #0a0c10;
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
        filter: blur(30px) brightness(0.28) saturate(0.9);
        opacity: 0.85;
        pointer-events: none;
        z-index: 0;
        transition: background-image 0.35s ease;
    }

    /* Top HUD */
    .vn-hud {
        position: relative;
        z-index: 2;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 4px;
        padding: calc(7px + env(safe-area-inset-top, 0px)) 8px 7px;
        background: rgba(10, 12, 17, 0.82);
        backdrop-filter: blur(10px);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        flex-shrink: 0;
        overflow-x: auto;
        scrollbar-width: none;
    }
    .vn-hud::-webkit-scrollbar {
        display: none;
    }
    .vn-hud-left,
    .vn-hud-right {
        display: flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
    }
    .vn-hud-btn {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        height: 27px;
        padding: 0 7px;
        border-radius: 6px;
        font-size: 10.5px;
        font-weight: 600;
        color: #cbd5e1;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.1);
        white-space: nowrap;
        flex-shrink: 0;
    }
    .vn-hud-icon-only {
        padding: 0 5px;
    }
    .vn-hud-btn:disabled {
        opacity: 0.32;
    }
    .vn-hud-active {
        color: #fef08a;
        border-color: rgba(250, 204, 21, 0.5);
        background: rgba(250, 204, 21, 0.14);
    }
    .vn-hud-skip {
        color: #bae6fd;
        border-color: rgba(125, 211, 252, 0.3);
        background: rgba(125, 211, 252, 0.1);
    }
    .vn-hud-close {
        width: 27px;
        height: 27px;
        border-radius: 6px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: #cbd5e1;
        flex-shrink: 0;
    }
    .vn-step-counter {
        font-size: 11px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        color: #94a3b8;
        padding: 0 2px;
        white-space: nowrap;
    }
    .vn-step-counter b {
        color: #f8fafc;
    }
    .vn-scene-ribbon {
        position: relative;
        z-index: 2;
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 5px 12px;
        background: rgba(12, 15, 22, 0.68);
        border-bottom: 1px solid rgba(255, 255, 255, 0.06);
        font-size: 11.5px;
        color: #cbd5e1;
        overflow-x: auto;
        scrollbar-width: none;
        flex-shrink: 0;
    }
    .vn-scene-ribbon::-webkit-scrollbar {
        display: none;
    }
    .vn-scene-ribbon-dot {
        color: var(--vn-accent, #7dd3fc);
        font-size: 10px;
        flex-shrink: 0;
    }
    .vn-scene-ribbon-text {
        white-space: nowrap;
    }

    .vn-progress-track {
        position: relative;
        z-index: 2;
        width: 100%;
        height: 2px;
        background: rgba(255, 255, 255, 0.06);
        flex-shrink: 0;
    }
    .vn-progress-fill {
        height: 100%;
        background: var(--vn-accent, #7dd3fc);
        transition: width 0.22s ease;
    }

    /* Center Visual Stage */
    .vn-stage {
        position: relative;
        z-index: 1;
        flex: 1;
        min-height: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 12px 14px 6px;
        overflow: hidden;
    }
    .vn-cg-frame {
        margin: 0;
        width: 100%;
        height: 100%;
        max-width: 760px;
        display: flex;
        align-items: center;
        justify-content: center;
    }
    .vn-cg-fresh {
        animation: vnCgFadeIn 0.32s ease-out;
    }
    @keyframes vnCgFadeIn {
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
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 14px 40px rgba(0, 0, 0, 0.55);
        /* Strictly preserve original colors & aspect ratio — zero grayscale or crop! */
        filter: none;
    }
    .vn-no-cg {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        opacity: 0.32;
    }
    .vn-no-cg-mark {
        font-size: 22px;
        color: var(--vn-accent, #7dd3fc);
    }
    .vn-no-cg-name {
        font-size: 13px;
        letter-spacing: 0.16em;
        text-transform: uppercase;
    }
    .vn-widget-card {
        width: 100%;
        max-width: 640px;
        max-height: 100%;
        overflow-y: auto;
        padding: 12px;
        border-radius: 10px;
        background: rgba(16, 19, 26, 0.92);
        border: 1px solid rgba(255, 255, 255, 0.14);
        user-select: text;
    }

    /* Bottom VN Dialogue Box */
    .vn-textbox-wrap {
        position: relative;
        z-index: 2;
        width: 100%;
        max-width: 760px;
        margin: 0 auto;
        padding: 6px 12px calc(12px + env(safe-area-inset-bottom, 0px));
        flex-shrink: 0;
    }
    .vn-textbox {
        position: relative;
        min-height: 162px;
        max-height: 38dvh;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        padding: 16px 16px 11px;
        border-radius: 10px;
        background: linear-gradient(180deg, rgba(15, 18, 25, 0.92), rgba(11, 13, 19, 0.96));
        backdrop-filter: blur(14px);
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-top: 2px solid var(--vn-speaker-color, #7dd3fc);
        box-shadow: 0 -8px 32px rgba(0, 0, 0, 0.5);
    }
    .vn-nameplate {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        margin-bottom: 8px;
    }
    .vn-name-gem {
        width: 7px;
        height: 7px;
        background: var(--vn-speaker-color, #7dd3fc);
        transform: rotate(45deg);
        flex-shrink: 0;
        box-shadow: 0 0 8px var(--vn-speaker-color, #7dd3fc);
    }
    .vn-name-text {
        font-size: 14px;
        font-weight: 800;
        letter-spacing: 0.03em;
        color: var(--vn-speaker-color, #e2e8f0);
    }
    .vn-thought-tag {
        font-size: 10px;
        padding: 1px 6px;
        border-radius: 4px;
        background: rgba(255, 255, 255, 0.07);
        color: #94a3b8;
    }
    .vn-copy-area {
        flex: 1;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 7px;
    }
    /* Jeongmin's rule: original language large & crisp, Korean translation smaller & refined underneath, zero italics */
    .vn-dialogue-main {
        margin: 0;
        font-size: 16px;
        line-height: 1.64;
        font-weight: 500;
        color: #f8fafc;
        word-break: keep-all;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
    }
    .vn-thought-main {
        color: #cbd5e1;
    }
    .vn-dialogue-sub {
        margin: 0;
        padding-top: 6px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        font-size: 13.5px;
        line-height: 1.56;
        color: #cbd5e1;
        word-break: keep-all;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
    }
    .vn-narration-text {
        margin: 0;
        font-size: 15px;
        line-height: 1.7;
        color: #e2e8f0;
        word-break: keep-all;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
    }
    .vn-widget-hint {
        font-size: 13px;
        color: #94a3b8;
    }
    .vn-textbox-foot {
        display: flex;
        justify-content: flex-end;
        margin-top: 8px;
    }
    .vn-tap-hint {
        font-size: 11px;
        font-weight: 600;
        color: var(--vn-speaker-color, #94a3b8);
        opacity: 0.85;
        animation: vnCursorBlink 1.3s ease-in-out infinite;
    }
    @keyframes vnCursorBlink {
        0%, 100% { opacity: 0.45; }
        50% { opacity: 1; }
    }

    /* Backlog Sheet */
    .vn-backlog-backdrop {
        position: absolute;
        inset: 0;
        z-index: 10;
        background: rgba(4, 6, 10, 0.78);
        backdrop-filter: blur(6px);
        display: flex;
        align-items: flex-end;
        justify-content: center;
    }
    .vn-backlog-sheet {
        width: 100%;
        max-width: 680px;
        height: 78dvh;
        background: #11141c;
        border: 1px solid rgba(255, 255, 255, 0.14);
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
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        background: #161a24;
    }
    .vn-backlog-head h4 {
        margin: 0;
        font-size: 13.5px;
        font-weight: 700;
        color: #f1f5f9;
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
        background: rgba(255, 255, 255, 0.03);
        border: 1px solid rgba(255, 255, 255, 0.08);
        display: flex;
        flex-direction: column;
        gap: 4px;
    }
    .vn-backlog-current {
        border-color: var(--vn-accent, #7dd3fc);
        background: rgba(125, 211, 252, 0.08);
    }
    .vn-backlog-meta {
        display: flex;
        align-items: center;
        gap: 7px;
        font-size: 11.5px;
    }
    .vn-backlog-num {
        font-family: ui-monospace, monospace;
        color: #64748b;
        font-size: 10.5px;
    }
    .vn-backlog-who {
        font-weight: 700;
    }
    .vn-backlog-main {
        margin: 0;
        font-size: 13.5px;
        line-height: 1.52;
        color: #e2e8f0;
        white-space: pre-wrap;
    }
    .vn-backlog-sub {
        margin: 0;
        font-size: 12px;
        line-height: 1.45;
        color: #94a3b8;
        white-space: pre-wrap;
    }
</style>
