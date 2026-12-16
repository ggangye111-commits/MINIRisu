<script lang="ts">
    import { ArrowLeft, BookOpenIcon, MenuIcon } from "@lucide/svelte";
    import { language } from "src/lang";
    import { DBState } from 'src/ts/stores.svelte';
    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import { MobileGUIStack, MobileSearch, selectedCharID, SettingsMenuIndex, MobileSideBar } from "src/ts/stores.svelte";
    import { ebookStealthState, toggleEbookStealthMode } from "src/ts/gui/ebookStealthMode.svelte";
</script>
<div class="w-full px-4 h-14 border-b border-b-darkborderc bg-darkbg flex justify-start items-center gap-2">
    {#if $selectedCharID !== -1 && $MobileSideBar > 0}
        <BackLayer onback={() => MobileSideBar.set(0)} />
        <button onclick={() => {
            MobileSideBar.set(0)
        }}>
            <ArrowLeft />
        </button>
        <span class="font-bold text-base flex-1 truncate">{language.menu}</span>
    {:else if $selectedCharID !== -1}
        <BackLayer onback={() => selectedCharID.set(-1)} />
        <button onclick={() => {
            selectedCharID.set(-1)
        }}>
            <ArrowLeft />
        </button>
        <span class="font-bold text-base flex-1 truncate">{DBState.db.characters[$selectedCharID].name}</span>
        <button
            type="button"
            onclick={() => toggleEbookStealthMode()}
            class="p-1.5 rounded-md transition-colors {ebookStealthState.enabled ? 'bg-[#3a362e] text-[#f5f2eb]' : 'text-textcolor2 hover:text-textcolor'}"
            title={ebookStealthState.enabled ? '전자책 외출 모드 끄기' : '전자책 외출 모드 켜기'}
            aria-label="전자책 외출 모드 전환"
        >
            <BookOpenIcon size={18} />
        </button>
        <button onclick={() => {
            MobileSideBar.set(1)
        }}>
            <MenuIcon />
        </button>
    {:else if $MobileGUIStack === 2 && $SettingsMenuIndex > -1}
        <BackLayer onback={() => SettingsMenuIndex.set(-1)} />
        <button onclick={() => {
            SettingsMenuIndex.set(-1)
        }}>
            <ArrowLeft />
        </button>
        <span class="font-bold text-base flex-1">서재</span>
    {:else if $MobileGUIStack === 1}
        <div class="flex items-stretch flex-1 min-w-0">
            <input placeholder={language.search + '...'} bind:value={$MobileSearch} class="peer focus:border-textcolor transition-colors outline-hidden text-textcolor px-2.5 py-1.5 min-w-0 border bg-transparent rounded-md input-text text-base grow border-darkborderc resize-none overflow-y-hidden overflow-x-hidden max-w-full">
        </div>
        <button
            type="button"
            onclick={() => toggleEbookStealthMode()}
            class="p-1.5 rounded-md transition-colors {ebookStealthState.enabled ? 'bg-[#3a362e] text-[#f5f2eb]' : 'text-textcolor2 hover:text-textcolor'}"
            title={ebookStealthState.enabled ? '전자책 외출 모드 끄기' : '전자책 외출 모드 켜기'}
            aria-label="전자책 외출 모드 전환"
        >
            <BookOpenIcon size={18} />
        </button>
    {:else}
        <span class="font-bold text-base flex-1">서재</span>
        <button
            type="button"
            onclick={() => toggleEbookStealthMode()}
            class="p-1.5 rounded-md transition-colors {ebookStealthState.enabled ? 'bg-[#3a362e] text-[#f5f2eb]' : 'text-textcolor2 hover:text-textcolor'}"
            title={ebookStealthState.enabled ? '전자책 외출 모드 끄기' : '전자책 외출 모드 켜기'}
            aria-label="전자책 외출 모드 전환"
        >
            <BookOpenIcon size={18} />
        </button>
    {/if}
</div>
