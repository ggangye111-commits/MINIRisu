<script lang="ts">
    import { onMount } from 'svelte'
    import { MessageCircleIcon, PaletteIcon, BookOpenIcon } from '@lucide/svelte'
    import { changeChar } from 'src/ts/characters'
    import { DBState } from 'src/ts/stores.svelte'
    import { getIpariRoom, getSubmergeZoneAt } from 'src/ts/ipariTown/ipariRooms'
    import {
        dragIpariActor,
        grabIpariActor,
        ipariTownStore,
        movePersonaToStagePoint,
        openChibiStudio,
        openIpariVnDialogue,
        releaseIpariActor,
        resolveIpariAssetUrl,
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

    // Pointer interaction tracking for tap vs long-press scruff grab & drag ("꾸꾹 누르고 반응보고")
    let activePointerId = $state<number | null>(null)
    let pressedActorId = $state<string | null>(null)
    let isDraggingActor = $state(false)
    let downClientX = 0
    let downClientY = 0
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
        ;(e.currentTarget as HTMLElement)?.setPointerCapture?.(e.pointerId)

        clearLongPressTimer()
        longPressTimer = setTimeout(() => {
            if (pressedActorId === actor.id && !isDraggingActor) {
                isDraggingActor = true
                grabIpariActor(actor.id)
            }
        }, 210)
    }

    function handleActorPointerMove(e: PointerEvent, actor: IpariRuntimeActor) {
        if (e.pointerId !== activePointerId || pressedActorId !== actor.id) return
        const dist = Math.hypot(e.clientX - downClientX, e.clientY - downClientY)
        if (!isDraggingActor && dist > 8) {
            clearLongPressTimer()
            isDraggingActor = true
            grabIpariActor(actor.id)
        }
        if (isDraggingActor) {
            const pt = clientToStagePct(e.clientX, e.clientY)
            if (pt) {
                // Anchor slightly below finger so chibi dangles by the scruff under the fingertip!
                dragIpariActor(actor.id, pt.x, Math.min(95, pt.y + 11))
            }
        }
    }

    function handleActorPointerUp(e: PointerEvent, actor: IpariRuntimeActor) {
        if (e.pointerId !== activePointerId) return
        clearLongPressTimer()
        const wasDragging = isDraggingActor
        activePointerId = null
        pressedActorId = null
        isDraggingActor = false

        if (wasDragging) {
            releaseIpariActor(actor.id)
        } else {
            tapIpariActor(actor.id)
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

    function getSpriteUrlForActor(actor: IpariRuntimeActor): { url: string; isFullSprite: boolean } {
        const profile = ipariTownStore.data.profiles[actor.id]
        if (!profile) return { url: '', isFullSprite: false }
        const poseAsset =
            profile.sprites?.[actor.pose] ||
            profile.sprites?.normal ||
            profile.sprites?.happy ||
            profile.sprites?.jealous ||
            profile.sprites?.dangling
        if (poseAsset) {
            const resolved = resolveIpariAssetUrl(poseAsset)
            if (resolved) return { url: resolved, isFullSprite: true }
        }
        if (profile.fallbackAvatar) {
            const avatarUrl = resolveIpariAssetUrl(profile.fallbackAvatar)
            if (avatarUrl) return { url: avatarUrl, isFullSprite: false }
        }
        return { url: '', isFullSprite: false }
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
        let lastTs = performance.now()
        const tick = (now: number) => {
            const dt = now - lastTs
            lastTs = now
            stepIpariTownSimulation(dt)
            rafId = requestAnimationFrame(tick)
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

    <!-- 2. Chibi Actors (Depth-sorted against 2.5D Foreground Layers by footY!) -->
    {#each ipariTownStore.actors as actor (actor.id)}
        {@const spriteInfo = getSpriteUrlForActor(actor)}
        {@const subZone =
            actor.state !== 'grabbed' && actor.z < 1.8
                ? getSubmergeZoneAt(room, { x: actor.x, y: actor.y })
                : null}
        {@const walkBobPct =
            actor.state === 'walk' ? Math.abs(Math.sin(actor.walkPhase)) * 1.6 : 0}
        {@const zIndex = actor.state === 'grabbed' ? 920 : Math.max(2, Math.round(actor.y * 10))}
        {@const isSelected = ipariTownStore.selectedActorId === actor.id}

        <div
            class="absolute pointer-events-auto cursor-grab active:cursor-grabbing"
            style="
                left: {actor.x}%;
                top: {actor.y - actor.z - walkBobPct}%;
                height: {room.baseChibiHeightPct}%;
                z-index: {zIndex};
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
            <!-- Ground Shadow (hidden when submerged in onsen or lifted high) -->
            {#if !subZone && actor.state !== 'grabbed'}
                <div
                    class="absolute left-1/2 -bottom-1 -translate-x-1/2 w-[62%] h-[10%] rounded-full bg-black/45 pointer-events-none"
                    style="transform: translateX(-50%) scale({Math.max(0.5, 1 - actor.z * 0.05)});"
                ></div>
            {/if}

            <!-- Sprite Body (clipped at waterline when submerged in Starry Onsen!) -->
            <div
                class="relative h-full flex items-end justify-center"
                style="
                    {subZone
                    ? `clip-path: inset(0 0 ${Math.round((1 - subZone.visibleTopRatio) * 100)}% 0);`
                    : ''}
                    transform: scaleX({actor.facing === 'left' ? -1 : 1});
                "
            >
                {#if spriteInfo.url && spriteInfo.isFullSprite}
                    <img
                        src={spriteInfo.url}
                        alt={actor.name}
                        draggable="false"
                        class="ipari-pixel h-full w-auto max-w-none object-contain pointer-events-none drop-shadow-[0_2px_3px_rgba(0,0,0,0.45)]"
                    />
                {:else}
                    <!-- Cute fallback pixel-badge chibi doll before NAI / custom chibi sprite is set -->
                    <div class="h-full aspect-[3/4] flex flex-col items-center justify-end pb-0.5 pointer-events-none">
                        <div
                            class="w-[76%] aspect-square rounded-xl overflow-hidden border-2 {actor.isPersona
                                ? 'border-emerald-300'
                                : 'border-amber-200'} bg-[#232533] shadow-md flex items-center justify-center"
                        >
                            {#if spriteInfo.url}
                                <img
                                    src={spriteInfo.url}
                                    alt={actor.name}
                                    draggable="false"
                                    class="w-full h-full object-cover"
                                />
                            {:else}
                                <span class="text-xs font-bold text-white/90">
                                    {actor.name.slice(0, 2)}
                                </span>
                            {/if}
                        </div>
                        <div
                            class="w-[46%] h-[24%] -mt-0.5 rounded-b-md border-x-2 border-b-2 {actor.isPersona
                                ? 'bg-emerald-600 border-emerald-200'
                                : 'bg-rose-500 border-amber-100'}"
                        ></div>
                    </div>
                {/if}
            </div>

            <!-- Onsen Waterline Pixel Ripple & Steam when submerged -->
            {#if subZone}
                <div
                    class="ipari-water-ripple absolute left-1/2 -translate-x-1/2 w-[86%] h-[3px] rounded-full pointer-events-none"
                    style="top: {Math.round(subZone.visibleTopRatio * 100 - 1)}%;"
                ></div>
                {#if actor.splashTimerMs > 0}
                    <div
                        class="absolute left-1/2 -translate-x-1/2 text-xs pointer-events-none animate-ping"
                        style="top: {Math.round(subZone.visibleTopRatio * 100 - 12)}%;"
                    >
                        💦
                    </div>
                {/if}
            {/if}

            <!-- Selection ring -->
            {#if isSelected}
                <div
                    class="absolute -inset-1 rounded-xl border border-emerald-300/80 bg-emerald-400/10 pointer-events-none"
                ></div>
            {/if}
        </div>
    {/each}

    <!-- 3. 2.5D Foreground Occlusion Props (Kotatsu, Bar Counter, Booth Table, Onsen Rocks, Bridge Rail) -->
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

    <!-- 4. Top UI Overlay Layer: Speech Bubbles, Emotes, Nameplates & Action Pill (never occluded by furniture!) -->
    {#each ipariTownStore.actors as actor (actor.id)}
        {@const clampedX = Math.max(14, Math.min(86, actor.x))}
        {@const headTopPct = Math.max(8, actor.y - actor.z - room.baseChibiHeightPct)}
        {@const isSelected = ipariTownStore.selectedActorId === actor.id}
        {@const profile = ipariTownStore.data.profiles[actor.id]}

        <!-- Floating Emote Badge -->
        {#if actor.emote && !actor.bubbleText}
            <div
                class="absolute -translate-x-1/2 -translate-y-full pointer-events-none animate-bounce text-sm drop-shadow"
                style="left: {actor.x}%; top: {headTopPct}%; z-index: 940;"
            >
                {actor.emote}
            </div>
        {/if}

        <!-- Cross-Chat Jealousy / Reaction Speech Bubble -->
        {#if actor.bubbleText}
            <div
                class="absolute -translate-x-1/2 -translate-y-full pointer-events-auto max-w-[210px] sm:max-w-[250px] px-2.5 py-1.5 rounded-xl bg-[#181a24]/95 text-[#f7f4ee] border border-white/20 shadow-lg text-[11px] sm:text-xs leading-snug"
                style="left: {clampedX}%; top: {Math.max(12, headTopPct - 1.5)}%; z-index: 955;"
                onclick={(e) => {
                    e.stopPropagation()
                    if (!actor.isPersona) {
                        if (compact && onRequestExpand) onRequestExpand()
                        void openIpariVnDialogue(actor.id)
                    }
                }}
            >
                <div class="flex items-center gap-1 font-bold text-[10px] text-amber-300 mb-0.5">
                    {#if actor.emote}<span>{actor.emote}</span>{/if}
                    <span class="truncate">{actor.name}</span>
                </div>
                <div class="break-keep">{actor.bubbleText}</div>
            </div>
        {/if}

        <!-- Nameplate + Quick Action Pill when tapped -->
        <div
            class="absolute -translate-x-1/2 pointer-events-none flex flex-col items-center"
            style="left: {actor.x}%; top: {Math.min(96, actor.y + 0.6)}%; z-index: 945;"
        >
            <span
                class="px-1.5 py-0.5 rounded-md text-[10px] font-semibold leading-none whitespace-nowrap {actor.isPersona
                    ? 'bg-emerald-950/85 text-emerald-200 border border-emerald-400/30'
                    : 'bg-black/65 text-white/90'}"
            >
                {actor.isPersona ? `🌿 ${actor.name}` : actor.name}
            </span>
        </div>

        {#if isSelected}
            <div
                class="absolute -translate-x-1/2 -translate-y-full flex items-center gap-1 px-1.5 py-1 rounded-full bg-[#151722]/95 border border-emerald-400/45 shadow-xl pointer-events-auto"
                style="left: {clampedX}%; top: {Math.max(11, headTopPct - (actor.bubbleText ? 14 : 2))}%; z-index: 965;"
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
                        <span>대화</span>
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
                        title="이 캐릭터의 본편 채팅방으로 이동"
                    >
                        <BookOpenIcon size={11} />
                        <span>본편</span>
                    </button>
                {/if}
            </div>
        {/if}
    {/each}

    <!-- Subtle Status Indicator while subModel generates cross-chat jealousy script -->
    {#if ipariTownStore.banterGenerating}
        <div
            class="absolute top-2 right-2 px-2.5 py-1 rounded-full bg-black/70 border border-white/15 text-[11px] text-amber-200 flex items-center gap-1.5 pointer-events-none"
            style="z-index: 970;"
        >
            <span class="inline-block w-1.5 h-1.5 rounded-full bg-amber-300 animate-pulse"></span>
            <span>최근 채팅 엿보며 속닥거리는 중…</span>
        </div>
    {/if}
</div>

<style>
    .ipari-pixel {
        image-rendering: pixelated;
        image-rendering: crisp-edges;
    }
    .ipari-water-ripple {
        background: repeating-linear-gradient(
            90deg,
            rgba(225, 255, 255, 0.92) 0px,
            rgba(225, 255, 255, 0.92) 5px,
            rgba(130, 238, 245, 0.45) 5px,
            rgba(130, 238, 245, 0.45) 9px
        );
        box-shadow: 0 1px 4px rgba(110, 240, 250, 0.65);
        animation: ipariRippleShift 1.6s steps(3) infinite;
    }
    @keyframes ipariRippleShift {
        0% {
            transform: translateX(-52%) scaleX(0.96);
        }
        50% {
            transform: translateX(-48%) scaleX(1.04);
        }
        100% {
            transform: translateX(-52%) scaleX(0.96);
        }
    }
</style>
