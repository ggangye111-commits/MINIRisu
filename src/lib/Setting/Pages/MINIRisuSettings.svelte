<script lang="ts">
    // Settings → MINIRisu: the tools and options that exist only in this app.
    import { BugIcon, DatabaseIcon, UsersIcon, DownloadCloudIcon } from "@lucide/svelte";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { chatNavigatorSettings as nav, chatNavigatorMove as navMove, DOT_COLORS, saveChatNavigatorSettings } from "src/ts/gui/chatNavigator.svelte";
    import { settingsOpen } from "src/ts/stores.svelte";
    import { bigEditorSettings, saveBigEditorSettings } from "src/ts/gui/bigEditor.svelte";
    import { isTauriMobile } from "src/ts/platform";
    import { checkAndroidUpdate } from "src/ts/update/androidUpdate";
    import { devLogState } from "src/ts/devlog.svelte";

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
    .mr-on { background: var(--risu-theme-selected); }
    .mr-tool small { color: var(--risu-theme-textcolor2); font-size: 12px; }
</style>
