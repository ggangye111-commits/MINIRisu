<script lang="ts">
    import { Maximize2Icon, Trash2Icon, XIcon } from "@lucide/svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";

    let {
        initialText = '',
        isFullMessageFallback = false,
        onSave = (_val: string) => {},
        onDelete = () => {},
        onOpenFullMessage = undefined,
        onClose = () => {},
    }: {
        initialText?: string
        isFullMessageFallback?: boolean
        onSave?: (val: string) => void
        onDelete?: () => void
        onOpenFullMessage?: () => void
        onClose?: () => void
    } = $props()

    let draft = $state(initialText)

    $effect(() => {
        draft = initialText
    })
</script>

<BackLayer onback={onClose} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="ste-backdrop" onclick={onClose}>
    <div class="ste-sheet" onclick={(e) => e.stopPropagation()}>
        <div class="ste-head">
            <h3>{isFullMessageFallback ? '이 메시지 전체 고치기' : '문단 바로 고치기'}</h3>
            <div class="flex items-center gap-1">
                {#if !isFullMessageFallback && onOpenFullMessage}
                    <button type="button" class="ste-chip" onclick={onOpenFullMessage} title="메시지 전체 고치기">
                        <Maximize2Icon size={13} /> 전체
                    </button>
                {/if}
                <button type="button" class="ste-close" onclick={onClose} aria-label="닫기"><XIcon size={18} /></button>
            </div>
        </div>
        {#if isFullMessageFallback}
            <p class="ste-hint">CBS나 정규식이 섞인 구간이라 안전하게 메시지 전체 원문을 열었어요.</p>
        {/if}
        <textarea class="ste-input" rows={isFullMessageFallback ? 10 : 5} bind:value={draft}></textarea>
        <div class="ste-actions">
            {#if !isFullMessageFallback}
                <button type="button" class="ste-btn ste-danger" onclick={onDelete}>
                    <Trash2Icon size={15} /> 이 문단 지우기
                </button>
            {/if}
            <button type="button" class="ste-btn ste-primary" onclick={() => onSave(draft)}>
                저장하기
            </button>
        </div>
    </div>
</div>

<style>
    .ste-backdrop { position: fixed; inset: 0; z-index: 85; background: rgba(0,0,0,0.6); display: flex; align-items: flex-end; justify-content: center; }
    .ste-sheet { width: 100%; max-width: 560px; background: var(--risu-theme-bgcolor); border-top: 1px solid var(--risu-theme-darkborderc); border-top-left-radius: 16px; border-top-right-radius: 16px; padding: 14px 16px calc(16px + env(safe-area-inset-bottom, 0px)); display: flex; flex-direction: column; gap: 10px; color: var(--risu-theme-textcolor); }
    .ste-head { display: flex; align-items: center; justify-content: space-between; }
    .ste-head h3 { margin: 0; font-size: 15px; font-weight: 700; }
    .ste-chip { display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border-radius: 6px; font-size: 11px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); }
    .ste-close { padding: 4px; color: var(--risu-theme-textcolor2); }
    .ste-hint { margin: 0; font-size: 12px; color: var(--risu-theme-textcolor2); }
    .ste-input { width: 100%; padding: 10px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor); font-size: 14px; line-height: 1.55; resize: vertical; }
    .ste-actions { display: flex; gap: 8px; justify-content: flex-end; }
    .ste-btn { display: inline-flex; align-items: center; gap: 5px; padding: 9px 14px; border-radius: 8px; font-size: 13px; font-weight: 600; border: 1px solid var(--risu-theme-darkborderc); }
    .ste-primary { background: var(--risu-theme-selected); border-color: var(--risu-theme-selected); color: var(--risu-theme-textcolor); flex: 1; justify-content: center; }
    .ste-danger { background: rgba(239, 68, 68, 0.14); border-color: rgba(239, 68, 68, 0.45); color: #fca5a5; }
</style>
