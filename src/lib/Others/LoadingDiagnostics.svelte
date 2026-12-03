<script lang="ts">
    // Shown on the loading screen when loading takes too long, so a stuck step can be
    // read (and copied) on the phone itself. Data comes from src/ts/gui/loadingDiagnostics.ts.
    import { onMount } from "svelte";
    import { formatDiagReport, getDiagEntries, recordLoadingStep } from "src/ts/gui/loadingDiagnostics";
    import { LoadingStatusState } from "src/ts/stores.svelte";
    import { isTauri } from "src/ts/platform";

    /** How long loading may take before the report appears. */
    const SHOW_AFTER_MS = 10_000

    let visible = $state(false)
    let report = $state('')
    let pendingCount = $state(0)
    let copied = $state(false)

    $effect(() => {
        recordLoadingStep(LoadingStatusState.text)
    })

    onMount(() => {
        if (!isTauri) {
            return
        }
        const shownAt = setTimeout(() => { visible = true }, SHOW_AFTER_MS)
        const refresh = setInterval(() => {
            if (!visible) {
                return
            }
            report = formatDiagReport()
            pendingCount = getDiagEntries().filter((e) => e.state === 'pending').length
        }, 1000)
        return () => {
            clearTimeout(shownAt)
            clearInterval(refresh)
        }
    })

    async function copyReport() {
        try {
            await navigator.clipboard.writeText(report)
            copied = true
        } catch {
            // clipboard can be unavailable in the webview: the text box below can still be selected by hand
            copied = false
        }
    }
</script>

{#if visible}
    <div class="mt-6 w-full max-w-xl px-4 text-sm text-textcolor2 flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2">
            <span>로딩이 오래 걸리고 있어요 · 대답 없는 요청 {pendingCount}개</span>
            <button class="rounded-md border border-darkborderc px-3 py-1 text-textcolor" onclick={copyReport}>
                {copied ? '복사됨' : '진단 복사'}
            </button>
        </div>
        <textarea readonly class="h-64 w-full rounded-md border border-darkborderc bg-darkbg p-2 font-mono text-xs text-textcolor" value={report}></textarea>
    </div>
{/if}
