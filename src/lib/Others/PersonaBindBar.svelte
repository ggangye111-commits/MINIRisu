<script lang="ts">
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import { getFileSrc } from "src/ts/globalApi.svelte";
    import { resolveEffectivePersona, setPersonaBindForChar } from "src/ts/personaBind";

    let {
        charIndex = undefined,
        variant = 'dark',
        inlineSplit = false,
        drawerOnly = false,
        onTogglePicker = undefined,
        pickerOpen = $bindable(false),
    }: {
        charIndex?: number
        variant?: 'dark' | 'pastel'
        inlineSplit?: boolean
        drawerOnly?: boolean
        onTogglePicker?: (open: boolean) => void
        pickerOpen?: boolean
    } = $props()

    let resolvedCharIdx = $derived(typeof charIndex === 'number' ? charIndex : $selectedCharID)
    let targetChar = $derived(DBState.db?.characters?.[resolvedCharIdx] as any)
    let targetChat = $derived(targetChar?.chats?.[targetChar?.chatPage ?? 0])
    let personas = $derived(DBState.db?.personas ?? [])

    let bindRev = $state(0)
    let bindScope = $state<'bot' | 'chat'>('bot')

    let effective = $derived.by(() => {
        void bindRev
        return resolveEffectivePersona(targetChar, targetChat, personas)
    })

    let displayPersona = $derived(
        effective.persona ?? personas[DBState.db?.selectedPersona ?? 0] ?? null
    )

    // Lazy icon URL cache for persona portraits
    let iconUrls = $state<Record<string, string>>({})
    const loadingIcons = new Set<string>()

    async function ensureIconUrl(path?: string) {
        if (!path || iconUrls[path] || loadingIcons.has(path)) return
        loadingIcons.add(path)
        try {
            const url = await getFileSrc(path)
            if (url) {
                iconUrls = { ...iconUrls, [path]: url }
            }
        } catch {
            // Keep initial fallback
        } finally {
            loadingIcons.delete(path)
        }
    }

    $effect(() => {
        if (displayPersona?.icon) {
            void ensureIconUrl(displayPersona.icon)
        }
    })

    $effect(() => {
        if (pickerOpen) {
            for (const p of personas) {
                if (p?.icon) void ensureIconUrl(p.icon)
            }
        }
    })

    function toggleOpen() {
        pickerOpen = !pickerOpen
        if (pickerOpen && (effective.source === 'bot' || effective.source === 'chat')) {
            bindScope = effective.source
        }
        onTogglePicker?.(pickerOpen)
    }

    function pickPersona(idx: number) {
        setPersonaBindForChar(resolvedCharIdx, bindScope, idx)
        bindRev++
        pickerOpen = false
    }

    function clearBind() {
        setPersonaBindForChar(resolvedCharIdx, 'clear')
        bindRev++
        pickerOpen = false
    }

    function initialOf(name?: string): string {
        const clean = String(name ?? '').trim()
        return clean ? Array.from(clean)[0] : '?'
    }
</script>

{#if targetChar && personas.length > 0}
    <div class="pb-wrap" class:pb-pastel={variant === 'pastel'} class:pb-split={inlineSplit}>
        {#if !drawerOnly}
        <button type="button" class="pb-trigger" class:pb-trigger-compact={inlineSplit} onclick={toggleOpen}>
            <div class="pb-avatar" class:pb-avatar-compact={inlineSplit}>
                {#if displayPersona?.icon && iconUrls[displayPersona.icon]}
                    <img src={iconUrls[displayPersona.icon]} alt={displayPersona.name} />
                {:else}
                    <span>{initialOf(displayPersona?.name)}</span>
                {/if}
            </div>
            {#if inlineSplit}
                <div class="pb-compact-line">
                    <span class="pb-name">
                        {effective.source === 'global' ? (displayPersona?.name || '기본') : (effective.persona?.name || '페르소나')}
                    </span>
                    {#if effective.source === 'bot'}
                        <span class="pb-badge bound-bot">봇</span>
                    {:else if effective.source === 'chat'}
                        <span class="pb-badge bound-chat">챗</span>
                    {/if}
                    <span class="pb-caret">{pickerOpen ? '▴' : '▾'}</span>
                </div>
            {:else}
                <div class="pb-info">
                    <span class="pb-kicker" class:bound-bot={effective.source === 'bot'} class:bound-chat={effective.source === 'chat'}>
                        {#if effective.source === 'bot'}
                            ● 이 봇 고정 ▾
                        {:else if effective.source === 'chat'}
                            ● 채팅 고정 ▾
                        {:else}
                            ○ 페르소나 고정 ▾
                        {/if}
                    </span>
                    <span class="pb-name">
                        {effective.source === 'global' ? `${displayPersona?.name || '기본'} (전역)` : (effective.persona?.name || '페르소나')}
                    </span>
                </div>
            {/if}
        </button>
        {/if}

        {#if (pickerOpen && !inlineSplit) || drawerOnly}
            <div class="pb-drawer">
                <div class="pb-drawer-head">
                    <span class="pb-drawer-title">얼굴을 눌러 바로 고정</span>
                    <div class="pb-scope-row">
                        <button type="button" class:active={bindScope === 'bot'} onclick={() => { bindScope = 'bot' }}>봇 전체</button>
                        <button type="button" class:active={bindScope === 'chat'} onclick={() => { bindScope = 'chat' }}>이 채팅만</button>
                        {#if effective.source !== 'global'}
                            <button type="button" class="pb-clear-btn" onclick={clearBind}>해제</button>
                        {/if}
                    </div>
                </div>
                <div class="pb-grid">
                    {#each personas as p, idx ((p.id || p.name || 'p') + ':' + idx)}
                        {@const isActive = effective.source !== 'global' && effective.persona?.id && effective.persona.id === p.id}
                        <button type="button" class="pb-tile" class:active={isActive} onclick={() => pickPersona(idx)}>
                            <div class="pb-tile-top">
                                <div class="pb-tile-avatar">
                                    {#if p.icon && iconUrls[p.icon]}
                                        <img src={iconUrls[p.icon]} alt={p.name} />
                                    {:else}
                                        <span>{initialOf(p.name)}</span>
                                    {/if}
                                </div>
                                <span class="pb-tile-name">{p.name || `페르소나 ${idx + 1}`}</span>
                            </div>
                            {#if p.note}
                                <span class="pb-tile-note">{p.note}</span>
                            {/if}
                        </button>
                    {/each}
                </div>
            </div>
        {/if}
    </div>
{/if}

<style>
    .pb-wrap {
        width: 100%;
        display: flex;
        flex-direction: column;
    }
    .pb-trigger {
        width: 100%;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px 12px;
        text-align: left;
        background: transparent;
        transition: background 0.14s ease;
    }
    .pb-trigger-compact {
        gap: 7px;
        padding: 5px 8px;
        min-width: 0;
    }
    .pb-trigger:hover {
        background: rgba(255, 255, 255, 0.03);
    }
    .pb-avatar {
        width: 38px;
        height: 38px;
        flex-shrink: 0;
        overflow: hidden;
        clip-path: polygon(0 0, calc(100% - 7px) 0, 100% 7px, 100% 100%, 0 100%);
        border: 1px solid rgba(244, 168, 184, 0.5);
        background: rgba(244, 168, 184, 0.14);
        display: grid;
        place-items: center;
        font-size: 14px;
        font-weight: 800;
        color: #f4a8b8;
    }
    .pb-avatar-compact {
        width: 24px;
        height: 24px;
        font-size: 11px;
        clip-path: polygon(0 0, calc(100% - 5px) 0, 100% 5px, 100% 100%, 0 100%);
    }
    .pb-compact-line {
        min-width: 0;
        flex: 1;
        display: flex;
        align-items: center;
        gap: 4px;
        white-space: nowrap;
    }
    .pb-compact-line .pb-name {
        font-size: 12px;
    }
    .pb-badge {
        font-size: 9.5px;
        font-weight: 700;
        padding: 0 4px;
        line-height: 1.4;
        flex-shrink: 0;
    }
    .pb-badge.bound-bot {
        color: #f4a8b8;
        background: rgba(244, 168, 184, 0.14);
    }
    .pb-badge.bound-chat {
        color: #6ee7b7;
        background: rgba(110, 231, 183, 0.14);
    }
    .pb-caret {
        font-size: 10px;
        color: var(--risu-theme-textcolor2, #8d96a8);
        flex-shrink: 0;
    }
    .pb-avatar img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: top center;
    }
    .pb-info {
        min-width: 0;
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 2px;
    }
    .pb-kicker {
        font-size: 10px;
        font-weight: 700;
        color: var(--risu-theme-textcolor2, #9aa2b2);
        letter-spacing: 0.02em;
    }
    .pb-kicker.bound-bot { color: #f4a8b8; }
    .pb-kicker.bound-chat { color: #6ee7b7; }
    .pb-name {
        font-size: 13px;
        font-weight: 700;
        color: var(--risu-theme-textcolor, #eef1f7);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .pb-drawer {
        padding: 10px 12px 12px;
        background: rgba(12, 14, 20, 0.85);
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        display: flex;
        flex-direction: column;
        gap: 10px;
    }
    .pb-drawer-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 11px;
    }
    .pb-drawer-title {
        color: var(--risu-theme-textcolor2, #9aa2b2);
        font-weight: 600;
    }
    .pb-scope-row {
        display: flex;
        align-items: center;
        gap: 10px;
    }
    .pb-scope-row button {
        color: var(--risu-theme-textcolor2, #7c8496);
        font-weight: 600;
    }
    .pb-scope-row button.active {
        color: #f4a8b8;
        font-weight: 700;
        text-decoration: underline;
        text-underline-offset: 4px;
    }
    .pb-clear-btn {
        color: #f87171 !important;
    }
    .pb-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(102px, 1fr));
        gap: 6px;
    }
    .pb-tile {
        clip-path: polygon(0 0, calc(100% - 7px) 0, 100% 7px, 100% 100%, 0 100%);
        padding: 7px 8px;
        text-align: left;
        background: rgba(255, 255, 255, 0.04);
        display: flex;
        flex-direction: column;
        gap: 4px;
        transition: background 0.14s ease;
    }
    .pb-tile:hover {
        background: rgba(255, 255, 255, 0.08);
    }
    .pb-tile.active {
        background: rgba(244, 168, 184, 0.16);
        box-shadow: inset 0 0 0 1px rgba(244, 168, 184, 0.75);
    }
    .pb-tile-top {
        display: flex;
        align-items: center;
        gap: 7px;
    }
    .pb-tile-avatar {
        width: 28px;
        height: 28px;
        flex-shrink: 0;
        overflow: hidden;
        clip-path: polygon(0 0, calc(100% - 5px) 0, 100% 5px, 100% 100%, 0 100%);
        background: rgba(255, 255, 255, 0.08);
        display: grid;
        place-items: center;
        font-size: 11px;
        font-weight: 700;
        color: #f4a8b8;
    }
    .pb-tile-avatar img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: top center;
    }
    .pb-tile-name {
        font-size: 11.5px;
        font-weight: 700;
        color: var(--risu-theme-textcolor, #eef1f7);
        line-height: 1.2;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
    }
    .pb-tile-note {
        font-size: 10px;
        color: var(--risu-theme-textcolor2, #8d96a8);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    /* Pastel variant inside SparkSettingsPanel */
    .pb-pastel {
        background: rgba(255, 255, 255, 0.72);
        border: 1px solid #e4deec;
        margin: 0 14px 8px;
        width: auto;
    }
    .pb-pastel .pb-trigger {
        padding: 7px 10px;
    }
    .pb-pastel .pb-avatar {
        width: 32px;
        height: 32px;
        border-color: #d8a6bc;
        background: #fceef4;
        color: #9e4d6c;
    }
    .pb-pastel .pb-kicker { color: #788296; }
    .pb-pastel .pb-kicker.bound-bot { color: #b85378; }
    .pb-pastel .pb-kicker.bound-chat { color: #2b7a5b; }
    .pb-pastel .pb-name { color: #364154; font-size: 12px; }
    .pb-pastel .pb-drawer {
        background: rgba(255, 255, 255, 0.94);
        border-top-color: #e4deec;
        border-bottom: 0;
    }
    .pb-pastel .pb-drawer-title { color: #677287; }
    .pb-pastel .pb-scope-row button { color: #788296; }
    .pb-pastel .pb-scope-row button.active { color: #466091; }
    .pb-pastel .pb-tile { background: #f5f2fa; }
    .pb-pastel .pb-tile.active {
        background: #edf3fd;
        box-shadow: inset 0 0 0 1.5px #8da8dc;
    }
    .pb-pastel .pb-tile-name { color: #354156; }
    .pb-pastel .pb-tile-note { color: #788296; }
</style>
