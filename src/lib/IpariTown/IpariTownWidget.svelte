<script lang="ts">
    import { onMount } from 'svelte'
    import {
        ChevronDownIcon,
        ChevronUpIcon,
        FlameIcon,
        Maximize2Icon,
        PaletteIcon,
    } from '@lucide/svelte'
    import { ebookStealthState } from 'src/ts/gui/ebookStealthMode.svelte'
    import { IPARI_ROOMS } from 'src/ts/ipariTown/ipariRooms'
    import {
        ensureIpariTownLoaded,
        ipariTownStore,
        openChibiStudio,
        scheduleIpariTownSave,
        switchIpariRoom,
        triggerCrossChatBanter,
    } from 'src/ts/ipariTown/ipariTownStore.svelte'
    import IpariTownStage from './IpariTownStage.svelte'

    onMount(() => {
        void ensureIpariTownLoaded()
    })

    function toggleCollapsed() {
        ipariTownStore.data.homeWidgetCollapsed = !ipariTownStore.data.homeWidgetCollapsed
        scheduleIpariTownSave()
    }
</script>

{#if !ebookStealthState.enabled}
    <section
        class="w-full mb-5 rounded-2xl bg-darkbg/90 border border-darkborderc/70 p-3 shadow-sm text-textcolor"
    >
        <!-- Top Header Row -->
        <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
                <span class="text-sm font-bold tracking-tight flex items-center gap-1.5">
                    <span>🌿 이파리 타운</span>
                </span>
                <span class="text-[11px] text-textcolor2 hidden sm:inline">
                    치비 꾸꾹 잡기 · 바닥 탭 이동 · 말풍선 탭 대화
                </span>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
                <button
                    type="button"
                    class="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 text-xs font-medium transition-all active:scale-95 disabled:opacity-50"
                    disabled={ipariTownStore.banterGenerating}
                    onclick={() => void triggerCrossChatBanter(true)}
                    title="최근 채팅을 서로 나눠 읽고 질투·신경전 대화를 시작합니다"
                >
                    <FlameIcon size={13} />
                    <span>신경전</span>
                </button>
                <button
                    type="button"
                    class="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-selected/50 hover:bg-selected border border-darkborderc/60 text-textcolor text-xs font-medium transition-all active:scale-95"
                    onclick={() => openChibiStudio(null)}
                    title="치비 도트 업로드 · NAI 생성 · 마을 고정 주민 관리"
                >
                    <PaletteIcon size={13} />
                    <span>치비 관리</span>
                </button>
                <button
                    type="button"
                    class="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-400/35 text-emerald-200 text-xs font-semibold transition-all active:scale-95"
                    onclick={() => {
                        ipariTownStore.fullscreenOpen = true
                    }}
                    title="전체화면 미연시 라운지로 크게 열기"
                >
                    <Maximize2Icon size={13} />
                    <span>크게</span>
                </button>
                <button
                    type="button"
                    class="p-1 rounded-lg hover:bg-selected/60 text-textcolor2 hover:text-textcolor transition-colors"
                    onclick={toggleCollapsed}
                    aria-label={ipariTownStore.data.homeWidgetCollapsed ? '이파리 타운 펼치기' : '이파리 타운 접기'}
                >
                    {#if ipariTownStore.data.homeWidgetCollapsed}
                        <ChevronDownIcon size={16} />
                    {:else}
                        <ChevronUpIcon size={16} />
                    {/if}
                </button>
            </div>
        </div>

        {#if !ipariTownStore.data.homeWidgetCollapsed}
            <!-- 4 Room Switcher Buttons (wrapped cleanly, no horizontal scroll trap) -->
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-1.5 mt-2.5 mb-2.5">
                {#each IPARI_ROOMS as r (r.id)}
                    {@const active = ipariTownStore.data.activeRoomId === r.id}
                    <button
                        type="button"
                        class="px-2.5 py-1.5 rounded-xl text-xs font-semibold border text-left truncate transition-all active:scale-95 {active
                            ? 'bg-emerald-600/25 border-emerald-400/60 text-emerald-100 shadow-sm'
                            : 'bg-bgcolor/60 border-darkborderc/50 text-textcolor2 hover:text-textcolor hover:bg-selected/40'}"
                        onclick={() => switchIpariRoom(r.id)}
                    >
                        {r.badge} · {r.name}
                    </button>
                {/each}
            </div>

            <!-- Live Compact Pixel Stage (render only when fullscreen modal isn't open so 1 loop runs at a time) -->
            {#if ipariTownStore.loaded && !ipariTownStore.fullscreenOpen}
                <IpariTownStage
                    compact={true}
                    onRequestExpand={() => {
                        ipariTownStore.fullscreenOpen = true
                    }}
                />
            {/if}
        {/if}
    </section>
{/if}
