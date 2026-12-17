<script lang="ts">
    import { alertCardExport, alertConfirm, alertError, alertInput, alertNormal, alertSelect } from "../../ts/alert";
    import { language } from "../../lang";
    import { changeToPreset, copyPreset, downloadPreset, importPreset } from "../../ts/storage/database.svelte";
    import { DBState } from 'src/ts/stores.svelte';
    import { CopyIcon, Share2Icon, PencilIcon, HardDriveUploadIcon, PlusIcon, TrashIcon, XIcon, GitCompare, RefreshCw, Link2 } from "@lucide/svelte";
    import TextInput from "../UI/GUI/TextInput.svelte";
    import { prebuiltPresets } from "src/ts/process/templates/templates";
    import { ShowRealmFrameStore } from "src/ts/stores.svelte";
    import PromptDiffModal from "../Others/PromptDiffModal.svelte";
    import { RISU_PRESET_DRAG_TYPE } from "src/ts/dragTypes";
    import { onMount } from "svelte";
    import {
        checkPresetUpdateAvailable,
        getPresetSourceSpec,
        setPresetSourceUrl,
        updatePresetFromSource,
        type ContentUpdateCheckResult,
    } from "src/ts/contentUpdater";

    let editMode = $state(false)
    let isDragging = $state(false)
    let dragOverIndex = $state(-1)
    let presetUpdates = $state<Record<number, ContentUpdateCheckResult>>({})
    let updatingPresetIndex = $state<number | null>(null)
    let checkingPresetUpdates = $state(false)

    async function checkAllPresetUpdates() {
        if (checkingPresetUpdates) return
        checkingPresetUpdates = true
        try {
            const next: Record<number, ContentUpdateCheckResult> = {}
            await Promise.all(
                DBState.db.botPresets.map(async (preset, idx) => {
                    if (!preset) return
                    try {
                        const info = await checkPresetUpdateAvailable(preset, idx)
                        if (info) next[idx] = info
                    } catch {
                        // Ignore individual network check errors silently
                    }
                })
            )
            presetUpdates = next
        } finally {
            checkingPresetUpdates = false
        }
    }

    async function handlePresetUpdate(index: number) {
        if (updatingPresetIndex !== null) return
        const preset = DBState.db.botPresets[index]
        if (!preset) return
        const choice = parseInt(await alertSelect([
            '프롬프트·정규식만 업데이트 (내 모델·파라미터 유지 · 추천)',
            '원본 설정 포함 전체 덮어쓰기 (API 키는 유지)',
            '취소',
        ], `${preset.name} 업데이트 방식 선택`))
        if (choice !== 0 && choice !== 1) return

        updatingPresetIndex = index
        try {
            const res = await updatePresetFromSource(index, {
                preserveModelSettings: choice === 0,
            })
            const cur = presetUpdates[index]
            if (cur) {
                presetUpdates = {
                    ...presetUpdates,
                    [index]: { ...cur, hasUpdate: false, localVersion: res.version },
                }
            }
            alertNormal(`${res.presetName} (${res.version}) 업데이트 완료`)
        } catch (err: any) {
            alertError(`프리셋 업데이트 실패: ${err?.message ?? String(err)}`)
        } finally {
            updatingPresetIndex = null
        }
    }

    async function handlePresetSourceConfig(index: number) {
        const preset = DBState.db.botPresets[index]
        if (!preset) return
        const cur = getPresetSourceSpec(preset, index)?.url ?? ''
        const nextUrl = await alertInput(
            `${preset.name}의 GitHub 폴더/파일 또는 HTTPS 주소를 입력하세요. (비우면 자동 업데이트 해제)`,
            undefined,
            cur,
        )
        if (nextUrl === null || nextUrl === undefined) return
        setPresetSourceUrl(preset.name, index, nextUrl)
        if (!nextUrl.trim()) {
            const copy = { ...presetUpdates }
            delete copy[index]
            presetUpdates = copy
            return
        }
        try {
            const info = await checkPresetUpdateAvailable(preset, index)
            if (info) {
                presetUpdates = { ...presetUpdates, [index]: info }
            }
        } catch (err: any) {
            alertError(`주소 확인 실패: ${err?.message ?? String(err)}`)
        }
    }

    onMount(() => {
        checkAllPresetUpdates()
    })

    interface Props {
        close?: any;
    }

    let { close = () => {} }: Props = $props();

    let showDiffModal = $state(false)
    let selectedDiffPreset = $state<number | null>(null)
    let firstPresetId = $state<number | null>(null);
    let secondPresetId = $state<number | null>(null);

    function movePreset(fromIndex: number, toIndex: number) {
        if (fromIndex === toIndex) return;
        if (fromIndex < 0 || toIndex < 0 || fromIndex >= DBState.db.botPresets.length || toIndex > DBState.db.botPresets.length) return;

        let botPresets = [...DBState.db.botPresets];
        const movedItem = botPresets.splice(fromIndex, 1)[0];
        if (!movedItem) return;

        const adjustedToIndex = fromIndex < toIndex ? toIndex - 1 : toIndex;
        botPresets.splice(adjustedToIndex, 0, movedItem);

        const currentId = DBState.db.botPresetsId;
        if (currentId === fromIndex) {
            DBState.db.botPresetsId = adjustedToIndex;
        } else if (fromIndex < currentId && adjustedToIndex >= currentId) {
            DBState.db.botPresetsId = currentId - 1;
        } else if (fromIndex > currentId && adjustedToIndex <= currentId) {
            DBState.db.botPresetsId = currentId + 1;
        }

        DBState.db.botPresets = botPresets;
    }

    function isPresetDrag(e: DragEvent) {
        return e.dataTransfer?.types.includes(RISU_PRESET_DRAG_TYPE) ?? false;
    }

    function markPresetDrag(e: DragEvent, index: number) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', 'preset');
        e.dataTransfer.setData(RISU_PRESET_DRAG_TYPE, index.toString());
    }

    function handlePresetDrop(targetIndex: number, e: DragEvent) {
        if (!isPresetDrag(e)) {
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        const sourceIndex = parseInt(e.dataTransfer?.getData(RISU_PRESET_DRAG_TYPE) || '0');
        movePreset(sourceIndex, targetIndex);
    }


    async function handleDiffMode(id: number) {
        if (selectedDiffPreset === id) {
            selectedDiffPreset = null
            firstPresetId = null
            secondPresetId = null
            return
        }
        
        selectedDiffPreset = id

        if (firstPresetId === null) {
            firstPresetId = id
            secondPresetId = null
            return
        }

        secondPresetId = id
        selectedDiffPreset = null
        showDiffModal = true
    }

    function closeDiff() {
        showDiffModal = false;
        firstPresetId = null;
        secondPresetId = null;
        selectedDiffPreset = null;
    }

</script>

<div class="absolute w-full h-full z-40 bg-black/50 flex justify-center items-center">
    <div class="bg-darkbg p-4 break-any rounded-md flex flex-col max-w-3xl w-124 max-h-full overflow-y-auto">
        <div class="flex items-center text-textcolor mb-4">
            <h2 class="mt-0 mb-0">{language.presets}</h2>
            <div class="grow flex justify-end">
                <button class="text-textcolor2 hover:text-green-500 mr-2 cursor-pointer items-center" onclick={close}>
                    <XIcon size={24}/>
                </button>
            </div>
        </div>
        {#each DBState.db.botPresets as preset, i}
            <div class="w-full transition-all duration-200"
                class:h-0.5={!isDragging || dragOverIndex !== i}
                class:h-1={isDragging && dragOverIndex === i}
                class:bg-blue-500={isDragging && dragOverIndex === i}
                class:shadow-lg={isDragging && dragOverIndex === i}
                class:hover:bg-gray-600={!isDragging}
                role="listitem"
                ondragover={(e) => {
                    if (!isPresetDrag(e)) {
                        return
                    }
                    e.preventDefault()
                    e.stopPropagation()
                    e.dataTransfer.dropEffect = 'move'
                    dragOverIndex = i
                }}
                ondragleave={(e) => {
                    dragOverIndex = -1
                }}
                ondrop={(e) => {
                    handlePresetDrop(i, e)
                    dragOverIndex = -1
                }}>
            </div>
            
            <button onclick={() => {
                if(!editMode){
                    changeToPreset(i)
                    close()
                }
            }} 
            class="flex items-center text-textcolor border-t-1 border-solid border-0 border-darkborderc p-2 cursor-pointer" 
            class:bg-selected={i === DBState.db.botPresetsId}
            class:draggable-preset={!editMode}
            draggable={!editMode ? "true" : "false"}
            ondragstart={(e) => {
                if (editMode) {
                    e.preventDefault()
                    return
                }
                isDragging = true
                markPresetDrag(e, i)

                const dragElement = document.createElement('div')
                dragElement.textContent = preset?.name || 'Unnamed Preset'
                dragElement.className = 'absolute -top-96 -left-96 px-4 py-2 bg-darkbg text-textcolor2 rounded-sm text-sm whitespace-nowrap shadow-lg pointer-events-none z-50'
                document.body.appendChild(dragElement)
                e.dataTransfer?.setDragImage(dragElement, 10, 10)

                setTimeout(() => {
                    document.body.removeChild(dragElement)
                }, 0)
            }}
            ondragend={(e) => {
                isDragging = false
                dragOverIndex = -1
            }}
            ondragover={(e) => {
                if (!isPresetDrag(e)) {
                    return
                }
                e.preventDefault()
                e.stopPropagation()
                e.dataTransfer.dropEffect = 'move'
                const rect = e.currentTarget.getBoundingClientRect()
                const mouseY = e.clientY
                const elementCenter = rect.top + rect.height / 2

                if (mouseY < elementCenter) {
                    dragOverIndex = i
                } else {
                    dragOverIndex = i + 1
                }
            }}
            ondrop={(e) => {
                handlePresetDrop(dragOverIndex, e)
                dragOverIndex = -1
            }}>
                {#if editMode}
                    <TextInput bind:value={DBState.db.botPresets[i].name} placeholder="string" padding={false}/>
                {:else}
                    {#if i < 9}
                        <span class="w-2 text-center mr-2 text-textcolor2">{i + 1}</span>
                    {/if}
                    {#if preset.image}
                        <img src={preset.image} alt="icon" class="mr-2 min-w-6 min-h-6 w-6 h-6 rounded-md" decoding="async"/>

                    {/if}
                    <span>{preset.name}</span>
                {/if}
                <div class="grow flex justify-end items-center">
                    {#if presetUpdates[i]?.hasUpdate}
                        <div
                            class="mr-2 px-2 py-0.5 text-xs rounded bg-blue-600 hover:bg-blue-500 text-white cursor-pointer flex items-center gap-1"
                            role="button"
                            tabindex="0"
                            onclick={(e) => {
                                e.stopPropagation()
                                handlePresetUpdate(i)
                            }}
                            onkeydown={(e) => {
                                if(e.key === 'Enter' && e.currentTarget instanceof HTMLElement){
                                    e.currentTarget.click()
                                }
                            }}
                        >
                            <RefreshCw size={12} class={updatingPresetIndex === i ? 'animate-spin' : ''} />
                            <span>{updatingPresetIndex === i ? '업데이트 중…' : `업데이트${presetUpdates[i].remoteVersion ? ' ' + presetUpdates[i].remoteVersion : ''}`}</span>
                        </div>
                    {:else if presetUpdates[i]}
                        <div
                            class="mr-2 px-1.5 py-0.5 text-xs rounded border border-darkborderc text-textcolor2 hover:text-green-400 cursor-pointer"
                            role="button"
                            tabindex="0"
                            onclick={(e) => {
                                e.stopPropagation()
                                handlePresetUpdate(i)
                            }}
                            onkeydown={(e) => {
                                if(e.key === 'Enter' && e.currentTarget instanceof HTMLElement){
                                    e.currentTarget.click()
                                }
                            }}
                        >
                            {updatingPresetIndex === i ? '…' : '최신'}
                        </div>
                    {/if}
                    <div
                        class="text-textcolor2 hover:text-blue-400 cursor-pointer mr-2"
                        role="button"
                        tabindex="0"
                        onclick={(e) => {
                            e.stopPropagation()
                            handlePresetSourceConfig(i)
                        }}
                        onkeydown={(e) => {
                            if(e.key === 'Enter' && e.currentTarget instanceof HTMLElement){
                                e.currentTarget.click()
                            }
                        }}
                    >
                        <Link2 size={17}/>
                    </div>
                    {#if DBState.db.showPromptComparison}
                        <div class="{selectedDiffPreset === i ? 'text-green-500' : 'text-textcolor2 hover:text-green-500'} cursor-pointer mr-2" role="button" tabindex="0" onclick={(e) => {
                            e.stopPropagation()
                            handleDiffMode(i)
                        }} onkeydown={(e) => {
                            if(e.key === 'Enter' && e.currentTarget instanceof HTMLElement){
                                e.currentTarget.click()
                            }
                        }}>
                            <GitCompare size={18}/>
                        </div>
                    {/if}
                    <div class="text-textcolor2 hover:text-green-500 cursor-pointer mr-2" role="button" tabindex="0" onclick={(e) => {
                        e.stopPropagation()
                        copyPreset(i)
                    }} onkeydown={(e) => {
                        if(e.key === 'Enter' && e.currentTarget instanceof HTMLElement){
                            e.currentTarget.click()
                        }
                    }}>
                        <CopyIcon size={18}/>
                    </div>
                    <div class="text-textcolor2 hover:text-green-500 cursor-pointer mr-2" role="button" tabindex="0" onclick={async (e) => {
                        e.stopPropagation()
                        const data = await alertCardExport('preset')
                        console.log(data.type)
                        if(data.type === ''){
                            downloadPreset(i, 'risupreset')
                        }
                        if(data.type === 'realm'){
                            $ShowRealmFrameStore = `preset:${i}`
                        }
                    }} onkeydown={(e) => {
                        if(e.key === 'Enter' && e.currentTarget instanceof HTMLElement){
                            e.currentTarget.click()
                        }
                    }}>

                        <Share2Icon size={18} />
                    </div>
                    <div class="text-textcolor2 hover:text-green-500 cursor-pointer" role="button" tabindex="0" onclick={async (e) => {
                        e.stopPropagation()
                        if(DBState.db.botPresets.length === 1){
                            alertError(language.errors.onlyOneChat)
                            return
                        }
                        const d = await alertConfirm(`${language.removeConfirm}${preset.name}`)
                        if(d){
                            changeToPreset(0)
                            let botPresets = DBState.db.botPresets
                            botPresets.splice(i, 1)
                            DBState.db.botPresets = botPresets
                            changeToPreset(0, false)
                        }
                    }} onkeydown={(e) => {
                        if(e.key === 'Enter' && e.currentTarget instanceof HTMLElement){
                            e.currentTarget.click()
                        }
                    }}>
                        <TrashIcon size={18}/>
                    </div>
                </div>
            </button>
        {/each}

        <div class="w-full transition-all duration-200"
            class:h-0.5={!isDragging || dragOverIndex !== DBState.db.botPresets.length}
            class:h-1={isDragging && dragOverIndex === DBState.db.botPresets.length}
            class:bg-blue-500={isDragging && dragOverIndex === DBState.db.botPresets.length}
            class:shadow-lg={isDragging && dragOverIndex === DBState.db.botPresets.length}
            class:hover:bg-gray-600={!isDragging}
            role="listitem"
            ondragover={(e) => {
                if (!isPresetDrag(e)) {
                    return
                }
                e.preventDefault()
                e.stopPropagation()
                e.dataTransfer.dropEffect = 'move'
                dragOverIndex = DBState.db.botPresets.length
            }}
            ondragleave={(e) => {
                dragOverIndex = -1
            }}
            ondrop={(e) => {
                handlePresetDrop(DBState.db.botPresets.length, e)
                dragOverIndex = -1
            }}>
        </div>
        
        <div class="flex mt-2 items-center">
            <button class="text-textcolor2 hover:text-green-500 cursor-pointer mr-1" onclick={() => {
                let botPresets = DBState.db.botPresets
                let newPreset = safeStructuredClone(prebuiltPresets.OAI2)
                newPreset.name = `New Preset`
                botPresets.push(newPreset)

                DBState.db.botPresets = botPresets
            }}>
                <PlusIcon/>
            </button>
            <button class="text-textcolor2 hover:text-green-500 mr-2 cursor-pointer" onclick={() => {
                importPreset()
            }}>
                <HardDriveUploadIcon size={18}/>
            </button>
            <button class="text-textcolor2 hover:text-green-500 mr-2 cursor-pointer" onclick={() => {
                editMode = !editMode
            }}>
                <PencilIcon size={18}/>
            </button>
            <button
                class="text-textcolor2 hover:text-blue-400 cursor-pointer disabled:opacity-50"
                disabled={checkingPresetUpdates}
                onclick={() => {
                    checkAllPresetUpdates()
                }}
            >
                <RefreshCw size={18} class={checkingPresetUpdates ? 'animate-spin' : ''}/>
            </button>
        </div>
        <span class="text-textcolor2 text-sm">{language.quickPreset}</span>
    </div>
</div>

{#if showDiffModal && firstPresetId !== null && secondPresetId !== null}
  <PromptDiffModal
    firstPresetId={firstPresetId}
    secondPresetId={secondPresetId}
    onClose={closeDiff}
  />
{/if}

<style>
    .break-any{
        word-break: normal;
        overflow-wrap: anywhere;
    }

    /* Drag and drop styles */
    .draggable-preset:hover {
        cursor: grab;
    }

    .draggable-preset:active {
        cursor: grabbing;
    }

    .h-0\.5 {
        min-height: 2px;
        height: 2px;
    }

    .h-1 {
        min-height: 4px;
        height: 4px;
    }
</style>
