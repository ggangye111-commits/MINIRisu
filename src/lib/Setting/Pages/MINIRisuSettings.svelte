<script lang="ts">
    // Settings → MINIRisu: the tools and options that exist only in this app.
    import { BugIcon, DatabaseIcon, UsersIcon, DownloadCloudIcon } from "@lucide/svelte";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { chatNavigatorSettings as nav, saveChatNavigatorSettings } from "src/ts/gui/chatNavigator.svelte";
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

<h3 class="mt-6 mb-2 font-semibold">채팅 이동 버튼</h3>
<div class="flex flex-col gap-3 max-w-md text-sm">
    <label class="flex items-center gap-2">
        <input type="checkbox" bind:checked={nav.visible} onchange={saveChatNavigatorSettings} />
        채팅 화면에 이동 버튼 보이기
    </label>
    <label class="flex flex-col gap-1">
        <span>버튼 크기 {nav.size}px</span>
        <input type="range" min="28" max="64" step="2" bind:value={nav.size} onchange={saveChatNavigatorSettings} />
    </label>
    <label class="flex flex-col gap-1">
        <span>진하기 {Math.round(nav.opacity * 100)}%</span>
        <input type="range" min="0.2" max="1" step="0.05" bind:value={nav.opacity} onchange={saveChatNavigatorSettings} />
    </label>
    <button class="self-start px-3 py-1.5 rounded-md border border-darkborderc" onclick={() => { nav.position = null; saveChatNavigatorSettings() }}>위치 처음으로</button>
    <p class="text-xs text-textcolor2">▲ 이전 메시지(길게: 맨 처음) · ▼ 다음 메시지(길게: 맨 끝) · 이 메시지 맨 위 · 맨 아래. 위쪽 손잡이를 끌면 자리를 옮겨요.</p>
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
    .mr-tool small { color: var(--risu-theme-textcolor2); font-size: 12px; }
</style>
