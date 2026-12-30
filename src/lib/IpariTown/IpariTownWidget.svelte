<script lang="ts">
    import { onMount } from 'svelte'
    import {
        ChevronDownIcon,
        ChevronUpIcon,
        Maximize2Icon,
        PaletteIcon,
        ShuffleIcon,
        SparklesIcon,
    } from '@lucide/svelte'
    import { ebookStealthState } from 'src/ts/gui/ebookStealthMode.svelte'
    import { IPARI_ROOMS } from 'src/ts/ipariTown/ipariRooms'
    import {
        ensureIpariTownLoaded,
        getRoomResidents,
        ipariTownStore,
        openChibiStudio,
        scheduleIpariTownSave,
        shuffleAllRooms,
        switchIpariRoom,
        triggerRoomAmbience,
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
                    💬 버블 탭 엿보기 · 꾸꾹 합석 · 소품 던지기
                </span>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
                <button
                    type="button"
                    class="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 text-xs font-medium transition-all active:scale-95 disabled:opacity-50"
                    disabled={ipariTownStore.banterGenerating}
                    onclick={() => void triggerRoomAmbience(true)}
                    title="이 방 애들의 새 혼잣말과 수다 이벤트를 만듭니다"
                >
                    <SparklesIcon size={13} />
                    <span>새 수다</span>
                </button>
                <button
                    type="button"
                    class="flex items-center gap-1 px-2 py-1 rounded-lg bg-selected/40 hover:bg-selected border border-darkborderc/60 text-textcolor2 hover:text-textcolor text-xs transition-all active:scale-95"
                    onclick={() => shuffleAllRooms()}
                    title="4개 장소에 주민들을 랜덤하게 다시 흩어 놓습니다"
                >
                    <ShuffleIcon size={12} />
                </button>
                <button
                    type="button"
                    class="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-selected/50 hover:bg-selected border border-darkborderc/60 text-textcolor text-xs font-medium transition-all active:scale-95"
                    onclick={() => openChibiStudio(null)}
                >
                    <PaletteIcon size={13} />
                    <span>치비</span>
                </button>
                <button
                    type="button"
                    class="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-400/35 text-emerald-200 text-xs font-semibold transition-all active:scale-95"
                    onclick={() => {
                        ipariTownStore.fullscreenOpen = true
                    }}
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
            <!-- 4 Room Switcher Buttons with live resident dots & huddle indicator -->
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-1.5 mt-2.5 mb-2.5">
                {#each IPARI_ROOMS as r (r.id)}
                    {@const active = ipariTownStore.data.activeRoomId === r.id}
                    {@const count = getRoomResidents(r.id).length}
                    {@const hasHuddle = Boolean(
                        ipariTownStore.huddlesByRoom[r.id] && !ipariTownStore.huddlesByRoom[r.id]?.viewed
                    )}
                    <button
                        type="button"
                        class="px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center justify-between gap-1 transition-all active:scale-95 {active
                            ? 'bg-emerald-600/25 border-emerald-400/60 text-emerald-100 shadow-sm'
                            : 'bg-bgcolor/60 border-darkborderc/50 text-textcolor2 hover:text-textcolor hover:bg-selected/40'}"
                        onclick={() => switchIpariRoom(r.id)}
                    >
                        <span class="truncate">{r.badge}</span>
                        <span class="flex items-center gap-0.5 shrink-0 text-[10px]">
                            {#if hasHuddle}
                                <span class="animate-pulse">💬</span>
                            {/if}
                            {#if count > 0}
                                <span class="text-emerald-300/90">{'•'.repeat(Math.min(3, count))}</span>
                            {:else}
                                <span class="text-textcolor2/40">빈방</span>
                            {/if}
                        </span>
                    </button>
                {/each}
            </div>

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
