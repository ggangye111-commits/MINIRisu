<script lang="ts">
    import { onMount } from 'svelte'
    import {
        MessageCircleIcon,
        PaletteIcon,
        SendIcon,
        ShuffleIcon,
        SparklesIcon,
        XIcon,
    } from '@lucide/svelte'
    import { IPARI_ROOMS, getIpariRoom } from 'src/ts/ipariTown/ipariRooms'
    import {
        dropCustomPropOnStage,
        getActiveRoomResidents,
        getRoomResidents,
        ipariTownStore,
        openChibiStudio,
        openEavesdropSession,
        openIpariVnDialogue,
        resolveIpariAssetUrl,
        sendIpariVnUserMessage,
        shuffleAllRooms,
        switchIpariRoom,
        syncResidentsWithDatabaseAsync,
        triggerRoomAmbience,
    } from 'src/ts/ipariTown/ipariTownStore.svelte'
    import type { IpariChibiPose, IpariResidentProfile } from 'src/ts/ipariTown/ipariTownTypes'
    import IpariEavesdropOverlay from './IpariEavesdropOverlay.svelte'
    import IpariTownStage from './IpariTownStage.svelte'

    let userFreeInput = $state('')
    let customEmojiInput = $state('')
    let room = $derived(getIpariRoom(ipariTownStore.data.activeRoomId))
    let activeResidents = $derived(getActiveRoomResidents())
    let activeHuddle = $derived(ipariTownStore.huddlesByRoom[ipariTownStore.data.activeRoomId] ?? null)

    const QUICK_PROPS = [
        { emoji: '🍊', label: '귤' },
        { emoji: '🍰', label: '케이크' },
        { emoji: '☕', label: '따뜻한 커피' },
        { emoji: '🍶', label: '사케' },
        { emoji: '💩', label: '똥' },
        { emoji: '🦖', label: '공룡' },
        { emoji: '💐', label: '꽃다발' },
    ]

    onMount(() => {
        void syncResidentsWithDatabaseAsync()
    })

    function getBestPortraitUrl(profile: IpariResidentProfile | undefined, pose: IpariChibiPose = 'normal'): string {
        if (!profile) return ''
        const spr =
            profile.sprites?.[pose] ||
            profile.sprites?.normal ||
            profile.sprites?.happy ||
            profile.sprites?.jealous ||
            profile.fallbackAvatar
        return spr ? resolveIpariAssetUrl(spr) : ''
    }

    async function handleSendVn() {
        const text = userFreeInput.trim()
        if (!text) return
        userFreeInput = ''
        await sendIpariVnUserMessage(text)
    }

    async function handleDropCustomEmoji() {
        const raw = customEmojiInput.trim()
        if (!raw) return
        customEmojiInput = ''
        // If user typed "💩 똥" or just "🦖", split emoji & optional description cleanly
        const [firstToken, ...rest] = raw.split(/\s+/)
        await dropCustomPropOnStage(firstToken, rest.join(' ') || raw)
    }

    function closeModal() {
        ipariTownStore.eavesdropSession = null
        ipariTownStore.vnSession = null
        ipariTownStore.fullscreenOpen = false
    }
</script>

<div
    class="fixed inset-0 z-[1200] bg-[#0b0c12]/95 backdrop-blur-md flex flex-col text-[#f4f2ec] overflow-hidden"
>
    <!-- Top Control Bar -->
    <header
        class="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-5 py-2.5 border-b border-white/10 bg-[#12141f]"
    >
        <div class="flex items-center gap-2 min-w-0">
            <span class="text-base font-bold tracking-tight">🌿 이파리 타운</span>
            <span class="text-xs text-white/55 truncate hidden md:inline">{room.ambience}</span>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
            <button
                type="button"
                class="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-amber-200 text-xs font-semibold active:scale-95 disabled:opacity-50"
                disabled={ipariTownStore.banterGenerating}
                onclick={() => void triggerRoomAmbience(true)}
            >
                <SparklesIcon size={14} />
                <span>새 수다·혼잣말</span>
            </button>
            <button
                type="button"
                class="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium active:scale-95"
                onclick={() => shuffleAllRooms()}
                title="4개 장소에 주민들을 랜덤하게 새로 흩어 놓습니다"
            >
                <ShuffleIcon size={13} />
                <span>방 셔플</span>
            </button>
            <button
                type="button"
                class="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium active:scale-95"
                onclick={() => openChibiStudio(null)}
            >
                <PaletteIcon size={14} />
                <span>치비 관리</span>
            </button>
            <button
                type="button"
                class="p-1.5 rounded-xl bg-white/10 hover:bg-rose-500/30 text-white/80 hover:text-white transition-colors"
                onclick={closeModal}
                aria-label="이파리 타운 닫기"
            >
                <XIcon size={18} />
            </button>
        </div>
    </header>

    <!-- Main Scrollable Body -->
    <div class="flex-1 overflow-y-auto p-3 sm:p-4 flex flex-col items-center gap-3">
        <!-- Room Tabs with Live Visitor Count Dots & Eavesdrop Alert -->
        <div class="w-full max-w-5xl grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {#each IPARI_ROOMS as r (r.id)}
                {@const active = ipariTownStore.data.activeRoomId === r.id}
                {@const count = getRoomResidents(r.id).length}
                {@const hasHuddle = Boolean(
                    ipariTownStore.huddlesByRoom[r.id] && !ipariTownStore.huddlesByRoom[r.id]?.viewed
                )}
                <button
                    type="button"
                    class="px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border flex items-center justify-between gap-1.5 transition-all active:scale-95 {active
                        ? 'bg-emerald-600/30 border-emerald-400/70 text-emerald-100 shadow'
                        : 'bg-white/5 border-white/10 text-white/70 hover:text-white hover:bg-white/10'}"
                    onclick={() => switchIpariRoom(r.id)}
                >
                    <span class="truncate">{r.badge} · {r.name}</span>
                    <span class="flex items-center gap-1 shrink-0 text-[11px]">
                        {#if hasHuddle}
                            <span class="animate-pulse">💬</span>
                        {/if}
                        <span class={count > 0 ? 'text-emerald-300' : 'text-white/35'}>
                            {count > 0 ? `${count}명` : '빈방'}
                        </span>
                    </span>
                </button>
            {/each}
        </div>

        <!-- Active Eavesdrop Banner if characters in this room are whispering -->
        {#if activeHuddle && !activeHuddle.viewed}
            <button
                type="button"
                class="w-full max-w-5xl px-3.5 py-2 rounded-xl bg-amber-500/18 hover:bg-amber-500/28 border border-amber-400/45 flex items-center justify-between gap-2 text-xs text-amber-100 active:scale-99"
                onclick={() => openEavesdropSession(room.id)}
            >
                <span class="font-semibold">
                    💬 {activeHuddle.participantIds
                        .map((id) => ipariTownStore.data.profiles[id]?.name)
                        .filter(Boolean)
                        .join(' · ')} 쪽에서 무언가 속닥거리고 있어요!
                </span>
                <span class="px-2.5 py-0.5 rounded-full bg-amber-400 text-[#181620] font-bold shrink-0">
                    👀 확대해서 엿보기
                </span>
            </button>
        {/if}

        <!-- Stage Container -->
        <div class="relative w-full max-w-5xl">
            <IpariTownStage compact={false} />

            <!-- Direct Visual Novel Free Dialogue Overlay (when user taps [말 걸기]) -->
            {#if ipariTownStore.vnSession}
                {@const session = ipariTownStore.vnSession}
                {@const primary = ipariTownStore.data.profiles[session.primaryResidentId]}
                {@const secondary = session.secondaryResidentId
                    ? ipariTownStore.data.profiles[session.secondaryResidentId]
                    : undefined}
                {@const latestCharTurn = [...session.turns].reverse().find((t) => t.role === 'char')}
                {@const primaryPose =
                    latestCharTurn?.speakerId === primary?.id && latestCharTurn?.pose
                        ? latestCharTurn.pose
                        : 'normal'}
                {@const secondaryPose =
                    latestCharTurn?.speakerId === secondary?.id && latestCharTurn?.pose
                        ? latestCharTurn.pose
                        : 'jealous'}
                {@const primaryImg = getBestPortraitUrl(primary, primaryPose)}
                {@const secondaryImg = getBestPortraitUrl(secondary, secondaryPose)}

                <div
                    class="mt-3 sm:mt-0 sm:absolute sm:inset-x-3 sm:bottom-3 z-[980] rounded-2xl bg-[#11131d]/95 border border-emerald-400/35 shadow-2xl p-3 sm:p-4 flex flex-col gap-2.5 backdrop-blur-md"
                >
                    <div class="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                        <div class="flex items-center gap-2.5 min-w-0">
                            {#if primaryImg}
                                <img
                                    src={primaryImg}
                                    alt={primary?.name}
                                    class="w-12 h-12 rounded-xl object-contain bg-white/5 border border-emerald-300/40 p-0.5 shrink-0"
                                    style="image-rendering: pixelated;"
                                />
                            {/if}
                            {#if secondary && secondaryImg}
                                <img
                                    src={secondaryImg}
                                    alt={secondary.name}
                                    class="w-10 h-10 rounded-xl object-contain bg-white/5 border border-amber-300/35 p-0.5 shrink-0"
                                    style="image-rendering: pixelated;"
                                />
                            {/if}
                            <div class="min-w-0">
                                <div class="text-sm font-bold text-emerald-200 truncate">
                                    {primary?.name || '대화'}
                                    {#if secondary}
                                        <span class="text-xs font-normal text-amber-200/85">
                                            · {secondary.name} 동석 중
                                        </span>
                                    {/if}
                                </div>
                                <div class="text-[11px] text-white/55 truncate">
                                    {room.name} · 보조모델 자유 미연시 대화
                                </div>
                            </div>
                        </div>

                        <button
                            type="button"
                            class="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-white/80"
                            onclick={() => {
                                ipariTownStore.vnSession = null
                            }}
                        >
                            대화 닫기
                        </button>
                    </div>

                    <div class="max-h-44 sm:max-h-48 overflow-y-auto flex flex-col gap-2 pr-1">
                        {#each session.turns as turn, idx (idx)}
                            {#if turn.role === 'user'}
                                <div class="self-end max-w-[85%] px-3 py-1.5 rounded-2xl rounded-br-sm bg-emerald-600/30 border border-emerald-400/35 text-xs sm:text-sm text-emerald-50">
                                    {turn.text}
                                </div>
                            {:else}
                                <div class="self-start max-w-[92%] px-3 py-2 rounded-2xl rounded-bl-sm bg-white/8 border border-white/12 text-xs sm:text-sm leading-relaxed text-[#f7f5f0]">
                                    <div class="text-[11px] font-bold text-amber-300 mb-0.5">
                                        {turn.speakerName}
                                    </div>
                                    <div class="break-keep">{turn.text}</div>
                                </div>
                            {/if}
                        {/each}

                        {#if session.busy}
                            <div class="text-xs text-amber-200/80 animate-pulse px-1">
                                대답을 고르는 중…
                            </div>
                        {/if}
                        {#if session.error}
                            <div class="text-xs text-rose-300 bg-rose-950/50 border border-rose-400/30 rounded-xl px-3 py-2">
                                {session.error}
                            </div>
                        {/if}
                    </div>

                    {#if !session.busy && session.suggestedChoices.length > 0}
                        <div class="flex flex-wrap gap-1.5">
                            {#each session.suggestedChoices as choice (choice)}
                                <button
                                    type="button"
                                    class="px-3 py-1.5 rounded-xl bg-white/8 hover:bg-emerald-600/25 border border-white/15 hover:border-emerald-400/45 text-xs text-left text-white/90 transition-all active:scale-98"
                                    onclick={() => void sendIpariVnUserMessage(choice)}
                                >
                                    ▸ {choice}
                                </button>
                            {/each}
                        </div>
                    {/if}

                    <form
                        class="flex items-center gap-2"
                        onsubmit={(e) => {
                            e.preventDefault()
                            void handleSendVn()
                        }}
                    >
                        <input
                            type="text"
                            bind:value={userFreeInput}
                            disabled={session.busy}
                            placeholder="{primary?.name || '캐릭터'}에게 자유롭게 말 걸기…"
                            class="flex-1 px-3 py-2 rounded-xl bg-black/45 border border-white/15 focus:border-emerald-400/60 focus:outline-none text-xs sm:text-sm text-white placeholder:text-white/35"
                        />
                        <button
                            type="submit"
                            disabled={session.busy || !userFreeInput.trim()}
                            class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs sm:text-sm font-semibold flex items-center gap-1 active:scale-95"
                        >
                            <SendIcon size={14} />
                            <span>전송</span>
                        </button>
                    </form>
                </div>
            {/if}
        </div>

        <!-- Custom Emoji Prop Drop Tray (💩, 🦖, anything user types!) -->
        <div class="w-full max-w-5xl rounded-2xl bg-white/5 border border-white/10 p-3 flex flex-col gap-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs font-bold text-white/85">
                    🎁 바닥에 소품·이모티콘 놓아 주기 (애들이 몰려와서 반응해요!)
                </span>
                <form
                    class="flex items-center gap-1.5"
                    onsubmit={(e) => {
                        e.preventDefault()
                        void handleDropCustomEmoji()
                    }}
                >
                    <input
                        type="text"
                        bind:value={customEmojiInput}
                        disabled={ipariTownStore.propReacting}
                        placeholder="이모지 직접 입력 (예: 💩 🦖 💍)"
                        class="w-44 sm:w-56 px-2.5 py-1 rounded-lg bg-[#0d0f18] border border-white/15 text-xs text-white placeholder:text-white/35"
                    />
                    <button
                        type="submit"
                        disabled={ipariTownStore.propReacting || !customEmojiInput.trim()}
                        class="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold active:scale-95"
                    >
                        놓기
                    </button>
                </form>
            </div>
            <div class="flex flex-wrap gap-1.5">
                {#each QUICK_PROPS as item (item.emoji)}
                    <button
                        type="button"
                        disabled={ipariTownStore.propReacting}
                        class="px-2.5 py-1 rounded-xl bg-white/8 hover:bg-amber-500/20 border border-white/12 text-xs flex items-center gap-1 active:scale-95 disabled:opacity-45"
                        onclick={() => void dropCustomPropOnStage(item.emoji, item.label)}
                    >
                        <span>{item.emoji}</span>
                        <span class="text-white/75">{item.label}</span>
                    </button>
                {/each}
            </div>
        </div>

        <!-- Bottom Bar: Current Room Visitors & Eavesdrop Guide -->
        <div class="w-full max-w-5xl rounded-2xl bg-white/5 border border-white/10 p-3">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span class="text-xs font-bold text-white/80">
                    이 방에 있는 주민 ({activeResidents.length}명) · 탭하면 직접 말 걸기
                </span>
                <span class="text-[11px] text-white/45">
                    치비를 꾸꾹 집어 다른 치비 옆에 놓으면 즉석 수다가 시작돼요
                </span>
            </div>
            <div class="flex flex-wrap gap-1.5">
                {#each activeResidents as res (res.id)}
                    {@const thumb = getBestPortraitUrl(res, 'normal')}
                    <button
                        type="button"
                        class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/8 hover:bg-emerald-600/25 border border-white/12 text-xs font-medium transition-all active:scale-95"
                        onclick={() => void openIpariVnDialogue(res.id)}
                    >
                        {#if thumb}
                            <img
                                src={thumb}
                                alt={res.name}
                                class="w-5 h-5 rounded-md object-contain bg-black/30"
                                style="image-rendering: pixelated;"
                            />
                        {/if}
                        <span>{res.name}</span>
                        <MessageCircleIcon size={11} class="text-emerald-300" />
                    </button>
                {/each}
                <button
                    type="button"
                    class="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/12 border border-dashed border-white/25 text-xs text-white/75"
                    onclick={() => openChibiStudio(null)}
                >
                    + 주민·치비 설정
                </button>
            </div>
        </div>
    </div>

    <!-- Zoomed Animal-Crossing Eavesdrop Focus Mode Overlay! -->
    <IpariEavesdropOverlay />
</div>
