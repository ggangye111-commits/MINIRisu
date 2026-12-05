<script lang="ts">
    // MINIRisu Built-in Spark Theme: Exact source-offset tap-to-edit / delete bottom sheet.
    // Reads [data-src-start, data-src-end] directly from the tapped block — zero text guessing!
    import { Trash2Icon, XIcon } from "@lucide/svelte";
    import BackLayer from "../UI/BackLayer.svelte";

    let {
        initialText,
        onSave,
        onDelete,
        onClose,
    }: {
        initialText: string
        onSave: (nextText: string) => void
        onDelete: () => void
        onClose: () => void
    } = $props()

    let draft = $state('')
    $effect(() => {
        draft = initialText
    })
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="spark-edit-backdrop" onclick={onClose}>
    <div class="spark-edit-sheet" onclick={(e) => e.stopPropagation()}>
        <div class="flex items-center justify-between mb-2">
            <b class="text-sm">선택한 문장 수정</b>
            <button type="button" class="p-1" onclick={onClose}><XIcon size={18} /></button>
        </div>
        <textarea
            rows="4"
            class="w-full p-2.5 rounded-lg bg-bgcolor border border-darkborderc text-sm text-textcolor mb-3"
            bind:value={draft}
        ></textarea>
        <div class="flex gap-2">
            <button
                type="button"
                class="px-3 py-2 rounded-lg border border-darkborderc text-red-400 text-sm inline-flex items-center gap-1"
                onclick={onDelete}
            >
                <Trash2Icon size={15} />삭제
            </button>
            <button
                type="button"
                class="flex-1 py-2 rounded-lg bg-selected font-semibold text-sm"
                onclick={() => onSave(draft)}
            >
                저장
            </button>
        </div>
    </div>
</div>
<BackLayer onback={onClose} />

<style>
    .spark-edit-backdrop {
        position: fixed;
        inset: 0;
        z-index: 9995;
        background: rgba(0, 0, 0, 0.55);
        display: flex;
        align-items: flex-end;
        justify-content: center;
    }
    .spark-edit-sheet {
        width: 100%;
        max-width: 480px;
        background: var(--risu-theme-darkbg);
        border-top-left-radius: 16px;
        border-top-right-radius: 16px;
        border-top: 1px solid var(--risu-theme-borderc);
        padding: 16px;
        padding-bottom: max(18px, env(safe-area-inset-bottom));
        color: var(--risu-theme-textcolor);
    }
</style>
