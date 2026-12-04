<script lang="ts">
    // Full-screen editor for any text box (see src/ts/gui/bigEditor.svelte.ts).
    import { CheckIcon, MinusIcon, PlusIcon } from "@lucide/svelte";
    import { onMount } from "svelte";
    import { bigEditor, closeBigEditor, writeBackBigEditor } from "src/ts/gui/bigEditor.svelte";

    const FONT_KEY = 'minirisu_big_editor_font'
    let fontSize = $state(16)
    let area: HTMLTextAreaElement = $state()

    onMount(() => {
        const saved = Number(localStorage.getItem(FONT_KEY))
        if (saved >= 12 && saved <= 28) fontSize = saved
        area?.focus()
    })

    const changeFont = (delta: number) => {
        fontSize = Math.min(28, Math.max(12, fontSize + delta))
        localStorage.setItem(FONT_KEY, String(fontSize))
    }
</script>

<div class="minirisu-big-editor fixed inset-0 z-[9999] flex flex-col bg-bgcolor text-textcolor">
    <div class="flex items-center gap-2 px-3 py-2 border-b border-darkborderc">
        <span class="grow truncate text-sm text-textcolor2">{bigEditor.title}</span>
        <span class="text-xs text-textcolor2">{bigEditor.value.length.toLocaleString()}자</span>
        <button class="p-2 rounded-md hover:bg-darkbutton" aria-label="글자 작게" onclick={() => changeFont(-1)}><MinusIcon size={18} /></button>
        <button class="p-2 rounded-md hover:bg-darkbutton" aria-label="글자 크게" onclick={() => changeFont(1)}><PlusIcon size={18} /></button>
        <button class="flex items-center gap-1 px-3 py-2 rounded-md bg-darkbutton" onclick={closeBigEditor}>
            <CheckIcon size={18} /><span>완료</span>
        </button>
    </div>
    <textarea
        bind:this={area}
        bind:value={bigEditor.value}
        oninput={() => writeBackBigEditor(false)}
        class="grow w-full resize-none bg-transparent px-4 py-3 outline-hidden leading-relaxed"
        style:font-size="{fontSize}px"
        spellcheck="false"
    ></textarea>
</div>
