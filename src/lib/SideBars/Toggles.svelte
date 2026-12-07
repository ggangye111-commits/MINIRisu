<script lang="ts">
    import { getModuleToggles } from "src/ts/process/modules";
    import { DBState, MobileGUI, selectedCharID } from "src/ts/stores.svelte";
    import { parseToggleSyntax, type sidebarToggle, type sidebarToggleGroup } from "src/ts/util";
    import { language } from "src/lang";
    import type { PromptItem } from "src/ts/process/prompt";
    import { type character, type groupChat } from "src/ts/storage/database.svelte";
    import CheckInput from "../UI/GUI/CheckInput.svelte";
    import TextAreaInput from '../UI/GUI/TextAreaInput.svelte';
    import TextInput from "../UI/GUI/TextInput.svelte";
    import CustomSideBar from "./CustomSidebar.svelte";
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

    // Local UI controls for redesigned 1-tap pin toggles
    let filterMode = $state<'all' | 'pinned'>('all')
    let searchOpen = $state(false)
    let searchQuery = $state('')
    let pinScope = $state<'bot' | 'chat'>('bot')
    let collapsedGroups = $state<Record<string, boolean>>({})
    // Reactive bump counter so pin badges refresh immediately after mutation
    let pinRev = $state(0)

    let groupedToggles = $derived.by(() => {
        const ungrouped = parseToggleSyntax(
            DBState.db.customPromptTemplateToggle + '\n' +
            getModuleToggles() + '\n' +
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

    let pinnedCount = $derived.by(() => {
        void pinRev
        // Touch selectedCharID + chatPage for reactivity on room switches
        const c = DBState.db?.characters?.[$selectedCharID]
        void c?.chatPage
        let count = 0
        for (const k of allToggleKeys) {
            if (getTogglePinState(k) !== 'none') count++
        }
        return count
    })

    const getGlobalChatVarNH = (key: string) => {
        void pinRev
        const value = getGlobalChatVar(key)
        if (value === 'null') return ''
        return value
    }

    function togglePin(key: string) {
        const cur = getTogglePinState(key)
        if (cur === 'none') {
            pinToggleCurrentValue(key, pinScope)
        } else {
            unpinToggle(key)
        }
        pinRev++
    }

    function handlePinAll() {
        pinAllCurrentToggles(allToggleKeys, pinScope)
        pinRev++
    }

    function handleUnpinAll() {
        unpinAllToggles()
        pinRev++
    }

    function matchesFilter(toggle: sidebarToggle): boolean {
        void pinRev
        if (toggle.type === 'caption' || toggle.type === 'divider') {
            return filterMode === 'all' && !searchQuery.trim()
        }
        if (toggle.type === 'group') {
            return (toggle as sidebarToggleGroup).children.some(matchesFilter)
        }
        if (filterMode === 'pinned' && getTogglePinState(`toggle_${toggle.key}`) === 'none') {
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
                if (getTogglePinState(`toggle_${ch.key}`) !== 'none') n++
            }
        }
        return n
    }

    let hasGroups = $derived(groupedToggles.some((t) => t.type === 'group' && (t as sidebarToggleGroup).children.length > 0))
    let allGroupsCollapsed = $derived.by(() => {
        const groups = groupedToggles.filter((t) => t.type === 'group')
        if (groups.length === 0) return false
        return groups.every((g, i) => Boolean(collapsedGroups[`${g.value}:${i}`]))
    })

    function toggleAllGroups() {
        const next: Record<string, boolean> = {}
        const collapse = !allGroupsCollapsed
        groupedToggles.forEach((g, i) => {
            if (g.type === 'group') {
                next[`${g.value}:${i}`] = collapse
            }
        })
        collapsedGroups = next
    }
</script>

{#snippet pinButton(toggle: sidebarToggle)}
    {#if chara && toggle.key}
        {@const fullKey = `toggle_${toggle.key}`}
        {@const pin = (void pinRev, getTogglePinState(fullKey))}
        <button
            type="button"
            class="tg-pin-btn"
            class:pin-bot={pin === 'bot'}
            class:pin-chat={pin === 'chat'}
            title={pin === 'none' ? `현재 값 그대로 ${pinScope === 'bot' ? '이 봇 전체' : '이 채팅'}에 고정` : '고정 해제 (전역 따르기)'}
            onclick={(e) => {
                e.stopPropagation()
                togglePin(fullKey)
            }}
        >
            {#if pin === 'bot'}
                📌 봇
            {:else if pin === 'chat'}
                📌 채팅
            {:else}
                고정
            {/if}
        </button>
    {/if}
{/snippet}

{#snippet renderToggleItems(items: sidebarToggle[])}
    {#each items as toggle, index}
        {#if toggle.type === 'group' && toggle.children.length > 0}
            {@const visibleChildren = toggle.children.filter(matchesFilter)}
            {#if visibleChildren.length > 0}
                {@const gKey = `${toggle.value}:${index}`}
                {@const isCollapsed = Boolean(collapsedGroups[gKey])}
                {@const accent = GROUP_ACCENTS[index % GROUP_ACCENTS.length]}
                {@const gPinned = countGroupPinned(toggle.children)}
                <div class="tg-group">
                    <button
                        type="button"
                        class="tg-group-head"
                        style="border-left: 3px solid {accent}; background: linear-gradient(90deg, {accent}1a 0%, transparent 82%);"
                        onclick={() => { collapsedGroups = { ...collapsedGroups, [gKey]: !isCollapsed } }}
                    >
                        <span class="tg-group-title" style="color: {accent}">
                            {isCollapsed ? '▸' : '▾'} {toggle.value}
                        </span>
                        <span class="tg-group-meta">
                            {#if gPinned > 0}
                                <span class="text-[#9bb8ff] font-semibold">📌 {gPinned}</span>
                            {:else}
                                {visibleChildren.length}개
                            {/if}
                        </span>
                    </button>
                    {#if !isCollapsed}
                        <div class="tg-group-body">
                            {@render renderToggleItems(visibleChildren)}
                        </div>
                    {/if}
                </div>
            {/if}
        {:else if matchesFilter(toggle)}
            {#if toggle.type === 'select'}
                {@const fullKey = `toggle_${toggle.key}`}
                {@const pin = (void pinRev, getTogglePinState(fullKey))}
                <div class="tg-row" class:pinned={pin !== 'none'} class:pin-chat-row={pin === 'chat'}>
                    <span class="tg-label">{toggle.value}</span>
                    <div class="tg-right">
                        <select
                            class="tg-select"
                            value={getGlobalChatVarNH(fullKey)}
                            onchange={(e) => {
                                setGlobalChatVar(fullKey, e.currentTarget.value)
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
                {@const pin = (void pinRev, getTogglePinState(fullKey))}
                <div class="tg-row" class:pinned={pin !== 'none'} class:pin-chat-row={pin === 'chat'}>
                    <span class="tg-label">{toggle.value}</span>
                    <div class="tg-right">
                        <TextInput className="w-28" value={getGlobalChatVarNH(fullKey)} onchange={(e) => {
                            setGlobalChatVar(fullKey, e.currentTarget.value)
                            pinRev++
                        }} />
                        {@render pinButton(toggle)}
                    </div>
                </div>
            {:else if toggle.type === 'textarea'}
                {@const fullKey = `toggle_${toggle.key}`}
                {@const pin = (void pinRev, getTogglePinState(fullKey))}
                <div class="tg-row tg-row-col" class:pinned={pin !== 'none'} class:pin-chat-row={pin === 'chat'}>
                    <div class="tg-row-head">
                        <span class="tg-label">{toggle.value}</span>
                        {@render pinButton(toggle)}
                    </div>
                    <TextAreaInput className="w-full" height='20' value={getGlobalChatVarNH(fullKey)} onchange={(e) => {
                        if (e.currentTarget instanceof HTMLDivElement) {
                            setGlobalChatVar(fullKey, e.currentTarget.innerText)
                        } else {
                            setGlobalChatVar(fullKey, e.currentTarget.value)
                        }
                        pinRev++
                    }} />
                </div>
            {:else if toggle.type === 'caption'}
                <div class="tg-caption">{toggle.value}</div>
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
                {@const pin = (void pinRev, getTogglePinState(fullKey))}
                {@const isOn = getGlobalChatVarNH(fullKey) === '1'}
                <div class="tg-row" class:pinned={pin !== 'none'} class:pin-chat-row={pin === 'chat'}>
                    <button
                        type="button"
                        class="tg-switch-hit"
                        onclick={() => {
                            setGlobalChatVar(fullKey, isOn ? '0' : '1')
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
        <div class="tg-bar">
            <div class="tg-bar-left">
                <button type="button" class="tg-tab" class:active={filterMode === 'all'} onclick={() => { filterMode = 'all' }}>
                    토글 {allToggleKeys.length}
                </button>
                {#if chara}
                    <button type="button" class="tg-tab" class:active={filterMode === 'pinned'} onclick={() => { filterMode = 'pinned' }}>
                        📌 고정됨 {pinnedCount}
                    </button>
                {/if}
            </div>
            <div class="tg-bar-right">
                <button type="button" class="tg-action" class:active={searchOpen} onclick={() => { searchOpen = !searchOpen; if (!searchOpen) searchQuery = '' }}>
                    검색
                </button>
                {#if hasGroups}
                    <button type="button" class="tg-action" onclick={toggleAllGroups}>
                        {allGroupsCollapsed ? '펼치기' : '접기'}
                    </button>
                {/if}
                {#if chara}
                    <button type="button" class="tg-action tg-action-accent" onclick={handlePinAll} title="지금 설정된 토글 값 전체를 한 번에 고정합니다">
                        전체 고정
                    </button>
                    {#if pinnedCount > 0}
                        <button type="button" class="tg-action" onclick={handleUnpinAll}>
                            풀기
                        </button>
                    {/if}
                {/if}
            </div>
        </div>

        {#if chara}
            <div class="tg-scope-strip">
                <span class="tg-scope-hint">핀을 누르면 값 변경 없이 현재 상태 그대로 고정돼요</span>
                <button
                    type="button"
                    class="tg-scope-toggle"
                    onclick={() => { pinScope = pinScope === 'bot' ? 'chat' : 'bot' }}
                >
                    기준: <b class={pinScope === 'bot' ? 'text-[#9bb8ff]' : 'text-[#6ee7b7]'}>{pinScope === 'bot' ? '이 봇 전체' : '현재 채팅만'}</b>
                </button>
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
                    <button type="button" class="tg-action" onclick={() => { searchQuery = '' }}>지우기</button>
                {/if}
            </div>
        {/if}

        <div class="tg-list" class:tg-list-bounded={!noContainer && groupedToggles.length > 14}>
            {#if filterMode === 'pinned' && pinnedCount === 0}
                <div class="tg-empty">고정된 토글이 없어요. 각 토글 오른쪽의 <b>고정</b>을 누르면 현재 값 그대로 고정됩니다.</div>
            {:else}
                {@render renderToggleItems(groupedToggles)}
            {/if}
        </div>
    {/if}
</div>

<style>
    .tg-root {
        width: 100%;
        display: flex;
        flex-direction: column;
        gap: 2px;
        color: var(--risu-theme-textcolor, #e8ebf2);
    }
    .tg-system-row {
        padding: 4px 2px;
    }
    .tg-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 8px 4px 6px;
        margin-top: 6px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        font-size: 12px;
    }
    .tg-bar-left, .tg-bar-right {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
    }
    .tg-tab {
        color: var(--risu-theme-textcolor2, #8d96a8);
        font-weight: 600;
        padding: 2px 0;
        border-bottom: 2px solid transparent;
    }
    .tg-tab.active {
        color: var(--risu-theme-textcolor, #ffffff);
        font-weight: 700;
        border-bottom-color: #9bb8ff;
    }
    .tg-action {
        font-size: 11px;
        color: var(--risu-theme-textcolor2, #9aa2b2);
        padding: 2px 4px;
    }
    .tg-action:hover, .tg-action.active {
        color: var(--risu-theme-textcolor, #ffffff);
    }
    .tg-action-accent {
        color: #9bb8ff;
        font-weight: 700;
    }
    .tg-scope-strip {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 5px 4px;
        font-size: 11px;
        color: var(--risu-theme-textcolor2, #7e8799);
        border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    }
    .tg-scope-hint {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .tg-scope-toggle {
        flex-shrink: 0;
        color: var(--risu-theme-textcolor2, #aeb6c7);
    }
    .tg-search-row {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 4px;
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
    .tg-list {
        display: flex;
        flex-direction: column;
    }
    .tg-list-bounded {
        max-height: 460px;
        overflow-y: auto;
    }
    .tg-empty {
        padding: 18px 8px;
        font-size: 12px;
        color: var(--risu-theme-textcolor2, #8d96a8);
        text-align: center;
        line-height: 1.5;
    }
    .tg-group {
        margin-top: 6px;
    }
    .tg-group-head {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 7px 10px;
        border-top: 1px solid rgba(255, 255, 255, 0.06);
        border-bottom: 1px solid rgba(255, 255, 255, 0.06);
        text-align: left;
    }
    .tg-group-title {
        font-size: 12px;
        font-weight: 700;
    }
    .tg-group-meta {
        font-size: 11px;
        color: var(--risu-theme-textcolor2, #7c8496);
    }
    .tg-group-body {
        display: flex;
        flex-direction: column;
    }
    .tg-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 6px 8px 10px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.055);
        position: relative;
        transition: background 0.12s ease;
    }
    .tg-row.pinned {
        background: rgba(155, 184, 255, 0.06);
        box-shadow: inset 2px 0 0 #9bb8ff;
    }
    .tg-row.pin-chat-row {
        background: rgba(110, 231, 183, 0.06);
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
        gap: 8px;
    }
    .tg-switch-hit {
        flex: 1;
        min-width: 0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        text-align: left;
    }
    .tg-label {
        font-size: 12.5px;
        color: var(--risu-theme-textcolor, #e6e9f0);
        line-height: 1.3;
        min-width: 0;
        word-break: keep-all;
    }
    .tg-right {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
    }
    .tg-select {
        max-width: 132px;
        background: rgba(142, 178, 255, 0.12);
        border: 0;
        border-bottom: 1px solid rgba(142, 178, 255, 0.55);
        color: #d4e3ff;
        font-size: 11.5px;
        font-weight: 600;
        padding: 3px 6px;
        outline: none;
    }
    .tg-select option {
        background: #161922;
        color: #eef1f7;
    }
    .tg-light-switch {
        width: 34px;
        height: 16px;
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
        width: 10px;
        height: 10px;
        background: #6e7788;
        transition: all 0.16s ease;
    }
    .tg-light-switch.on {
        background: rgba(110, 231, 183, 0.18);
        border-color: rgba(110, 231, 183, 0.65);
    }
    .tg-light-switch.on::after {
        left: 19px;
        background: #6ee7b7;
        box-shadow: 0 0 8px rgba(110, 231, 183, 0.65);
    }
    .tg-pin-btn {
        min-width: 46px;
        text-align: right;
        font-size: 11px;
        padding: 3px 4px;
        border-left: 1px solid rgba(255, 255, 255, 0.08);
        color: var(--risu-theme-textcolor2, #687082);
        flex-shrink: 0;
        white-space: nowrap;
    }
    .tg-pin-btn:hover {
        color: var(--risu-theme-textcolor, #cbd5e1);
    }
    .tg-pin-btn.pin-bot {
        color: #9bb8ff;
        font-weight: 700;
    }
    .tg-pin-btn.pin-chat {
        color: #6ee7b7;
        font-weight: 700;
    }
    .tg-caption {
        padding: 5px 8px;
        font-size: 11px;
        color: var(--risu-theme-textcolor2, #8d96a8);
    }
    .tg-divider {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 4px 4px;
        font-size: 11px;
        color: var(--risu-theme-textcolor2, #8d96a8);
    }
    .tg-divider hr {
        flex: 1;
        border: 0;
        border-top: 1px solid rgba(255, 255, 255, 0.09);
        margin: 0;
    }
</style>
