<script lang="ts">
    import { DownloadIcon, HardDriveUploadIcon, PlusIcon } from "@lucide/svelte";
    import { language } from "src/lang";
    import Help from "src/lib/Others/Help.svelte";
    import OrganizeGodPanel from "src/lib/Others/OrganizeGodPanel.svelte";
    import { DBState } from 'src/ts/stores.svelte';
    import { exportRegex, importRegex } from "src/ts/process/scripts";
    import RegexList from "src/lib/SideBars/Scripts/RegexList.svelte";

    let globalRegexViewMode: 'organize' | 'stock' = $state('organize');
</script>
<div class="flex flex-wrap items-center justify-between gap-2 mb-2 mt-2">
    <h2 class="text-2xl font-bold">{language.globalRegexScript} <Help key="regexScript" /></h2>
    <div class="flex rounded-md border border-darkborderc overflow-hidden text-xs">
        <button type="button" class="px-2.5 py-1 min-h-[30px]" class:bg-selected={globalRegexViewMode === 'organize'} onclick={() => { globalRegexViewMode = 'organize' }}>정리의 신 뷰</button>
        <button type="button" class="px-2.5 py-1 min-h-[30px]" class:bg-selected={globalRegexViewMode === 'stock'} onclick={() => { globalRegexViewMode = 'stock' }}>리스 기본 뷰</button>
    </div>
</div>

{#if globalRegexViewMode === 'organize'}
    <OrganizeGodPanel mode="globalRegex" />
{:else}
    <RegexList bind:value={DBState.db.globalscript} />
    <div class="text-textcolor2 mt-2 flex gap-2">
        <button class="font-medium cursor-pointer hover:text-green-500" onclick={() => {
            let script = DBState.db.globalscript
            script.push({
                comment: "",
                in: "",
                out: "",
                type: "editinput"
            })
            DBState.db.globalscript = script
        }}><PlusIcon /></button>
        <button class="font-medium cursor-pointer hover:text-green-500" onclick={() => {
            exportRegex()
        }}><DownloadIcon /></button>
        <button class="font-medium cursor-pointer hover:text-green-500" onclick={() => {
            importRegex()
        }}><HardDriveUploadIcon /></button>
    </div>
{/if}
