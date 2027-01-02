<script lang="ts">
    import { onDestroy, tick, untrack } from "svelte";
    import {
        ChevronLeftIcon,
        EyeIcon,
        EyeOffIcon,
        RefreshCwIcon,
        SendIcon,
        SlidersHorizontalIcon,
        StepForwardIcon,
        Volume2Icon,
        VolumeXIcon,
        XIcon,
    } from "@lucide/svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import { getFileSrc } from "src/ts/globalApi.svelte";
    import { doingChat } from "src/ts/process/index.svelte";
    import type { character } from "src/ts/storage/database.svelte";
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
    import {
        computeStageStandingSlots,
        indexBotVnAssets,
        resolveBotBackgroundEntry,
        resolveBotBgmEntry,
        resolveBotCgEntry,
        resolveBotStandingEntry,
    } from "src/ts/vn/vnAssetResolver";
    import { vnAudioEngine } from "src/ts/vn/vnAudioEngine";
    import {
        generateAndCacheVnBackground,
        generateAndCacheVnStanding,
    } from "src/ts/vn/vnImageGenerator";
    import { normalizeVnKey } from "src/ts/vn/vnProtocol";
    import {
        continueFromVnModal,
        ensureVnCacheLoaded,
        findCachedBackground,
        findCachedStanding,
        hasVnChatSender,
        rerollFromVnModal,
        sendFromVnModal,
        vnEngineState,
    } from "src/ts/vn/vnStore.svelte";
    import type { VnFxKind, VnStandingActorState, VnTimeOfDay } from "src/ts/vn/vnTypes";
    import VnControlDrawer from "./VnControlDrawer.svelte";

    let { session }: { session: ActiveVnSession } = $props()

    let worldPack = $derived(getSparkWorldPack(session.skinId))

    /** Maps each of the 39 Spark WorldPacks to a distinct Visual Novel dialogue-box architecture! */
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

    let rawSelectedEntry = $derived(DBState.db?.characters?.[$selectedCharID])
    let activeChar = $derived<character | null>(
        rawSelectedEntry && rawSelectedEntry.type !== 'group' ? (rawSelectedEntry as character) : null,
    )
    let botId = $derived(session.chaId || rawSelectedEntry?.chaId || session.roomKey)
    let botAssetIndex = $derived(indexBotVnAssets(activeChar))

    let parsed = $derived(
        extractVnStepsFromRenderedHtml(session.renderedHtml, {
            roomKey: session.roomKey,
            userName: session.userName,
            defaultCharName: session.charName,
            rawData: session.rawData,
        }),
    )

    let steps = $derived(parsed.steps)
    let choices = $derived(parsed.choices)

    let stepIdx = $state(0)
    let revealedMainChars = $state(0)
    let revealedSubChars = $state(0)
    let typingDone = $state(false)
    let autoPlay = $state(false)
    let showBacklog = $state(false)
    let showControlDrawer = $state(false)
    let hideUi = $state(false)
    let forceHideCg = $state(false)
    let reachedPlayEnd = $state(false)
    let replyInput = $state('')
    let waitingForReply = $state(false)
    let lastSessionKey = ''

    // Multi-layer stage state (persists seamlessly across consecutive replies!)
    let activeBgUrl = $state('')
    let prevBgUrl = $state('')
    let activeBgLabel = $state('')
    let activeBgTime = $state<VnTimeOfDay>('unknown')
    let manualBgOverrideUrl = $state('')
    let resolvedStandingUrls = $state<Record<string, { url: string; source: VnStandingActorState['source'] }>>({})
    let resolvedDirectiveCgUrl = $state('')
    let activeFx = $state<VnFxKind>('none')
    let standingRefreshNonce = $state(0)

    let typeTimer: ReturnType<typeof setInterval> | null = null
    let autoTimer: ReturnType<typeof setTimeout> | null = null
    let fxTimer: ReturnType<typeof setTimeout> | null = null
    let bgFadeTimer: ReturnType<typeof setTimeout> | null = null
    let backlogScrollEl = $state<HTMLDivElement | null>(null)

    const assetSrcMemo = new Map<string, string>()
    async function resolveAssetSrcCached(assetPath: string): Promise<string> {
        if (!assetPath) return ''
        if (
            assetPath.startsWith('http://') ||
            assetPath.startsWith('https://') ||
            assetPath.startsWith('blob:') ||
            assetPath.startsWith('data:')
        ) {
            return assetPath
        }
        const hit = assetSrcMemo.get(assetPath)
        if (hit) return hit
        try {
            const src = await getFileSrc(assetPath)
            if (src) assetSrcMemo.set(assetPath, src)
            return src || ''
        } catch {
            return ''
        }
    }

    function applyCrossfadeBg(nextUrl: string, label: string) {
        if (!nextUrl || nextUrl === activeBgUrl) return
        prevBgUrl = activeBgUrl
        activeBgUrl = nextUrl
        activeBgLabel = label
        if (bgFadeTimer) clearTimeout(bgFadeTimer)
        bgFadeTimer = setTimeout(() => {
            prevBgUrl = ''
            bgFadeTimer = null
        }, 700)
    }

    function triggerScreenFx(kind: VnFxKind) {
        if (!vnEngineState.settings.fxEnabled || kind === 'none') return
        activeFx = 'none'
        if (fxTimer) clearTimeout(fxTimer)
        requestAnimationFrame(() => {
            activeFx = kind
            if (kind === 'heartbeat') vnAudioEngine.playSe('heartbeat')
            else if (kind === 'flash') vnAudioEngine.playSe('flash')
            fxTimer = setTimeout(() => {
                activeFx = 'none'
                fxTimer = null
            }, kind === 'fade' ? 950 : 650)
        })
    }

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
            if (autoPlay && typingDone && !showBacklog && !showControlDrawer && !reachedPlayEnd) {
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
        forceHideCg = false
        reachedPlayEnd = false
        saveVnStep(session.roomKey, session.msgKey, clamped, getCurrentRoomMessages())

        const step = list[clamped]
        if (step?.directive?.fx && step.directive.fx !== 'none') {
            triggerScreenFx(step.directive.fx)
        }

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

    function enterFullPlayPrompt() {
        clearTimers()
        markMessageCompleted(session.roomKey, session.msgKey, getCurrentRoomMessages())
        reachedPlayEnd = true
        autoPlay = false
    }

    function advanceOrFinish() {
        if (hideUi) {
            hideUi = false
            return
        }
        if (reachedPlayEnd) return
        if (!typingDone) {
            finishCurrentTypingImmediately()
            return
        }
        if (stepIdx + 1 < steps.length) {
            startStepTyping(stepIdx + 1)
        } else if (vnEngineState.settings.fullPlayMode && !session.isReplay && hasVnChatSender()) {
            enterFullPlayPrompt()
        } else {
            completeAndClose()
        }
    }

    function goPrevStep(e?: Event) {
        e?.stopPropagation()
        if (reachedPlayEnd) {
            reachedPlayEnd = false
            return
        }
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
        if (autoPlay && typingDone && !reachedPlayEnd) {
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

    async function submitVnReply(text: string) {
        const clean = text.trim()
        if ($doingChat || waitingForReply) return
        vnAudioEngine.playSe('choice')
        waitingForReply = true
        replyInput = ''
        try {
            const ok = await sendFromVnModal(clean)
            if (!ok) {
                waitingForReply = false
            }
        } catch {
            waitingForReply = false
        }
    }

    async function handleContinueInVn() {
        if ($doingChat || waitingForReply) return
        waitingForReply = true
        try {
            const ok = await continueFromVnModal()
            if (!ok) waitingForReply = false
        } catch {
            waitingForReply = false
        }
    }

    async function handleRerollInVn() {
        if ($doingChat || waitingForReply) return
        waitingForReply = true
        try {
            const ok = await rerollFromVnModal()
            if (!ok) waitingForReply = false
        } catch {
            waitingForReply = false
        }
    }

    function handleKeydown(e: KeyboardEvent) {
        if (showControlDrawer) {
            if (e.key === 'Escape') {
                e.preventDefault()
                showControlDrawer = false
            }
            return
        }
        if (showBacklog) {
            if (e.key === 'Escape') {
                e.preventDefault()
                showBacklog = false
            }
            return
        }
        const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase()
        if (tag === 'input' || tag === 'textarea') {
            if (e.key === 'Escape') {
                ;(e.target as HTMLElement).blur()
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
            if (hideUi) hideUi = false
            else pauseAndClose()
        }
    }

    $effect(() => {
        void ensureVnCacheLoaded()
    })

    $effect(() => {
        const key = `${session.roomKey}::${session.msgKey}`
        const count = steps.length
        if (key !== lastSessionKey && count > 0) {
            lastSessionKey = key
            untrack(() => {
                waitingForReply = false
                reachedPlayEnd = false
                const saved = getSavedVnStep(session.roomKey, session.msgKey)
                startStepTyping(Math.min(saved, count - 1))
            })
        }
    })

    $effect(() => {
        if (!$doingChat && waitingForReply) {
            const t = setTimeout(() => {
                if (!$doingChat) waitingForReply = false
            }, 1200)
            return () => clearTimeout(t)
        }
    })

    let currentStep = $derived(steps[stepIdx])
    let currentLocation = $derived(currentStep?.sceneLocation || parsed.initialScene?.location || '')
    let currentTimeOfDay = $derived<VnTimeOfDay>(
        currentStep?.sceneTimeOfDay || parsed.initialScene?.timeOfDay || 'unknown',
    )
    let currentSceneCacheKey = $derived(currentStep?.sceneCacheKey || parsed.initialScene?.cacheKey || '')

    let stageActorsBase = $derived(
        computeStageStandingSlots(steps, stepIdx, {
            defaultCharName: session.charName,
            userName: session.userName,
        }),
    )

    let stageActors = $derived<VnStandingActorState[]>(
        stageActorsBase.map((a) => {
            const k = `${normalizeVnKey(a.name)}::${a.emotion}::${a.outfit ?? ''}`
            const resolved = resolvedStandingUrls[k]
            return {
                ...a,
                imageUrl: resolved?.url,
                source: resolved?.source ?? 'none',
            }
        }),
    )

    let activeEventCgUrl = $derived.by(() => {
        if (resolvedDirectiveCgUrl) return resolvedDirectiveCgUrl
        if (currentStep?.isEventCg && currentStep.imageUrl) return currentStep.imageUrl
        return ''
    })
    let showingEventCg = $derived(Boolean(activeEventCgUrl) && !forceHideCg && currentStep?.kind !== 'widget')

    // 1. Resolve explicit `cg=` directives
    $effect(() => {
        const cgId = currentStep?.directive?.cg
        const clearCg = currentStep?.directive?.clearCg
        if (clearCg) {
            resolvedDirectiveCgUrl = ''
            return
        }
        if (!cgId) return
        let cancelled = false
        void (async () => {
            const hit = resolveBotCgEntry(botAssetIndex, cgId)
            if (hit) {
                const url = await resolveAssetSrcCached(hit.assetPath)
                if (!cancelled && url) resolvedDirectiveCgUrl = url
            }
        })()
        return () => {
            cancelled = true
        }
    })

    // 2. Resolve Layer 0 Background
    $effect(() => {
        vnEngineState.revision
        const loc = currentLocation
        const tod = currentTimeOfDay
        const cacheKey = currentSceneCacheKey
        const curBotId = botId
        const idx = botAssetIndex

        if (manualBgOverrideUrl) return
        let cancelled = false

        void (async () => {
            await ensureVnCacheLoaded()
            if (cancelled) return

            const pinnedKey = vnEngineState.cache.pinnedBgByBot[curBotId]
            if (pinnedKey) {
                const pinned = findCachedBackground(pinnedKey, curBotId)
                if (pinned) {
                    const url = await resolveAssetSrcCached(pinned.assetId)
                    if (!cancelled && url) {
                        activeBgTime = pinned.timeOfDay
                        applyCrossfadeBg(url, pinned.label)
                        return
                    }
                }
            }

            if (!loc) return
            activeBgTime = tod

            const botBg = resolveBotBackgroundEntry(idx, loc, tod)
            if (botBg) {
                const url = await resolveAssetSrcCached(botBg.assetPath)
                if (!cancelled && url) {
                    applyCrossfadeBg(url, loc)
                    return
                }
            }

            const cached = findCachedBackground(cacheKey, curBotId)
            if (cached) {
                const url = await resolveAssetSrcCached(cached.assetId)
                if (!cancelled && url) {
                    applyCrossfadeBg(url, cached.label)
                    return
                }
            }

            if (vnEngineState.settings.autoGenerateBg) {
                try {
                    const gen = await generateAndCacheVnBackground({
                        botId: curBotId,
                        location: loc,
                        timeOfDay: tod,
                        cacheKey,
                    })
                    const url = await resolveAssetSrcCached(gen.assetId)
                    if (!cancelled && url) {
                        applyCrossfadeBg(url, gen.label)
                    }
                } catch {}
            }
        })()

        return () => {
            cancelled = true
        }
    })

    // 3. Resolve Layer 1 Standings
    $effect(() => {
        vnEngineState.revision
        standingRefreshNonce
        const actors = stageActorsBase
        const idx = botAssetIndex
        const curBotId = botId
        const charObj = activeChar
        const fallbackPortrait = currentStep?.portraitFallbackUrl || parsed.portraitFallbackUrl || ''

        if (actors.length === 0) return
        let cancelled = false

        void (async () => {
            await ensureVnCacheLoaded()
            if (cancelled) return

            for (const actor of actors) {
                const nameKey = normalizeVnKey(actor.name)
                const lookupKey = `${nameKey}::${actor.emotion}::${actor.outfit ?? ''}`

                const botHit = resolveBotStandingEntry(idx, actor.name, actor.emotion, actor.outfit, session.charName)
                if (botHit) {
                    const url = await resolveAssetSrcCached(botHit.assetPath)
                    if (!cancelled && url) {
                        resolvedStandingUrls = {
                            ...resolvedStandingUrls,
                            [lookupKey]: { url, source: 'bot-asset' },
                        }
                        continue
                    }
                }

                const cached = findCachedStanding(curBotId, nameKey, actor.emotion)
                if (cached) {
                    const url = await resolveAssetSrcCached(cached.assetId)
                    if (!cancelled && url) {
                        resolvedStandingUrls = {
                            ...resolvedStandingUrls,
                            [lookupKey]: { url, source: 'cache' },
                        }
                        continue
                    }
                }

                if (fallbackPortrait && nameKey === normalizeVnKey(session.charName)) {
                    resolvedStandingUrls = {
                        ...resolvedStandingUrls,
                        [lookupKey]: { url: fallbackPortrait, source: 'portrait-fallback' },
                    }
                }

                if (vnEngineState.settings.autoGenerateStanding && !cancelled) {
                    try {
                        const gen = await generateAndCacheVnStanding({
                            botId: curBotId,
                            char: charObj,
                            charName: actor.name,
                            emotion: actor.emotion,
                            outfit: actor.outfit,
                        })
                        const url = await resolveAssetSrcCached(gen.assetId)
                        if (!cancelled && url) {
                            resolvedStandingUrls = {
                                ...resolvedStandingUrls,
                                [lookupKey]: { url, source: 'generated' },
                            }
                        }
                    } catch {}
                }
            }
        })()

        return () => {
            cancelled = true
        }
    })

    // 4. Resolve BGM soundtrack
    $effect(() => {
        vnEngineState.revision
        const step = currentStep
        const idx = botAssetIndex
        if (!step || !vnEngineState.settings.bgmEnabled) return

        if (step.directive?.stopBgm) {
            vnAudioEngine.stop(true)
            return
        }

        const explicitBgm = step.directive?.bgm || ''
        const mood = step.inferredBgmMood || 'daily'
        let cancelled = false

        void (async () => {
            await ensureVnCacheLoaded()
            if (cancelled) return

            const botTrack = resolveBotBgmEntry(idx, explicitBgm, explicitBgm ? undefined : mood)
            if (botTrack) {
                const url = await resolveAssetSrcCached(botTrack.assetPath)
                if (!cancelled && url) {
                    await vnAudioEngine.playTrack(`bot:${botTrack.trackKey}`, botTrack.trackKey, url)
                    return
                }
            }

            const lib = vnEngineState.cache.bgmLibrary
            if (lib.length > 0) {
                const libTrack =
                    (explicitBgm &&
                        lib.find(
                            (t) =>
                                normalizeVnKey(t.name).includes(normalizeVnKey(explicitBgm)) ||
                                t.mood === normalizeVnKey(explicitBgm),
                        )) ||
                    lib.find((t) => t.mood === mood) ||
                    lib.find((t) => t.mood === 'daily')
                if (libTrack) {
                    const url = await resolveAssetSrcCached(libTrack.assetId)
                    if (!cancelled && url) {
                        await vnAudioEngine.playTrack(`lib:${libTrack.id}`, libTrack.name, url)
                    }
                }
            }
        })()

        return () => {
            cancelled = true
        }
    })

    onDestroy(() => {
        clearTimers()
        if (fxTimer) clearTimeout(fxTimer)
        if (bgFadeTimer) clearTimeout(bgFadeTimer)
        vnAudioEngine.stop(true)
    })

    let activeSpeakerColor = $derived(currentStep?.speakerColor || worldPack.accent)
    let speakerRgb = $derived(hexToRgb(activeSpeakerColor))
    let speakerTabInk = $derived(isLightColor(activeSpeakerColor) ? '#111622' : '#ffffff')
    let speedLabel = $derived(
        readingModeState.settings.vnSpeed === 'fast'
            ? 'FAST'
            : readingModeState.settings.vnSpeed === 'normal'
                ? '1×'
                : 'INST',
    )
    let progressPct = $derived(steps.length > 0 ? Math.round(((stepIdx + 1) / steps.length) * 100) : 100)
    let hasVisibleStanding = $derived(stageActors.some((a) => Boolean(a.imageUrl)))
    let isLastStepDone = $derived(stepIdx + 1 >= steps.length && typingDone)
    let showFullPlayPanel = $derived(
        (reachedPlayEnd ||
            (isLastStepDone &&
                vnEngineState.settings.fullPlayMode &&
                !session.isReplay &&
                hasVnChatSender() &&
                choices.length > 0)) &&
            !hideUi,
    )
</script>

<svelte:window onkeydown={handleKeydown} />

<BackLayer onback={() => {
    if (showControlDrawer) showControlDrawer = false
    else if (showBacklog) showBacklog = false
    else if (hideUi) hideUi = false
    else pauseAndClose()
}} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
    class="vn-root vn-style-{boxStyle}"
    class:vn-light={isLightTheme}
    class:vn-fx-shake={activeFx === 'shake'}
    class:vn-ui-hidden={hideUi}
    style="
        --vn-surface: {worldPack.surface};
        --vn-surface-alt: {worldPack.surfaceAlt};
        --vn-surface-rgb: {surfaceRgb.r}, {surfaceRgb.g}, {surfaceRgb.b};
        --vn-surface-alt-rgb: {surfaceAltRgb.r}, {surfaceAltRgb.g}, {surfaceAltRgb.b};
        --vn-accent-rgb: {accentRgb.r}, {accentRgb.g}, {accentRgb.b};
        --vn-speaker-rgb: {speakerRgb.r}, {speakerRgb.g}, {speakerRgb.b};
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
    <!-- ================================================================
         LAYER 0: Full-Bleed Crossfading Background + Time-of-Day Vignette
         ================================================================ -->
    <div class="vn-bg-layer" aria-hidden="true">
        {#if activeBgUrl}
            {#if prevBgUrl}
                <div
                    class="vn-bg-slide vn-bg-prev"
                    style="background-image: url(&quot;{escapeCssUrl(prevBgUrl)}&quot;);"
                ></div>
            {/if}
            <div
                class="vn-bg-slide vn-bg-curr"
                class:vn-bg-kenburns={vnEngineState.settings.bgKenBurns}
                style="background-image: url(&quot;{escapeCssUrl(activeBgUrl)}&quot;);"
            ></div>
            <div class="vn-bg-grade vn-tod-{activeBgTime}"></div>
        {:else if activeEventCgUrl || currentStep?.imageUrl}
            <div
                class="vn-ambient-bg"
                style="background-image: url(&quot;{escapeCssUrl(activeEventCgUrl || currentStep?.imageUrl || '')}&quot;);"
            ></div>
        {:else}
            <div class="vn-theme-bg"></div>
        {/if}
        <div class="vn-cinematic-vignette"></div>
    </div>

    <!-- ================================================================
         LAYER 1 & 2: Full-Bleed Standing Stage (behind dialogue box like real Otome VNs!)
                      OR Fullscreen Event CG (clears standings cleanly!)
         ================================================================ -->
    <main class="vn-stage" class:vn-stage-cg-mode={showingEventCg}>
        {#if currentStep?.kind === 'widget' && currentStep.widgetHtml}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="vn-widget-card" onclick={(e) => e.stopPropagation()}>
                {@html currentStep.widgetHtml}
            </div>
        {:else if showingEventCg}
            <figure class="vn-cg-frame" class:vn-cg-fresh={currentStep?.isNewIllustration} class:vn-cg-clean={hideUi}>
                <img
                    src={activeEventCgUrl}
                    alt=""
                    class="vn-cg-img"
                    draggable="false"
                />
            </figure>
        {:else if hasVisibleStanding}
            <div class="vn-standing-stage vn-standing-count-{stageActors.length}">
                {#each stageActors as actor (actor.name)}
                    {#if actor.imageUrl}
                        <div
                            class="vn-actor vn-slot-{actor.slot} vn-motion-{actor.motion}"
                            class:vn-actor-speaking={actor.isSpeaking}
                            class:vn-actor-dim={!actor.isSpeaking}
                            class:vn-actor-portrait={actor.source === 'portrait-fallback'}
                        >
                            <img
                                src={actor.imageUrl}
                                alt={actor.name}
                                class="vn-actor-img"
                                draggable="false"
                            />
                        </div>
                    {/if}
                {/each}
            </div>
        {:else if currentStep?.imageUrl}
            <figure class="vn-cg-frame" class:vn-cg-clean={hideUi}>
                <img
                    src={currentStep.imageUrl}
                    alt=""
                    class="vn-cg-img"
                    draggable="false"
                />
            </figure>
        {:else if !activeBgUrl}
            <div class="vn-no-cg" aria-hidden="true">
                <span class="vn-no-cg-mark">✦</span>
                <span class="vn-no-cg-name">{session.charName}</span>
            </div>
        {/if}

        <!-- Floating Otome-Style Choice Cards -->
        {#if showFullPlayPanel && choices.length > 0 && !waitingForReply && !$doingChat}
            <div class="vn-choices-overlay" onclick={(e) => e.stopPropagation()}>
                <div class="vn-choices-header">✦ CHOICE ✦</div>
                {#each choices as ch (ch.index)}
                    <button
                        type="button"
                        class="vn-choice-btn"
                        onclick={() => submitVnReply(ch.text)}
                    >
                        <span class="vn-choice-gem" aria-hidden="true">◆</span>
                        <span class="vn-choice-text">{ch.text}</span>
                        <span class="vn-choice-idx">{ch.label}</span>
                    </button>
                {/each}
            </div>
        {/if}
    </main>

    <!-- ================================================================
         Floating Minimal Glass Top HUD (Zero heavy black bar!)
         ================================================================ -->
    {#if !hideUi}
        <header class="vn-topbar" onclick={(e) => e.stopPropagation()}>
            <button
                type="button"
                class="vn-hud-pill"
                disabled={stepIdx <= 0 && !reachedPlayEnd}
                onclick={goPrevStep}
                title="이전 장면"
                aria-label="이전 장면"
            >
                <ChevronLeftIcon size={14} />
                <span class="vn-step-num"><b>{steps.length > 0 ? stepIdx + 1 : 0}</b>/{steps.length}</span>
            </button>

            {#if currentStep?.sceneCaption || activeBgLabel}
                <div class="vn-scene-pill" title={currentStep?.sceneCaption || activeBgLabel}>
                    <span class="vn-scene-mark" aria-hidden="true">✦</span>
                    <span class="vn-scene-text">{currentStep?.sceneCaption || activeBgLabel}</span>
                </div>
            {:else}
                <div class="vn-top-spacer"></div>
            {/if}

            <div class="vn-top-actions">
                {#if vnEngineState.runtime.bgGeneratingLabel || vnEngineState.runtime.standingGeneratingName}
                    <span class="vn-gen-badge" title="NAI 실시간 에셋 생성 중">
                        <RefreshCwIcon size={11} class="vn-spin" />
                        <span>{vnEngineState.runtime.bgGeneratingLabel ? '배경' : '스탠딩'}</span>
                    </span>
                {/if}

                {#if activeEventCgUrl}
                    <button
                        type="button"
                        class="vn-hud-chip"
                        class:active={!forceHideCg}
                        onclick={() => (forceHideCg = !forceHideCg)}
                        title={forceHideCg ? '이벤트 CG로 보기' : '배경+스탠딩 무대로 보기'}
                    >
                        <span>{forceHideCg ? 'CG' : '무대'}</span>
                    </button>
                {/if}

                {#if vnEngineState.runtime.activeBgmTitle}
                    <button
                        type="button"
                        class="vn-hud-circle"
                        onclick={() => vnAudioEngine.setMuted(!vnEngineState.runtime.activeBgmMuted)}
                        title={`BGM: ${vnEngineState.runtime.activeBgmTitle}`}
                        aria-label="BGM 음소거 전환"
                    >
                        {#if vnEngineState.runtime.activeBgmMuted}
                            <VolumeXIcon size={14} />
                        {:else}
                            <Volume2Icon size={14} />
                        {/if}
                    </button>
                {/if}

                <button
                    type="button"
                    class="vn-hud-circle"
                    onclick={() => (hideUi = true)}
                    title="대사창 숨기고 일러스트 감상"
                    aria-label="UI 숨기기"
                >
                    <EyeOffIcon size={14} />
                </button>

                <button
                    type="button"
                    class="vn-hud-circle"
                    onclick={() => (showControlDrawer = true)}
                    title="배경 · 스탠딩 · 브금 · 설정"
                    aria-label="미연시 무대 설정"
                >
                    <SlidersHorizontalIcon size={14} />
                </button>

                <button
                    type="button"
                    class="vn-hud-circle"
                    onclick={pauseAndClose}
                    aria-label="위치 저장 후 나가기"
                    title="위치 저장 후 나가기"
                >
                    <XIcon size={15} />
                </button>
            </div>
        </header>
    {:else}
        <button
            type="button"
            class="vn-restore-ui-pill"
            onclick={(e) => {
                e.stopPropagation()
                hideUi = false
            }}
            aria-label="UI 다시 보이기"
        >
            <EyeIcon size={14} />
            <span>UI 보이기</span>
        </button>
    {/if}

    <!-- Screen FX Overlay -->
    {#if activeFx === 'flash'}
        <div class="vn-fx-flash" aria-hidden="true"></div>
    {:else if activeFx === 'fade'}
        <div class="vn-fx-fade" aria-hidden="true"></div>
    {:else if activeFx === 'heartbeat'}
        <div class="vn-fx-heartbeat" aria-hidden="true"></div>
    {/if}

    <!-- ================================================================
         LAYER 3: Floating Lower Dialogue Dock + Hairline Progress + Input Bar
         ================================================================ -->
    {#if !hideUi}
        <section class="vn-dock">
            {#if waitingForReply || $doingChat}
                <div class="vn-box vn-box-waiting" onclick={(e) => e.stopPropagation()}>
                    <div class="vn-waiting-inner">
                        <span class="vn-waiting-dot"></span>
                        <span class="vn-waiting-dot"></span>
                        <span class="vn-waiting-dot"></span>
                        <span class="vn-waiting-label">{session.charName}의 다음 장면을 그리는 중…</span>
                    </div>
                </div>
            {:else if currentStep}
                <div class="vn-edge-rail">
                    <div class="vn-name-slot">
                        {#if currentStep.speaker}
                            <div class="vn-name-tab">
                                <span class="vn-name-gem" aria-hidden="true">✦</span>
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
                            onclick={(e) => {
                                e.stopPropagation()
                                if (vnEngineState.settings.fullPlayMode && !session.isReplay && hasVnChatSender()) {
                                    startStepTyping(steps.length - 1)
                                    finishCurrentTypingImmediately()
                                    enterFullPlayPrompt()
                                } else {
                                    completeAndClose()
                                }
                            }}
                            title="끝으로 건너뛰기"
                        ><span>SKIP</span></button>
                    </div>
                </div>

                <div
                    class="vn-box"
                    class:vn-box-narration={currentStep.kind === 'narration'}
                    class:vn-box-thought={currentStep.kind === 'thought'}
                >
                    <div class="vn-box-progress" style="width: {progressPct}%;" aria-hidden="true"></div>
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
                            <span class="vn-caret-typing">•••</span>
                        {:else if stepIdx + 1 < steps.length}
                            <span class="vn-caret-next">▼</span>
                        {:else if reachedPlayEnd}
                            <span class="vn-caret-done">✦ YOUR TURN</span>
                        {:else}
                            <span class="vn-caret-done">✦ END</span>
                        {/if}
                    </div>
                </div>

                {#if showFullPlayPanel}
                    <!-- svelte-ignore a11y_click_events_have_key_events -->
                    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                    <form
                        class="vn-input-bar"
                        onclick={(e) => e.stopPropagation()}
                        onsubmit={(e) => {
                            e.preventDefault()
                            void submitVnReply(replyInput)
                        }}
                    >
                        <button
                            type="button"
                            class="vn-input-aux"
                            title="다시 생성 (리롤)"
                            onclick={handleRerollInVn}
                        >
                            <RefreshCwIcon size={14} />
                        </button>
                        <button
                            type="button"
                            class="vn-input-aux"
                            title="이어 쓰기"
                            onclick={handleContinueInVn}
                        >
                            <StepForwardIcon size={14} />
                        </button>
                        <input
                            type="text"
                            class="vn-input-field"
                            bind:value={replyInput}
                            placeholder={choices.length > 0 ? '선택지를 탭하거나 직접 행동/대사 입력…' : `${session.charName}에게 이어서 말하기…`}
                        />
                        <button
                            type="submit"
                            class="vn-input-send"
                            title="전송"
                            aria-label="전송"
                        >
                            <SendIcon size={15} />
                        </button>
                    </form>
                {/if}
            {/if}
        </section>
    {/if}

    <!-- Backlog Overlay -->
    {#if showBacklog}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="vn-backlog-backdrop" onclick={(e) => { e.stopPropagation(); showBacklog = false }}>
            <div class="vn-backlog-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="vn-backlog-head">
                    <h4>✦ BACKLOG · 탭하면 그 장면으로 이동</h4>
                    <button type="button" class="vn-hud-circle" onclick={() => { showBacklog = false }}>
                        <XIcon size={16} />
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

    <!-- Stage Control Drawer -->
    {#if showControlDrawer}
        <VnControlDrawer
            {botId}
            char={activeChar}
            botIndex={botAssetIndex}
            activeActors={stageActors}
            {currentLocation}
            {currentTimeOfDay}
            onSelectBgUrl={(url, label) => {
                manualBgOverrideUrl = url
                applyCrossfadeBg(url, label)
            }}
            onStandingUpdated={() => {
                standingRefreshNonce += 1
            }}
            onSelectBgmTrack={async (trackKey, title, assetPath) => {
                const url = await resolveAssetSrcCached(assetPath)
                if (url) {
                    await vnAudioEngine.playTrack(trackKey, title, url)
                }
            }}
            onClose={() => (showControlDrawer = false)}
        />
    {/if}
</div>

<style>
    .vn-root {
        position: fixed;
        inset: 0;
        z-index: 9100;
        background: var(--vn-surface, #0c0f16);
        color: var(--vn-text, #f1f5f9);
        overflow: hidden;
        user-select: none;
        -webkit-tap-highlight-color: transparent;
    }

    /* =====================================================================
       LAYER 0: Full-Bleed Scenery Background + Cinematic Vignette
       ===================================================================== */
    .vn-bg-layer {
        position: absolute;
        inset: 0;
        z-index: 0;
        overflow: hidden;
        pointer-events: none;
    }
    .vn-bg-slide {
        position: absolute;
        inset: -14px;
        background-size: cover;
        background-position: center;
        will-change: opacity, transform;
    }
    .vn-bg-prev {
        opacity: 1;
    }
    .vn-bg-curr {
        animation: vnBgFadeIn 0.68s ease-out forwards;
    }
    @keyframes vnBgFadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
    }
    .vn-bg-kenburns {
        animation: vnBgFadeIn 0.68s ease-out forwards, vnKenBurns 28s ease-in-out infinite alternate;
    }
    @keyframes vnKenBurns {
        from { transform: scale(1.0); }
        to { transform: scale(1.065) translate3d(0, -1.2%, 0); }
    }
    .vn-bg-grade {
        position: absolute;
        inset: 0;
        pointer-events: none;
        transition: background 0.6s ease;
    }
    .vn-tod-morning {
        background: linear-gradient(180deg, rgba(255, 232, 196, 0.13), rgba(14, 18, 28, 0.2));
    }
    .vn-tod-day {
        background: linear-gradient(180deg, rgba(255, 255, 255, 0.03), rgba(10, 14, 24, 0.22));
    }
    .vn-tod-sunset {
        background: linear-gradient(180deg, rgba(255, 116, 68, 0.2), rgba(42, 18, 48, 0.34));
    }
    .vn-tod-night {
        background: linear-gradient(180deg, rgba(14, 24, 58, 0.34), rgba(5, 8, 20, 0.5));
    }
    .vn-tod-rain {
        background: linear-gradient(180deg, rgba(46, 70, 96, 0.26), rgba(10, 16, 26, 0.44));
    }
    .vn-tod-unknown {
        background: transparent;
    }
    .vn-cinematic-vignette {
        position: absolute;
        inset: 0;
        background:
            linear-gradient(180deg, rgba(4, 7, 14, 0.36) 0%, transparent 14%, transparent 56%, rgba(4, 7, 14, 0.68) 100%),
            radial-gradient(ellipse at center, transparent 58%, rgba(4, 7, 14, 0.32) 100%);
    }
    .vn-light .vn-cinematic-vignette {
        background:
            linear-gradient(180deg, rgba(255, 255, 255, 0.3) 0%, transparent 14%, transparent 58%, rgba(16, 20, 32, 0.32) 100%);
    }

    .vn-ambient-bg {
        position: absolute;
        inset: -28px;
        background-size: cover;
        background-position: center;
        filter: blur(30px) brightness(0.36) saturate(1.05);
        opacity: 0.92;
        transition: background-image 0.38s ease;
    }
    .vn-light .vn-ambient-bg {
        filter: blur(30px) brightness(0.8) saturate(0.9);
        opacity: 0.55;
    }
    .vn-theme-bg {
        position: absolute;
        inset: 0;
        background:
            radial-gradient(circle at 50% 28%, rgba(var(--vn-accent-rgb), 0.18), transparent 62%),
            linear-gradient(180deg, var(--vn-surface), var(--vn-surface-alt));
    }

    /* =====================================================================
       LAYER 1 & 2: Full-Bleed Stage (Standings tucked naturally behind dialogue box!)
       ===================================================================== */
    .vn-stage {
        position: absolute;
        inset: 0;
        z-index: 2;
        display: flex;
        align-items: flex-end;
        justify-content: center;
        overflow: hidden;
    }
    .vn-standing-stage {
        position: relative;
        width: 100%;
        max-width: 980px;
        height: 100%;
        pointer-events: none;
    }
    .vn-actor {
        position: absolute;
        bottom: 0;
        height: 90dvh;
        max-height: 920px;
        display: flex;
        align-items: flex-end;
        justify-content: center;
        transform-origin: bottom center;
        transition:
            transform 0.36s cubic-bezier(0.22, 1, 0.36, 1),
            filter 0.3s ease,
            opacity 0.3s ease,
            left 0.38s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .vn-slot-center {
        left: 50%;
        transform: translateX(-50%);
        z-index: 2;
    }
    .vn-slot-left {
        left: 25%;
        transform: translateX(-50%);
        z-index: 1;
    }
    .vn-slot-right {
        left: 75%;
        transform: translateX(-50%);
        z-index: 1;
    }
    .vn-actor-speaking {
        z-index: 3;
        filter:
            brightness(1.03)
            drop-shadow(0 12px 32px rgba(0, 0, 0, 0.55))
            drop-shadow(0 0 18px rgba(var(--vn-speaker-rgb), 0.22));
    }
    .vn-actor-speaking.vn-slot-center,
    .vn-actor-speaking.vn-slot-left,
    .vn-actor-speaking.vn-slot-right {
        transform: translateX(-50%) scale(1.035);
    }
    .vn-actor-dim {
        filter: brightness(0.54) saturate(0.8) drop-shadow(0 8px 22px rgba(0, 0, 0, 0.4));
        opacity: 0.9;
    }
    .vn-actor-img {
        max-height: 100%;
        max-width: 88vw;
        width: auto;
        height: auto;
        object-fit: contain;
        object-position: bottom center;
    }
    /* Portrait card fallback sits framed nicely above the dialogue box instead of stretching to floor */
    .vn-actor-portrait {
        bottom: 28dvh;
        height: 58dvh;
    }
    .vn-actor-portrait .vn-actor-img {
        max-height: 100%;
        border-radius: 16px;
        border: 1px solid rgba(255, 255, 255, 0.18);
        box-shadow: 0 18px 46px rgba(0, 0, 0, 0.55);
    }

    .vn-motion-enter {
        animation: vnActorEnter 0.38s cubic-bezier(0.22, 1, 0.36, 1);
    }
    @keyframes vnActorEnter {
        from { opacity: 0; bottom: -22px; }
        to { opacity: 1; bottom: 0; }
    }
    .vn-motion-hop {
        animation: vnActorHop 0.34s ease-out;
    }
    @keyframes vnActorHop {
        0%, 100% { bottom: 0; }
        45% { bottom: 18px; }
    }
    .vn-motion-shake {
        animation: vnActorShake 0.36s ease-in-out;
    }
    @keyframes vnActorShake {
        0%, 100% { margin-left: 0; }
        25% { margin-left: -8px; }
        50% { margin-left: 8px; }
        75% { margin-left: -5px; }
    }

    /* Fullscreen Event CG Framing: keeps face/artwork centered in upper-middle safe zone when dialogue is open,
       and expands full screen when Hide UI is toggled! */
    .vn-cg-frame {
        margin: 0;
        width: 100%;
        height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: calc(48px + env(safe-area-inset-top, 0px)) 12px calc(24dvh + env(safe-area-inset-bottom, 0px));
        transition: padding 0.3s ease;
    }
    .vn-cg-frame.vn-cg-clean {
        padding: calc(14px + env(safe-area-inset-top, 0px)) 8px calc(14px + env(safe-area-inset-bottom, 0px));
    }
    .vn-cg-fresh {
        animation: vnCgFade 0.42s cubic-bezier(0.22, 1, 0.36, 1);
    }
    @keyframes vnCgFade {
        from { opacity: 0.2; transform: scale(1.025); }
        to { opacity: 1; transform: scale(1); }
    }
    .vn-cg-img {
        max-width: 100%;
        max-height: 100%;
        width: auto;
        height: auto;
        object-fit: contain;
        border-radius: 10px;
        box-shadow: 0 20px 54px rgba(0, 0, 0, 0.62), 0 0 0 1px rgba(255, 255, 255, 0.1);
    }
    .vn-no-cg {
        align-self: center;
        margin-bottom: 18dvh;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        opacity: 0.36;
    }
    .vn-no-cg-mark {
        font-size: 26px;
        color: var(--vn-accent);
    }
    .vn-no-cg-name {
        font-size: 13px;
        letter-spacing: 0.18em;
    }
    .vn-widget-card {
        align-self: center;
        margin-bottom: 22dvh;
        width: calc(100% - 24px);
        max-width: 640px;
        max-height: 60dvh;
        overflow-y: auto;
        padding: 14px;
        border-radius: 12px;
        background: rgba(var(--vn-surface-rgb), 0.92);
        backdrop-filter: blur(16px);
        border: 1px solid var(--vn-border);
        box-shadow: 0 18px 44px rgba(0, 0, 0, 0.5);
        user-select: text;
    }

    /* =====================================================================
       Floating Minimal Glass Top HUD
       ===================================================================== */
    .vn-topbar {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        z-index: 6;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: calc(10px + env(safe-area-inset-top, 0px)) 12px 8px;
        pointer-events: none;
    }
    .vn-topbar > * {
        pointer-events: auto;
    }
    .vn-hud-pill {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        height: 30px;
        padding: 0 10px 0 7px;
        border-radius: 999px;
        background: rgba(10, 14, 24, 0.56);
        backdrop-filter: blur(12px);
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
        color: #f8fafc;
        font-size: 11px;
        flex-shrink: 0;
    }
    .vn-hud-pill:disabled {
        opacity: 0.42;
    }
    .vn-step-num {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        color: rgba(248, 250, 252, 0.7);
    }
    .vn-step-num b {
        color: #ffffff;
    }
    .vn-scene-pill {
        max-width: min(54vw, 360px);
        height: 30px;
        padding: 0 12px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        background: rgba(10, 14, 24, 0.52);
        backdrop-filter: blur(12px);
        border: 1px solid rgba(var(--vn-accent-rgb), 0.35);
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
        color: #f8fafc;
        font-size: 11.5px;
        overflow: hidden;
    }
    .vn-scene-mark {
        color: var(--vn-accent);
        font-size: 10px;
        flex-shrink: 0;
    }
    .vn-scene-text {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .vn-top-spacer {
        flex: 1;
    }
    .vn-top-actions {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
    }
    .vn-gen-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 28px;
        padding: 0 9px;
        border-radius: 999px;
        background: rgba(10, 14, 24, 0.65);
        backdrop-filter: blur(10px);
        border: 1px solid rgba(var(--vn-accent-rgb), 0.6);
        font-size: 10.5px;
        font-weight: 700;
        color: #f8fafc;
    }
    :global(.vn-spin) {
        animation: vnSpin 1.1s linear infinite;
    }
    @keyframes vnSpin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
    }
    .vn-hud-chip {
        height: 30px;
        padding: 0 10px;
        border-radius: 999px;
        font-size: 10.5px;
        font-weight: 800;
        letter-spacing: 0.04em;
        background: rgba(10, 14, 24, 0.56);
        backdrop-filter: blur(12px);
        border: 1px solid rgba(255, 255, 255, 0.18);
        color: #f8fafc;
    }
    .vn-hud-chip.active {
        background: var(--vn-accent);
        border-color: var(--vn-accent);
        color: var(--vn-accent-text);
    }
    .vn-hud-circle {
        width: 30px;
        height: 30px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: rgba(10, 14, 24, 0.56);
        backdrop-filter: blur(12px);
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
        color: #f8fafc;
        flex-shrink: 0;
    }
    .vn-restore-ui-pill {
        position: absolute;
        top: calc(12px + env(safe-area-inset-top, 0px));
        right: 12px;
        z-index: 7;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 32px;
        padding: 0 12px;
        border-radius: 999px;
        background: rgba(10, 14, 24, 0.58);
        backdrop-filter: blur(10px);
        border: 1px solid rgba(255, 255, 255, 0.22);
        color: #f8fafc;
        font-size: 11.5px;
        font-weight: 700;
    }

    /* =====================================================================
       Otome-Style Floating Choice Cards
       ===================================================================== */
    .vn-choices-overlay {
        position: absolute;
        inset: 0;
        z-index: 5;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 10px;
        padding: 56px 18px calc(30dvh + env(safe-area-inset-bottom, 0px));
        background: radial-gradient(circle at center, rgba(6, 10, 20, 0.56), rgba(6, 10, 20, 0.28));
        backdrop-filter: blur(3px);
        animation: vnChoiceIn 0.26s cubic-bezier(0.22, 1, 0.36, 1);
    }
    @keyframes vnChoiceIn {
        from { opacity: 0; transform: translateY(10px); }
        to { opacity: 1; transform: translateY(0); }
    }
    .vn-choices-header {
        font-size: 10.5px;
        font-weight: 800;
        letter-spacing: 0.28em;
        color: var(--vn-accent);
        text-shadow: 0 2px 10px rgba(0, 0, 0, 0.6);
        margin-bottom: 2px;
    }
    .vn-choice-btn {
        width: 100%;
        max-width: 520px;
        display: flex;
        align-items: center;
        gap: 12px;
        text-align: left;
        padding: 13px 18px;
        border-radius: 999px;
        background: linear-gradient(
            90deg,
            rgba(var(--vn-surface-rgb), 0.86) 0%,
            rgba(var(--vn-surface-alt-rgb), 0.94) 50%,
            rgba(var(--vn-surface-rgb), 0.86) 100%
        );
        backdrop-filter: blur(14px);
        border: 1px solid rgba(var(--vn-accent-rgb), 0.62);
        box-shadow:
            0 10px 28px rgba(0, 0, 0, 0.48),
            inset 0 1px 0 rgba(255, 255, 255, 0.16);
        color: var(--vn-text);
        font-size: 14px;
        font-weight: 600;
        line-height: 1.42;
        transition: transform 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
    }
    .vn-choice-btn:hover,
    .vn-choice-btn:active {
        transform: translateY(-1px) scale(1.01);
        border-color: var(--vn-accent);
        box-shadow:
            0 12px 32px rgba(0, 0, 0, 0.55),
            0 0 18px rgba(var(--vn-accent-rgb), 0.32);
    }
    .vn-choice-gem {
        color: var(--vn-accent);
        font-size: 11px;
        flex-shrink: 0;
    }
    .vn-choice-text {
        flex: 1;
        word-break: keep-all;
    }
    .vn-choice-idx {
        font-family: ui-monospace, monospace;
        font-size: 11px;
        font-weight: 700;
        color: var(--vn-muted);
        opacity: 0.75;
        flex-shrink: 0;
    }

    /* Screen FX */
    .vn-fx-shake {
        animation: vnScreenShake 0.42s ease-in-out;
    }
    @keyframes vnScreenShake {
        0%, 100% { transform: translate3d(0, 0, 0); }
        18% { transform: translate3d(-7px, 4px, 0); }
        36% { transform: translate3d(7px, -4px, 0); }
        54% { transform: translate3d(-5px, -3px, 0); }
        72% { transform: translate3d(5px, 3px, 0); }
    }
    .vn-fx-flash {
        position: absolute;
        inset: 0;
        z-index: 8;
        background: #ffffff;
        pointer-events: none;
        animation: vnFlash 0.55s ease-out forwards;
    }
    @keyframes vnFlash {
        0% { opacity: 0.92; }
        100% { opacity: 0; }
    }
    .vn-fx-fade {
        position: absolute;
        inset: 0;
        z-index: 8;
        background: #000000;
        pointer-events: none;
        animation: vnFadeBlack 0.9s ease-in-out forwards;
    }
    @keyframes vnFadeBlack {
        0% { opacity: 0; }
        40% { opacity: 0.95; }
        100% { opacity: 0; }
    }
    .vn-fx-heartbeat {
        position: absolute;
        inset: 0;
        z-index: 8;
        pointer-events: none;
        box-shadow: inset 0 0 90px rgba(244, 63, 94, 0.55);
        animation: vnHeartbeat 0.6s ease-out forwards;
    }
    @keyframes vnHeartbeat {
        0% { opacity: 0; }
        30% { opacity: 1; }
        100% { opacity: 0; }
    }

    /* =====================================================================
       LAYER 3: Floating Lower Dialogue Dock (Sits OVER the lower torso of standings!)
       ===================================================================== */
    .vn-dock {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        z-index: 6;
        width: 100%;
        max-width: 800px;
        margin: 0 auto;
        padding: 0 12px calc(12px + env(safe-area-inset-bottom, 0px));
        display: flex;
        flex-direction: column;
    }

    .vn-edge-rail {
        display: flex;
        align-items: flex-end;
        justify-content: space-between;
        gap: 8px;
        padding: 0 12px;
        margin-bottom: -1px;
        position: relative;
        z-index: 2;
        min-height: 30px;
    }
    .vn-name-slot {
        display: flex;
        align-items: flex-end;
        min-width: 0;
    }
    .vn-name-tab {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5.5px 18px 5.5px 13px;
        background: var(--vn-speaker);
        color: var(--vn-speaker-ink);
        font-size: 13.5px;
        font-weight: 800;
        letter-spacing: 0.03em;
        line-height: 1.2;
        border-radius: 10px 10px 0 0;
        box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.28);
        max-width: 210px;
    }
    .vn-name-gem {
        font-size: 10px;
        opacity: 0.8;
        flex-shrink: 0;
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
        border-radius: 4px;
        background: rgba(0, 0, 0, 0.22);
        color: inherit;
        flex-shrink: 0;
    }

    .vn-sys-chips {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding-bottom: 4px;
        flex-shrink: 0;
    }
    .vn-sys-chip {
        height: 22px;
        padding: 0 8px;
        border-radius: 999px;
        font-size: 9.5px;
        font-weight: 800;
        letter-spacing: 0.06em;
        background: rgba(var(--vn-surface-rgb), 0.82);
        backdrop-filter: blur(10px);
        border: 1px solid rgba(var(--vn-accent-rgb), 0.42);
        color: var(--vn-text);
        white-space: nowrap;
        transition: background 0.14s ease, color 0.14s ease, transform 0.12s ease;
    }
    .vn-sys-chip:active {
        transform: scale(0.95);
    }
    .vn-sys-on {
        background: var(--vn-accent);
        border-color: var(--vn-accent);
        color: var(--vn-accent-text);
    }
    .vn-sys-skip {
        border-color: var(--vn-speaker);
    }

    .vn-box {
        position: relative;
        min-height: 144px;
        max-height: 31dvh;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        padding: 16px 18px 11px;
        border-radius: 14px;
        background: linear-gradient(
            180deg,
            rgba(var(--vn-surface-rgb), 0.82) 0%,
            rgba(var(--vn-surface-alt-rgb), 0.92) 100%
        );
        backdrop-filter: blur(20px) saturate(1.15);
        border: 1.5px solid rgba(var(--vn-accent-rgb), 0.45);
        box-shadow:
            0 16px 40px rgba(0, 0, 0, 0.52),
            inset 0 1px 0 rgba(255, 255, 255, 0.15);
        overflow: hidden;
    }
    .vn-box-progress {
        position: absolute;
        top: 0;
        left: 0;
        height: 2px;
        background: linear-gradient(90deg, var(--vn-accent), var(--vn-speaker));
        opacity: 0.85;
        transition: width 0.24s ease;
        z-index: 2;
    }
    .vn-box-waiting {
        min-height: 86px;
        justify-content: center;
        align-items: center;
    }
    .vn-waiting-inner {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        font-size: 13.5px;
        color: var(--vn-text);
    }
    .vn-waiting-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: var(--vn-accent);
        animation: vnDotPulse 1.2s ease-in-out infinite;
    }
    .vn-waiting-dot:nth-child(2) { animation-delay: 0.2s; }
    .vn-waiting-dot:nth-child(3) { animation-delay: 0.4s; }
    @keyframes vnDotPulse {
        0%, 80%, 100% { opacity: 0.3; transform: scale(0.8); }
        40% { opacity: 1; transform: scale(1.15); }
    }
    .vn-waiting-label {
        margin-left: 4px;
    }

    /* Full-Play Inline Input Bar */
    .vn-input-bar {
        margin-top: 8px;
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 5px 6px;
        border-radius: 999px;
        background: rgba(var(--vn-surface-rgb), 0.88);
        backdrop-filter: blur(18px);
        border: 1px solid rgba(var(--vn-accent-rgb), 0.5);
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.46);
    }
    .vn-input-aux {
        width: 32px;
        height: 32px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: rgba(var(--vn-surface-alt-rgb), 0.85);
        border: 1px solid var(--vn-border);
        color: var(--vn-text);
        flex-shrink: 0;
    }
    .vn-input-field {
        flex: 1;
        min-width: 0;
        height: 34px;
        padding: 0 10px;
        background: transparent;
        border: 0;
        color: var(--vn-text);
        font-size: 13.5px;
        user-select: text;
    }
    .vn-input-field:focus {
        outline: none;
    }
    .vn-input-send {
        width: 34px;
        height: 34px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: var(--vn-accent);
        color: var(--vn-accent-text);
        box-shadow: 0 2px 10px rgba(var(--vn-accent-rgb), 0.35);
        flex-shrink: 0;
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

    /* 6 Theme-Specific Visual Novel Box Architectures */
    .vn-style-glass .vn-box {
        border-radius: 16px;
        border: 1.5px solid rgba(var(--vn-accent-rgb), 0.52);
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.44), 0 0 22px rgba(var(--vn-accent-rgb), 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.22);
    }
    .vn-style-glass .vn-box-deco {
        background: linear-gradient(125deg, rgba(var(--vn-accent-rgb), 0.12) 0%, transparent 45%, rgba(var(--vn-accent-rgb), 0.08) 100%);
    }
    .vn-style-glass .vn-name-tab {
        border-radius: 11px 11px 0 0;
        box-shadow: 0 -2px 14px rgba(var(--vn-accent-rgb), 0.3);
    }

    .vn-style-slash .vn-name-tab {
        border-radius: 3px 3px 0 0;
        transform: skewX(-14deg);
        margin-left: 4px;
        padding: 5.5px 18px;
    }
    .vn-style-slash .vn-name-tab > * {
        transform: skewX(14deg);
        display: inline-block;
    }
    .vn-style-slash .vn-box {
        border-radius: 4px 16px 4px 16px;
        border: 2px solid var(--vn-accent);
        box-shadow: 4px 4px 0 rgba(var(--vn-accent-rgb), 0.28), 0 14px 32px rgba(0, 0, 0, 0.5);
    }
    .vn-style-slash .vn-box-deco {
        background: repeating-linear-gradient(-45deg, rgba(var(--vn-accent-rgb), 0.055) 0 10px, transparent 10px 22px);
    }
    .vn-style-slash .vn-sys-chip {
        border-radius: 3px;
        transform: skewX(-12deg);
    }
    .vn-style-slash .vn-sys-chip > span {
        display: inline-block;
        transform: skewX(12deg);
    }

    .vn-style-specimen .vn-name-tab {
        border-radius: 0;
        border: 1px solid var(--vn-accent);
        border-bottom: 0;
        padding: 5.5px 16px;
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

    .vn-style-ornate .vn-name-tab {
        border-radius: 12px 12px 0 0;
        border: 1.5px solid var(--vn-accent);
        border-bottom: 0;
        padding: 5.5px 20px;
    }
    .vn-style-ornate .vn-box {
        border-radius: 12px;
        border: 1.5px solid var(--vn-accent);
        box-shadow: inset 0 0 0 3px rgba(var(--vn-surface-rgb), 0.78), inset 0 0 0 4px rgba(var(--vn-accent-rgb), 0.35), 0 16px 38px rgba(0, 0, 0, 0.52);
    }
    .vn-style-ornate .vn-box-deco {
        background: radial-gradient(ellipse at top, rgba(var(--vn-accent-rgb), 0.14), transparent 70%);
    }

    .vn-style-game .vn-name-tab {
        border-radius: 10px 10px 0 0;
        border: 2px solid var(--vn-border);
        border-bottom: 0;
        padding: 5.5px 16px;
    }
    .vn-style-game .vn-box {
        border-radius: 15px;
        border: 2.5px solid var(--vn-accent);
        box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.26), 0 12px 30px rgba(0, 0, 0, 0.45);
    }
    .vn-style-game .vn-sys-chip {
        border-width: 1.5px;
    }

    .vn-style-cyber .vn-name-tab {
        border-radius: 0;
        clip-path: polygon(0 0, calc(100% - 10px) 0, 100% 100%, 0 100%);
        padding: 5.5px 20px 5.5px 14px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .vn-style-cyber .vn-box {
        border-radius: 2px;
        border: 1.5px solid var(--vn-accent);
        box-shadow: 0 0 22px rgba(var(--vn-accent-rgb), 0.22), inset 0 0 18px rgba(var(--vn-accent-rgb), 0.08);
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
        line-height: 1.65;
        font-weight: 500;
        color: var(--vn-text);
        text-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
        word-break: keep-all;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
    }
    .vn-light .vn-dialogue-main,
    .vn-light .vn-narration-p {
        text-shadow: none;
    }
    .vn-thought-p {
        opacity: 0.88;
    }
    .vn-dialogue-sub {
        margin: 0;
        padding-top: 6px;
        border-top: 1px solid rgba(var(--vn-accent-rgb), 0.22);
        font-size: 13.5px;
        line-height: 1.55;
        color: var(--vn-muted);
        word-break: keep-all;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
    }
    .vn-narration-p {
        margin: 0;
        font-size: 15px;
        line-height: 1.7;
        color: var(--vn-text);
        text-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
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
        letter-spacing: 0.1em;
    }
    .vn-caret-done {
        font-size: 10px;
        letter-spacing: 0.12em;
    }

    /* Backlog Overlay */
    .vn-backlog-backdrop {
        position: absolute;
        inset: 0;
        z-index: 15;
        background: rgba(4, 6, 12, 0.74);
        backdrop-filter: blur(8px);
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
        border-radius: 18px 18px 0 0;
        box-shadow: 0 -12px 40px rgba(0, 0, 0, 0.55);
        display: flex;
        flex-direction: column;
        overflow: hidden;
    }
    .vn-backlog-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 12px 15px;
        border-bottom: 1px solid var(--vn-border);
        background: var(--vn-surface-alt);
    }
    .vn-backlog-head h4 {
        margin: 0;
        font-size: 13px;
        font-weight: 800;
        letter-spacing: 0.04em;
    }
    .vn-backlog-list {
        flex: 1;
        overflow-y: auto;
        padding: 10px 12px calc(16px + env(safe-area-inset-bottom, 0px));
        display: flex;
        flex-direction: column;
        gap: 8px;
    }
    .vn-backlog-item {
        text-align: left;
        padding: 10px 12px;
        border-radius: 10px;
        background: rgba(var(--vn-surface-alt-rgb), 0.75);
        border: 1px solid var(--vn-border);
        display: flex;
        flex-direction: column;
        gap: 4px;
    }
    .vn-backlog-current {
        border-color: var(--vn-accent);
        background: rgba(var(--vn-accent-rgb), 0.14);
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
        line-height: 1.54;
        color: var(--vn-text);
        white-space: pre-wrap;
    }
    .vn-backlog-sub {
        margin: 0;
        font-size: 12px;
        line-height: 1.46;
        color: var(--vn-muted);
        white-space: pre-wrap;
    }
</style>
