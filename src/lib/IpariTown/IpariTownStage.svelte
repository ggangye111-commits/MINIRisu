<script lang="ts">
    import { onMount } from 'svelte'
    import { MessageCircleIcon, PaletteIcon, BookOpenIcon } from '@lucide/svelte'
    import { changeChar } from 'src/ts/characters'
    import { DBState } from 'src/ts/stores.svelte'
    import { getIpariRoom, getSubmergeZoneAt } from 'src/ts/ipariTown/ipariRooms'
    import {
        getTimeOfDayTintStyle,
        getWeatherLabel,
    } from 'src/ts/ipariTown/ipariTownGimmicks'
    import {
        IPARI_AFTERMATH_META,
        IPARI_REACTION_META,
    } from 'src/ts/ipariTown/ipariTownReactions'
    import {
        claimTreasureGift,
        dragIpariActor,
        grabIpariActor,
        ipariTownStore,
        markIpariAssetBroken,
        movePersonaToStagePoint,
        openChibiStudio,
        openEavesdropSession,
        openFloorNote,
        openIpariVnDialogue,
        releaseIpariActor,
        resolveIpariAssetUrl,
        rubActorHead,
        stepIpariTownSimulation,
        tapIpariActor,
        type IpariRuntimeActor,
    } from 'src/ts/ipariTown/ipariTownStore.svelte'

    interface Props {
        compact?: boolean
        onRequestExpand?: () => void
    }

    let { compact = false, onRequestExpand }: Props = $props()

    let stageEl = $state<HTMLDivElement | null>(null)
    let room = $derived(getIpariRoom(ipariTownStore.data.activeRoomId))
    let activeHuddle = $derived(ipariTownStore.huddlesByRoom[ipariTownStore.data.activeRoomId] ?? null)
    let roomProps = $derived(
        ipariTownStore.droppedProps.filter((p) => p.roomId === ipariTownStore.data.activeRoomId)
    )
    let floorNote = $derived(ipariTownStore.floorNotesByRoom[ipariTownStore.data.activeRoomId] ?? null)
    let roomGifts = $derived(
        ipariTownStore.treasureGifts.filter((g) => g.roomId === ipariTownStore.data.activeRoomId)
    )
    let activeWeather = $derived(ipariTownStore.weatherByRoom[ipariTownStore.data.activeRoomId] ?? 'clear')
    let timeTintStyle = $derived(getTimeOfDayTintStyle(ipariTownStore.timeOfDay))
    let rps = $derived(
        ipariTownStore.rpsShowdown && ipariTownStore.rpsShowdown.roomId === ipariTownStore.data.activeRoomId
            ? ipariTownStore.rpsShowdown
            : null
    )

    interface BubbleLayout {
        style: string
        maxWidthCss: string
    }

    /**
     * Pure read-only bubble layout solver:
     * - Anchors left/center/right inside stage bounds so bubbles never clip off the edges
     * - Clamps top when a chibi stands high up so tall bubbles never clip off the top
     * - Splits simultaneous bubbles left/right (46% max width each) so they never overlap
     */
    let bubbleLayoutByActorId = $derived.by(() => {
        const map: Record<string, BubbleLayout> = {}
        const speaking = ipariTownStore.actors
            .filter((a) => {
                if (!a.bubbleText) return false
                const inHuddle = Boolean(
                    activeHuddle &&
                        !activeHuddle.viewed &&
                        activeHuddle.participantIds.includes(a.id)
                )
                return !inHuddle
            })
            .sort((a, b) => a.x - b.x)

        const multi = speaking.length >= 2
        const maxWidthCss = multi ? 'min(176px, 46%)' : 'min(230px, 78%)'

        speaking.forEach((actor, idx) => {
            const headTopPct = actor.y - actor.z - room.baseChibiHeightPct
            const placeFromTop = headTopPct < 30
            const verticalCss = placeFromTop
                ? 'top: 6px;'
                : `top: ${Math.max(6, headTopPct - 1.5)}%;`
            const yTransform = placeFromTop ? '0%' : '-100%'

            if (multi) {
                if (idx === 0) {
                    map[actor.id] = {
                        style: `left: 2%; ${verticalCss} transform: translate(0%, ${yTransform});`,
                        maxWidthCss,
                    }
                } else if (idx === 1) {
                    map[actor.id] = {
                        style: `right: 2%; ${verticalCss} transform: translate(0%, ${yTransform});`,
                        maxWidthCss,
                    }
                } else {
                    map[actor.id] = {
                        style: `left: 50%; top: 6px; transform: translate(-50%, 0%);`,
                        maxWidthCss: 'min(168px, 44%)',
                    }
                }
                return
            }

            if (actor.x <= 34) {
                const leftPct = Math.max(2, Math.min(20, actor.x - 10))
                map[actor.id] = {
                    style: `left: ${leftPct}%; ${verticalCss} transform: translate(0%, ${yTransform});`,
                    maxWidthCss,
                }
            } else if (actor.x >= 66) {
                const rightPct = Math.max(2, Math.min(20, 90 - actor.x))
                map[actor.id] = {
                    style: `right: ${rightPct}%; ${verticalCss} transform: translate(0%, ${yTransform});`,
                    maxWidthCss,
                }
            } else {
                map[actor.id] = {
                    style: `left: ${actor.x}%; ${verticalCss} transform: translate(-50%, ${yTransform});`,
                    maxWidthCss,
                }
            }
        })
        return map
    })

    let activePointerId = $state<number | null>(null)
    let pressedActorId = $state<string | null>(null)
    let isDraggingActor = $state(false)
    let downClientX = 0
    let downClientY = 0
    let lastMoveX = 0
    let downInHeadZone = false
    let rubAccum = 0
    let rubTriggered = false
    let longPressTimer: ReturnType<typeof setTimeout> | null = null

    function clearLongPressTimer() {
        if (longPressTimer) {
            clearTimeout(longPressTimer)
            longPressTimer = null
        }
    }

    function clientToStagePct(clientX: number, clientY: number): { x: number; y: number } | null {
        if (!stageEl) return null
        const rect = stageEl.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) return null
        return {
            x: ((clientX - rect.left) / rect.width) * 100,
            y: ((clientY - rect.top) / rect.height) * 100,
        }
    }

    function handleActorPointerDown(e: PointerEvent, actor: IpariRuntimeActor) {
        e.stopPropagation()
        if (activePointerId !== null) return
        activePointerId = e.pointerId
        pressedActorId = actor.id
        isDraggingActor = false
        downClientX = e.clientX
        downClientY = e.clientY
        lastMoveX = e.clientX
        rubAccum = 0
        rubTriggered = false
        const rect = (e.currentTarget as HTMLElement)?.getBoundingClientRect?.()
        downInHeadZone = Boolean(rect && rect.height > 0 && e.clientY - rect.top <= rect.height * 0.42)
        ;(e.currentTarget as HTMLElement)?.setPointerCapture?.(e.pointerId)

        clearLongPressTimer()
        longPressTimer = setTimeout(() => {
            if (pressedActorId === actor.id && !isDraggingActor && !rubTriggered) {
                isDraggingActor = true
                grabIpariActor(actor.id)
            }
        }, 230)
    }

    function handleActorPointerMove(e: PointerEvent, actor: IpariRuntimeActor) {
        if (e.pointerId !== activePointerId || pressedActorId !== actor.id) return
        const dxTotal = Math.abs(e.clientX - downClientX)
        const dyTotal = Math.abs(e.clientY - downClientY)
        const dist = Math.hypot(dxTotal, dyTotal)

        // Gentle horizontal rub across top 42% of a chibi = head-rub pat gimmick!
        if (!isDraggingActor && downInHeadZone && !actor.isPersona && dyTotal < 16) {
            rubAccum += Math.abs(e.clientX - lastMoveX)
            lastMoveX = e.clientX
            if (rubAccum > 38 && !rubTriggered) {
                clearLongPressTimer()
                rubTriggered = true
                rubActorHead(actor.id)
            }
            return
        }
        lastMoveX = e.clientX

        if (!isDraggingActor && !rubTriggered && dist > 10) {
            clearLongPressTimer()
            isDraggingActor = true
            grabIpariActor(actor.id)
        }
        if (isDraggingActor) {
            const pt = clientToStagePct(e.clientX, e.clientY)
            if (pt) {
                dragIpariActor(actor.id, pt.x, Math.min(95, pt.y + 11))
            }
        }
    }

    function handleActorPointerUp(e: PointerEvent, actor: IpariRuntimeActor) {
        if (e.pointerId !== activePointerId) return
        clearLongPressTimer()
        const wasDragging = isDraggingActor
        const wasRubbing = rubTriggered
        activePointerId = null
        pressedActorId = null
        isDraggingActor = false
        rubTriggered = false

        if (wasDragging) {
            releaseIpariActor(actor.id)
        } else if (wasRubbing) {
            return
        } else {
            const isHuddling = Boolean(
                activeHuddle && !activeHuddle.viewed && activeHuddle.participantIds.includes(actor.id)
            )
            if (isHuddling) {
                if (compact && onRequestExpand) onRequestExpand()
                openEavesdropSession(room.id)
            } else {
                tapIpariActor(actor.id)
            }
        }
    }

    function handleStageBackgroundClick(e: MouseEvent) {
        if (isDraggingActor) return
        ipariTownStore.selectedActorId = null
        const pt = clientToStagePct(e.clientX, e.clientY)
        if (pt) {
            movePersonaToStagePoint(pt)
        }
    }

    function getSpriteUrlForActor(actor: IpariRuntimeActor): {
        url: string
        assetPath: string
        isFullSprite: boolean
    } {
        const profile = ipariTownStore.data.profiles[actor.id]
        if (!profile) return { url: '', assetPath: '', isFullSprite: false }
        const candidates = [
            profile.sprites?.[actor.pose],
            profile.sprites?.normal,
            profile.sprites?.happy,
            profile.sprites?.jealous,
            profile.sprites?.dangling,
        ]
        for (const poseAsset of candidates) {
            if (!poseAsset || ipariTownStore.brokenAssetPaths[poseAsset]) continue
            const resolved = resolveIpariAssetUrl(poseAsset)
            if (resolved) return { url: resolved, assetPath: poseAsset, isFullSprite: true }
        }
        if (profile.fallbackAvatar && !ipariTownStore.brokenAssetPaths[profile.fallbackAvatar]) {
            const avatarUrl = resolveIpariAssetUrl(profile.fallbackAvatar)
            if (avatarUrl) {
                return { url: avatarUrl, assetPath: profile.fallbackAvatar, isFullSprite: false }
            }
        }
        return { url: '', assetPath: '', isFullSprite: false }
    }

    function isLikelyOccludedByForeground(actor: IpariRuntimeActor): boolean {
        return room.foregroundLayers.some((fg) => actor.y < fg.occlusionY)
    }

    function jumpToOriginalBotChat(actorId: string) {
        const profile = ipariTownStore.data.profiles[actorId]
        if (!profile?.chaId) return
        const idx = (DBState.db?.characters ?? []).findIndex(
            (c) => c && !c.trashTime && c.chaId === profile.chaId
        )
        if (idx >= 0) {
            ipariTownStore.fullscreenOpen = false
            changeChar(idx)
        }
    }

    onMount(() => {
        let rafId = 0
        let lastStepTs = performance.now()
        const FRAME_INTERVAL_MS = 33 // Cap at ~30fps so 120Hz mobile screens stay cool & silky!
        const tick = (now: number) => {
            rafId = requestAnimationFrame(tick)
            if (
                document.hidden ||
                ipariTownStore.studioOpen ||
                ipariTownStore.eavesdropSession ||
                ipariTownStore.vnSession
            ) {
                lastStepTs = now
                return
            }
            const elapsed = now - lastStepTs
            if (elapsed < FRAME_INTERVAL_MS) return
            lastStepTs = now
            stepIpariTownSimulation(elapsed)
        }
        rafId = requestAnimationFrame(tick)
        return () => {
            cancelAnimationFrame(rafId)
            clearLongPressTimer()
        }
    })
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
    bind:this={stageEl}
    class="ipari-stage relative w-full aspect-video overflow-hidden select-none rounded-xl bg-[#13141c] border border-white/10 shadow-inner"
    onclick={handleStageBackgroundClick}
>
    <!-- 1. Room Pixel Background -->
    <img
        src={room.bgUrl}
        alt={room.name}
        draggable="false"
        class="ipari-pixel absolute inset-0 w-full h-full object-cover pointer-events-none"
        style="z-index: 1;"
    />

    <!-- 1.5 Real-Time Time-of-Day Subtle Color Tint -->
    {#if timeTintStyle}
        <div
            class="absolute inset-0 pointer-events-none"
            style="{timeTintStyle} z-index: 905;"
        ></div>
    {/if}

    <!-- Room Ambient Drifting Sakura Petals for Sakura Garden -->
    {#if room.id === 'sakura_garden'}
        <div class="absolute inset-0 pointer-events-none overflow-hidden" style="z-index: 910;">
            <span class="ipari-petal" style="left: 14%; animation-delay: 0s;"></span>
            <span class="ipari-petal" style="left: 38%; animation-delay: 1.8s;"></span>
            <span class="ipari-petal" style="left: 63%; animation-delay: 3.1s;"></span>
            <span class="ipari-petal" style="left: 84%; animation-delay: 0.9s;"></span>
        </div>
    {/if}

    <!-- Lightweight Weather Particles (rain / snow / meteor) -->
    {#if activeWeather === 'rain'}
        <div class="absolute inset-0 pointer-events-none overflow-hidden" style="z-index: 912;">
            <span class="ipari-rain" style="left: 12%; animation-delay: 0s;"></span>
            <span class="ipari-rain" style="left: 29%; animation-delay: 0.35s;"></span>
            <span class="ipari-rain" style="left: 48%; animation-delay: 0.15s;"></span>
            <span class="ipari-rain" style="left: 67%; animation-delay: 0.5s;"></span>
            <span class="ipari-rain" style="left: 83%; animation-delay: 0.25s;"></span>
        </div>
    {:else if activeWeather === 'snow'}
        <div class="absolute inset-0 pointer-events-none overflow-hidden" style="z-index: 912;">
            <span class="ipari-snow" style="left: 18%; animation-delay: 0s;"></span>
            <span class="ipari-snow" style="left: 41%; animation-delay: 1.6s;"></span>
            <span class="ipari-snow" style="left: 62%; animation-delay: 0.8s;"></span>
            <span class="ipari-snow" style="left: 82%; animation-delay: 2.4s;"></span>
        </div>
    {:else if activeWeather === 'meteor'}
        <div class="absolute inset-0 pointer-events-none overflow-hidden" style="z-index: 912;">
            <span class="ipari-meteor" style="left: 72%; top: 10%; animation-delay: 0s;"></span>
            <span class="ipari-meteor" style="left: 45%; top: 6%; animation-delay: 3.2s;"></span>
        </div>
    {/if}

    <!-- Empty-Room Secret Note (💌) -->
    {#if floorNote}
        <button
            type="button"
            class="absolute -translate-x-1/2 -translate-y-full flex flex-col items-center pointer-events-auto animate-bounce active:scale-95"
            style="left: {floorNote.x}%; top: {floorNote.y}%; z-index: 930;"
            onclick={(e) => {
                e.stopPropagation()
                openFloorNote(floorNote)
            }}
            title="누군가 남긴 쪽지 열기"
        >
            <span class="text-xl drop-shadow-[0_2px_6px_rgba(255,210,160,0.75)]">💌</span>
            <span class="px-1.5 py-0.5 rounded bg-black/70 text-[9px] text-amber-200 whitespace-nowrap">
                쪽지
            </span>
        </button>
    {/if}

    <!-- Secret Treasure Gift Dropped Near User (🎁) -->
    {#each roomGifts as gift (gift.id)}
        <button
            type="button"
            class="absolute -translate-x-1/2 -translate-y-full flex flex-col items-center pointer-events-auto animate-bounce active:scale-95"
            style="left: {gift.x}%; top: {gift.y}%; z-index: 932;"
            onclick={(e) => {
                e.stopPropagation()
                claimTreasureGift(gift)
            }}
            title="{gift.fromActorName}가 두고 간 선물 열기"
        >
            <span class="text-xl drop-shadow-[0_2px_6px_rgba(255,220,130,0.75)]">🎁</span>
            <span class="px-1.5 py-0.5 rounded bg-emerald-950/85 text-[9px] text-emerald-200 whitespace-nowrap">
                {gift.emoji} 선물
            </span>
        </button>
    {/each}

    <!-- User-Dropped Custom Emoji Props (e.g. 💩, 🦖, 🍊, 🍰) -->
    {#each roomProps as prop (prop.id)}
        <div
            class="absolute -translate-x-1/2 -translate-y-full pointer-events-none flex flex-col items-center"
            style="left: {prop.x}%; top: {prop.y}%; z-index: {Math.round(prop.y * 10)};"
        >
            <span class="text-xl sm:text-2xl drop-shadow-[0_2px_4px_rgba(0,0,0,0.65)] ipari-prop-drop">
                {prop.emoji}
            </span>
            <div class="ipari-soft-shadow w-6 h-1.5 -mt-1"></div>
        </div>
    {/each}

    <!-- 2. Chibi Actors (Depth-sorted against 2.5D Foreground Layers by footY!) -->
    {#each ipariTownStore.actors as actor (actor.id)}
        {@const spriteInfo = getSpriteUrlForActor(actor)}
        {@const subZone =
            actor.state !== 'grabbed' && actor.z < 1.8
                ? getSubmergeZoneAt(room, { x: actor.x, y: actor.y })
                : null}
        {@const occluded = isLikelyOccludedByForeground(actor)}
        {@const walkBobPct =
            actor.state === 'walk' ? Math.abs(Math.sin(actor.walkPhase)) * 1.3 : 0}
        {@const zIndex = actor.state === 'grabbed' ? 920 : Math.max(2, Math.round(actor.y * 10))}
        {@const isSelected = ipariTownStore.selectedActorId === actor.id}
        {@const waterCutPct = subZone ? Math.round(subZone.visibleTopRatio * 100) : 100}

        <div
            class="absolute pointer-events-auto cursor-grab active:cursor-grabbing {actor.hiddenInSpot
                ? 'opacity-45 scale-90'
                : ''} {actor.stageReaction !== 'none'
                ? IPARI_REACTION_META[actor.stageReaction].stageAnimClass
                : ''}"
            style="
                left: {actor.x}%;
                top: {actor.y - actor.z - walkBobPct}%;
                height: {room.baseChibiHeightPct}%;
                z-index: {actor.stackedOnId ? zIndex + 6 : zIndex};
                transform: translate(-50%, -100%) rotate({actor.swingDeg}deg) scale({actor.squashX}, {actor.squashY});
                transform-origin: 50% {actor.state === 'grabbed' ? '14%' : '100%'};
                touch-action: none;
            "
            onpointerdown={(e) => handleActorPointerDown(e, actor)}
            onpointermove={(e) => handleActorPointerMove(e, actor)}
            onpointerup={(e) => handleActorPointerUp(e, actor)}
            onpointercancel={(e) => handleActorPointerUp(e, actor)}
            onclick={(e) => e.stopPropagation()}
        >
            <!-- Soft Ground Contact Shadow (hidden in water, while grabbed, or tucked behind furniture) -->
            {#if !subZone && !occluded && actor.state !== 'grabbed'}
                <div
                    class="ipari-soft-shadow absolute left-1/2 bottom-0 w-[46%] max-w-[44px] h-[11%] pointer-events-none"
                    style="transform: translateX(-50%) scale({Math.max(0.45, 1 - actor.z * 0.05)});"
                ></div>
            {/if}

            <!-- Soft Oval Onsen Water Ripple Rings (replaces the jagged dashed bar!) -->
            {#if subZone}
                <div
                    class="ipari-onsen-ring absolute left-1/2 -translate-x-1/2 pointer-events-none"
                    style="top: {waterCutPct - 5}%;"
                ></div>
                <div
                    class="ipari-onsen-ring ipari-onsen-ring-2 absolute left-1/2 -translate-x-1/2 pointer-events-none"
                    style="top: {waterCutPct - 4}%;"
                ></div>
            {/if}

            <!-- Sprite Body (soft gradient waterline fade when submerged in Starry Onsen!) -->
            <div
                class="relative h-full flex items-end justify-center"
                style="
                    {subZone
                    ? `-webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 ${waterCutPct - 4}%, rgba(0,0,0,0.28) ${waterCutPct + 4}%, transparent ${waterCutPct + 8}%); mask-image: linear-gradient(to bottom, #000 0%, #000 ${waterCutPct - 4}%, rgba(0,0,0,0.28) ${waterCutPct + 4}%, transparent ${waterCutPct + 8}%);`
                    : ''}
                    transform: scaleX({actor.facing === 'left' ? -1 : 1});
                "
            >
                {#if spriteInfo.url && spriteInfo.isFullSprite}
                    <img
                        src={spriteInfo.url}
                        alt={actor.name}
                        draggable="false"
                        onerror={() => markIpariAssetBroken(spriteInfo.assetPath)}
                        class="ipari-pixel h-full w-auto max-w-none object-contain pointer-events-none drop-shadow-[0_2px_2px_rgba(0,0,0,0.35)]"
                    />
                {:else}
                    <!-- Cozy fallback chibi badge when sprite isn't generated yet -->
                    <div class="h-full aspect-[3/4] flex flex-col items-center justify-end pb-0.5 pointer-events-none">
                        <div
                            class="w-[78%] aspect-square rounded-full overflow-hidden border-2 {actor.isPersona
                                ? 'border-emerald-300'
                                : 'border-amber-200/90'} bg-[#232533] shadow flex items-center justify-center"
                        >
                            {#if spriteInfo.url}
                                <img
                                    src={spriteInfo.url}
                                    alt={actor.name}
                                    draggable="false"
                                    class="w-full h-full object-cover"
                                />
                            {:else}
                                <span class="text-[11px] font-bold text-white/90">
                                    {actor.name.slice(0, 2)}
                                </span>
                            {/if}
                        </div>
                        <div
                            class="w-[38%] h-[18%] -mt-1 rounded-b-lg border-x border-b {actor.isPersona
                                ? 'bg-emerald-600/90 border-emerald-200/70'
                                : 'bg-slate-600/90 border-amber-100/60'}"
                        ></div>
                    </div>
                {/if}
            </div>

            <!-- Cute Onsen Folded Towel on Head -->
            {#if subZone && actor.onsenTowel}
                <div
                    class="absolute left-1/2 -top-1.5 -translate-x-1/2 w-5 h-2 rounded-sm bg-[#faf7f0] border border-[#cbd5e1] shadow-sm pointer-events-none"
                    title="온천 수건"
                ></div>
            {/if}

            <!-- Cute Kotatsu Mandarin Orange on Head -->
            {#if actor.kotatsuOrange}
                <div class="absolute left-1/2 -top-3 -translate-x-1/2 text-xs pointer-events-none drop-shadow">
                    🍊
                </div>
            {/if}

            {#if subZone && actor.splashTimerMs > 0}
                <div
                    class="absolute left-1/2 -translate-x-1/2 text-xs pointer-events-none animate-ping"
                    style="top: {waterCutPct - 14}%;"
                >
                    💦
                </div>
            {/if}

            {#if isSelected}
                <div
                    class="absolute -inset-1 rounded-xl border border-emerald-300/80 bg-emerald-400/10 pointer-events-none"
                ></div>
            {/if}

            <!-- Cute Emotional Mini Particles (steam, sleep bubble, blush glow) -->
            {#if actor.stageReaction === 'fume' || actor.aftermathMood === 'grumpy'}
                <span class="absolute -right-1 top-1 text-[10px] pointer-events-none animate-ping">♨</span>
            {:else if actor.sleeping}
                <span class="absolute right-1/3 top-1/3 text-[10px] text-sky-100 pointer-events-none animate-pulse">○</span>
            {:else if actor.aftermathMood === 'blush' || actor.stageReaction === 'blush'}
                <span class="absolute left-1/4 top-[38%] w-1.5 h-1 rounded-full bg-pink-400/80 pointer-events-none"></span>
                <span class="absolute right-1/4 top-[38%] w-1.5 h-1 rounded-full bg-pink-400/80 pointer-events-none"></span>
            {/if}
        </div>
    {/each}

    <!-- 3. 2.5D Foreground Occlusion Props -->
    {#each room.foregroundLayers as fg (fg.id)}
        <img
            src={fg.imageUrl}
            alt=""
            aria-hidden="true"
            draggable="false"
            class="ipari-pixel absolute inset-0 w-full h-full object-cover pointer-events-none"
            style="z-index: {Math.round(fg.occlusionY * 10)};"
        />
    {/each}

    <!-- 4. Top UI Overlay Layer: Huddle `...` Eavesdrop Bubble, Short Mumbles, Aftermath Moods & Nameplates -->
    {#each ipariTownStore.actors as actor (actor.id)}
        {@const clampedX = Math.max(14, Math.min(86, actor.x))}
        {@const headTopPct = Math.max(9, actor.y - actor.z - room.baseChibiHeightPct)}
        {@const isSelected = ipariTownStore.selectedActorId === actor.id}
        {@const profile = ipariTownStore.data.profiles[actor.id]}
        {@const inActiveHuddle = Boolean(
            activeHuddle && !activeHuddle.viewed && activeHuddle.participantIds.includes(actor.id)
        )}
        {@const isHuddleAnchor = Boolean(
            inActiveHuddle && activeHuddle?.participantIds[0] === actor.id
        )}

        <!-- Rock-Paper-Scissors Showdown Hand Badge -->
        {#if rps && rps.results[actor.id]}
            <div
                class="absolute -translate-x-1/2 -translate-y-full px-2 py-0.5 rounded-full text-sm font-bold shadow-lg pointer-events-none {rps.winnerId === actor.id
                    ? 'bg-amber-400 text-[#181620] animate-bounce'
                    : 'bg-slate-800/90 text-white border border-white/25'}"
                style="left: {actor.x}%; top: {Math.max(10, headTopPct - 4)}%; z-index: 958;"
            >
                {rps.results[actor.id]}{rps.winnerId === actor.id ? '🏆' : ''}
            </div>
        {:else if actor.hiddenInSpot}
            <!-- Peek-a-boo indicator when hiding -->
            <div
                class="absolute -translate-x-1/2 -translate-y-full px-2 py-0.5 rounded-full bg-white/90 text-[#1e1d26] text-[10px] font-bold shadow pointer-events-none animate-pulse"
                style="left: {actor.x}%; top: {Math.max(12, headTopPct + 2)}%; z-index: 955;"
            >
                … 👀
            </div>
        <!-- Animal-Crossing Eavesdrop Bubble (`💬 ...` / `!`) — tap to zoom in and eavesdrop! -->
        {:else if isHuddleAnchor && activeHuddle}
            <button
                type="button"
                class="absolute -translate-x-1/2 -translate-y-full px-2.5 py-1 rounded-full bg-[#fffaf0] text-[#221f28] border-2 border-amber-400 shadow-lg text-xs font-extrabold flex items-center gap-1 animate-bounce active:scale-95"
                style="left: {clampedX}%; top: {Math.max(13, headTopPct - 2)}%; z-index: 960;"
                onclick={(e) => {
                    e.stopPropagation()
                    if (compact && onRequestExpand) onRequestExpand()
                    openEavesdropSession(room.id)
                }}
                title="탭해서 대화를 몰래 엿보기"
            >
                <span>💬</span>
                <span>{activeHuddle.badgeEmote}</span>
                <span class="text-[10px] font-semibold text-amber-700">엿보기</span>
            </button>
        {:else if inActiveHuddle}
            <!-- Secondary participant shows quiet listening indicator -->
            <div
                class="absolute -translate-x-1/2 -translate-y-full px-1.5 py-0.5 rounded-full bg-white/90 text-[#221f28] text-[10px] font-bold shadow pointer-events-none"
                style="left: {actor.x}%; top: {Math.max(11, headTopPct - 1)}%; z-index: 942;"
            >
                …
            </div>
        {:else if actor.bubbleText}
            {@const bLayout = bubbleLayoutByActorId[actor.id]}
            <!-- Short Ambient Mumble / Prop Reaction / Aftermath Mutter (anti-clip & anti-overlap) -->
            {#if bLayout}
                <div
                    class="absolute pointer-events-none px-2.5 py-1.5 rounded-xl bg-[#181a24]/95 text-[#f7f4ee] border border-white/20 shadow-lg text-[11px] leading-snug"
                    style="{bLayout.style} max-width: {bLayout.maxWidthCss}; z-index: 952;"
                >
                    <div class="text-[9px] font-bold text-amber-300/95 leading-none mb-0.5 truncate">
                        {actor.name}
                    </div>
                    <div class="break-keep">
                        {#if actor.emote}<span class="mr-0.5">{actor.emote}</span>{/if}{actor.bubbleText}
                    </div>
                </div>
            {/if}
        {:else if actor.sleeping}
            <div
                class="absolute -translate-x-1/2 -translate-y-full pointer-events-none text-xs animate-pulse"
                style="left: {actor.x + 2}%; top: {headTopPct}%; z-index: 940;"
            >
                💤
            </div>
        {:else if actor.aftermathMood !== 'none'}
            {@const moodMeta = IPARI_AFTERMATH_META[actor.aftermathMood]}
            <div
                class="absolute -translate-x-1/2 -translate-y-full pointer-events-none text-xs {moodMeta.idleAnimClass}"
                style="left: {actor.x}%; top: {headTopPct}%; z-index: 940;"
                title={moodMeta.label}
            >
                {moodMeta.emote}
            </div>
        {:else if actor.emote}
            <div
                class="absolute -translate-x-1/2 -translate-y-full pointer-events-none animate-bounce text-sm drop-shadow"
                style="left: {actor.x}%; top: {headTopPct}%; z-index: 940;"
            >
                {actor.emote}
            </div>
        {/if}

        <!-- Subtle Compact Nameplate -->
        <div
            class="absolute -translate-x-1/2 pointer-events-none flex flex-col items-center"
            style="left: {actor.x}%; top: {Math.min(96, actor.y + 0.8)}%; z-index: 945;"
        >
            <span
                class="px-1.5 py-0.5 rounded text-[9px] sm:text-[10px] font-medium leading-none whitespace-nowrap {actor.isPersona
                    ? 'bg-emerald-950/80 text-emerald-200 border border-emerald-400/25'
                    : 'bg-black/55 text-white/85'}"
            >
                {actor.isPersona ? `🌿 ${actor.name}` : actor.name}
            </span>
        </div>

        <!-- Quick Action Pill when tapped -->
        {#if isSelected}
            <div
                class="absolute -translate-x-1/2 -translate-y-full flex items-center gap-1 px-1.5 py-1 rounded-full bg-[#151722]/95 border border-emerald-400/45 shadow-xl pointer-events-auto"
                style="left: {clampedX}%; top: {Math.max(11, headTopPct - (actor.bubbleText ? 12 : 2))}%; z-index: 965;"
                onclick={(e) => e.stopPropagation()}
            >
                {#if !actor.isPersona}
                    <button
                        type="button"
                        class="flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold whitespace-nowrap active:scale-95"
                        onclick={() => {
                            ipariTownStore.selectedActorId = null
                            if (compact && onRequestExpand) onRequestExpand()
                            void openIpariVnDialogue(actor.id)
                        }}
                    >
                        <MessageCircleIcon size={11} />
                        <span>말 걸기</span>
                    </button>
                    <button
                        type="button"
                        class="flex items-center gap-1 px-2 py-0.5 rounded-full bg-pink-600/80 hover:bg-pink-500 text-white text-[11px] font-semibold whitespace-nowrap active:scale-95"
                        onclick={() => {
                            rubActorHead(actor.id)
                        }}
                        title="머리 쓰다듬어 기분 풀어 주기"
                    >
                        <span>쓰담</span>
                    </button>
                {/if}
                <button
                    type="button"
                    class="flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-[11px] whitespace-nowrap active:scale-95"
                    onclick={() => {
                        ipariTownStore.selectedActorId = null
                        openChibiStudio(actor.id)
                    }}
                >
                    <PaletteIcon size={11} />
                    <span>치비</span>
                </button>
                {#if profile?.chaId}
                    <button
                        type="button"
                        class="flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-amber-200 text-[11px] whitespace-nowrap active:scale-95"
                        onclick={() => jumpToOriginalBotChat(actor.id)}
                    >
                        <BookOpenIcon size={11} />
                        <span>본편</span>
                    </button>
                {/if}
            </div>
        {/if}
    {/each}

    <!-- Subtle Empty-Room Hint when random distribution leaves this room peaceful -->
    {#if ipariTownStore.actors.filter((a) => !a.isPersona).length === 0}
        <div
            class="absolute bottom-2 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/65 border border-white/10 text-[11px] text-white/75 pointer-events-none"
            style="z-index: 950;"
        >
            지금은 조용한 빈 방이에요 · 다른 장소에 애들이 놀고 있을지도 몰라요
        </div>
    {/if}

    {#if activeWeather !== 'clear'}
        <div
            class="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/55 border border-white/10 text-[10px] text-white/85 pointer-events-none"
            style="z-index: 950;"
        >
            {getWeatherLabel(activeWeather)}
        </div>
    {/if}

    {#if ipariTownStore.banterGenerating || ipariTownStore.propReacting}
        <div
            class="absolute top-2 right-2 px-2.5 py-1 rounded-full bg-black/65 border border-white/15 text-[11px] text-amber-200 flex items-center gap-1.5 pointer-events-none"
            style="z-index: 970;"
        >
            <span class="inline-block w-1.5 h-1.5 rounded-full bg-amber-300 animate-pulse"></span>
            <span>{ipariTownStore.propReacting ? '소품에 반응하는 중…' : '속닥속닥 준비 중…'}</span>
        </div>
    {/if}
</div>

<style>
    .ipari-pixel {
        image-rendering: pixelated;
        image-rendering: crisp-edges;
    }
    .ipari-soft-shadow {
        border-radius: 9999px;
        background: radial-gradient(
            ellipse at center,
            rgba(10, 12, 20, 0.42) 0%,
            rgba(10, 12, 20, 0.16) 54%,
            transparent 78%
        );
    }
    .ipari-onsen-ring {
        width: 78%;
        max-width: 72px;
        height: 11px;
        border-radius: 9999px;
        border: 1.5px solid rgba(225, 255, 255, 0.72);
        box-shadow: 0 0 6px rgba(125, 240, 246, 0.4);
        animation: ipariOnsenExpand 2.6s ease-out infinite;
    }
    .ipari-onsen-ring-2 {
        animation-delay: 1.3s;
    }
    @keyframes ipariOnsenExpand {
        0% {
            transform: translateX(-50%) scale(0.76);
            opacity: 0.75;
        }
        100% {
            transform: translateX(-50%) scale(1.22);
            opacity: 0;
        }
    }
    .ipari-stage-fume {
        animation: ipariStageFume 0.25s linear 4;
    }
    .ipari-stage-shock {
        animation: ipariStageShock 0.36s ease-out;
    }
    .ipari-stage-happy {
        animation: ipariStageHappy 0.42s ease-in-out 2;
    }
    .ipari-stage-blush {
        animation: ipariStageBlush 0.5s ease-in-out;
    }
    .ipari-stage-sulk {
        animation: ipariStageSulk 0.65s ease-in-out;
        filter: saturate(0.75) brightness(0.92);
    }
    .ipari-stage-dizzy {
        animation: ipariStageDizzy 0.55s ease-in-out 2;
    }
    @keyframes ipariStageFume {
        0%, 100% { margin-left: 0; }
        25% { margin-left: -3px; }
        75% { margin-left: 3px; }
    }
    @keyframes ipariStageShock {
        0%, 100% { margin-top: 0; }
        35% { margin-top: -10px; }
        70% { margin-top: 2px; }
    }
    @keyframes ipariStageHappy {
        0%, 100% { margin-top: 0; }
        50% { margin-top: -6px; }
    }
    @keyframes ipariStageBlush {
        0%, 100% { margin-left: 0; }
        35% { margin-left: -2px; }
        70% { margin-left: 2px; }
    }
    @keyframes ipariStageSulk {
        0%, 100% { margin-top: 0; }
        50% { margin-top: 3px; }
    }
    @keyframes ipariStageDizzy {
        0%, 100% { margin-left: 0; }
        25% { margin-left: -4px; }
        75% { margin-left: 4px; }
    }
    .ipari-prop-drop {
        animation: ipariPropBounce 0.42s cubic-bezier(0.2, 1.35, 0.4, 1);
    }
    @keyframes ipariPropBounce {
        0% { transform: translateY(-28px) scale(0.7); opacity: 0.4; }
        70% { transform: translateY(2px) scale(1.12); opacity: 1; }
        100% { transform: translateY(0) scale(1); opacity: 1; }
    }
    .ipari-petal {
        position: absolute;
        top: -8px;
        width: 6px;
        height: 4px;
        border-radius: 70% 30% 60% 40%;
        background: rgba(255, 200, 218, 0.85);
        animation: ipariPetalFall 6.8s linear infinite;
    }
    @keyframes ipariPetalFall {
        0% {
            transform: translate(0, 0) rotate(0deg);
            opacity: 0;
        }
        12% {
            opacity: 0.9;
        }
        85% {
            opacity: 0.8;
        }
        100% {
            transform: translate(-55px, 240px) rotate(220deg);
            opacity: 0;
        }
    }
    .ipari-rain {
        position: absolute;
        top: -16px;
        width: 1.5px;
        height: 16px;
        background: linear-gradient(to bottom, transparent, rgba(190, 225, 255, 0.72));
        transform: rotate(12deg);
        animation: ipariRainFall 0.95s linear infinite;
    }
    @keyframes ipariRainFall {
        0% { transform: translate(0, 0) rotate(12deg); opacity: 0.2; }
        100% { transform: translate(-28px, 260px) rotate(12deg); opacity: 0.65; }
    }
    .ipari-snow {
        position: absolute;
        top: -8px;
        width: 5px;
        height: 5px;
        border-radius: 9999px;
        background: rgba(248, 252, 255, 0.88);
        animation: ipariSnowFall 5.6s linear infinite;
    }
    @keyframes ipariSnowFall {
        0% { transform: translate(0, 0); opacity: 0; }
        15% { opacity: 0.9; }
        85% { opacity: 0.85; }
        100% { transform: translate(-24px, 250px); opacity: 0; }
    }
    .ipari-meteor {
        position: absolute;
        width: 48px;
        height: 2px;
        background: linear-gradient(90deg, rgba(255, 250, 210, 0.95), transparent);
        transform: rotate(-28deg);
        animation: ipariMeteorStreak 5.5s ease-in infinite;
    }
    @keyframes ipariMeteorStreak {
        0% { transform: translate(0, 0) rotate(-28deg); opacity: 0; }
        6% { opacity: 1; }
        16% { transform: translate(-180px, 95px) rotate(-28deg); opacity: 0; }
        100% { transform: translate(-180px, 95px) rotate(-28deg); opacity: 0; }
    }
</style>
