<script lang="ts">
    import { getModuleToggles } from "src/ts/process/modules";
    import { withViewedChat } from "src/ts/process/chatTarget";
    import { DBState, MobileGUI, selectedCharID } from "src/ts/stores.svelte";
    import { parseToggleSyntax, type sidebarToggle, type sidebarToggleGroup } from "src/ts/util";
    import { language } from "src/lang";
    import type { PromptItem } from "src/ts/process/prompt";
    import { type character, type groupChat } from "src/ts/storage/database.svelte";
    import CheckInput from "../UI/GUI/CheckInput.svelte";
    import TextAreaInput from '../UI/GUI/TextAreaInput.svelte';
    import TextInput from "../UI/GUI/TextInput.svelte";
    import CustomSideBar from "./CustomSidebar.svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import { Maximize2Icon, MoreHorizontalIcon, SearchIcon, XIcon } from "@lucide/svelte";
    import {
        getGlobalChatVar,
        getTogglePinState,
        pinAllCurrentToggles,
        pinToggleCurrentValue,
        setGlobalChatVar,
        unpinAllToggles,
        unpinToggle,
    } from "src/ts/parser/chatVar.svelte";

    interface Props {
        chara?: character | groupChat
        noContainer?: boolean
    }

    let { chara = $bindable(), noContainer }: Props = $props();

    const GROUP_ACCENTS = ['#f4a8b8', '#6ee7b7', '#93c5fd', '#fcd34d', '#c4b5fd', '#fda4af'];

    const jailbreakToggleToken = '{{jbtoggled}}'
    const usesJailbreakToggle = (value?: string) =>
        typeof value === 'string' && value.includes(jailbreakToggleToken)
    const templateUsesJailbreakToggle = (template: PromptItem[]) =>
        template.some(item => {
            if (item.type === 'jailbreak') return true
            if ('text' in item && usesJailbreakToggle(item.text)) return true
            if ('innerFormat' in item && usesJailbreakToggle(item.innerFormat)) return true
            if ('defaultText' in item && usesJailbreakToggle(item.defaultText)) return true
            return false
        })

    let hasJailbreakPrompt = $derived.by(() => {
        const template = DBState.db.promptTemplate
        if (!template) {
            return (DBState.db.jailbreak ?? '').trim().length > 0
        }
        return templateUsesJailbreakToggle(template)
    })

    let charToggle = $state((DBState.db?.characters?.[$selectedCharID] as character)?.customModuleToggle)
    $effect(() => {
        const charToggleTemp = (DBState.db?.characters?.[$selectedCharID] as character)?.customModuleToggle
        if (charToggleTemp !== charToggle) {
            charToggle = charToggleTemp
        }
    })

    // Embedded in SideChatList (`!noContainer`) starts collapsed so the chat room list above gets full height!
    let panelOpen = $state(Boolean(noContainer))
    let fullSheetOpen = $state(false)
    let moreMenuOpen = $state(false)
    let filterMode = $state<'all' | 'pinned'>('all')
    let searchOpen = $state(false)
    let searchQuery = $state('')
    let pinScope = $state<'bot' | 'chat'>('bot')
    let groupOpenOverrides = $state<Record<string, boolean>>({})
    let pinRev = $state(0)

    let groupedToggles = $derived.by(() => {
        const ungrouped = parseToggleSyntax(
            DBState.db.customPromptTemplateToggle + '\n' +
            withViewedChat(() => getModuleToggles()) + '\n' +
            charToggle
        )

        let groupOpen = false
        return ungrouped.reduce<sidebarToggle[]>((acc, toggle) => {
            if (toggle.type === 'group') {
                groupOpen = true
                acc.push({ ...toggle, children: [] } as sidebarToggleGroup)
            } else if (toggle.type === 'groupEnd') {
                groupOpen = false
            } else if (groupOpen) {
                (acc.at(-1) as sidebarToggleGroup).children.push(toggle)
            } else {
                acc.push(toggle)
            }
            return acc
        }, [])
    })

    function collectInteractiveKeys(items: sidebarToggle[]): string[] {
        const keys: string[] = []
        for (const item of items) {
            if (item.type === 'group') {
                keys.push(...collectInteractiveKeys((item as sidebarToggleGroup).children))
            } else if (item.type !== 'caption' && item.type !== 'divider' && item.key) {
                keys.push(`toggle_${item.key}`)
            }
        }
        return keys
    }

    let allToggleKeys = $derived.by(() => collectInteractiveKeys(groupedToggles))
    // When there are many toggles (> 12), default groups to collapsed so the list stays tidy
    let defaultGroupOpen = $derived(allToggleKeys.length <= 12)

    function isGroupExpanded(gKey: string): boolean {
        if (searchQuery.trim() || filterMode === 'pinned') return true
        if (gKey in groupOpenOverrides) return groupOpenOverrides[gKey]
        return defaultGroupOpen
    }

    function toggleGroupExpanded(gKey: string) {
        const cur = isGroupExpanded(gKey)
        groupOpenOverrides = { ...groupOpenOverrides, [gKey]: !cur }
    }

    const getViewedTogglePinState = (key: string) => withViewedChat(() => getTogglePinState(key))
    const setViewedGlobalChatVar = (key: string, val: string) => withViewedChat(() => setGlobalChatVar(key, val))

    let pinnedCount = $derived.by(() => {
        void pinRev
        const c = DBState.db?.characters?.[$selectedCharID]
        void c?.chatPage
        let count = 0
        for (const k of allToggleKeys) {
            if (getViewedTogglePinState(k) !== 'none') count++
        }
        return count
    })

    const getGlobalChatVarNH = (key: string) => {
        void pinRev
        const value = withViewedChat(() => getGlobalChatVar(key))
        if (value === 'null') return ''
        return value
    }

    function togglePin(key: string) {
        withViewedChat(() => {
            const cur = getTogglePinState(key)
            if (cur === 'none') {
                pinToggleCurrentValue(key, pinScope)
            } else {
                unpinToggle(key)
            }
        })
        pinRev++
    }

    function handlePinAll() {
        withViewedChat(() => pinAllCurrentToggles(allToggleKeys, pinScope))
        pinRev++
        moreMenuOpen = false
    }

    function handleUnpinAll() {
        withViewedChat(() => unpinAllToggles())
        pinRev++
        moreMenuOpen = false
    }

    function matchesFilter(toggle: sidebarToggle): boolean {
        void pinRev
        if (toggle.type === 'caption' || toggle.type === 'divider') {
            return filterMode === 'all' && !searchQuery.trim()
        }
        if (toggle.type === 'group') {
            return (toggle as sidebarToggleGroup).children.some(matchesFilter)
        }
        if (filterMode === 'pinned' && getViewedTogglePinState(`toggle_${toggle.key}`) === 'none') {
            return false
        }
        const q = searchQuery.trim().toLowerCase()
        if (q) {
            const label = (toggle.value ?? '').toLowerCase()
            const key = (toggle.key ?? '').toLowerCase()
            if (!label.includes(q) && !key.includes(q)) return false
        }
        return true
    }

    function countGroupPinned(children: sidebarToggle[]): number {
        void pinRev
        let n = 0
        for (const ch of children) {
            if (ch.type !== 'caption' && ch.type !== 'divider' && ch.type !== 'group') {
                if (getViewedTogglePinState(`toggle_${ch.key}`) !== 'none') n++
            }
        }
        return n
    }

    let hasGroups = $derived(groupedToggles.some((t) => t.type === 'group' && (t as sidebarToggleGroup).children.length > 0))
    let anyGroupOpen = $derived.by(() => {
        const groups = groupedToggles.filter((t) => t.type === 'group')
        return groups.some((g, i) => isGroupExpanded(`${g.value}:${i}`))
    })

    function setAllGroupsOpen(open: boolean) {
        const next: Record<string, boolean> = {}
        groupedToggles.forEach((g, i) => {
            if (g.type === 'group') {
                next[`${g.value}:${i}`] = open
            }
        })
        groupOpenOverrides = next
        moreMenuOpen = false
    }
</script>

{#snippet pinButton(toggle: sidebarToggle)}
    {#if chara && toggle.key}
        {@const fullKey = `toggle_${toggle.key}`}
        {@const pin = (void pinRev, getViewedTogglePinState(fullKey))}
        <button
            type="button"
            class="tg-pin-btn"
            class:pin-bot={pin === 'bot'}
            class:pin-chat={pin === 'chat'}
            title={pin === 'none' ? `현재 값 그대로 ${pinScope === 'bot' ? '이 봇 전체' : '현재 채팅'}에 고정` : `${pin === 'bot' ? '봇 고정' : '채팅 고정'} 해제`}
            onclick={(e) => {
                e.stopPropagation()
                togglePin(fullKey)
            }}
        >
            {#if pin === 'bot'}
                📌봇
            {:else if pin === 'chat'}
                📌챗
            {:else}
                📌
            {/if}
        </button>
    {/if}
{/snippet}

{#snippet renderToggleItems(items: sidebarToggle[], parentGroupTitle = '')}
    {#each items as toggle, index}
        {#if toggle.type === 'group' && toggle.children.length > 0}
            {@const visibleChildren = toggle.children.filter(matchesFilter)}
            {#if visibleChildren.length > 0}
                {@const gKey = `${toggle.value}:${index}`}
                {@const isOpen = isGroupExpanded(gKey)}
                {@const accent = GROUP_ACCENTS[index % GROUP_ACCENTS.length]}
                {@const gPinned = countGroupPinned(toggle.children)}
                <div class="tg-group">
                    <button
                        type="button"
                        class="tg-group-head"
                        style="border-left: 2.5px solid {accent}; background: linear-gradient(90deg, {accent}14 0%, transparent 80%);"
                        onclick={() => toggleGroupExpanded(gKey)}
                    >
                        <span class="tg-group-title truncate" style="color: {accent}">
                            {isOpen ? '▾' : '▸'} {toggle.value}
                        </span>
                        <span class="tg-group-meta">
                            {#if gPinned > 0}
                                <span class="text-[#9bb8ff] font-semibold">📌{gPinned}</span> ·
                            {/if}
                            {visibleChildren.length}
                        </span>
                    </button>
                    {#if isOpen}
                        <div class="tg-group-body">
                            {@render renderToggleItems(visibleChildren, (toggle.value ?? '').trim())}
                        </div>
                    {/if}
                </div>
            {/if}
        {:else if matchesFilter(toggle)}
            {#if toggle.type === 'caption'}
                {#if (toggle.value ?? '').trim() && (toggle.value ?? '').trim() !== parentGroupTitle}
                    <div class="tg-caption">{toggle.value}</div>
                {/if}
            {:else if toggle.type === 'select'}
                {@const fullKey = `toggle_${toggle.key}`}
                {@const pin = (void pinRev, getViewedTogglePinState(fullKey))}
                <div class="tg-row" class:pinned={pin !== 'none'} class:pin-chat-row={pin === 'chat'}>
                    <span class="tg-label">{toggle.value}</span>
                    <div class="tg-right">
                        <select
                            class="tg-select"
                            value={getGlobalChatVarNH(fullKey)}
                            onchange={(e) => {
                                setViewedGlobalChatVar(fullKey, e.currentTarget.value)
                                pinRev++
                            }}
                        >
                            {#each toggle.options as option, i}
                                <option value={i.toString()}>{option}</option>
                            {/each}
                        </select>
                        {@render pinButton(toggle)}
                    </div>
                </div>
            {:else if toggle.type === 'text'}
                {@const fullKey = `toggle_${toggle.key}`}
                {@const pin = (void pinRev, getViewedTogglePinState(fullKey))}
                <div class="tg-row" class:pinned={pin !== 'none'} class:pin-chat-row={pin === 'chat'}>
                    <span class="tg-label">{toggle.value}</span>
                    <div class="tg-right">
                        <TextInput className="w-24" value={getGlobalChatVarNH(fullKey)} onchange={(e) => {
                            setViewedGlobalChatVar(fullKey, e.currentTarget.value)
                            pinRev++
                        }} />
                        {@render pinButton(toggle)}
                    </div>
                </div>
            {:else if toggle.type === 'textarea'}
                {@const fullKey = `toggle_${toggle.key}`}
                {@const pin = (void pinRev, getViewedTogglePinState(fullKey))}
                <div class="tg-row tg-row-col" class:pinned={pin !== 'none'} class:pin-chat-row={pin === 'chat'}>
                    <div class="tg-row-head">
                        <span class="tg-label">{toggle.value}</span>
                        {@render pinButton(toggle)}
                    </div>
                    <TextAreaInput className="w-full" height='20' value={getGlobalChatVarNH(fullKey)} onchange={(e) => {
                        if (e.currentTarget instanceof HTMLDivElement) {
                            setViewedGlobalChatVar(fullKey, e.currentTarget.innerText)
                        } else {
                            setViewedGlobalChatVar(fullKey, e.currentTarget.value)
                        }
                        pinRev++
                    }} />
                </div>
            {:else if toggle.type === 'divider'}
                {#if index === 0 || items[index - 1]?.type !== 'divider' || items[index - 1]?.value !== toggle.value}
                    <div class="tg-divider">
                        {#if toggle.value}
                            <span>{toggle.value}</span>
                        {/if}
                        <hr />
                    </div>
                {/if}
            {:else}
                {@const fullKey = `toggle_${toggle.key}`}
                {@const pin = (void pinRev, getViewedTogglePinState(fullKey))}
                {@const isOn = getGlobalChatVarNH(fullKey) === '1'}
                <div class="tg-row" class:pinned={pin !== 'none'} class:pin-chat-row={pin === 'chat'}>
                    <button
                        type="button"
                        class="tg-switch-hit"
                        onclick={() => {
                            setViewedGlobalChatVar(fullKey, isOn ? '0' : '1')
                            pinRev++
                        }}
                    >
                        <span class="tg-label">{toggle.value}</span>
                        <span class="tg-light-switch" class:on={isOn} aria-hidden="true"></span>
                    </button>
                    {@render pinButton(toggle)}
                </div>
            {/if}
        {/if}
    {/each}
{/snippet}

{#snippet toggleControlsAndList(inSheet: boolean)}
    <div class="tg-bar">
        <div class="tg-bar-left">
            {#if !noContainer && !inSheet}
                <button
                    type="button"
                    class="tg-collapse-caret"
                    title="토글 접기"
                    onclick={() => { panelOpen = false; moreMenuOpen = false }}
                >
                    ▾
                </button>
            {/if}
            <button type="button" class="tg-tab" class:active={filterMode === 'all'} onclick={() => { filterMode = 'all' }}>
                토글 {allToggleKeys.length}
            </button>
            {#if chara}
                <button type="button" class="tg-tab" class:active={filterMode === 'pinned'} onclick={() => { filterMode = filterMode === 'pinned' ? 'all' : 'pinned' }}>
                    📌 {pinnedCount}
                </button>
            {/if}
        </div>
        <div class="tg-bar-right">
            <button
                type="button"
                class="tg-icon-btn"
                class:active={searchOpen}
                title="토글 검색"
                onclick={() => { searchOpen = !searchOpen; if (!searchOpen) searchQuery = '' }}
            >
                <SearchIcon size={13} />
            </button>
            <button
                type="button"
                class="tg-icon-btn"
                class:active={moreMenuOpen}
                title="일괄 고정 · 그룹 접기 옵션"
                onclick={() => { moreMenuOpen = !moreMenuOpen }}
            >
                <MoreHorizontalIcon size={14} />
            </button>
            {#if !inSheet && !noContainer}
                <button
                    type="button"
                    class="tg-icon-btn"
                    title="넓은 창으로 열기"
                    onclick={() => { fullSheetOpen = true; moreMenuOpen = false }}
                >
                    <Maximize2Icon size={13} />
                </button>
            {:else if inSheet}
                <button
                    type="button"
                    class="tg-icon-btn"
                    title="닫기"
                    onclick={() => { fullSheetOpen = false }}
                >
                    <XIcon size={15} />
                </button>
            {/if}
        </div>
    </div>

    {#if moreMenuOpen}
        <div class="tg-more-drawer">
            {#if chara}
                <button
                    type="button"
                    class="tg-more-item"
                    onclick={() => { pinScope = pinScope === 'bot' ? 'chat' : 'bot' }}
                >
                    <span>고정 범위</span>
                    <b class={pinScope === 'bot' ? 'text-[#9bb8ff]' : 'text-[#6ee7b7]'}>
                        {pinScope === 'bot' ? '이 봇 전체' : '현재 채팅만'}
                    </b>
                </button>
                <button type="button" class="tg-more-item text-[#9bb8ff] font-semibold" onclick={handlePinAll}>
                    <span>현재 값 전체 고정</span>
                    <span>{allToggleKeys.length}개</span>
                </button>
                {#if pinnedCount > 0}
                    <button type="button" class="tg-more-item text-rose-300" onclick={handleUnpinAll}>
                        <span>고정 모두 해제</span>
                        <span>{pinnedCount}개</span>
                    </button>
                {/if}
            {/if}
            {#if hasGroups}
                <button type="button" class="tg-more-item" onclick={() => setAllGroupsOpen(!anyGroupOpen)}>
                    <span>그룹 폴더</span>
                    <span>{anyGroupOpen ? '모두 접기' : '모두 펼치기'}</span>
                </button>
            {/if}
        </div>
    {/if}

    {#if searchOpen}
        <div class="tg-search-row">
            <input
                type="text"
                class="tg-search-input"
                placeholder="토글 이름 검색..."
                bind:value={searchQuery}
            />
            {#if searchQuery}
                <button type="button" class="tg-clear-btn" onclick={() => { searchQuery = '' }}>✕</button>
            {/if}
        </div>
    {/if}

    <div class="tg-list" class:tg-list-sidebar={!noContainer && !inSheet}>
        {#if filterMode === 'pinned' && pinnedCount === 0}
            <div class="tg-empty">고정된 토글이 없어요. 각 토글 오른쪽의 📌 아이콘을 누르면 값 변경 없이 바로 고정됩니다.</div>
        {:else}
            {@render renderToggleItems(groupedToggles)}
        {/if}
    </div>
{/snippet}

<div class="tg-root" class:tg-mobile={$MobileGUI}>
    <CustomSideBar />

    {#if hasJailbreakPrompt}
        <div class="tg-system-row">
            <CheckInput bind:check={DBState.db.jailbreakToggle} name={language.jailbreakToggle} />
        </div>
    {/if}

    {#if chara && (DBState.db.supaModelType !== 'none' || DBState.db.hanuraiEnable || DBState.db.hypaV3)}
        <div class="tg-system-row">
            <CheckInput
                bind:check={chara.supaMemory}
                name={DBState.db.hypaV3 ? language.ToggleHypaMemory : DBState.db.hanuraiEnable ? language.hanuraiMemory : DBState.db.hypaMemory ? language.ToggleHypaMemory : language.ToggleSuperMemory}
            />
        </div>
    {/if}

    {#if groupedToggles.length > 0}
        {#if !noContainer && !panelOpen}
            <!-- Compact 1-line summary bar so chat rooms above stay fully visible -->
            <div class="tg-collapsed-bar">
                <button
                    type="button"
                    class="tg-collapsed-trigger"
                    onclick={() => { panelOpen = true }}
                >
                    <span class="text-textcolor2 text-[11px]">▸</span>
                    <span class="font-bold text-xs">프롬프트 토글</span>
                    <span class="text-[11px] text-textcolor2">{allToggleKeys.length}</span>
                    {#if pinnedCount > 0}
                        <span class="tg-pinned-pill">📌 {pinnedCount}</span>
                    {/if}
                </button>
                <button
                    type="button"
                    class="tg-icon-btn"
                    title="넓은 창으로 토글 열기"
                    onclick={() => { fullSheetOpen = true }}
                >
                    <Maximize2Icon size={13} />
                </button>
            </div>
        {:else}
            {@render toggleControlsAndList(false)}
        {/if}
    {/if}
</div>

{#if fullSheetOpen}
    <BackLayer onback={() => { fullSheetOpen = false }} />
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="tg-sheet-backdrop" onclick={() => { fullSheetOpen = false }}>
        <div class="tg-sheet" onclick={(e) => e.stopPropagation()}>
            {@render toggleControlsAndList(true)}
        </div>
    </div>
{/if}

<style>
    .tg-root {
        width: 100%;
        display: flex;
        flex-direction: column;
        gap: 2px;
        color: var(--risu-theme-textcolor, #e8ebf2);
    }
    .tg-system-row {
        padding: 2px 2px;
    }
    .tg-collapsed-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 7px 6px;
        margin-top: 4px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        white-space: nowrap;
    }
    .tg-collapsed-trigger {
        flex: 1;
        min-width: 0;
        display: flex;
        align-items: center;
        gap: 6px;
        text-align: left;
    }
    .tg-pinned-pill {
        font-size: 10.5px;
        font-weight: 700;
        color: #9bb8ff;
        padding: 1px 5px;
        background: rgba(155, 184, 255, 0.12);
    }
    .tg-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 4px;
        padding: 6px 4px;
        margin-top: 4px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        font-size: 12px;
        white-space: nowrap;
    }
    .tg-bar-left, .tg-bar-right {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
    }
    .tg-collapse-caret {
        font-size: 11px;
        color: var(--risu-theme-textcolor2, #9aa2b2);
        padding: 2px 3px;
    }
    .tg-tab {
        color: var(--risu-theme-textcolor2, #8d96a8);
        font-weight: 600;
        font-size: 11.5px;
        padding: 2px 2px;
        border-bottom: 2px solid transparent;
        white-space: nowrap;
    }
    .tg-tab.active {
        color: var(--risu-theme-textcolor, #ffffff);
        font-weight: 700;
        border-bottom-color: #9bb8ff;
    }
    .tg-icon-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        color: var(--risu-theme-textcolor2, #9aa2b2);
    }
    .tg-icon-btn:hover, .tg-icon-btn.active {
        color: #9bb8ff;
    }
    .tg-more-drawer {
        display: flex;
        flex-direction: column;
        background: rgba(255, 255, 255, 0.03);
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        padding: 3px 6px;
        font-size: 11.5px;
    }
    .tg-more-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 6px 2px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.05);
        text-align: left;
    }
    .tg-more-item:last-child {
        border-bottom: 0;
    }
    .tg-search-row {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 5px 6px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
    }
    .tg-search-input {
        flex: 1;
        min-width: 0;
        background: transparent;
        border: 0;
        outline: none;
        font-size: 12px;
        color: var(--risu-theme-textcolor, #ffffff);
    }
    .tg-clear-btn {
        font-size: 11px;
        color: var(--risu-theme-textcolor2, #8d96a8);
        padding: 2px 4px;
    }
    .tg-list {
        display: block;
    }
    .tg-list-sidebar {
        max-height: 32vh;
        overflow-y: auto;
    }
    .tg-empty {
        padding: 14px 8px;
        font-size: 11.5px;
        color: var(--risu-theme-textcolor2, #8d96a8);
        text-align: center;
        line-height: 1.45;
    }
    .tg-group {
        margin-top: 3px;
    }
    .tg-group-head {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 6px 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.055);
        text-align: left;
    }
    .tg-group-title {
        font-size: 12px;
        font-weight: 700;
        min-width: 0;
    }
    .tg-group-meta {
        font-size: 10.5px;
        color: var(--risu-theme-textcolor2, #7c8496);
        flex-shrink: 0;
        white-space: nowrap;
    }
    .tg-group-body {
        display: block;
    }
    .tg-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 6px 4px 6px 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.05);
        position: relative;
    }
    .tg-row.pinned {
        background: rgba(155, 184, 255, 0.055);
        box-shadow: inset 2px 0 0 #9bb8ff;
    }
    .tg-row.pin-chat-row {
        background: rgba(110, 231, 183, 0.055);
        box-shadow: inset 2px 0 0 #6ee7b7;
    }
    .tg-row-col {
        flex-direction: column;
        align-items: stretch;
    }
    .tg-row-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
    }
    .tg-switch-hit {
        flex: 1;
        min-width: 0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        text-align: left;
    }
    .tg-label {
        font-size: 12px;
        color: var(--risu-theme-textcolor, #e6e9f0);
        line-height: 1.3;
        min-width: 0;
        word-break: keep-all;
    }
    .tg-right {
        display: flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
    }
    .tg-select {
        max-width: 112px;
        background: rgba(142, 178, 255, 0.11);
        border: 0;
        border-bottom: 1px solid rgba(142, 178, 255, 0.5);
        color: #d4e3ff;
        font-size: 11px;
        font-weight: 600;
        padding: 2px 4px;
        outline: none;
    }
    .tg-select option {
        background: #161922;
        color: #eef1f7;
    }
    .tg-light-switch {
        width: 32px;
        height: 15px;
        background: rgba(255, 255, 255, 0.08);
        border: 1px solid rgba(255, 255, 255, 0.18);
        position: relative;
        flex-shrink: 0;
        transition: all 0.16s ease;
    }
    .tg-light-switch::after {
        content: "";
        position: absolute;
        top: 2px;
        left: 2px;
        width: 9px;
        height: 9px;
        background: #6e7788;
        transition: all 0.16s ease;
    }
    .tg-light-switch.on {
        background: rgba(110, 231, 183, 0.18);
        border-color: rgba(110, 231, 183, 0.65);
    }
    .tg-light-switch.on::after {
        left: 18px;
        background: #6ee7b7;
        box-shadow: 0 0 6px rgba(110, 231, 183, 0.65);
    }
    .tg-pin-btn {
        min-width: 26px;
        text-align: center;
        font-size: 10.5px;
        padding: 2px 3px;
        opacity: 0.35;
        flex-shrink: 0;
        white-space: nowrap;
        transition: opacity 0.12s ease;
    }
    .tg-pin-btn:hover {
        opacity: 0.75;
    }
    .tg-pin-btn.pin-bot {
        opacity: 1;
        color: #9bb8ff;
        font-weight: 700;
    }
    .tg-pin-btn.pin-chat {
        opacity: 1;
        color: #6ee7b7;
        font-weight: 700;
    }
    .tg-caption {
        padding: 4px 8px;
        font-size: 10.5px;
        color: var(--risu-theme-textcolor2, #8d96a8);
    }
    .tg-divider {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 4px 3px;
        font-size: 10.5px;
        color: var(--risu-theme-textcolor2, #8d96a8);
    }
    .tg-divider hr {
        flex: 1;
        border: 0;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        margin: 0;
    }
    .tg-sheet-backdrop {
        position: fixed;
        inset: 0;
        z-index: 95;
        background: rgba(6, 8, 12, 0.66);
        backdrop-filter: blur(5px);
        display: flex;
        align-items: flex-end;
        justify-content: center;
    }
    .tg-sheet {
        width: 100%;
        max-width: 560px;
        height: 82vh;
        background: var(--risu-theme-bgcolor, #14161c);
        border-top: 1px solid rgba(255, 255, 255, 0.14);
        padding: 6px 14px calc(16px + env(safe-area-inset-bottom, 0px));
        display: flex;
        flex-direction: column;
        overflow: hidden;
    }
    .tg-sheet :global(.tg-list) {
        flex: 1;
        overflow-y: auto;
        max-height: none;
    }
</style>
