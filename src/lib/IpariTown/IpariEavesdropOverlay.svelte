<script lang="ts">
    import { onDestroy } from 'svelte'
    import {
        ChevronRightIcon,
        MessageCircleIcon,
        PauseIcon,
        PlayIcon,
        XIcon,
    } from '@lucide/svelte'
    import { getIpariRoom } from 'src/ts/ipariTown/ipariRooms'
    import {
        advanceEavesdropLine,
        closeEavesdropSession,
        ipariTownStore,
        openIpariVnDialogue,
        resolveIpariAssetUrl,
    } from 'src/ts/ipariTown/ipariTownStore.svelte'
    import type {
        IpariChibiPose,
        IpariReactionKind,
        IpariResidentProfile,
    } from 'src/ts/ipariTown/ipariTownTypes'

    let session = $derived(ipariTownStore.eavesdropSession)
    let room = $derived(session ? getIpariRoom(session.huddle.roomId) : null)
    let currentLine = $derived(
        session ? session.huddle.lines[session.currentIndex] ?? null : null
    )
    let isLastLine = $derived(
        session ? session.currentIndex >= session.huddle.lines.length - 1 : true
    )

    let participants = $derived.by(() => {
        if (!session) return []
        return session.huddle.participantIds
            .map((id) => ipariTownStore.data.profiles[id])
            .filter((p): p is IpariResidentProfile => Boolean(p))
    })

    let autoTimer: ReturnType<typeof setInterval> | null = null

    function clearAutoTimer() {
        if (autoTimer) {
            clearInterval(autoTimer)
            autoTimer = null
        }
    }

    $effect(() => {
        clearAutoTimer()
        if (session?.autoPlay) {
            autoTimer = setInterval(() => {
                if (!advanceEavesdropLine()) {
                    clearAutoTimer()
                }
            }, 3400)
        }
        return () => clearAutoTimer()
    })

    onDestroy(() => clearAutoTimer())

    function getSpriteForParticipant(
        profile: IpariResidentProfile,
        isSpeaking: boolean,
        reaction: IpariReactionKind
    ): string {
        let desiredPose: IpariChibiPose = 'normal'
        if (isSpeaking && currentLine) {
            desiredPose = currentLine.pose
        } else if (reaction === 'fume') {
            desiredPose = 'jealous'
        } else if (reaction === 'happy') {
            desiredPose = 'happy'
        }
        const asset =
            profile.sprites?.[desiredPose] ||
            profile.sprites?.normal ||
            profile.sprites?.happy ||
            profile.sprites?.jealous ||
            profile.fallbackAvatar
        return asset ? resolveIpariAssetUrl(asset) : ''
    }

    function reactionEmote(r: IpariReactionKind): string {
        switch (r) {
            case 'shock':
                return '❗'
            case 'fume':
                return '💢'
            case 'blush':
                return '💕'
            case 'happy':
                return '🌸'
            case 'sweat':
                return '💦'
            default:
                return ''
        }
    }

    function reactionLabel(r: IpariReactionKind): string {
        switch (r) {
            case 'shock':
                return '헉!'
            case 'fume':
                return 'ㅂㄷㅂㄷ'
            case 'blush':
                return '움찔'
            case 'happy':
                return '방긋'
            case 'sweat':
                return '식은땀'
            default:
                return ''
        }
    }
</script>

{#if session && currentLine && room}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
        class="fixed inset-0 z-[1260] flex flex-col justify-between bg-black/92 text-[#f7f4ee] overflow-hidden"
        onclick={() => advanceEavesdropLine()}
    >
        <!-- Softly Zoomed Room Backdrop -->
        <img
            src={room.bgUrl}
            alt=""
            aria-hidden="true"
            decoding="async"
            class="absolute inset-0 w-full h-full object-cover scale-115 opacity-28 pointer-events-none"
            style="image-rendering: pixelated;"
        />
        <div
            class="absolute inset-0 bg-gradient-to-t from-[#0d0f18] via-[#0d0f18]/35 to-[#0d0f18]/75 pointer-events-none"
        ></div>

        <!-- Top Spotlight Header -->
        <div
            class="relative z-10 flex items-center justify-between px-4 py-3"
            onclick={(e) => e.stopPropagation()}
        >
            <div class="flex items-center gap-2 min-w-0">
                <span
                    class="px-2.5 py-1 rounded-full bg-amber-500/20 border border-amber-300/40 text-amber-200 text-xs font-semibold"
                >
                    👀 몰래 엿보는 중 · {session.currentIndex + 1}/{session.huddle.lines.length}
                </span>
                {#if session.huddle.topicHint}
                    <span class="text-xs text-white/65 truncate hidden sm:inline">
                        {session.huddle.topicHint}
                    </span>
                {/if}
            </div>

            <div class="flex items-center gap-1.5">
                <button
                    type="button"
                    class="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium"
                    onclick={() => {
                        if (session) session.autoPlay = !session.autoPlay
                    }}
                >
                    {#if session.autoPlay}
                        <PauseIcon size={12} />
                        <span>자동 중지</span>
                    {:else}
                        <PlayIcon size={12} />
                        <span>자동 재생</span>
                    {/if}
                </button>
                <button
                    type="button"
                    class="p-1.5 rounded-xl bg-white/10 hover:bg-rose-500/35 text-white/80 hover:text-white"
                    onclick={() => closeEavesdropSession()}
                    aria-label="엿보기 닫기"
                >
                    <XIcon size={16} />
                </button>
            </div>
        </div>

        <!-- Center Zoomed Character Spotlight Stage (2~3 Chibis reacting live!) -->
        <div class="relative z-10 flex-1 flex items-end justify-center gap-4 sm:gap-10 px-4 pb-4">
            {#each participants as prof, idx (prof.id)}
                {@const isSpeaker = currentLine.speakerId === prof.id}
                {@const isListener = currentLine.listenerId === prof.id}
                {@const reaction = isListener ? currentLine.listenerReaction ?? 'none' : 'none'}
                {@const sprUrl = getSpriteForParticipant(prof, isSpeaker, reaction)}
                {@const rEmote = isSpeaker ? currentLine.emote || '' : reactionEmote(reaction)}
                {@const rLabel = isListener ? reactionLabel(reaction) : ''}

                <div
                    class="relative flex flex-col items-center transition-all duration-300 {isSpeaker
                        ? 'scale-110 z-20'
                        : 'scale-95 opacity-85 z-10'}"
                >
                    <!-- Floating Emote / Reaction Tag -->
                    {#key `${session.currentIndex}:${prof.id}`}
                        {#if rEmote || rLabel}
                            <div
                                class="mb-2 px-2.5 py-0.5 rounded-full text-xs font-bold shadow-lg flex items-center gap-1 {reaction === 'fume'
                                    ? 'bg-rose-600/90 text-white animate-bounce'
                                    : reaction === 'shock'
                                      ? 'bg-amber-400 text-[#181620] animate-bounce'
                                      : 'bg-black/75 border border-white/20 text-amber-200'}"
                            >
                                {#if rEmote}<span>{rEmote}</span>{/if}
                                {#if rLabel}<span>{rLabel}</span>{/if}
                            </div>
                        {:else}
                            <div class="h-6 mb-2"></div>
                        {/if}

                        <!-- Zoomed Chibi Sprite with Live Reaction Animation! -->
                        <div
                            class="relative w-32 h-32 sm:w-44 sm:h-44 flex items-end justify-center {isSpeaker
                                ? 'ipari-react-talk'
                                : reaction === 'shock'
                                  ? 'ipari-react-shock'
                                  : reaction === 'fume'
                                    ? 'ipari-react-fume'
                                    : reaction === 'blush'
                                      ? 'ipari-react-blush'
                                      : reaction === 'happy'
                                        ? 'ipari-react-happy'
                                        : ''}"
                        >
                            {#if sprUrl}
                                <img
                                    src={sprUrl}
                                    alt={prof.name}
                                    class="w-full h-full object-contain drop-shadow-[0_6px_14px_rgba(0,0,0,0.65)]"
                                    style="
                                        image-rendering: pixelated;
                                        transform: scaleX({idx === participants.length - 1 && participants.length > 1 ? -1 : 1});
                                    "
                                />
                            {:else}
                                <div
                                    class="w-24 h-24 rounded-2xl bg-[#25283a] border-2 border-amber-200/60 flex items-center justify-center text-lg font-bold"
                                >
                                    {prof.name.slice(0, 2)}
                                </div>
                            {/if}
                        </div>
                    {/key}

                    <div
                        class="mt-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold {isSpeaker
                            ? 'bg-emerald-500/30 border border-emerald-300/60 text-emerald-100'
                            : 'bg-black/60 text-white/75'}"
                    >
                        {prof.name}
                    </div>
                </div>
            {/each}
        </div>

        <!-- Bottom Eavesdrop Subtitle Box (User just watches, or taps Next!) -->
        <div
            class="relative z-20 mx-auto w-full max-w-2xl px-3 pb-5 sm:pb-6"
            onclick={(e) => e.stopPropagation()}
        >
            <div
                class="rounded-2xl bg-[#131522]/95 border border-white/20 shadow-2xl p-4 sm:p-5 flex flex-col gap-3"
            >
                <div class="flex items-center justify-between gap-2">
                    <span class="text-sm font-bold text-amber-300">
                        {currentLine.speakerName}
                    </span>
                    <button
                        type="button"
                        class="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/8 hover:bg-emerald-600/30 text-[11px] text-white/70 hover:text-emerald-100"
                        onclick={() => {
                            const p1 = session.huddle.participantIds[0]
                            const p2 = session.huddle.participantIds[1]
                            closeEavesdropSession()
                            if (p1) void openIpariVnDialogue(p1, p2)
                        }}
                        title="구경하다가 직접 대화에 끼어들기"
                    >
                        <MessageCircleIcon size={11} />
                        <span>직접 말 걸기</span>
                    </button>
                </div>

                {#key session.currentIndex}
                    <p class="text-sm sm:text-base leading-relaxed text-[#faf8f2] break-keep min-h-[3rem]">
                        “{currentLine.text}”
                    </p>
                {/key}

                <div class="flex items-center justify-between pt-1">
                    <div class="flex gap-1">
                        {#each session.huddle.lines as _, dotIdx (dotIdx)}
                            <span
                                class="h-1.5 rounded-full transition-all {dotIdx === session.currentIndex
                                    ? 'w-5 bg-emerald-400'
                                    : dotIdx < session.currentIndex
                                      ? 'w-1.5 bg-emerald-400/50'
                                      : 'w-1.5 bg-white/20'}"
                            ></span>
                        {/each}
                    </div>

                    <button
                        type="button"
                        class="flex items-center gap-1 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold active:scale-95"
                        onclick={() => advanceEavesdropLine()}
                    >
                        <span>{isLastLine ? '구경 마치기' : '다음 대사'}</span>
                        <ChevronRightIcon size={15} />
                    </button>
                </div>
            </div>
        </div>
    </div>
{/if}

<style>
    .ipari-react-talk {
        animation: ipariTalkPop 0.36s ease-out;
    }
    .ipari-react-shock {
        animation: ipariShockJump 0.45s cubic-bezier(0.2, 1.4, 0.4, 1);
    }
    .ipari-react-fume {
        animation: ipariFumeShake 0.42s linear 2;
    }
    .ipari-react-blush {
        animation: ipariBlushWiggle 0.55s ease-in-out;
    }
    .ipari-react-happy {
        animation: ipariHappyBounce 0.55s ease-in-out 2;
    }

    @keyframes ipariTalkPop {
        0% { transform: translateY(0) scale(1); }
        45% { transform: translateY(-10px) scale(1.04, 0.96); }
        100% { transform: translateY(0) scale(1); }
    }
    @keyframes ipariShockJump {
        0% { transform: translateY(0) scale(1); }
        30% { transform: translateY(-22px) scale(0.92, 1.12); }
        70% { transform: translateY(2px) scale(1.08, 0.92); }
        100% { transform: translateY(0) scale(1); }
    }
    @keyframes ipariFumeShake {
        0%, 100% { transform: translateX(0); }
        20% { transform: translateX(-6px) rotate(-3deg); }
        40% { transform: translateX(6px) rotate(3deg); }
        60% { transform: translateX(-5px) rotate(-2deg); }
        80% { transform: translateX(5px) rotate(2deg); }
    }
    @keyframes ipariBlushWiggle {
        0%, 100% { transform: translateY(0) rotate(0deg); }
        35% { transform: translateY(4px) rotate(-4deg); }
        70% { transform: translateY(2px) rotate(4deg); }
    }
    @keyframes ipariHappyBounce {
        0%, 100% { transform: translateY(0); }
        50% { transform: translateY(-12px); }
    }
</style>
