<script lang="ts">
    import { ArrowLeft, ArrowRight, BookOpenIcon } from "@lucide/svelte";
    import { DynamicGUI, MobileGUI, sideBarClosing, sideBarStore } from "src/ts/stores.svelte";
    import { ebookStealthState, toggleEbookStealthMode } from "src/ts/gui/ebookStealthMode.svelte";
</script>

{#if !$MobileGUI}
    {#if $sideBarStore && !$DynamicGUI}
        <button onclick={() => {sideBarClosing.set(true)}} class="absolute top-3 left-0 h-11 w-11 border-r border-b border-t border-transparent rounded-r-md bg-darkbg risu-aurora-tab hover:border-neutral-200 transition-colors flex items-center justify-center text-textcolor z-20">
            <ArrowLeft />
        </button>
    {:else}
        <button onclick={() => {
            sideBarClosing.set(false);
            sideBarStore.set(true)}} class="absolute top-3 left-0 h-11 w-11 border-r border-b border-t border-borderc rounded-r-md bg-darkbg risu-aurora-tab hover:border-neutral-200 transition-colors flex items-center justify-center text-textcolor opacity-55 hover:opacity-95 z-20">
            <ArrowRight />
        </button>
    {/if}

    <button
        type="button"
        onclick={() => toggleEbookStealthMode()}
        class="absolute top-3 right-0 h-10 w-10 border-l border-b border-t rounded-l-md transition-colors flex items-center justify-center z-20 {ebookStealthState.enabled ? 'bg-[#3a362e] text-[#f5f2eb] border-[#3a362e] opacity-90' : 'bg-darkbg border-borderc text-textcolor opacity-45 hover:opacity-90'}"
        title={ebookStealthState.enabled ? '전자책 외출 모드 끄기' : '전자책 외출 모드 켜기 (그림 접기 · 종이 테마)'}
        aria-label="전자책 외출 모드 전환"
    >
        <BookOpenIcon size={17} />
    </button>
{/if}
