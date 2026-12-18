<script lang="ts">
    // Settings → MINIRisu: visually grouped, scannable hub with instant search & distinct zones.
    import {
        BugIcon,
        DatabaseIcon,
        UsersIcon,
        DownloadCloudIcon,
        ImageDownIcon,
        HardDriveDownloadIcon,
        HardDriveUploadIcon,
        SaveIcon,
        PuzzleIcon,
        ArrowUpDownIcon,
        SparklesIcon,
        BookOpenIcon,
        PaletteIcon,
    } from "@lucide/svelte";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { chatNavigatorSettings as nav, chatNavigatorMove as navMove, DOT_COLORS, saveChatNavigatorSettings } from "src/ts/gui/chatNavigator.svelte";
    import { DBState, settingsOpen } from "src/ts/stores.svelte";
    import { bigEditorSettings, saveBigEditorSettings } from "src/ts/gui/bigEditor.svelte";
    import { chatPolish, saveChatPolish, type ChatPolishSettings } from "src/ts/gui/chatPolish.svelte";
    import { BUBBLE_ACTION_LIST, bubbleActionConfig, resetBubbleActionConfig, setBubbleActionPlacement } from "src/ts/gui/chatBubbleActions.svelte";
    import { isTauri, isTauriMobile } from "src/ts/platform";
    import { checkAndroidUpdate } from "src/ts/update/androidUpdate";
    import { formatBytes, readMonthUsage, type MonthUsage } from "src/ts/android/netUsage";
    import { devLogState } from "src/ts/devlog.svelte";
    import { assetSyncState, cancelAccountAssetSync, startAccountAssetSync } from "src/ts/android/accountAssetSync.svelte";
    import { LoadLocalBackup, SaveLocalBackup, SavePartialLocalBackup } from "src/ts/drive/backuplocal";
    import { backupAllPlugins, restorePluginBackup } from "src/ts/plugins/pluginBackup";
    import { flushPendingSaveNow, getSaveStats } from "src/ts/storage/saveTracker";
    import { SPARK_SKINS } from "src/ts/spark/sparkSkins";
    import { sparkStore } from "src/ts/spark/sparkSettings.svelte";

    type ZoneFilter = 'all' | 'studio' | 'backup' | 'chat' | 'sys'

    let activeZone = $state<ZoneFilter>('all')
    let query = $state('')
    let openNav = $state(false)
    let openBubble = $state(false)

    // This month's data used by the app (Android only); read again with the refresh button.
    let monthUsage = $state<MonthUsage | null>(readMonthUsage())
    let errorCount = $derived(devLogState.entries.filter(e => e.level === 'error').length)
    let charCount = $derived((DBState.db?.characters ?? []).filter((c) => c?.type === 'character').length)
    let defaultSkinLabel = $derived(
        SPARK_SKINS.find((s) => s.id === sparkStore.runtime.defaultSkinId)?.label ?? sparkStore.runtime.defaultSkinId
    )
    let bubbleCounts = $derived.by(() => {
        let bar = 0
        let menu = 0
        for (const item of BUBBLE_ACTION_LIST) {
            const p = bubbleActionConfig[item.id]
            if (p === 'bar') bar++
            else if (p === 'menu') menu++
        }
        return { bar, menu }
    })

    let flushing = $state(false)
    let flushNotice = $state('')

    async function handleFlushNow() {
        if (flushing) return
        flushing = true
        flushNotice = ''
        try {
            await flushPendingSaveNow()
            const st = getSaveStats()
            flushNotice = st.lastSavedAt
                ? `저장 완료 (${new Date(st.lastSavedAt).toLocaleTimeString('ko-KR')})`
                : '이미 최신 상태예요'
        } finally {
            flushing = false
        }
    }

    function matches(text: string): boolean {
        const q = query.trim().toLowerCase()
        if (!q) return true
        return text.toLowerCase().includes(q)
    }

    function showZone(z: ZoneFilter): boolean {
        return activeZone === 'all' || activeZone === z
    }

    const POLISH_SWITCHES: { key: keyof ChatPolishSettings; title: string; sub: string }[] = [
        { key: 'stickyMessageBar', title: '메시지 메뉴 따라오기', sub: '긴 답변을 내려 읽을 때 이름·수정·메뉴 버튼이 위에 붙어 따라와요 (구석 버튼·알림 알약 아래)' },
        { key: 'keepAllWrap', title: '낱말 단위 줄바꿈', sub: '한국어 단어가 줄 끝에서 두 동강나지 않게 띄어쓰기에서 줄을 바꿔요' },
        { key: 'tidySettings', title: '설정 화면 다듬기', sub: '봇 설정 패널의 빈 칸·꺼진 항목 흐리게, 닫기 버튼 크게, 폴더 이름 가늘게' },
    ]
</script>

<div class="mr-root">
    <div class="mr-head">
        <h2>MINIRisu</h2>
        <span class="mr-ver">전용 도구 허브</span>
    </div>

    <!-- Sticky Search + Zone Filter Tabs (Zero blind scrolling!) -->
    <div class="mr-filter-stick">
        <div class="mr-search-row">
            <input
                type="text"
                placeholder="미니리스 기능 빠른 검색 (예: 백업, 점, 말풍선, 순서...)"
                bind:value={query}
            />
            {#if query}
                <button type="button" class="mr-clear" onclick={() => { query = '' }}>✕</button>
            {/if}
        </div>
        <div class="mr-zone-tabs">
            {#each [
                ['all', '전체'],
                ['studio', '스튜디오'],
                ['backup', '백업·에셋'],
                ['chat', '채팅화면'],
                ['sys', '시스템'],
            ] as [z, label]}
                <button
                    type="button"
                    class:active={activeZone === z}
                    onclick={() => { activeZone = z as ZoneFilter }}
                >
                    {label}
                </button>
            {/each}
        </div>
    </div>

    <!-- ZONE 1: 2x2 Color-Coded Creator Studio Tiles -->
    {#if showZone('studio') && matches('스파크 테마 에셋의 신 정리의 신 봇 관리 휴지통 로어 정규식 사진 카드 스킨')}
        <section class="mr-section">
            <div class="mr-sec-label">크리에이터 스튜디오</div>
            <div class="mr-studio-grid">
                <button
                    type="button"
                    class="mr-tile"
                    style="border-left-color: #f4a8b8; background: linear-gradient(135deg, rgba(244,168,184,0.13), transparent 85%);"
                    onclick={() => { minirisuPanels.sparkTheme = true }}
                >
                    <div class="mr-tile-top">
                        <PaletteIcon size={18} color="#f4a8b8" />
                        <span class="mr-tile-tag" style="color: #f4a8b8;">{sparkStore.runtime.enabled ? defaultSkinLabel : '꺼짐'}</span>
                    </div>
                    <div class="mr-tile-title">스파크 테마</div>
                    <div class="mr-tile-sub">38개 스킨 · 파츠 · 사진 카드</div>
                </button>

                <button
                    type="button"
                    class="mr-tile"
                    style="border-left-color: #a78bfa; background: linear-gradient(135deg, rgba(167,139,250,0.13), transparent 85%);"
                    onclick={() => { minirisuPanels.assetGod = true }}
                >
                    <div class="mr-tile-top">
                        <SparklesIcon size={18} color="#c4b5fd" />
                        <span class="mr-tile-tag" style="color: #c4b5fd;">봇 · 모듈</span>
                    </div>
                    <div class="mr-tile-title">에셋의 신</div>
                    <div class="mr-tile-sub">폴더 · 일괄 이름 · ZIP</div>
                </button>

                <button
                    type="button"
                    class="mr-tile"
                    style="border-left-color: #6ee7b7; background: linear-gradient(135deg, rgba(110,231,183,0.13), transparent 85%);"
                    onclick={() => { minirisuPanels.organizeGod = true }}
                >
                    <div class="mr-tile-top">
                        <BookOpenIcon size={18} color="#6ee7b7" />
                        <span class="mr-tile-tag" style="color: #6ee7b7;">로어 · 정규식</span>
                    </div>
                    <div class="mr-tile-title">정리의 신</div>
                    <div class="mr-tile-sub">전체 검색 · 추적기 · 요약</div>
                </button>

                <button
                    type="button"
                    class="mr-tile"
                    style="border-left-color: #fcd34d; background: linear-gradient(135deg, rgba(252,211,77,0.13), transparent 85%);"
                    onclick={() => { minirisuPanels.botManager = true }}
                >
                    <div class="mr-tile-top">
                        <UsersIcon size={18} color="#fcd34d" />
                        <span class="mr-tile-tag" style="color: #fcd34d;">{charCount}개 봇</span>
                    </div>
                    <div class="mr-tile-title">봇 관리 · 휴지통</div>
                    <div class="mr-tile-sub">백업 · 메모 · 삭제 복구</div>
                </button>
            </div>
        </section>
    {/if}

    <!-- ZONE 2: Backup & Asset Sync (Hero Recommended Action + Compact Strip) -->
    {#if showZone('backup') && matches('백업 저장 복원 빠진 에셋 채우기 웹리스 플러그인 zip')}
        <section class="mr-section">
            <div class="mr-sec-head">
                <span class="mr-sec-label" style="color: #6ee7b7;">백업 · 데이터 보호</span>
                <button type="button" class="mr-inline-action" disabled={flushing} onclick={handleFlushNow}>
                    <SaveIcon size={12} /> {flushNotice || '지금 즉시 저장'}
                </button>
            </div>

            <button type="button" class="mr-hero-backup" onclick={() => SavePartialLocalBackup()}>
                <div>
                    <div class="mr-hero-title">빠른 전체 백업 <span class="mr-rec">추천</span></div>
                    <div class="mr-tile-sub">모든 채팅(잠든 채팅 포함)·설정·플러그인을 가볍게 묶어 저장</div>
                </div>
                <HardDriveDownloadIcon size={19} color="#6ee7b7" />
            </button>

            <div class="mr-strip-3">
                <button type="button" onclick={() => SaveLocalBackup()}>
                    <b>완전 백업</b>
                    <small>에셋 포함 저장</small>
                </button>
                <button type="button" onclick={() => LoadLocalBackup()}>
                    <b>백업 불러오기</b>
                    <small>.bin 파일 복원</small>
                </button>
                {#if isTauri}
                    <button type="button" disabled={assetSyncState.scanning || assetSyncState.running} onclick={() => startAccountAssetSync(false)}>
                        <b>빠진 에셋 채우기</b>
                        <small>웹리스 계정 동기화</small>
                    </button>
                {:else}
                    <button type="button" onclick={() => backupAllPlugins()}>
                        <b>플러그인 백업</b>
                        <small>ZIP 저장</small>
                    </button>
                {/if}
            </div>

            {#if isTauri && (assetSyncState.scanning || assetSyncState.running || assetSyncState.message || assetSyncState.error)}
                <div class="mr-sync-box">
                    {#if assetSyncState.totalReferenced > 0}
                        <div class="text-xs text-textcolor2">
                            전체 참조 {assetSyncState.totalReferenced.toLocaleString()}장 · 이미 있음 {assetSyncState.alreadyLocal.toLocaleString()}장
                        </div>
                    {/if}
                    {#if assetSyncState.totalToFetch > 0}
                        {@const done = assetSyncState.downloaded + assetSyncState.skipped + assetSyncState.failed}
                        {@const pct = Math.min(100, Math.round((done / assetSyncState.totalToFetch) * 100))}
                        <div class="mr-bar"><div class="mr-bar-fill" style="width: {pct}%"></div></div>
                    {/if}
                    {#if assetSyncState.message}
                        <div class="text-xs">{assetSyncState.message}</div>
                    {/if}
                    {#if assetSyncState.error}
                        <div class="text-xs text-red-400">{assetSyncState.error}</div>
                    {/if}
                    <div class="flex gap-3 mt-1 text-xs">
                        {#if assetSyncState.running}
                            <button type="button" class="text-rose-300 font-semibold" onclick={cancelAccountAssetSync}>중단</button>
                        {:else if assetSyncState.failed > 0}
                            <button type="button" class="text-[#9bb8ff] font-semibold" onclick={() => startAccountAssetSync(true)}>실패한 {assetSyncState.failed.toLocaleString()}장 다시 받기</button>
                        {/if}
                    </div>
                </div>
            {/if}

            <div class="mr-strip-2">
                <button type="button" onclick={() => backupAllPlugins()}>
                    <PuzzleIcon size={14} /> <span>플러그인 ZIP 백업</span>
                </button>
                <button type="button" onclick={() => restorePluginBackup()}>
                    <HardDriveUploadIcon size={14} /> <span>플러그인 ZIP 복원</span>
                </button>
            </div>
        </section>
    {/if}

    <!-- ZONE 3: Chat Screen Customization (Collapsible + Live Visual Dot Preview!) -->
    {#if showZone('chat') && matches('채팅 이동 점 네비 말풍선 버튼 아이콘 큰 글쓰기 창 메뉴 따라오기 줄바꿈 낱말 설정 다듬기 커스텀 css')}
        <section class="mr-section">
            <div class="mr-sec-label" style="color: #9bb8ff;">채팅 화면 조작</div>
            <div class="mr-collapse-list">
                <!-- 1) Chat Navigator Dots with live color dot preview -->
                <div class="mr-collapse-item">
                    <button type="button" class="mr-collapse-head" onclick={() => { openNav = !openNav }}>
                        <span class="flex items-center gap-2.5">
                            <span class="mr-live-dot" style="background: {nav.dotColor || '#9bb8ff'}; opacity: {nav.visible ? 1 : 0.3};"></span>
                            <b>채팅 이동 점 (네비의 신)</b>
                        </span>
                        <span class="mr-collapse-meta">
                            {nav.visible ? `켜짐 · ${nav.buttonSize}px` : '꺼짐'} {openNav ? '▾' : '▸'}
                        </span>
                    </button>
                    {#if openNav}
                        <div class="mr-collapse-body">
                            <p class="text-[11px] text-textcolor2 leading-relaxed m-0">
                                ① 이전 메시지(길게: 맨 처음) · ② 다음 메시지(길게: 맨 끝) · ③ 현재 맨 위 · ④ 현재 맨 아래
                            </p>
                            <div class="mr-ctrl-row">
                                <span>채팅 화면에 점 보이기</span>
                                <button
                                    type="button"
                                    class="mr-light-switch"
                                    class:on={nav.visible}
                                    aria-label="채팅 이동 점 켜기/끄기"
                                    onclick={() => { nav.visible = !nav.visible; saveChatNavigatorSettings() }}
                                ></button>
                            </div>
                            <div class="mr-ctrl-row">
                                <span>점 색깔</span>
                                <div class="flex items-center gap-2">
                                    {#each DOT_COLORS as color}
                                        <button
                                            type="button"
                                            class="mr-color-dot"
                                            class:active={nav.dotColor === color.value}
                                            title={color.name}
                                            style="background: {color.value};"
                                            onclick={() => { nav.dotColor = color.value; saveChatNavigatorSettings() }}
                                        ></button>
                                    {/each}
                                </div>
                            </div>
                            <div class="mr-ctrl-row">
                                <span>점 크기 ({nav.buttonSize})</span>
                                <div class="flex items-center gap-2">
                                    <button type="button" class="mr-step" onclick={() => { nav.buttonSize = Math.max(24, nav.buttonSize - 3); saveChatNavigatorSettings() }}>−</button>
                                    <button type="button" class="mr-step" onclick={() => { nav.buttonSize = Math.min(80, nav.buttonSize + 3); saveChatNavigatorSettings() }}>+</button>
                                </div>
                            </div>
                            <div class="mr-ctrl-row">
                                <span>점 간격 ({nav.buttonMargin})</span>
                                <div class="flex items-center gap-2">
                                    <button type="button" class="mr-step" onclick={() => { nav.buttonMargin = Math.max(0, nav.buttonMargin - 1); saveChatNavigatorSettings() }}>−</button>
                                    <button type="button" class="mr-step" onclick={() => { nav.buttonMargin = Math.min(20, nav.buttonMargin + 1); saveChatNavigatorSettings() }}>+</button>
                                </div>
                            </div>
                            <div class="flex items-center justify-between pt-1 text-xs">
                                <button type="button" class="text-[#9bb8ff] font-semibold" onclick={() => { navMove.armed = true; settingsOpen.set(false) }}>
                                    드래그로 위치 이동 (1회)
                                </button>
                                <button type="button" class="text-textcolor2" onclick={() => { nav.position = null; saveChatNavigatorSettings() }}>
                                    위치 초기화
                                </button>
                            </div>
                        </div>
                    {/if}
                </div>

                <!-- 2) Bubble Action Buttons (Collapsed by default!) -->
                <div class="mr-collapse-item">
                    <button type="button" class="mr-collapse-head" onclick={() => { openBubble = !openBubble }}>
                        <b>말풍선 위 아이콘 정리</b>
                        <span class="mr-collapse-meta">
                            바깥 {bubbleCounts.bar} · 메뉴 안 {bubbleCounts.menu} {openBubble ? '▾' : '▸'}
                        </span>
                    </button>
                    {#if openBubble}
                        <div class="mr-collapse-body">
                            <p class="text-[11px] text-textcolor2 m-0">
                                각 버튼을 바깥에 둘지, ≡ 메뉴에 넣을지, 숨길지 골라요. (← → 화살표는 항상 바깥)
                            </p>
                            {#each BUBBLE_ACTION_LIST as item (item.id)}
                                <div class="mr-ctrl-row">
                                    <span>{item.label}</span>
                                    <div class="flex gap-3 text-xs">
                                        <button type="button" class="mr-seg-txt" class:on={bubbleActionConfig[item.id] === 'bar'} onclick={() => setBubbleActionPlacement(item.id, 'bar')}>바깥</button>
                                        <button type="button" class="mr-seg-txt" class:on={bubbleActionConfig[item.id] === 'menu'} onclick={() => setBubbleActionPlacement(item.id, 'menu')}>≡ 안</button>
                                        <button type="button" class="mr-seg-txt" class:on={bubbleActionConfig[item.id] === 'hidden'} onclick={() => setBubbleActionPlacement(item.id, 'hidden')}>숨김</button>
                                    </div>
                                </div>
                            {/each}
                            <button type="button" class="text-xs text-textcolor2 self-end pt-1" onclick={resetBubbleActionConfig}>
                                기본 배치로 되돌리기
                            </button>
                        </div>
                    {/if}
                </div>

                <!-- 3) Big Editor Switch -->
                <div class="mr-collapse-item">
                    <button
                        type="button"
                        class="mr-collapse-head"
                        onclick={() => { bigEditorSettings.button = !bigEditorSettings.button; saveBigEditorSettings() }}
                    >
                        <span>
                            <b>큰 글쓰기 창 버튼</b>
                            <small class="block text-[11px] text-textcolor2 font-normal">입력창 누를 때 구석에 '크게 열기' 표시</small>
                        </span>
                        <span class="mr-light-switch" class:on={bigEditorSettings.button} aria-hidden="true"></span>
                    </button>
                </div>

                <!-- 4) Layout polish that used to be global custom CSS -->
                {#each POLISH_SWITCHES as sw (sw.key)}
                    <div class="mr-collapse-item">
                        <button
                            type="button"
                            class="mr-collapse-head"
                            onclick={() => { chatPolish[sw.key] = !chatPolish[sw.key]; saveChatPolish() }}
                        >
                            <span>
                                <b>{sw.title}</b>
                                <small class="block text-[11px] text-textcolor2 font-normal">{sw.sub}</small>
                            </span>
                            <span class="mr-light-switch" class:on={chatPolish[sw.key]} aria-hidden="true"></span>
                        </button>
                    </div>
                {/each}
            </div>
        </section>
    {/if}

    <!-- ZONE 4: System & Diagnostics (Compact 2x2 Utility Grid) -->
    {#if showZone('sys') && matches('실행 순서 플러그인 저장소 개발자 창 오류 진단 앱 업데이트 데이터 사용량 모바일 와이파이')}
        <section class="mr-section">
            <div class="mr-sec-label">시스템 · 진단</div>
            <div class="mr-sys-grid">
                <button type="button" class="mr-sys-cell" onclick={() => { minirisuPanels.executionOrder = true }}>
                    <ArrowUpDownIcon size={16} color="#93c5fd" />
                    <div>
                        <b>실행 순서 관리</b>
                        <small>플러그인 · 모듈 순서</small>
                    </div>
                </button>
                <button type="button" class="mr-sys-cell" onclick={() => { minirisuPanels.storageViewer = true }}>
                    <DatabaseIcon size={16} color="#93c5fd" />
                    <div>
                        <b>플러그인 저장소</b>
                        <small>저장 값 보기·수정</small>
                    </div>
                </button>
                <button type="button" class="mr-sys-cell" onclick={() => { minirisuPanels.devConsole = true }}>
                    <BugIcon size={16} color={errorCount > 0 ? '#fda4af' : '#9aa2b2'} />
                    <div class="flex-1 min-w-0">
                        <div class="flex items-center justify-between gap-1">
                            <b>개발자 진단 창</b>
                            {#if errorCount > 0}
                                <span class="mr-err-badge">오류 {errorCount}</span>
                            {/if}
                        </div>
                        <small>오류·멈춤 원인 기록</small>
                    </div>
                </button>
                {#if isTauriMobile}
                    <button type="button" class="mr-sys-cell" onclick={() => checkAndroidUpdate(true)}>
                        <DownloadCloudIcon size={16} color="#6ee7b7" />
                        <div>
                            <b class="text-[#9bb8ff]">앱 업데이트 확인</b>
                            <small>새 APK 버전 설치</small>
                        </div>
                    </button>
                {/if}
            </div>
            {#if monthUsage}
                <div class="mr-usage">
                    <div class="mr-usage-head">
                        <span>이번 달 미니리스 데이터 ({Number(monthUsage.month.slice(5))}월)</span>
                        <button type="button" class="mr-inline-action" onclick={() => { monthUsage = readMonthUsage() }}>새로 보기</button>
                    </div>
                    <div class="mr-usage-row">
                        <span class="mr-usage-mobile">모바일 데이터 <b>{formatBytes(monthUsage.mobile)}</b></span>
                        <span>와이파이 <b>{formatBytes(monthUsage.wifi)}</b></span>
                    </div>
                    <small>
                        지금 {monthUsage.metered ? '모바일 데이터' : '와이파이'}에 연결돼 있어요.
                        모바일 데이터일 때 에셋 채우기·앱 업데이트처럼 큰 걸 받기 전에 먼저 물어봐요.
                        {#if monthUsage.since > 0 && `${new Date(monthUsage.since).getFullYear()}-${String(new Date(monthUsage.since).getMonth() + 1).padStart(2, '0')}` === monthUsage.month}
                            ({new Date(monthUsage.since).getDate()}일부터 센 양이에요.)
                        {/if}
                    </small>
                </div>
            {/if}
        </section>
    {/if}
</div>

<style>
    .mr-usage {
        margin-top: 10px;
        padding: 10px 2px 0;
        border-top: 1px solid rgba(148, 163, 184, 0.16);
        display: flex;
        flex-direction: column;
        gap: 5px;
        font-size: 12px;
        color: #cbd5e1;
    }
    .mr-usage-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        color: #94a3b8;
    }
    .mr-usage-row {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 16px;
        font-size: 13px;
    }
    .mr-usage-row b {
        color: #f1f5f9;
    }
    .mr-usage-mobile b {
        color: #fcd34d;
    }
    .mr-usage small {
        color: #8a94a8;
        line-height: 1.45;
    }
    .mr-root {
        display: flex;
        flex-direction: column;
        gap: 18px;
        max-width: 560px;
        width: 100%;
        padding-bottom: 24px;
    }
    .mr-head {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 8px;
    }
    .mr-head h2 { font-size: 22px; font-weight: 800; margin: 0; }
    .mr-ver { font-size: 11.5px; color: var(--risu-theme-textcolor2, #8d96a8); }

    .mr-filter-stick {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding-bottom: 4px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .mr-search-row {
        display: flex;
        align-items: center;
        gap: 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.16);
        padding-bottom: 6px;
    }
    .mr-search-row input {
        flex: 1;
        min-width: 0;
        background: transparent;
        border: 0;
        outline: none;
        font-size: 13px;
        color: var(--risu-theme-textcolor, #eef1f7);
    }
    .mr-clear { font-size: 12px; color: var(--risu-theme-textcolor2, #8d96a8); padding: 0 4px; }
    .mr-zone-tabs {
        display: grid;
        grid-template-columns: repeat(5, 1fr);
        gap: 4px;
        text-align: center;
    }
    .mr-zone-tabs button {
        padding: 6px 2px;
        font-size: 12px;
        font-weight: 600;
        color: var(--risu-theme-textcolor2, #7c8496);
        border-bottom: 2px solid transparent;
    }
    .mr-zone-tabs button.active {
        color: var(--risu-theme-textcolor, #ffffff);
        font-weight: 700;
        border-bottom-color: #9bb8ff;
    }

    .mr-section { display: flex; flex-direction: column; gap: 10px; }
    .mr-sec-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .mr-sec-label {
        font-size: 11px;
        font-weight: 800;
        letter-spacing: 0.05em;
        color: var(--risu-theme-textcolor2, #8d96a8);
        text-transform: uppercase;
    }
    .mr-inline-action {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 11.5px;
        font-weight: 700;
        color: #9bb8ff;
    }

    /* 2x2 Color-Coded Studio Tiles (Micro-chamfer, zero puffy boxes) */
    .mr-studio-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
    }
    .mr-tile {
        clip-path: polygon(0 0, calc(100% - 10px) 0, 100% 10px, 100% 100%, 0 100%);
        border-left: 3px solid #9bb8ff;
        padding: 12px;
        text-align: left;
        display: flex;
        flex-direction: column;
        gap: 3px;
        transition: filter 0.15s ease;
    }
    .mr-tile:hover { filter: brightness(1.12); }
    .mr-tile-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        margin-bottom: 6px;
    }
    .mr-tile-tag {
        font-size: 10.5px;
        font-weight: 700;
        max-width: 110px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .mr-tile-title { font-size: 13.5px; font-weight: 800; color: var(--risu-theme-textcolor, #ffffff); }
    .mr-tile-sub { font-size: 11px; color: var(--risu-theme-textcolor2, #9aa2b2); line-height: 1.35; }

    /* Backup Hero & Strips */
    .mr-hero-backup {
        width: 100%;
        clip-path: polygon(0 0, calc(100% - 10px) 0, 100% 10px, 100% 100%, 0 100%);
        border-left: 3px solid #6ee7b7;
        background: rgba(110, 231, 183, 0.11);
        padding: 12px 14px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        text-align: left;
    }
    .mr-hero-title { font-size: 13.5px; font-weight: 800; color: var(--risu-theme-textcolor, #ffffff); }
    .mr-rec { font-size: 10.5px; color: #6ee7b7; font-weight: 700; margin-left: 4px; }

    .mr-strip-3 {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        border-top: 1px solid rgba(255, 255, 255, 0.09);
        border-bottom: 1px solid rgba(255, 255, 255, 0.09);
    }
    .mr-strip-3 button {
        padding: 10px 6px;
        text-align: center;
        display: flex;
        flex-direction: column;
        gap: 2px;
        border-right: 1px solid rgba(255, 255, 255, 0.08);
    }
    .mr-strip-3 button:last-child { border-right: 0; }
    .mr-strip-3 b { font-size: 12px; color: var(--risu-theme-textcolor, #e8ebf2); }
    .mr-strip-3 small { font-size: 10.5px; color: var(--risu-theme-textcolor2, #7c8496); }

    .mr-strip-2 {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
    }
    .mr-strip-2 button {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        font-size: 12px;
        color: var(--risu-theme-textcolor2, #aeb6c7);
    }

    .mr-sync-box {
        display: flex; flex-direction: column; gap: 6px; padding: 10px 12px;
        border-left: 2px solid #9bb8ff; background: rgba(155, 184, 255, 0.08);
    }
    .mr-bar { width: 100%; height: 5px; background: rgba(255, 255, 255, 0.12); overflow: hidden; }
    .mr-bar-fill { height: 100%; background: #9bb8ff; transition: width 0.2s ease; }

    /* Collapsible Chat Controls */
    .mr-collapse-list {
        border-top: 1px solid rgba(255, 255, 255, 0.08);
    }
    .mr-collapse-item {
        border-bottom: 1px solid rgba(255, 255, 255, 0.07);
    }
    .mr-collapse-head {
        width: 100%;
        padding: 11px 4px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        text-align: left;
        font-size: 13px;
    }
    .mr-collapse-meta { font-size: 11.5px; color: var(--risu-theme-textcolor2, #8d96a8); flex-shrink: 0; }
    .mr-live-dot {
        width: 12px;
        height: 12px;
        border-radius: 999px;
        flex-shrink: 0;
        box-shadow: 0 0 8px rgba(255, 255, 255, 0.25);
    }
    .mr-collapse-body {
        padding: 4px 4px 12px 14px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        font-size: 12px;
    }
    .mr-ctrl-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
    }
    .mr-color-dot {
        width: 20px;
        height: 20px;
        border-radius: 999px;
        border: 1.5px solid rgba(255, 255, 255, 0.25);
    }
    .mr-color-dot.active {
        box-shadow: 0 0 0 2px #14161c, 0 0 0 4px #ffffff;
    }
    .mr-step {
        min-width: 30px;
        padding: 3px 0;
        background: rgba(255, 255, 255, 0.08);
        font-weight: 700;
        text-align: center;
    }
    .mr-seg-txt {
        color: var(--risu-theme-textcolor2, #6e7788);
        padding: 2px 3px;
        border-bottom: 1.5px solid transparent;
    }
    .mr-seg-txt.on {
        color: #9bb8ff;
        font-weight: 700;
        border-bottom-color: #9bb8ff;
    }

    .mr-light-switch {
        width: 34px;
        height: 16px;
        background: rgba(255, 255, 255, 0.08);
        border: 1px solid rgba(255, 255, 255, 0.18);
        position: relative;
        flex-shrink: 0;
    }
    .mr-light-switch::after {
        content: "";
        position: absolute;
        top: 2px;
        left: 2px;
        width: 10px;
        height: 10px;
        background: #6e7788;
        transition: all 0.15s ease;
    }
    .mr-light-switch.on {
        background: rgba(110, 231, 183, 0.18);
        border-color: rgba(110, 231, 183, 0.65);
    }
    .mr-light-switch.on::after {
        left: 19px;
        background: #6ee7b7;
        box-shadow: 0 0 8px rgba(110, 231, 183, 0.65);
    }

    /* 2x2 System Grid */
    .mr-sys-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        border-top: 1px solid rgba(255, 255, 255, 0.09);
        border-bottom: 1px solid rgba(255, 255, 255, 0.09);
    }
    .mr-sys-cell {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 11px 10px;
        text-align: left;
        border-right: 1px solid rgba(255, 255, 255, 0.07);
        border-bottom: 1px solid rgba(255, 255, 255, 0.07);
    }
    .mr-sys-cell:nth-child(2n) { border-right: 0; }
    .mr-sys-cell b { display: block; font-size: 12.5px; color: var(--risu-theme-textcolor, #eef1f7); }
    .mr-sys-cell small { display: block; font-size: 10.5px; color: var(--risu-theme-textcolor2, #7c8496); }
    .mr-err-badge {
        font-size: 10px;
        font-weight: 700;
        padding: 1px 5px;
        background: rgba(244, 63, 94, 0.22);
        color: #fda4af;
    }
</style>
