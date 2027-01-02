<script lang="ts">
    import {
        ImageIcon,
        MusicIcon,
        PinIcon,
        PlusIcon,
        RefreshCwIcon,
        SlidersIcon,
        Trash2Icon,
        UserIcon,
        Volume2Icon,
        VolumeXIcon,
        XIcon,
    } from "@lucide/svelte";
    import { getFileSrc } from "src/ts/globalApi.svelte";
    import type { character } from "src/ts/storage/database.svelte";
    import { importBgmTrackFile, vnAudioEngine } from "src/ts/vn/vnAudioEngine";
    import type { BotVnAssetIndex } from "src/ts/vn/vnAssetResolver";
    import {
        generateAndCacheVnBackground,
        generateAndCacheVnStanding,
    } from "src/ts/vn/vnImageGenerator";
    import { normalizeVnKey } from "src/ts/vn/vnProtocol";
    import {
        deleteCachedBackground,
        deleteCachedStanding,
        removeBgmTrackFromLibrary,
        setPinnedBackgroundForBot,
        updateBgmTrackMood,
        updateVnSettings,
        vnEngineState,
    } from "src/ts/vn/vnStore.svelte";
    import {
        VN_BGM_MOODS,
        VN_BGM_MOOD_LABELS,
        VN_EMOTIONS,
        VN_EMOTION_META,
        type VnBgmMoodId,
        type VnEmotionId,
        type VnStandingActorState,
        type VnTimeOfDay,
    } from "src/ts/vn/vnTypes";

    interface Props {
        botId: string
        char: character | null | undefined
        botIndex: BotVnAssetIndex
        activeActors: VnStandingActorState[]
        currentLocation: string
        currentTimeOfDay: VnTimeOfDay
        onSelectBgUrl: (url: string, label: string) => void
        onStandingUpdated: () => void
        onSelectBgmTrack: (trackKey: string, title: string, assetPath: string) => void
        onClose: () => void
    }

    let {
        botId,
        char,
        botIndex,
        activeActors,
        currentLocation,
        currentTimeOfDay,
        onSelectBgUrl,
        onStandingUpdated,
        onSelectBgmTrack,
        onClose,
    }: Props = $props()

    let tab = $state<'bg' | 'standing' | 'bgm' | 'settings'>('bg')
    let customBgInput = $state('')
    let customBgTime = $state<VnTimeOfDay>('unknown')
    let bgBusy = $state(false)
    let standingBusyKey = $state('')
    let bgmUploadMood = $state<VnBgmMoodId>('daily')
    let bgmBusy = $state(false)
    let errorMsg = $state('')
    let bgPreviewUrls = $state<Record<string, string>>({})
    let standingPreviewUrls = $state<Record<string, string>>({})

    let visibleBgs = $derived.by(() => {
        vnEngineState.revision
        return vnEngineState.cache.backgrounds
            .filter((b) => !b.botId || b.botId === botId || vnEngineState.settings.shareBgCacheAcrossBots)
            .slice()
            .reverse()
    })

    let visibleStandings = $derived.by(() => {
        vnEngineState.revision
        return vnEngineState.cache.standings
            .filter((s) => s.botId === botId)
            .slice()
            .reverse()
    })

    let pinnedBgKey = $derived.by(() => {
        vnEngineState.revision
        return vnEngineState.cache.pinnedBgByBot[botId] ?? ''
    })

    $effect(() => {
        const list = visibleBgs
        let cancelled = false
        void (async () => {
            for (const item of list) {
                if (bgPreviewUrls[item.assetId]) continue
                try {
                    const url = await getFileSrc(item.assetId)
                    if (!cancelled && url) {
                        bgPreviewUrls = { ...bgPreviewUrls, [item.assetId]: url }
                    }
                } catch {}
            }
        })()
        return () => {
            cancelled = true
        }
    })

    $effect(() => {
        const list = visibleStandings
        let cancelled = false
        void (async () => {
            for (const item of list) {
                if (standingPreviewUrls[item.assetId]) continue
                try {
                    const url = await getFileSrc(item.assetId)
                    if (!cancelled && url) {
                        standingPreviewUrls = { ...standingPreviewUrls, [item.assetId]: url }
                    }
                } catch {}
            }
        })()
        return () => {
            cancelled = true
        }
    })

    async function handleGenerateBg(forceRegenerate: boolean) {
        if (bgBusy) return
        const loc = customBgInput.trim() || currentLocation || 'cozy atmospheric room'
        const tod = customBgTime !== 'unknown' ? customBgTime : currentTimeOfDay
        bgBusy = true
        errorMsg = ''
        try {
            const entry = await generateAndCacheVnBackground({
                botId,
                location: loc,
                timeOfDay: tod,
                forceRegenerate,
            })
            const url = await getFileSrc(entry.assetId)
            if (url) {
                bgPreviewUrls = { ...bgPreviewUrls, [entry.assetId]: url }
                onSelectBgUrl(url, entry.label)
            }
            customBgInput = ''
        } catch (err: any) {
            errorMsg = err?.message || '배경 생성에 실패했어요.'
        } finally {
            bgBusy = false
        }
    }

    async function handleGenerateStanding(charName: string, emotion: VnEmotionId) {
        const key = `${charName}::${emotion}`
        if (standingBusyKey) return
        standingBusyKey = key
        errorMsg = ''
        try {
            const entry = await generateAndCacheVnStanding({
                botId,
                char,
                charName,
                emotion,
                forceRegenerate: true,
            })
            const url = await getFileSrc(entry.assetId)
            if (url) {
                standingPreviewUrls = { ...standingPreviewUrls, [entry.assetId]: url }
            }
            onStandingUpdated()
        } catch (err: any) {
            errorMsg = err?.message || '스탠딩 생성에 실패했어요.'
        } finally {
            standingBusyKey = ''
        }
    }

    async function handleBgmFileChange(e: Event) {
        const input = e.currentTarget as HTMLInputElement
        const files = input.files
        if (!files || files.length === 0) return
        bgmBusy = true
        errorMsg = ''
        try {
            for (const file of Array.from(files)) {
                await importBgmTrackFile(file, bgmUploadMood)
            }
        } catch (err: any) {
            errorMsg = err?.message || '오디오 파일을 추가하지 못했어요.'
        } finally {
            bgmBusy = false
            input.value = ''
        }
    }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="vnd-backdrop" onclick={(e) => { e.stopPropagation(); onClose() }}>
    <div class="vnd-sheet" onclick={(e) => e.stopPropagation()}>
        <header class="vnd-head">
            <div class="vnd-tabs">
                <button type="button" class="vnd-tab" class:active={tab === 'bg'} onclick={() => (tab = 'bg')}>
                    <ImageIcon size={14} /><span>배경</span>
                </button>
                <button type="button" class="vnd-tab" class:active={tab === 'standing'} onclick={() => (tab = 'standing')}>
                    <UserIcon size={14} /><span>스탠딩</span>
                </button>
                <button type="button" class="vnd-tab" class:active={tab === 'bgm'} onclick={() => (tab = 'bgm')}>
                    <MusicIcon size={14} /><span>브금</span>
                </button>
                <button type="button" class="vnd-tab" class:active={tab === 'settings'} onclick={() => (tab = 'settings')}>
                    <SlidersIcon size={14} /><span>설정</span>
                </button>
            </div>
            <button type="button" class="vnd-close" onclick={onClose} aria-label="닫기">
                <XIcon size={16} />
            </button>
        </header>

        {#if errorMsg}
            <div class="vnd-err">{errorMsg}</div>
        {/if}

        <div class="vnd-body">
            {#if tab === 'bg'}
                <div class="vnd-card">
                    <div class="vnd-row-between">
                        <span class="vnd-label">현재 장면: <b>{currentLocation || '미지정'}</b></span>
                        <button
                            type="button"
                            class="vnd-btn vnd-btn-accent"
                            disabled={bgBusy}
                            onclick={() => handleGenerateBg(true)}
                        >
                            <RefreshCwIcon size={13} class={bgBusy ? 'vnd-spin' : ''} />
                            <span>{bgBusy ? '생성 중…' : '지금 배경 다시 뽑기'}</span>
                        </button>
                    </div>
                    <div class="vnd-input-row">
                        <input
                            type="text"
                            class="vnd-input"
                            bind:value={customBgInput}
                            placeholder="직접 장소 입력 (예: 비 오는 밤 카페, 학교 옥상 노을)"
                        />
                        <select class="vnd-select" bind:value={customBgTime}>
                            <option value="unknown">시간 자동</option>
                            <option value="morning">아침</option>
                            <option value="day">낮</option>
                            <option value="sunset">노을</option>
                            <option value="night">밤</option>
                            <option value="rain">비</option>
                        </select>
                        <button
                            type="button"
                            class="vnd-btn"
                            disabled={bgBusy}
                            onclick={() => handleGenerateBg(false)}
                        >
                            뽑기
                        </button>
                    </div>
                </div>

                {#if botIndex.backgrounds.length > 0}
                    <h5 class="vnd-sec-title">봇 내장 배경 ({botIndex.backgrounds.length})</h5>
                    <div class="vnd-chip-list">
                        {#each botIndex.backgrounds as bg (bg.assetName)}
                            <button
                                type="button"
                                class="vnd-pill"
                                onclick={async () => {
                                    const url = await getFileSrc(bg.assetPath)
                                    if (url) onSelectBgUrl(url, bg.locationKey)
                                }}
                            >
                                {bg.locationKey}{bg.timeOfDay !== 'unknown' ? ` · ${bg.timeOfDay}` : ''}
                            </button>
                        {/each}
                    </div>
                {/if}

                <h5 class="vnd-sec-title">저장된 실시간 배경 캐시 ({visibleBgs.length})</h5>
                {#if visibleBgs.length === 0}
                    <p class="vnd-empty">아직 저장된 배경이 없어요. 위에서 장소를 뽑거나 자동 생성을 켜 두면 여기에 차곡차곡 모여요.</p>
                {:else}
                    <div class="vnd-bg-grid">
                        {#each visibleBgs as bg (bg.key + (bg.botId ?? ''))}
                            <div class="vnd-bg-item" class:pinned={pinnedBgKey === bg.key}>
                                <button
                                    type="button"
                                    class="vnd-bg-thumb-btn"
                                    onclick={async () => {
                                        const url = bgPreviewUrls[bg.assetId] || (await getFileSrc(bg.assetId))
                                        if (url) onSelectBgUrl(url, bg.label)
                                    }}
                                >
                                    {#if bgPreviewUrls[bg.assetId]}
                                        <img src={bgPreviewUrls[bg.assetId]} alt={bg.label} class="vnd-bg-thumb" />
                                    {:else}
                                        <div class="vnd-bg-placeholder">…</div>
                                    {/if}
                                    <span class="vnd-bg-cap">{bg.label}</span>
                                </button>
                                <div class="vnd-bg-actions">
                                    <button
                                        type="button"
                                        class="vnd-mini-icon"
                                        class:active={pinnedBgKey === bg.key}
                                        title="이 봇 기본 배경으로 고정"
                                        onclick={() =>
                                            setPinnedBackgroundForBot(
                                                botId,
                                                pinnedBgKey === bg.key ? null : bg.key,
                                            )}
                                    >
                                        <PinIcon size={12} />
                                    </button>
                                    <button
                                        type="button"
                                        class="vnd-mini-icon"
                                        title="배경 캐시 삭제"
                                        onclick={() => deleteCachedBackground(bg.key, bg.botId)}
                                    >
                                        <Trash2Icon size={12} />
                                    </button>
                                </div>
                            </div>
                        {/each}
                    </div>
                {/if}
            {:else if tab === 'standing'}
                <h5 class="vnd-sec-title">현재 무대 캐릭터 ({activeActors.length})</h5>
                {#if activeActors.length === 0}
                    <p class="vnd-empty">아직 무대에 올라온 화자가 없어요.</p>
                {:else}
                    {#each activeActors as actor (actor.name)}
                        <div class="vnd-card">
                            <div class="vnd-row-between">
                                <span class="vnd-label">
                                    <b>{actor.name}</b>
                                    <small class="vnd-sub">({actor.source === 'bot-asset' ? '봇 전용' : actor.source === 'cache' || actor.source === 'generated' ? 'NAI 캐시' : '초상화 폴백'})</small>
                                </span>
                                <span class="vnd-sub">현재: {VN_EMOTION_META[actor.emotion]?.label ?? actor.emotion}</span>
                            </div>
                            <div class="vnd-emo-grid">
                                {#each VN_EMOTIONS as emo (emo)}
                                    {@const busyThis = standingBusyKey === `${actor.name}::${emo}`}
                                    <button
                                        type="button"
                                        class="vnd-emo-chip"
                                        class:active={actor.emotion === emo}
                                        disabled={Boolean(standingBusyKey)}
                                        onclick={() => handleGenerateStanding(actor.name, emo)}
                                        title="탭하면 이 표정 투명 스탠딩을 NAI로 생성/갱신"
                                    >
                                        {busyThis ? '생성중…' : VN_EMOTION_META[emo].label}
                                    </button>
                                {/each}
                            </div>
                        </div>
                    {/each}
                {/if}

                <h5 class="vnd-sec-title">저장된 투명 스탠딩 캐시 ({visibleStandings.length})</h5>
                {#if visibleStandings.length === 0}
                    <p class="vnd-empty">위 표정 칩을 누르거나 자동 스탠딩 생성을 켜면 투명 PNG 스탠딩이 여기에 저장돼요.</p>
                {:else}
                    <div class="vnd-standing-grid">
                        {#each visibleStandings as st (st.key)}
                            <div class="vnd-standing-item">
                                {#if standingPreviewUrls[st.assetId]}
                                    <img src={standingPreviewUrls[st.assetId]} alt={st.charName} class="vnd-standing-thumb" />
                                {/if}
                                <div class="vnd-standing-meta">
                                    <span>{st.charName} · {VN_EMOTION_META[st.emotion]?.label ?? st.emotion}</span>
                                    <button
                                        type="button"
                                        class="vnd-mini-icon"
                                        onclick={async () => {
                                            await deleteCachedStanding(st.key)
                                            onStandingUpdated()
                                        }}
                                        aria-label="스탠딩 삭제"
                                    >
                                        <Trash2Icon size={12} />
                                    </button>
                                </div>
                            </div>
                        {/each}
                    </div>
                {/if}
            {:else if tab === 'bgm'}
                <div class="vnd-card">
                    <div class="vnd-row-between">
                        <span class="vnd-label">
                            {vnEngineState.runtime.activeBgmTitle
                                ? `재생 중: ${vnEngineState.runtime.activeBgmTitle}`
                                : '재생 중인 브금 없음'}
                        </span>
                        <div class="vnd-inline">
                            <button
                                type="button"
                                class="vnd-btn"
                                onclick={() => vnAudioEngine.setMuted(!vnEngineState.runtime.activeBgmMuted)}
                            >
                                {#if vnEngineState.runtime.activeBgmMuted}
                                    <VolumeXIcon size={13} /><span>음소거 해제</span>
                                {:else}
                                    <Volume2Icon size={13} /><span>음소거</span>
                                {/if}
                            </button>
                            <button type="button" class="vnd-btn" onclick={() => vnAudioEngine.stop(true)}>정지</button>
                        </div>
                    </div>
                    <label class="vnd-slider-row">
                        <span>볼륨 ({Math.round(vnEngineState.settings.bgmVolume * 100)}%)</span>
                        <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            value={vnEngineState.settings.bgmVolume}
                            oninput={(e) => {
                                const v = Number((e.currentTarget as HTMLInputElement).value)
                                updateVnSettings({ bgmVolume: v })
                                vnAudioEngine.setVolume(v)
                            }}
                        />
                    </label>
                </div>

                {#if botIndex.bgms.length > 0}
                    <h5 class="vnd-sec-title">봇 전용 브금 ({botIndex.bgms.length})</h5>
                    <div class="vnd-track-list">
                        {#each botIndex.bgms as tr (tr.assetName)}
                            <button
                                type="button"
                                class="vnd-track-row"
                                onclick={() => onSelectBgmTrack(`bot:${tr.trackKey}`, tr.trackKey, tr.assetPath)}
                            >
                                <span>▶ {tr.trackKey}</span>
                                {#if tr.mood}<small>{VN_BGM_MOOD_LABELS[tr.mood]}</small>{/if}
                            </button>
                        {/each}
                    </div>
                {/if}

                <div class="vnd-card">
                    <div class="vnd-row-between">
                        <span class="vnd-label">공용 BGM 라이브러리 추가 (.mp3 / .ogg / .m4a)</span>
                    </div>
                    <div class="vnd-input-row">
                        <select class="vnd-select" bind:value={bgmUploadMood}>
                            {#each VN_BGM_MOODS as m (m)}
                                <option value={m}>{VN_BGM_MOOD_LABELS[m]}</option>
                            {/each}
                        </select>
                        <label class="vnd-btn vnd-btn-accent vnd-file-btn">
                            <PlusIcon size={13} />
                            <span>{bgmBusy ? '저장 중…' : '오디오 파일 추가'}</span>
                            <input
                                type="file"
                                accept="audio/*,.mp3,.ogg,.wav,.m4a,.opus"
                                multiple
                                onchange={handleBgmFileChange}
                                hidden
                            />
                        </label>
                    </div>
                </div>

                <h5 class="vnd-sec-title">등록된 공용 브금 ({vnEngineState.cache.bgmLibrary.length})</h5>
                {#if vnEngineState.cache.bgmLibrary.length === 0}
                    <p class="vnd-empty">분위기별 공용 브금을 등록해 두면 전용 브금이 없는 모든 봇에서도 장면에 맞춰 자동으로 흘러요.</p>
                {:else}
                    <div class="vnd-track-list">
                        {#each vnEngineState.cache.bgmLibrary as tr (tr.id)}
                            <div class="vnd-track-item">
                                <button
                                    type="button"
                                    class="vnd-track-play"
                                    onclick={() => onSelectBgmTrack(`lib:${tr.id}`, tr.name, tr.assetId)}
                                >
                                    ▶ {tr.name}
                                </button>
                                <select
                                    class="vnd-select vnd-select-sm"
                                    value={tr.mood}
                                    onchange={(e) =>
                                        updateBgmTrackMood(
                                            tr.id,
                                            (e.currentTarget as HTMLSelectElement).value as VnBgmMoodId,
                                        )}
                                >
                                    {#each VN_BGM_MOODS as m (m)}
                                        <option value={m}>{VN_BGM_MOOD_LABELS[m]}</option>
                                    {/each}
                                </select>
                                <button
                                    type="button"
                                    class="vnd-mini-icon"
                                    onclick={() => removeBgmTrackFromLibrary(tr.id)}
                                    aria-label="트랙 삭제"
                                >
                                    <Trash2Icon size={12} />
                                </button>
                            </div>
                        {/each}
                    </div>
                {/if}
            {:else}
                <div class="vnd-toggles">
                    <label class="vnd-toggle-row">
                        <div>
                            <b>풀 미연시 플레이 모드</b>
                            <small>끝까지 읽은 뒤 닫지 않고 선택지·채팅 입력으로 바로 이어가기</small>
                        </div>
                        <input
                            type="checkbox"
                            checked={vnEngineState.settings.fullPlayMode}
                            onchange={(e) => updateVnSettings({ fullPlayMode: (e.currentTarget as HTMLInputElement).checked })}
                        />
                    </label>
                    <label class="vnd-toggle-row">
                        <div>
                            <b>실시간 NAI 배경 자동 생성</b>
                            <small>장소·시간대가 바뀔 때 내장/캐시 배경이 없으면 인물 없는 풍경 자동 생성</small>
                        </div>
                        <input
                            type="checkbox"
                            checked={vnEngineState.settings.autoGenerateBg}
                            onchange={(e) => updateVnSettings({ autoGenerateBg: (e.currentTarget as HTMLInputElement).checked })}
                        />
                    </label>
                    <label class="vnd-toggle-row">
                        <div>
                            <b>즉석 NAI 스탠딩 자동 생성</b>
                            <small>전용 스탠딩이 없는 봇은 화자별 기본 투명 스탠딩 1장을 자동 생성·캐시</small>
                        </div>
                        <input
                            type="checkbox"
                            checked={vnEngineState.settings.autoGenerateStanding}
                            onchange={(e) => updateVnSettings({ autoGenerateStanding: (e.currentTarget as HTMLInputElement).checked })}
                        />
                    </label>
                    <label class="vnd-toggle-row">
                        <div>
                            <b>표정 바리에이션 자동 생성 (Anlas 주의)</b>
                            <small>켜면 미소·부끄럼·화남 등 표정이 바뀔 때마다 새 투명 스탠딩도 자동 생성</small>
                        </div>
                        <input
                            type="checkbox"
                            checked={vnEngineState.settings.autoGenerateEmotionVariants}
                            onchange={(e) =>
                                updateVnSettings({
                                    autoGenerateEmotionVariants: (e.currentTarget as HTMLInputElement).checked,
                                })}
                        />
                    </label>
                    <label class="vnd-toggle-row">
                        <div>
                            <b>배경 숨결 모션 (켄 번스)</b>
                            <small>배경이 아주 천천히 살아 숨 쉬듯 움직임</small>
                        </div>
                        <input
                            type="checkbox"
                            checked={vnEngineState.settings.bgKenBurns}
                            onchange={(e) => updateVnSettings({ bgKenBurns: (e.currentTarget as HTMLInputElement).checked })}
                        />
                    </label>
                    <label class="vnd-toggle-row">
                        <div>
                            <b>BGM 재생 & S2D.TTS 보이스 덕킹</b>
                            <small>보이스가 나올 때 브금 볼륨을 부드럽게 25%로 낮춤</small>
                        </div>
                        <input
                            type="checkbox"
                            checked={vnEngineState.settings.bgmDuckOnTts}
                            onchange={(e) => updateVnSettings({ bgmDuckOnTts: (e.currentTarget as HTMLInputElement).checked })}
                        />
                    </label>
                    <label class="vnd-toggle-row">
                        <div>
                            <b>화면 연출 FX (흔들림·플래시·암전)</b>
                            <small>VN 연출 지시어의 화면 효과를 재생</small>
                        </div>
                        <input
                            type="checkbox"
                            checked={vnEngineState.settings.fxEnabled}
                            onchange={(e) => updateVnSettings({ fxEnabled: (e.currentTarget as HTMLInputElement).checked })}
                        />
                    </label>
                    <label class="vnd-toggle-row">
                        <div>
                            <b>봇끼리 배경 캐시 공용 재사용</b>
                            <small>같은 장소(예: 카페·밤)라면 다른 봇에서 뽑아 둔 배경도 재사용</small>
                        </div>
                        <input
                            type="checkbox"
                            checked={vnEngineState.settings.shareBgCacheAcrossBots}
                            onchange={(e) =>
                                updateVnSettings({
                                    shareBgCacheAcrossBots: (e.currentTarget as HTMLInputElement).checked,
                                })}
                        />
                    </label>
                    <div class="vnd-toggle-row">
                        <div>
                            <b>배경 생성 비율</b>
                            <small>모바일 세로(832×1216) / 가로(1216×832)</small>
                        </div>
                        <select
                            class="vnd-select vnd-select-sm"
                            value={vnEngineState.settings.bgOrientation}
                            onchange={(e) =>
                                updateVnSettings({
                                    bgOrientation: (e.currentTarget as HTMLSelectElement).value as 'auto' | 'portrait' | 'landscape',
                                })}
                        >
                            <option value="auto">화면 자동</option>
                            <option value="portrait">세로</option>
                            <option value="landscape">가로</option>
                        </select>
                    </div>
                </div>
            {/if}
        </div>
    </div>
</div>

<style>
    .vnd-backdrop {
        position: absolute;
        inset: 0;
        z-index: 20;
        background: rgba(4, 6, 12, 0.72);
        backdrop-filter: blur(8px);
        display: flex;
        align-items: flex-end;
        justify-content: center;
    }
    .vnd-sheet {
        width: 100%;
        max-width: 700px;
        height: 80dvh;
        background: var(--vn-surface, #10141f);
        color: var(--vn-text, #f1f5f9);
        border: 1px solid var(--vn-border, rgba(255, 255, 255, 0.14));
        border-radius: 16px 16px 0 0;
        display: flex;
        flex-direction: column;
        overflow: hidden;
    }
    .vnd-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 10px 12px;
        background: var(--vn-surface-alt, #161b29);
        border-bottom: 1px solid var(--vn-border, rgba(255, 255, 255, 0.12));
    }
    .vnd-tabs {
        display: flex;
        gap: 4px;
        overflow-x: auto;
    }
    .vnd-tab {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 30px;
        padding: 0 10px;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 700;
        color: var(--vn-muted, #94a3b8);
        background: transparent;
        border: 1px solid transparent;
        white-space: nowrap;
    }
    .vnd-tab.active {
        color: var(--vn-accent-text, #111622);
        background: var(--vn-accent, #93c5fd);
    }
    .vnd-close {
        width: 30px;
        height: 30px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: rgba(255, 255, 255, 0.08);
        color: var(--vn-text);
        flex-shrink: 0;
    }
    .vnd-err {
        margin: 8px 12px 0;
        padding: 8px 10px;
        border-radius: 8px;
        background: rgba(239, 68, 68, 0.18);
        border: 1px solid rgba(239, 68, 68, 0.45);
        font-size: 12px;
        color: #fecaca;
    }
    .vnd-body {
        flex: 1;
        overflow-y: auto;
        padding: 12px 12px calc(18px + env(safe-area-inset-bottom, 0px));
        display: flex;
        flex-direction: column;
        gap: 10px;
    }
    .vnd-card {
        padding: 11px;
        border-radius: 10px;
        background: rgba(var(--vn-surface-alt-rgb, 22, 27, 41), 0.85);
        border: 1px solid var(--vn-border);
        display: flex;
        flex-direction: column;
        gap: 8px;
    }
    .vnd-row-between {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
    }
    .vnd-inline {
        display: inline-flex;
        gap: 6px;
    }
    .vnd-label {
        font-size: 12.5px;
    }
    .vnd-sub {
        font-size: 11px;
        color: var(--vn-muted);
    }
    .vnd-sec-title {
        margin: 4px 2px 0;
        font-size: 12px;
        font-weight: 700;
        color: var(--vn-muted);
    }
    .vnd-empty {
        margin: 0;
        font-size: 12px;
        color: var(--vn-muted);
        line-height: 1.5;
    }
    .vnd-input-row {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
    }
    .vnd-input {
        flex: 1;
        min-width: 140px;
        height: 32px;
        padding: 0 10px;
        border-radius: 8px;
        background: rgba(var(--vn-surface-rgb, 12, 16, 26), 0.9);
        border: 1px solid var(--vn-border);
        color: var(--vn-text);
        font-size: 12.5px;
    }
    .vnd-select {
        height: 32px;
        padding: 0 8px;
        border-radius: 8px;
        background: rgba(var(--vn-surface-rgb, 12, 16, 26), 0.9);
        border: 1px solid var(--vn-border);
        color: var(--vn-text);
        font-size: 12px;
    }
    .vnd-select-sm {
        height: 28px;
        font-size: 11.5px;
    }
    .vnd-btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 32px;
        padding: 0 10px;
        border-radius: 8px;
        font-size: 12px;
        font-weight: 700;
        background: rgba(255, 255, 255, 0.08);
        border: 1px solid var(--vn-border);
        color: var(--vn-text);
        white-space: nowrap;
    }
    .vnd-btn-accent {
        background: var(--vn-accent);
        border-color: var(--vn-accent);
        color: var(--vn-accent-text);
    }
    .vnd-file-btn {
        cursor: pointer;
    }
    .vnd-chip-list {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
    }
    .vnd-pill {
        padding: 5px 10px;
        border-radius: 999px;
        font-size: 11.5px;
        background: rgba(var(--vn-surface-alt-rgb, 22, 27, 41), 0.9);
        border: 1px solid var(--vn-border);
        color: var(--vn-text);
    }
    .vnd-bg-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
        gap: 8px;
    }
    .vnd-bg-item {
        position: relative;
        border-radius: 9px;
        overflow: hidden;
        border: 1px solid var(--vn-border);
        background: rgba(0, 0, 0, 0.25);
    }
    .vnd-bg-item.pinned {
        border-color: var(--vn-accent);
        box-shadow: 0 0 0 1px var(--vn-accent);
    }
    .vnd-bg-thumb-btn {
        width: 100%;
        padding: 0;
        display: flex;
        flex-direction: column;
        background: transparent;
        border: 0;
        color: inherit;
    }
    .vnd-bg-thumb {
        width: 100%;
        aspect-ratio: 4 / 3;
        object-fit: cover;
        display: block;
    }
    .vnd-bg-placeholder {
        width: 100%;
        aspect-ratio: 4 / 3;
        display: flex;
        align-items: center;
        justify-content: center;
        color: var(--vn-muted);
    }
    .vnd-bg-cap {
        padding: 4px 6px;
        font-size: 11px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        width: 100%;
        text-align: left;
    }
    .vnd-bg-actions {
        position: absolute;
        top: 4px;
        right: 4px;
        display: flex;
        gap: 3px;
    }
    .vnd-mini-icon {
        width: 24px;
        height: 24px;
        border-radius: 6px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: rgba(10, 14, 24, 0.78);
        color: #f8fafc;
        border: 1px solid rgba(255, 255, 255, 0.16);
    }
    .vnd-mini-icon.active {
        background: var(--vn-accent);
        color: var(--vn-accent-text);
    }
    .vnd-emo-grid {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
    }
    .vnd-emo-chip {
        height: 26px;
        padding: 0 9px;
        border-radius: 999px;
        font-size: 11.5px;
        background: rgba(var(--vn-surface-rgb, 12, 16, 26), 0.85);
        border: 1px solid var(--vn-border);
        color: var(--vn-text);
    }
    .vnd-emo-chip.active {
        background: var(--vn-accent);
        border-color: var(--vn-accent);
        color: var(--vn-accent-text);
        font-weight: 700;
    }
    .vnd-standing-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(105px, 1fr));
        gap: 8px;
    }
    .vnd-standing-item {
        border-radius: 9px;
        overflow: hidden;
        border: 1px solid var(--vn-border);
        background: repeating-conic-gradient(rgba(255, 255, 255, 0.05) 0% 25%, transparent 0% 50%) 50% / 14px 14px;
        display: flex;
        flex-direction: column;
    }
    .vnd-standing-thumb {
        width: 100%;
        aspect-ratio: 3 / 4;
        object-fit: contain;
        display: block;
    }
    .vnd-standing-meta {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 4px 6px;
        font-size: 10.5px;
        background: rgba(var(--vn-surface-alt-rgb, 22, 27, 41), 0.92);
    }
    .vnd-slider-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        font-size: 12px;
    }
    .vnd-slider-row input[type='range'] {
        flex: 1;
        accent-color: var(--vn-accent);
    }
    .vnd-track-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
    }
    .vnd-track-row,
    .vnd-track-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 7px 10px;
        border-radius: 8px;
        background: rgba(var(--vn-surface-alt-rgb, 22, 27, 41), 0.85);
        border: 1px solid var(--vn-border);
        color: var(--vn-text);
        font-size: 12px;
    }
    .vnd-track-play {
        flex: 1;
        text-align: left;
        background: transparent;
        border: 0;
        color: inherit;
        font-size: 12px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .vnd-toggles {
        display: flex;
        flex-direction: column;
        gap: 8px;
    }
    .vnd-toggle-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 10px 12px;
        border-radius: 11px;
        background: rgba(var(--vn-surface-alt-rgb, 22, 27, 41), 0.85);
        border: 1px solid var(--vn-border);
        cursor: pointer;
    }
    .vnd-toggle-row b {
        display: block;
        font-size: 12.5px;
    }
    .vnd-toggle-row small {
        display: block;
        font-size: 11px;
        color: var(--vn-muted);
        margin-top: 2px;
        line-height: 1.38;
    }
    .vnd-toggle-row input[type='checkbox'] {
        appearance: none;
        -webkit-appearance: none;
        width: 38px;
        height: 22px;
        border-radius: 999px;
        background: rgba(148, 163, 184, 0.28);
        border: 1px solid var(--vn-border);
        position: relative;
        flex-shrink: 0;
        cursor: pointer;
        transition: background 0.18s ease, border-color 0.18s ease;
    }
    .vnd-toggle-row input[type='checkbox']::after {
        content: '';
        position: absolute;
        top: 2px;
        left: 2px;
        width: 16px;
        height: 16px;
        border-radius: 999px;
        background: #ffffff;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);
        transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .vnd-toggle-row input[type='checkbox']:checked {
        background: var(--vn-accent);
        border-color: var(--vn-accent);
    }
    .vnd-toggle-row input[type='checkbox']:checked::after {
        transform: translateX(16px);
    }
    :global(.vnd-spin) {
        animation: vndSpin 1s linear infinite;
    }
    @keyframes vndSpin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
    }
</style>
