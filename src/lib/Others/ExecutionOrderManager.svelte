<script lang="ts">
    // MINIRisu: unified Plugin & Module execution order manager.
    // - Plugins run in DBState.db.plugins array order (load/hook registration order).
    // - Modules run in DBState.db.modules array order (getModuleByIds filters db.modules in order).
    import { ArrowDownIcon, ArrowUpIcon, RefreshCwIcon, XIcon } from "@lucide/svelte";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { moveListItem, moveListItemByDelta } from "src/ts/gui/executionOrder";
    import { loadPlugins } from "src/ts/plugins/plugins.svelte";
    import { moduleUpdate } from "src/ts/process/modules";

    let tab: 'plugins' | 'modules' = $state('plugins')
    let moduleFilter: 'active' | 'all' = $state('active')
    let pluginDirty = $state(false)
    let reloading = $state(false)
    let toast = $state('')

    const say = (msg: string) => {
        toast = msg
        setTimeout(() => { toast = '' }, 1800)
    }

    let currentChatModules = $derived.by(() => {
        const char = DBState.db.characters?.[$selectedCharID]
        const chat = char?.chats?.[char.chatPage ?? 0]
        return new Set<string>(chat?.modules ?? [])
    })

    let globalModuleSet = $derived(new Set<string>(DBState.db.enabledModules ?? []))

    let visibleModules = $derived.by(() => {
        const list = DBState.db.modules ?? []
        return list
            .map((mod, index) => ({
                mod,
                index,
                isGlobal: globalModuleSet.has(mod.id),
                isChat: currentChatModules.has(mod.id),
            }))
            .filter((item) => moduleFilter === 'all' || item.isGlobal || item.isChat)
    })

    function movePlugin(index: number, delta: -1 | 1) {
        if (!Array.isArray(DBState.db.plugins)) return
        DBState.db.plugins = moveListItemByDelta(DBState.db.plugins, index, delta)
        pluginDirty = true
    }

    function movePluginToTop(index: number) {
        if (!Array.isArray(DBState.db.plugins) || index <= 0) return
        DBState.db.plugins = moveListItem(DBState.db.plugins, index, 0)
        pluginDirty = true
    }

    function togglePlugin(index: number) {
        const p = DBState.db.plugins?.[index]
        if (!p) return
        p.enabled = p.enabled === false ? true : false
        pluginDirty = true
    }

    async function applyPluginOrder() {
        if (reloading) return
        reloading = true
        try {
            await loadPlugins()
            pluginDirty = false
            say('플러그인 순서와 설정을 적용했어요')
        } finally {
            reloading = false
        }
    }

    function moveModule(realIndex: number, delta: -1 | 1) {
        if (!Array.isArray(DBState.db.modules)) return
        if (moduleFilter === 'active') {
            const visiblePos = visibleModules.findIndex((v) => v.index === realIndex)
            const neighbor = visibleModules[visiblePos + delta]
            if (!neighbor) return
            DBState.db.modules = moveListItem(DBState.db.modules, realIndex, neighbor.index)
        } else {
            DBState.db.modules = moveListItemByDelta(DBState.db.modules, realIndex, delta)
        }
        moduleUpdate()
        say('모듈 작동 순서를 바꿨어요')
    }

    function moveModuleToTop(realIndex: number) {
        if (!Array.isArray(DBState.db.modules) || realIndex <= 0) return
        DBState.db.modules = moveListItem(DBState.db.modules, realIndex, 0)
        moduleUpdate()
        say('맨 위로 올렸어요')
    }

    function toggleGlobalModule(id: string) {
        DBState.db.enabledModules ??= []
        if (DBState.db.enabledModules.includes(id)) {
            DBState.db.enabledModules = DBState.db.enabledModules.filter((m) => m !== id)
        } else {
            DBState.db.enabledModules = [...DBState.db.enabledModules, id]
        }
        moduleUpdate()
    }
</script>

<div class="fixed inset-0 z-[9990] flex flex-col bg-bgcolor text-textcolor">
    <div class="flex items-center gap-2 px-3 py-2 border-b border-darkborderc">
        <span class="grow font-semibold">플러그인 · 모듈 작동 순서</span>
        <button class="p-2 rounded-md hover:bg-selected" aria-label="닫기" onclick={() => { minirisuPanels.executionOrder = false }}>
            <XIcon size={20} />
        </button>
    </div>

    <div class="flex gap-1 p-1 mx-3 mt-2 rounded-md bg-darkbg">
        <button
            class="flex-1 py-1.5 rounded text-sm"
            class:bg-selected={tab === 'plugins'}
            class:text-textcolor2={tab !== 'plugins'}
            onclick={() => { tab = 'plugins' }}
        >
            플러그인 ({DBState.db.plugins?.length ?? 0})
        </button>
        <button
            class="flex-1 py-1.5 rounded text-sm"
            class:bg-selected={tab === 'modules'}
            class:text-textcolor2={tab !== 'modules'}
            onclick={() => { tab = 'modules' }}
        >
            모듈 ({DBState.db.modules?.length ?? 0})
        </button>
    </div>

    <div class="grow min-h-0 overflow-y-auto px-3 py-2">
        {#if tab === 'plugins'}
            <p class="text-xs text-textcolor2 mb-2 leading-relaxed">
                위에 있을수록 먼저 불러오고 먼저 작동해요. 순서를 바꾼 뒤 아래 <b>순서 적용</b>을 누르면 바로 반영돼요.
            </p>
            {#if !DBState.db.plugins || DBState.db.plugins.length === 0}
                <p class="text-center text-textcolor2 text-sm py-10">설치된 플러그인이 없어요</p>
            {:else}
                <div class="flex flex-col gap-1.5">
                    {#each DBState.db.plugins as plugin, idx (plugin.name + ':' + idx)}
                        {@const enabled = plugin.enabled !== false}
                        <div class="flex items-center gap-2 p-2.5 rounded-lg border border-darkborderc bg-darkbg" class:opacity-55={!enabled}>
                            <span class="w-6 text-center text-xs font-mono text-textcolor2">{idx + 1}</span>
                            <input
                                type="checkbox"
                                checked={enabled}
                                onchange={() => togglePlugin(idx)}
                                aria-label="플러그인 켜기/끄기"
                            />
                            <div class="grow min-w-0">
                                <div class="text-sm font-medium truncate">{plugin.displayName || plugin.name}</div>
                                <div class="text-[11px] text-textcolor2 truncate">
                                    {plugin.name} · v{plugin.version ?? '3.0'}
                                </div>
                            </div>
                            <div class="flex items-center gap-1 shrink-0">
                                <button
                                    type="button"
                                    class="ord-btn"
                                    disabled={idx === 0}
                                    title="맨 위로"
                                    onclick={() => movePluginToTop(idx)}
                                >최상단</button>
                                <button
                                    type="button"
                                    class="ord-btn"
                                    disabled={idx === 0}
                                    aria-label="위로 이동"
                                    onclick={() => movePlugin(idx, -1)}
                                ><ArrowUpIcon size={15} /></button>
                                <button
                                    type="button"
                                    class="ord-btn"
                                    disabled={idx === DBState.db.plugins.length - 1}
                                    aria-label="아래로 이동"
                                    onclick={() => movePlugin(idx, 1)}
                                ><ArrowDownIcon size={15} /></button>
                            </div>
                        </div>
                    {/each}
                </div>
            {/if}
        {:else}
            <div class="flex items-center justify-between gap-2 mb-2">
                <div class="flex gap-1 text-xs">
                    <button
                        class="px-2.5 py-1 rounded-full border border-darkborderc"
                        class:bg-selected={moduleFilter === 'active'}
                        onclick={() => { moduleFilter = 'active' }}
                    >켜진 모듈만</button>
                    <button
                        class="px-2.5 py-1 rounded-full border border-darkborderc"
                        class:bg-selected={moduleFilter === 'all'}
                        onclick={() => { moduleFilter = 'all' }}
                    >전체 모듈</button>
                </div>
            </div>
            <p class="text-xs text-textcolor2 mb-2 leading-relaxed">
                정규식·트리거·로어북·토글은 <b>위에서 아래 순서</b>대로 적용돼요. 바꾸는 즉시 반영돼요.
            </p>
            {#if visibleModules.length === 0}
                <p class="text-center text-textcolor2 text-sm py-10">
                    {moduleFilter === 'active' ? '켜져 있는 모듈이 없어요' : '설치된 모듈이 없어요'}
                </p>
            {:else}
                <div class="flex flex-col gap-1.5">
                    {#each visibleModules as item, pos (item.mod.id)}
                        <div class="flex items-center gap-2 p-2.5 rounded-lg border border-darkborderc bg-darkbg" class:opacity-55={!item.isGlobal && !item.isChat}>
                            <span class="w-6 text-center text-xs font-mono text-textcolor2">{pos + 1}</span>
                            <input
                                type="checkbox"
                                checked={item.isGlobal}
                                onchange={() => toggleGlobalModule(item.mod.id)}
                                title="전역 모듈 켜기/끄기"
                            />
                            <div class="grow min-w-0">
                                <div class="text-sm font-medium truncate">{item.mod.name || '이름 없는 모듈'}</div>
                                <div class="flex gap-1.5 mt-0.5 text-[11px] text-textcolor2">
                                    {#if item.isGlobal}<span class="text-sky-400">전역 켜짐</span>{/if}
                                    {#if item.isChat}<span class="text-emerald-400">현재 채팅 켜짐</span>{/if}
                                    {#if !item.isGlobal && !item.isChat}<span>꺼짐</span>{/if}
                                    {#if item.mod.regex?.length}<span>· 정규식 {item.mod.regex.length}</span>{/if}
                                    {#if item.mod.trigger?.length}<span>· 트리거 {item.mod.trigger.length}</span>{/if}
                                </div>
                            </div>
                            <div class="flex items-center gap-1 shrink-0">
                                <button
                                    type="button"
                                    class="ord-btn"
                                    disabled={pos === 0}
                                    title="맨 위로"
                                    onclick={() => moveModuleToTop(item.index)}
                                >최상단</button>
                                <button
                                    type="button"
                                    class="ord-btn"
                                    disabled={pos === 0}
                                    aria-label="위로 이동"
                                    onclick={() => moveModule(item.index, -1)}
                                ><ArrowUpIcon size={15} /></button>
                                <button
                                    type="button"
                                    class="ord-btn"
                                    disabled={pos === visibleModules.length - 1}
                                    aria-label="아래로 이동"
                                    onclick={() => moveModule(item.index, 1)}
                                ><ArrowDownIcon size={15} /></button>
                            </div>
                        </div>
                    {/each}
                </div>
            {/if}
        {/if}
    </div>

    {#if tab === 'plugins'}
        <div class="flex gap-2 px-3 py-2 border-t border-darkborderc">
            <button
                type="button"
                class="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-md text-sm font-medium"
                class:bg-selected={pluginDirty}
                class:border={!pluginDirty}
                class:border-darkborderc={!pluginDirty}
                disabled={reloading}
                onclick={applyPluginOrder}
            >
                <RefreshCwIcon size={16} />
                {reloading ? '플러그인 다시 불러오는 중…' : pluginDirty ? '바꾼 순서 적용 (플러그인 재로드)' : '플러그인 다시 불러오기'}
            </button>
        </div>
    {/if}

    {#if toast}
        <div class="absolute left-1/2 bottom-20 -translate-x-1/2 px-4 py-2 rounded-md bg-bgcolor border border-borderc text-sm shadow-lg pointer-events-none">{toast}</div>
    {/if}
</div>

<style>
    .ord-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 5px 7px;
        border-radius: 7px;
        font-size: 11px;
        border: 1px solid var(--risu-theme-darkborderc);
        background: var(--risu-theme-bgcolor);
        color: var(--risu-theme-textcolor);
    }
    .ord-btn:disabled {
        opacity: 0.35;
    }
</style>
