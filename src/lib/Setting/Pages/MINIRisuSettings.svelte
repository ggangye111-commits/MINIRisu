<script lang="ts">
    // Settings → MINIRisu: the tools and options that exist only in this app.
    import { BugIcon, DatabaseIcon, UsersIcon, DownloadCloudIcon, ImageDownIcon } from "@lucide/svelte";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { chatNavigatorSettings as nav, chatNavigatorMove as navMove, DOT_COLORS, saveChatNavigatorSettings } from "src/ts/gui/chatNavigator.svelte";
    import { settingsOpen } from "src/ts/stores.svelte";
    import { bigEditorSettings, saveBigEditorSettings } from "src/ts/gui/bigEditor.svelte";
    import { BUBBLE_ACTION_LIST, bubbleActionConfig, resetBubbleActionConfig, setBubbleActionPlacement } from "src/ts/gui/chatBubbleActions.svelte";
    import { isTauri, isTauriMobile } from "src/ts/platform";
    import { checkAndroidUpdate } from "src/ts/update/androidUpdate";
    import { devLogState } from "src/ts/devlog.svelte";
    import { assetSyncState, cancelAccountAssetSync, startAccountAssetSync } from "src/ts/android/accountAssetSync.svelte";

    let errorCount = $derived(devLogState.entries.filter(e => e.level === 'error').length)
</script>

<h2 class="mb-2 text-2xl font-bold mt-2">MINIRisu</h2>

<h3 class="mt-4 mb-2 font-semibold">도구</h3>
<div class="grid grid-cols-1 gap-2 max-w-md">
    <button class="mr-tool" onclick={() => { minirisuPanels.botManager = true }}>
        <UsersIcon size={20} /><span><b>봇 관리</b><small>백업 · 휴지통 · 메모 · 페르소나</small></span>
    </button>
    <button class="mr-tool" onclick={() => { minirisuPanels.storageViewer = true }}>
        <DatabaseIcon size={20} /><span><b>플러그인 저장소</b><small>플러그인이 저장한 값 보기·고치기·옮기기</small></span>
    </button>
    <button class="mr-tool" onclick={() => { minirisuPanels.devConsole = true }}>
        <BugIcon size={20} /><span><b>개발자 창</b><small>오류·멈춤 기록, 지난번에 꺼진 이유{errorCount ? ` · 오류 ${errorCount}개` : ''}</small></span>
    </button>
    {#if isTauri}
        <button class="mr-tool" disabled={assetSyncState.scanning || assetSyncState.running} onclick={() => startAccountAssetSync(false)}>
            <ImageDownIcon size={20} /><span><b>빠진 에셋 채우기 (웹리스 계정)</b><small>부분 백업 후 깨진 봇·모듈 에셋을 서버에서 바로 내려받아요</small></span>
        </button>
        {#if assetSyncState.scanning || assetSyncState.running || assetSyncState.message || assetSyncState.error}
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
                <div class="flex gap-2 mt-1">
                    {#if assetSyncState.running}
                        <button class="mr-plain text-xs" onclick={cancelAccountAssetSync}>중단</button>
                    {:else if assetSyncState.failed > 0}
                        <button class="mr-plain text-xs" onclick={() => startAccountAssetSync(true)}>실패한 {assetSyncState.failed.toLocaleString()}장 다시 받기</button>
                    {/if}
                </div>
            </div>
        {/if}
    {/if}
    {#if isTauriMobile}
        <button class="mr-tool" onclick={() => checkAndroidUpdate(true)}>
            <DownloadCloudIcon size={20} /><span><b>앱 업데이트 확인</b><small>새 버전이 있으면 받아서 설치해요</small></span>
        </button>
    {/if}
</div>

<h3 class="mt-6 mb-2 font-semibold">채팅 이동 점 (네비의 신)</h3>
<div class="flex flex-col gap-3 max-w-md text-sm">
    <p class="text-xs text-textcolor2 leading-relaxed">
        ① 이전 메시지 · 길게: 맨 처음<br>② 다음 메시지 · 길게: 최신 메시지 끝<br>③ 지금 메시지 맨 위<br>④ 지금 메시지 맨 아래<br>빠르게 여러 번 누르면 이어서 넘어가요.
    </p>
    <label class="flex items-center gap-2">
        <input type="checkbox" bind:checked={nav.visible} onchange={saveChatNavigatorSettings} />
        채팅 화면에 점 보이기
    </label>
    <button class="mr-plain" onclick={() => { navMove.armed = true; settingsOpen.set(false) }}>위치 이동 — 다음 드래그 1회만 허용</button>
    <div class="flex items-center gap-3">
        <span class="w-16">점 크기</span>
        <button class="mr-step" onclick={() => { nav.buttonSize = Math.max(24, nav.buttonSize - 3); saveChatNavigatorSettings() }}>−</button>
        <b class="w-10 text-center">{nav.buttonSize}</b>
        <button class="mr-step" onclick={() => { nav.buttonSize = Math.min(80, nav.buttonSize + 3); saveChatNavigatorSettings() }}>+</button>
    </div>
    <div class="flex items-center gap-3">
        <span class="w-16">점 간격</span>
        <button class="mr-step" onclick={() => { nav.buttonMargin = Math.max(0, nav.buttonMargin - 1); saveChatNavigatorSettings() }}>−</button>
        <b class="w-10 text-center">{nav.buttonMargin}</b>
        <button class="mr-step" onclick={() => { nav.buttonMargin = Math.min(20, nav.buttonMargin + 1); saveChatNavigatorSettings() }}>+</button>
    </div>
    <div class="flex items-center gap-2">
        <span class="w-16">점 색</span>
        {#each DOT_COLORS as color}
            <button class="mr-step px-3" class:mr-on={nav.dotColor === color.value} onclick={() => { nav.dotColor = color.value; saveChatNavigatorSettings() }}>{color.name}</button>
        {/each}
    </div>
    <button class="mr-plain" onclick={() => { nav.position = null; saveChatNavigatorSettings() }}>위치 초기화</button>
</div>

<h3 class="mt-6 mb-2 font-semibold">말풍선 위 버튼 정리</h3>
<div class="flex flex-col gap-2 max-w-md text-sm">
    <p class="text-xs text-textcolor2 leading-relaxed">
        말풍선 오른쪽 위 버튼들을 <b>바깥에 꺼내 둘지</b>, <b>≡ 메뉴 안에 넣을지</b>, <b>아예 숨길지</b> 골라요. (화살표 ← → 는 항상 바깥에 남아요.)
    </p>
    {#each BUBBLE_ACTION_LIST as item (item.id)}
        <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-darkbg border border-darkborderc">
            <span class="text-textcolor text-sm">{item.label}</span>
            <div class="flex gap-1">
                <button
                    type="button"
                    class="mr-seg"
                    class:mr-on={bubbleActionConfig[item.id] === 'bar'}
                    onclick={() => setBubbleActionPlacement(item.id, 'bar')}
                >바깥</button>
                <button
                    type="button"
                    class="mr-seg"
                    class:mr-on={bubbleActionConfig[item.id] === 'menu'}
                    onclick={() => setBubbleActionPlacement(item.id, 'menu')}
                >≡ 안</button>
                <button
                    type="button"
                    class="mr-seg"
                    class:mr-on={bubbleActionConfig[item.id] === 'hidden'}
                    onclick={() => setBubbleActionPlacement(item.id, 'hidden')}
                >숨김</button>
            </div>
        </div>
    {/each}
    <button type="button" class="mr-plain mt-1" onclick={resetBubbleActionConfig}>기본 배치로 되돌리기</button>
</div>

<h3 class="mt-6 mb-2 font-semibold">큰 글쓰기 창</h3>
<label class="flex items-center gap-2 text-sm max-w-md">
    <input type="checkbox" bind:checked={bigEditorSettings.button} onchange={saveBigEditorSettings} />
    글쓰기 칸을 누르면 구석에 "크게 열기" 버튼 보이기 (폰)
</label>

<style>
    .mr-tool {
        display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 10px; text-align: left;
        background: var(--risu-theme-darkbg); border: 1px solid var(--risu-theme-darkborderc);
    }
    .mr-tool:hover { border-color: var(--risu-theme-borderc); }
    .mr-tool span { display: flex; flex-direction: column; }
    .mr-plain { align-self: flex-start; padding: 8px 12px; border-radius: 10px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); }
    .mr-step { min-width: 36px; padding: 6px 0; border-radius: 10px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); }
    .mr-seg { padding: 4px 10px; border-radius: 8px; font-size: 12px; border: 1px solid var(--risu-theme-darkborderc); background: transparent; color: var(--risu-theme-textcolor2); }
    .mr-seg.mr-on { color: var(--risu-theme-textcolor); border-color: var(--risu-theme-borderc); }
    .mr-on { background: var(--risu-theme-selected); }
    .mr-tool small { color: var(--risu-theme-textcolor2); font-size: 12px; }
    .mr-tool:disabled { opacity: 0.6; }
    .mr-sync-box {
        display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: 10px;
        background: var(--risu-theme-darkbg); border: 1px solid var(--risu-theme-darkborderc);
    }
    .mr-bar { width: 100%; height: 6px; border-radius: 999px; background: var(--risu-theme-darkborderc); overflow: hidden; }
    .mr-bar-fill { height: 100%; background: var(--risu-theme-selected); transition: width 0.2s ease; }
</style>
