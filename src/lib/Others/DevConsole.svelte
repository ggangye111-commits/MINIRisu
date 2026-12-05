<script lang="ts">
    // Developer window: the app's error/freeze log, why earlier runs ended (from Android), and
    // device/memory facts, with copy and save-to-file so it can be sent for debugging.
    import { CopyIcon, DownloadIcon, Trash2Icon, XIcon } from "@lucide/svelte";
    import { onMount } from "svelte";
    import { clearDevLog, devLogState, devLogText, type DevLogLevel } from "src/ts/devlog.svelte";
    import { downloadFile } from "src/ts/globalApi.svelte";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { alertConfirm } from "src/ts/alert";
    import { getActiveKeepAliveReasons } from "src/ts/android/keepAlive";
    import { getSaveStats, type SaveStats } from "src/ts/storage/saveTracker";

    interface ExitReason { time: number, reason: string, description: string, status: number, importance: number, pssKb: number, rssKb: number, trace?: string }

    const REASON_LABELS: Record<string, string> = {
        ANR: '응답 없음으로 멈춰서 꺼짐',
        CRASH: '앱 오류로 꺼짐',
        CRASH_NATIVE: '앱 엔진(네이티브) 오류로 꺼짐',
        LOW_MEMORY: '폰 메모리가 모자라서 꺼짐',
        SIGNALED: '시스템이 강제로 끔 (대개 메모리 부족)',
        EXCESSIVE_RESOURCE_USAGE: '자원을 너무 많이 써서 꺼짐',
        USER_REQUESTED: '직접 닫았거나 앱을 업데이트함',
        USER_STOPPED: '설정에서 강제 중지함',
        EXIT_SELF: '앱이 스스로 종료함',
        DEPENDENCY_DIED: '필요한 시스템 부품이 꺼짐',
        INITIALIZATION_FAILURE: '시작하다 실패함',
        PERMISSION_CHANGE: '권한이 바뀌어서 다시 시작됨',
        OTHER: '기타',
    }

    const FLOW_SOURCES = new Set(['pipeline', 'keepalive', 'save', 'lifecycle'])

    let tab: 'log' | 'exits' | 'device' = $state('log')
    let filter: 'all' | 'flow' | DevLogLevel = $state('all')
    let expanded: Set<number> = $state(new Set())
    let exits: ExitReason[] = $state([])
    let device: Record<string, unknown> = $state({})
    let activeHolds: { reason: string; label: string }[] = $state([])
    let saveStats: SaveStats = $state(getSaveStats())
    let toast = $state('')

    const say = (m: string) => { toast = m; setTimeout(() => { toast = '' }, 1800) }
    const fmt = (t: number) => { const d = new Date(t); return `${d.toLocaleDateString('sv')} ${d.toLocaleTimeString('sv')}` }

    let shown = $derived(devLogState.entries
        .map((e, i) => ({ ...e, i }))
        .filter(e => filter === 'all' ? true : filter === 'flow' ? FLOW_SOURCES.has(e.source) : e.level === filter)
        .reverse())
    let counts = $derived({
        error: devLogState.entries.filter(e => e.level === 'error').length,
        warn: devLogState.entries.filter(e => e.level === 'warn').length,
    })

    function loadNative() {
        try {
            const diag = (window as any).MINIRisuDiagnostics
            exits = diag ? JSON.parse(diag.getExitReasons()) : []
            device = diag ? JSON.parse(diag.getMemoryInfo()) : {}
        } catch (e) {
            console.warn('[DevConsole] native diagnostics failed', e)
        }
        const mem = (performance as any).memory
        if (mem) device = { ...device, jsHeapUsedMb: Math.round(mem.usedJSHeapSize / 1048576), jsHeapLimitMb: Math.round(mem.jsHeapSizeLimit / 1048576) }
        device = { ...device, userAgent: navigator.userAgent }
        activeHolds = getActiveKeepAliveReasons()
        saveStats = getSaveStats()
    }

    function report(): string {
        const exitText = exits.map(x => `- ${fmt(x.time)} ${x.reason} (${REASON_LABELS[x.reason] ?? ''}) ${x.description} · 메모리 ${Math.round(x.pssKb / 1024)}MB${x.trace ? '\n' + x.trace : ''}`).join('\n')
        const deviceText = Object.entries(device).map(([k, v]) => `${k}: ${v}`).join('\n')
        const holdText = activeHolds.length ? activeHolds.map(h => `${h.reason}(${h.label})`).join(', ') : '없음'
        const saveText = saveStats.lastSavedAt
            ? `${fmt(saveStats.lastSavedAt)} · ${saveStats.lastDurationMs}ms · ${(saveStats.lastSizeBytes / 1048576).toFixed(2)}MB · 대기 ${saveStats.pendingDirtyCount}건`
            : `아직 없음 · 대기 ${saveStats.pendingDirtyCount}건`
        return `# MINIRisu 개발자 기록 (${fmt(Date.now())})\n\n## 기기\n${deviceText}\nkeepAlive: ${holdText}\nlastSave: ${saveText}\n\n## 지난 종료\n${exitText || '(기록 없음)'}\n\n## 기록`
    }

    async function copyAll() {
        try { await navigator.clipboard.writeText(devLogText(report())); say('복사했어요') }
        catch { say('복사하지 못했어요') }
    }
    async function saveFile() {
        const d = new Date()
        const stamp = `${d.toLocaleDateString('sv')}_${d.toLocaleTimeString('sv').replace(/:/g, '')}`
        await downloadFile(`MINIRisu_log_${stamp}.txt`, devLogText(report()))
        say('파일로 저장했어요')
    }
    async function clearAll() {
        if (await alertConfirm('기록을 모두 지울까요?')) clearDevLog()
    }

    onMount(loadNative)
</script>

<div class="fixed inset-0 z-[9990] flex flex-col bg-bgcolor text-textcolor">
    <div class="flex items-center gap-2 px-3 py-2 border-b border-darkborderc">
        <span class="grow font-semibold">개발자 창</span>
        <button class="p-2 rounded-md hover:bg-selected" aria-label="닫기" onclick={() => { minirisuPanels.devConsole = false }}><XIcon size={20} /></button>
    </div>
    <div class="flex gap-1 p-1 mx-3 mt-2 rounded-md bg-darkbg">
        {#each [['log', `기록 ${devLogState.entries.length}`], ['exits', `지난 종료 ${exits.length}`], ['device', '기기']] as [id, label]}
            <button class="flex-1 py-1.5 rounded text-sm" class:bg-selected={tab === id} class:text-textcolor2={tab !== id} onclick={() => { tab = id as typeof tab }}>{label}</button>
        {/each}
    </div>

    <div class="grow min-h-0 overflow-y-auto px-3 py-2">
        {#if tab === 'log'}
            <div class="flex flex-wrap gap-1 mb-2 text-xs">
                {#each [['all', '전체'], ['flow', '작업 흐름'], ['error', `오류 ${counts.error}`], ['warn', `경고 ${counts.warn}`], ['info', '정보']] as [id, label]}
                    <button class="px-2.5 py-1 rounded-full border border-darkborderc" class:bg-selected={filter === id} onclick={() => { filter = id as typeof filter }}>{label}</button>
                {/each}
            </div>
            {#if shown.length === 0}
                <p class="text-center text-textcolor2 text-sm py-10">기록이 없어요</p>
            {/if}
            {#each shown as e (e.i)}
                <button class="w-full text-left mb-1.5 p-2 rounded-md border border-darkborderc bg-darkbg" onclick={() => { expanded.has(e.i) ? expanded.delete(e.i) : expanded.add(e.i); expanded = new Set(expanded) }}>
                    <div class="flex items-center gap-2 text-xs text-textcolor2">
                        <span class="px-1.5 rounded font-semibold"
                            class:text-red-400={e.level === 'error'} class:text-yellow-400={e.level === 'warn'} class:text-sky-400={e.level === 'info'}>{e.level === 'error' ? '오류' : e.level === 'warn' ? '경고' : '정보'}</span>
                        <span>{e.source}</span>
                        <span class="ml-auto tabular-nums">{fmt(e.time)}</span>
                    </div>
                    <pre class="mt-1 text-xs whitespace-pre-wrap break-all font-mono" class:line-clamp-4={!expanded.has(e.i)}>{e.message}</pre>
                </button>
            {/each}
        {:else if tab === 'exits'}
            {#if exits.length === 0}
                <p class="text-center text-textcolor2 text-sm py-10">안드로이드가 남긴 종료 기록이 없어요 (안드로이드 11 이상에서만 남아요)</p>
            {/if}
            {#each exits as x}
                <div class="mb-2 p-2.5 rounded-md border border-darkborderc bg-darkbg text-sm">
                    <div class="flex items-center gap-2">
                        <span class="font-semibold" class:text-red-400={['ANR', 'CRASH', 'CRASH_NATIVE'].includes(x.reason)} class:text-yellow-400={['LOW_MEMORY', 'SIGNALED', 'EXCESSIVE_RESOURCE_USAGE'].includes(x.reason)}>{REASON_LABELS[x.reason] ?? x.reason}</span>
                        <span class="ml-auto text-xs text-textcolor2 tabular-nums">{fmt(x.time)}</span>
                    </div>
                    <div class="text-xs text-textcolor2 mt-1">{x.reason}{x.description ? ' · ' + x.description : ''} · 그때 메모리 {Math.round(x.pssKb / 1024)}MB</div>
                    {#if x.trace}
                        <details class="mt-1"><summary class="text-xs cursor-pointer">멈춘 자리 기록 보기</summary><pre class="text-[10px] whitespace-pre-wrap break-all max-h-80 overflow-y-auto font-mono">{x.trace}</pre></details>
                    {/if}
                </div>
            {/each}
        {:else}
            <div class="text-sm flex flex-col gap-1">
                {#if device.appTotalPssKb}<div>앱이 쓰는 메모리: <b>{Math.round(Number(device.appTotalPssKb) / 1024)}MB</b></div>{/if}
                {#if device.deviceAvailMb}<div>폰에 남은 메모리: <b>{device.deviceAvailMb}MB</b> / {device.deviceTotalMb}MB {device.lowMemory ? '(부족!)' : ''}</div>{/if}
                {#if device.jsHeapUsedMb}<div>화면(자바스크립트) 메모리: <b>{device.jsHeapUsedMb}MB</b> / 한도 {device.jsHeapLimitMb}MB</div>{/if}
                {#if device.android}<div>안드로이드 {device.android} · {device.model}</div>{/if}
                <div>백그라운드 유지 작업: <b>{activeHolds.length ? activeHolds.map(h => `${h.reason}(${h.label})`).join(', ') : '없음'}</b></div>
                <div>마지막 저장: <b>{saveStats.lastSavedAt ? `${fmt(saveStats.lastSavedAt)} (${saveStats.lastDurationMs}ms · ${(saveStats.lastSizeBytes / 1048576).toFixed(2)}MB)` : '아직 기록 없음'}</b>{saveStats.pendingDirtyCount ? ` · 대기 ${saveStats.pendingDirtyCount}건` : ''}</div>
                <div class="text-xs text-textcolor2 break-all mt-2">{device.userAgent}</div>
                <button class="mt-3 self-start px-3 py-1.5 rounded-md border border-darkborderc" onclick={loadNative}>새로 읽기</button>
            </div>
        {/if}
    </div>

    <div class="flex gap-2 px-3 py-2 border-t border-darkborderc">
        <button class="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-md bg-selected" onclick={copyAll}><CopyIcon size={16} />복사</button>
        <button class="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-md bg-selected" onclick={saveFile}><DownloadIcon size={16} />파일로 저장</button>
        <button class="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-darkborderc" aria-label="기록 지우기" onclick={clearAll}><Trash2Icon size={16} /></button>
    </div>

    {#if toast}
        <div class="absolute left-1/2 bottom-20 -translate-x-1/2 px-4 py-2 rounded-md bg-bgcolor border border-borderc text-sm shadow-lg pointer-events-none">{toast}</div>
    {/if}
</div>
