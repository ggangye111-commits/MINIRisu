<script lang="ts">
    import { language } from "src/lang";
    
    import { DBState } from 'src/ts/stores.svelte';
    import Button from "src/lib/UI/GUI/Button.svelte";
    import ModuleMenu from "src/lib/Setting/Pages/Module/ModuleMenu.svelte";
    import { exportModule, exportModuleLegacy, importModule, refreshModules, type RisuModule } from "src/ts/process/modules";
    import { SquarePen, TrashIcon, Globe, Share2Icon, PlusIcon, HardDriveUpload, Waypoints, UserIcon, RefreshCw, Link2 } from "@lucide/svelte";
    import { v4 } from "uuid";
    import { tooltip } from "src/ts/gui/tooltip";
    import { alertConfirm, alertError, alertInput, alertNormal, alertSelect } from "src/ts/alert";
    import TextInput from "src/lib/UI/GUI/TextInput.svelte";
    import { onDestroy, onMount } from "svelte";
    import { importMCPModule } from "src/ts/process/mcp/mcp";
    import { convertModuleToCharacter } from "src/ts/interchangeability";
    import { checkCharOrder } from "src/ts/globalApi.svelte";
    import {
        checkModuleUpdateAvailable,
        getModuleSourceSpec,
        setModuleSourceUrl,
        updateModuleFromSource,
        type ContentUpdateCheckResult,
    } from "src/ts/contentUpdater";
    let tempModule:RisuModule = $state({
        name: '',
        description: '',
        id: v4(),
    })
    let mode = $state(0)
    let editModuleIndex = $state(-1)
    let moduleSearch = $state('')
    let charConversionMode = $state(false)
    let moduleUpdates = $state<Record<string, ContentUpdateCheckResult>>({})
    let updatingModuleId = $state<string | null>(null)
    let checkingModuleUpdates = $state(false)

    async function checkAllModuleUpdates() {
        if (checkingModuleUpdates) return
        checkingModuleUpdates = true
        try {
            const next: Record<string, ContentUpdateCheckResult> = { ...moduleUpdates }
            await Promise.all(
                DBState.db.modules.map(async (m) => {
                    if (!m || m.mcp) return
                    try {
                        const info = await checkModuleUpdateAvailable(m)
                        if (info) next[m.id] = info
                        else delete next[m.id]
                    } catch {
                        // Ignore individual network check errors silently
                    }
                })
            )
            moduleUpdates = next
        } finally {
            checkingModuleUpdates = false
        }
    }

    async function handleModuleUpdate(rmodule: RisuModule) {
        if (updatingModuleId) return
        updatingModuleId = rmodule.id
        try {
            const res = await updateModuleFromSource(rmodule.id)
            const cur = moduleUpdates[rmodule.id]
            if (cur) {
                moduleUpdates = {
                    ...moduleUpdates,
                    [rmodule.id]: { ...cur, hasUpdate: false, localVersion: res.version },
                }
            }
            alertNormal(`${res.moduleName} (${res.version}) 업데이트 완료`)
        } catch (err: any) {
            alertError(`모듈 업데이트 실패: ${err?.message ?? String(err)}`)
        } finally {
            updatingModuleId = null
        }
    }

    async function handleModuleSourceConfig(rmodule: RisuModule) {
        const cur = getModuleSourceSpec(rmodule)?.url ?? ''
        const nextUrl = await alertInput(
            `${rmodule.name}의 GitHub 폴더/파일 또는 HTTPS 주소를 입력하세요. (비우면 자동 업데이트 해제)`,
            undefined,
            cur,
        )
        if (nextUrl === null || nextUrl === undefined) return
        setModuleSourceUrl(rmodule.id, nextUrl)
        if (!nextUrl.trim()) {
            const copy = { ...moduleUpdates }
            delete copy[rmodule.id]
            moduleUpdates = copy
            return
        }
        try {
            const info = await checkModuleUpdateAvailable(rmodule)
            if (info) {
                moduleUpdates = { ...moduleUpdates, [rmodule.id]: info }
            }
        } catch (err: any) {
            alertError(`주소 확인 실패: ${err?.message ?? String(err)}`)
        }
    }

    onMount(() => {
        checkAllModuleUpdates()
    })

    function sortModules(modules:RisuModule[], search:string){
        return modules.filter((v) => {
            if(search === '') return true
            return v.name.toLowerCase().includes(search.toLowerCase())
        
        }).sort((a, b) => {
            let score = a.name.toLowerCase().localeCompare(b.name.toLowerCase())
            return score
        })
    }

    onDestroy(() => {
        refreshModules()
    })
</script>
{#if mode === 0}
    <h2 class="mb-2 text-2xl font-bold mt-2">{language.modules}</h2>

    <TextInput className="mt-4" placeholder={language.search} bind:value={moduleSearch} />

    <div class="contain w-full max-w-full mt-4 flex flex-col border-selected border-1 rounded-md flex-1 overflow-y-auto">
        {#if DBState.db.modules.length === 0}
            <div class="text-textcolor2 p-3">{language.noModules}</div>
        {:else}
            {#each sortModules(DBState.db.modules, moduleSearch) as rmodule, i}
                {#if i !== 0}
                    <div class="border-t-1 border-selected"></div>
                {/if}

                <div class="pl-3 pt-3 text-left flex items-center">
                    {#if rmodule.mcp}
                        <Waypoints size={18} class="mr-2" />
                    {/if}
                    <span class="text-lg">{rmodule.name}</span>
                    <div class="grow flex justify-end">
                        {#if charConversionMode}
                            <button class="cursor-pointer text-violet-500 mr-2" onclick={async (e) => {
                                e.stopPropagation()
                                const module = DBState.db.modules.find((v) => v.id === rmodule.id)
                                const char = convertModuleToCharacter(module)
                                DBState.db.characters.push(char)
                                alertNormal(language.successfullyConverted)
                                checkCharOrder()
                            }}>
                                <UserIcon size={18}/>
                                
                            </button>
                        {:else}
                            <button class={(DBState.db.enabledModules.includes(rmodule.id)) ?
                                    "mr-2 cursor-pointer text-blue-500" :
                                    rmodule.namespace && 
                                    DBState.db.moduleIntergration?.split(',').map((s) => s.trim()).includes(rmodule.namespace) ?
                                    "text-amber-500 hover:text-green-500 mr-2 cursor-pointer" :
                                    "text-textcolor2 hover:text-green-500 mr-2 cursor-pointer"
                                } use:tooltip={language.enableGlobal} onclick={async (e) => {
                                e.stopPropagation()
                                if(DBState.db.enabledModules.includes(rmodule.id)){
                                    DBState.db.enabledModules.splice(DBState.db.enabledModules.indexOf(rmodule.id), 1)
                                }
                                else{
                                    DBState.db.enabledModules.push(rmodule.id)
                                }
                                DBState.db.enabledModules = DBState.db.enabledModules
                                charConversionMode = false
                            }}>
                                <Globe size={18}/>
                            </button>
                            {#if !rmodule.mcp}
                                {@const upd = moduleUpdates[rmodule.id]}
                                {#if upd?.hasUpdate}
                                    <button
                                        class="mr-2 px-2 py-0.5 text-xs rounded bg-blue-600 hover:bg-blue-500 text-white cursor-pointer flex items-center gap-1 disabled:opacity-50"
                                        disabled={updatingModuleId === rmodule.id}
                                        use:tooltip={`GitHub 최신 버전(${upd.remoteVersion || upd.remoteFileName})으로 제자리 업데이트`}
                                        onclick={async (e) => {
                                            e.stopPropagation()
                                            await handleModuleUpdate(rmodule)
                                        }}
                                    >
                                        <RefreshCw size={12} class={updatingModuleId === rmodule.id ? 'animate-spin' : ''} />
                                        <span>{updatingModuleId === rmodule.id ? '업데이트 중…' : `업데이트${upd.remoteVersion ? ' ' + upd.remoteVersion : ''}`}</span>
                                    </button>
                                {:else if upd}
                                    <button
                                        class="mr-2 px-1.5 py-0.5 text-xs rounded border border-selected text-textcolor2 hover:text-green-400 cursor-pointer disabled:opacity-50"
                                        disabled={updatingModuleId === rmodule.id}
                                        use:tooltip={`최신 버전(${upd.remoteVersion || upd.remoteFileName}) — 누르면 다시 받기`}
                                        onclick={async (e) => {
                                            e.stopPropagation()
                                            await handleModuleUpdate(rmodule)
                                        }}
                                    >
                                        {updatingModuleId === rmodule.id ? '…' : '최신'}
                                    </button>
                                {/if}
                                <button
                                    class="text-textcolor2 hover:text-blue-400 mr-2 cursor-pointer"
                                    use:tooltip={'GitHub 자동 업데이트 주소 연결/변경'}
                                    onclick={async (e) => {
                                        e.stopPropagation()
                                        await handleModuleSourceConfig(rmodule)
                                    }}
                                >
                                    <Link2 size={17}/>
                                </button>
                                <button class="text-textcolor2 hover:text-green-500 mr-2 cursor-pointer" use:tooltip={language.download} onclick={async (e) => {
                                    e.stopPropagation()
                                    const sel = parseInt(await alertSelect([`CharX (${language.recommended})`, `RisuM (Legacy)`]))
                                    if(sel === 0){
                                        exportModule(rmodule)
                                    }
                                    else{
                                        exportModuleLegacy(rmodule)
                                    }
                                }}>
                                    <Share2Icon size={18}/>
                                </button>
                                <button class="text-textcolor2 hover:text-green-500 mr-2 cursor-pointer" use:tooltip={language.edit} onclick={async (e) => {
                                    e.stopPropagation()
                                    const index = DBState.db.modules.findIndex((v) => v.id === rmodule.id)
                                    tempModule = rmodule
                                    editModuleIndex = index
                                    mode = 2
                                }}>
                                    <SquarePen size={18}/>
                                </button>
                            {:else}
                                <button class="text-textcolor2 mr-2 cursor-not-allowed">
                                    <Share2Icon size={18}/>
                                </button>
                                <button class="text-textcolor2 mr-2 cursor-not-allowed">
                                    <SquarePen size={18}/>
                                </button>
                            {/if}
                            <button class="text-textcolor2 hover:text-green-500 mr-2 cursor-pointer" use:tooltip={language.remove} onclick={async (e) => {
                                e.stopPropagation()
                                const d = await alertConfirm(`${language.removeConfirm}` + rmodule.name)
                                if(d){
                                    if(DBState.db.enabledModules.includes(rmodule.id)){
                                        DBState.db.enabledModules.splice(DBState.db.enabledModules.indexOf(rmodule.id), 1)
                                        DBState.db.enabledModules = DBState.db.enabledModules
                                    }
                                    const index = DBState.db.modules.findIndex((v) => v.id === rmodule.id)
                                    DBState.db.modules.splice(index, 1)
                                    DBState.db.modules = DBState.db.modules
                                }
                            }}>
                                <TrashIcon size={18}/>
                            </button>
                        {/if}

                    </div>
                </div>
                <div class="mt-1 mb-3 pl-3">
                    <span class="text-sm text-textcolor2">{rmodule.description || 'No description provided'}</span>
                </div>
            {/each}
        {/if}
    </div>

    <div class="flex mr-2 mt-4">
        <button class="text-textcolor2 hover:text-blue-500 mr-2 cursor-pointer" onclick={async () => {
            tempModule = {
                name: '',
                description: '',
                id: v4(),
            }
            DBState.db.modules.push(tempModule)
            mode = 1
        }}>
            <PlusIcon />
        </button>
        <button class="text-textcolor2 hover:text-blue-500 mr-2 cursor-pointer" onclick={async () => {
            charConversionMode = !charConversionMode
        }}>
            <UserIcon />
        </button>
        <button class="text-textcolor2 hover:text-blue-500 mr-2 cursor-pointer" onclick={async () => {
            importMCPModule()
        }}>
            <Waypoints />
        </button>
        <button class="text-textcolor2 hover:text-blue-500 mr-2 cursor-pointer" onclick={async () => {
            importModule()
        }}>
            <HardDriveUpload  />
        </button>
        <button
            class="text-textcolor2 hover:text-blue-500 mr-2 cursor-pointer disabled:opacity-50"
            disabled={checkingModuleUpdates}
            use:tooltip={'연결된 모듈 GitHub 업데이트 확인'}
            onclick={async () => {
                await checkAllModuleUpdates()
            }}
        >
            <RefreshCw class={checkingModuleUpdates ? 'animate-spin' : ''} />
        </button>
    </div>
{:else if mode === 1}
    <h2 class="mb-2 text-2xl font-bold mt-2">{language.createModule}</h2>
    <ModuleMenu bind:currentModule={tempModule}/>
    <Button className="mt-6" onclick={() => {
        mode = 0
    }}>{language.close}</Button>
{:else if mode === 2}
    <h2 class="mb-2 text-2xl font-bold mt-2">{language.editModule}</h2>
    <ModuleMenu bind:currentModule={tempModule}/>
    {#if tempModule.name !== ''}
        <Button className="mt-6" onclick={() => {
            DBState.db.modules[editModuleIndex] = tempModule
            mode = 0
        }}>{language.editModule}</Button>
    {/if}
{/if}