<script lang="ts">
    // MINIRisu Built-in Spark Theme Settings Panel (4-tab lossless port of 스파크 개인판.js r070)
    // Tabs:
    //  1) 테마 고르기 (38 skins + current bot vs global default + safe legacy conflict check)
    //  2) 세부 파츠 (18 granular independent toggles: 3-way color + 8 skin parts + 7 MINIRisu world chrome parts)
    //  3) 화자 팔레트 (original public_soft_spark_palette_settings_v1 entries + userAliases + TTS/inline split)
    //  4) 사진 카드 (original public_soft_spark_avatar_cards_v1 char/persona/pair + 스파크 사진 카드 module assets)
    import { untrack } from "svelte";
    import {
        AlertTriangleIcon,
        ImageIcon,
        PaletteIcon,
        PlusIcon,
        RefreshCwIcon,
        RotateCcwIcon,
        SearchIcon,
        SlidersIcon,
        SparklesIcon,
        Trash2Icon,
        UsersIcon,
        XIcon,
    } from "@lucide/svelte";
    import { DBState, selectedCharID, settingsOpen } from "src/ts/stores.svelte";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { alertConfirm } from "src/ts/alert";
    import { SPARK_SKINS } from "src/ts/spark/sparkSkins";
    import {
        clearAllBotSkins,
        detectLegacySparkConflicts,
        disableConfirmedLegacySpark,
        ensureSparkLoaded,
        getBotIdentity,
        getBotPartMode,
        getGlobalPartMode,
        listBotsWithCustomSkins,
        reloadSparkFromPluginStorage,
        resetBotOverrides,
        resolveSparkConfigForBot,
        saveSparkAvatarCards,
        saveSparkPalette,
        saveSparkRuntime,
        saveSparkSkins,
        setBotPartMode,
        setBotSkin,
        setGlobalPartMode,
        SPARK_PARTS_CATALOG,
        sparkStore,
        triggerSparkUiRefresh,
        type BotPartMode,
        type GlobalPartMode,
        type SparkPartId,
    } from "src/ts/spark/sparkSettings.svelte";
    import { moduleUpdate } from "src/ts/process/modules";
    import { getFileSrc } from "src/ts/globalApi.svelte";

    let activeTab = $state<'skins' | 'parts' | 'palette' | 'avatar'>('skins')
    // Auto-select scope: opened inside a chat room -> 'bot'; opened from Settings (or no bot selected) -> 'global'
    let scope = $state<'bot' | 'global'>(!$settingsOpen && $selectedCharID >= 0 ? 'bot' : 'global')
    let skinQuery = $state('')
    let showCustomBotList = $state(false)
    let toastText = $state('')

    let currentChar = $derived(
        $selectedCharID >= 0 && DBState.db.characters?.[$selectedCharID]?.type === 'character'
            ? DBState.db.characters[$selectedCharID]
            : null
    )
    let botIdentity = $derived(getBotIdentity(currentChar))
    let currentChaId = $derived(botIdentity.chaId ?? '')
    let currentCharName = $derived(botIdentity.primaryName ?? '')
    let currentCharAltName = $derived(botIdentity.altName)

    let resolvedCfg = $derived.by(() => {
        sparkStore.revision
        return resolveSparkConfigForBot(currentChaId || undefined, currentCharName || undefined, currentCharAltName)
    })

    let customBotSkins = $derived.by(() => {
        sparkStore.revision
        return listBotsWithCustomSkins()
    })

    function skinLabelOf(skinId: string | null | undefined): string {
        if (!skinId) return '없음'
        return SPARK_SKINS.find((s) => s.id === skinId)?.label ?? skinId
    }

    let filteredSkins = $derived.by(() => {
        const q = skinQuery.trim().toLowerCase()
        if (!q) return SPARK_SKINS
        return SPARK_SKINS.filter((s) =>
            s.label.toLowerCase().includes(q) ||
            s.id.toLowerCase().includes(q) ||
            s.description.toLowerCase().includes(q)
        )
    })

    let legacyConflict = $derived.by(() => {
        sparkStore.revision
        return detectLegacySparkConflicts()
    })

    function showToast(msg: string) {
        toastText = msg
        setTimeout(() => { if (toastText === msg) toastText = '' }, 2800)
    }

    function bumpChatRender() {
        triggerSparkUiRefresh()
    }

    function toggleBuiltIn(next: boolean) {
        sparkStore.runtime.enabled = next
        saveSparkRuntime()
    }

    function handlePickSkin(skinId: string | null) {
        if (scope === 'global' || !currentChaId) {
            if (!skinId) return
            sparkStore.runtime.defaultSkinId = skinId
            saveSparkRuntime()
            showToast(`전체 기본 테마: ${skinLabelOf(skinId)}`)
        } else {
            setBotSkin(currentChaId, currentCharName, skinId, currentCharAltName)
            showToast(skinId ? `${currentCharName} 전용 테마: ${skinLabelOf(skinId)}` : `${currentCharName}: 전체 기본 따르기로 변경`)
        }
    }

    function handleGlobalPartMode(partId: SparkPartId, mode: GlobalPartMode) {
        setGlobalPartMode(partId, mode)
    }

    function handleBotPartMode(partId: SparkPartId, mode: BotPartMode) {
        if (!currentChaId && !currentCharName) return
        setBotPartMode(currentChaId || undefined, currentCharName || undefined, partId, mode, currentCharAltName)
    }

    function handleResetBot() {
        if (!currentChaId && !currentCharName) return
        resetBotOverrides(currentChaId || undefined, currentCharName || undefined, currentCharAltName)
        showToast('이 봇의 개별 테마·파츠 설정을 전체 기본 따르기로 되돌렸어요')
    }

    async function handleClearAllBotSkins() {
        const count = customBotSkins.length
        if (count === 0) return
        const ok = await alertConfirm(
            `개별 테마가 지정된 봇 ${count}개를 모두「전체 기본 따르기」로 바꿀까요?\n\n(화자 색과 사진 카드 설정은 그대로 유지됩니다.)`
        )
        if (!ok) return
        const cleared = clearAllBotSkins()
        showToast(`봇 ${cleared}개를 전체 기본 따르기로 바꿨어요`)
    }

    function handleClearSingleBotSkin(entry: { chaId?: string; name?: string; displayName: string }) {
        setBotSkin(entry.chaId, entry.name, null)
        showToast(`${entry.displayName}: 전체 기본 따르기로 변경했어요`)
    }

    $effect(() => {
        void ensureSparkLoaded()
    })

    async function handleReloadPluginStorage() {
        const stats = await reloadSparkFromPluginStorage()
        bumpChatRender()
        showToast(`기존 스파크 설정 불러옴 · 봇 테마 ${stats.botSkinsCount}개 · 화자 그룹 ${stats.paletteGroupsCount}개 · 사진 카드 ${stats.avatarCardsCount}개`)
    }

    async function handleDisableLegacy() {
        const c = legacyConflict
        if (c.plugins.length === 0 && c.modules.length === 0) return
        const lines: string[] = []
        if (c.plugins.length > 0) lines.push(`플러그인: ${c.plugins.map((p) => p.displayName).join(', ')}`)
        if (c.modules.length > 0) lines.push(`레이아웃 모듈: ${c.modules.map((m) => m.name).join(', ')}`)
        if (c.preservedPhotoCardModules.length > 0) {
            lines.push(`\n※ 사진 카드 에셋 모듈(${c.preservedPhotoCardModules.map((m) => m.name).join(', ')})은 그대로 켜 둡니다!`)
        }
        const ok = await alertConfirm(`아래 옛 스파크 플러그인·모듈만 안전하게 끌까요?\n\n${lines.join('\n')}`)
        if (!ok) return
        const res = disableConfirmedLegacySpark(c)
        moduleUpdate()
        sparkStore.revision++
        bumpChatRender()
        showToast(`옛 스파크 끄기 완료 (플러그인 ${res.pluginsOff}개 · 모듈 ${res.modulesOff}개)`)
    }

    // ------------------------------------------------------------------ Tab 3: Speaker Palette & User Aliases

    let newGroupNames = $state('')
    let newGroupColor = $state('#7EB6FF')
    let newUserAlias = $state('')

    function addPaletteGroup() {
        const names = newGroupNames.split(',').map((s) => s.trim()).filter(Boolean)
        if (names.length === 0) return
        sparkStore.palette.entries = [...sparkStore.palette.entries, { names, color: newGroupColor.toUpperCase() }]
        saveSparkPalette()
        newGroupNames = ''
        bumpChatRender()
    }

    function removePaletteGroup(idx: number) {
        sparkStore.palette.entries = sparkStore.palette.entries.filter((_, i) => i !== idx)
        saveSparkPalette()
        bumpChatRender()
    }

    function addUserAlias() {
        const clean = newUserAlias.trim()
        if (!clean) return
        if (!sparkStore.skins.userAliases.includes(clean)) {
            sparkStore.skins.userAliases = [...sparkStore.skins.userAliases, clean]
            saveSparkSkins()
            bumpChatRender()
        }
        newUserAlias = ''
    }

    function removeUserAlias(alias: string) {
        sparkStore.skins.userAliases = sparkStore.skins.userAliases.filter((a) => a !== alias)
        saveSparkSkins()
        bumpChatRender()
    }

    // ------------------------------------------------------------------ Tab 4: Character x Persona Avatar Cards

    let avatarRoleTarget = $state<'char' | 'user'>('char')
    let selectedPersonaName = $state(DBState.db.personas?.[DBState.db.selectedPersona ?? 0]?.name ?? '')
    let avatarQuery = $state('')
    let avatarVisibleLimit = $state(48)
    let avatarPreviewUrls = $state<Record<string, string>>({})
    const loadingAvatarPaths = new Set<string>()

    function requestAvatarPreview(srcPath: string) {
        if (!srcPath) return
        const existing = untrack(() => avatarPreviewUrls[srcPath])
        if (existing || loadingAvatarPaths.has(srcPath)) return
        loadingAvatarPaths.add(srcPath)
        void getFileSrc(srcPath)
            .then((url) => {
                if (url) {
                    avatarPreviewUrls = { ...untrack(() => avatarPreviewUrls), [srcPath]: url }
                }
            })
            .catch(() => {})
            .finally(() => {
                loadingAvatarPaths.delete(srcPath)
            })
    }

    let availableAvatarAssets = $derived.by(() => {
        const selectedPersonaObj = (DBState.db.personas ?? []).find((p) => p.name === selectedPersonaName)
            ?? DBState.db.personas?.[DBState.db.selectedPersona ?? 0]
        const mainSrcPath = avatarRoleTarget === 'char'
            ? String((currentChar as any)?.image ?? '')
            : String((selectedPersonaObj as any)?.icon ?? '')
        const list: Array<{ ref: string; label: string; group: string; srcPath: string }> = [
            {
                ref: 'main',
                label: avatarRoleTarget === 'char' ? '캐릭터 기본 사진' : '페르소나 기본 사진',
                group: '기본',
                srcPath: mainSrcPath,
            },
        ]
        const seen = new Set<string>(['main'])
        const pushUnique = (ref: string, label: string, group: string, srcPath: string) => {
            if (seen.has(ref)) return
            seen.add(ref)
            list.push({ ref, label, group, srcPath })
        }
        if (currentChar) {
            for (const a of (currentChar as any).additionalAssets ?? []) {
                if (a?.[0]) pushUnique(`asset:${a[0]}`, a[0], '봇 에셋', String(a[1] ?? ''))
            }
            for (const e of (currentChar as any).emotionImages ?? []) {
                if (e?.[0]) pushUnique(`emotion:${e[0]}`, e[0], '감정 이미지', String(e[1] ?? ''))
            }
        }
        const enabledModIds = new Set<string>(DBState.db.enabledModules ?? [])
        for (const m of DBState.db.modules ?? []) {
            if (!m || !enabledModIds.has(m.id) || !Array.isArray(m.assets) || m.assets.length === 0) continue
            const ns = m.namespace || 'hokhok'
            for (const a of m.assets) {
                if (a?.[0]) {
                    pushUnique(`modasset:${ns}:${a[0]}`, `${a[0]}`, `모듈 · ${m.name}`, String(a[1] ?? ''))
                }
            }
        }
        return list
    })

    let filteredAvatarAssets = $derived.by(() => {
        const q = avatarQuery.trim().toLowerCase()
        if (!q) return availableAvatarAssets
        return availableAvatarAssets.filter((item) =>
            item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q)
        )
    })

    let displayedAvatarAssets = $derived(filteredAvatarAssets.slice(0, avatarVisibleLimit))

    let currentAvatarItem = $derived(
        availableAvatarAssets.find((item) => item.ref === currentAvatarRef) ?? availableAvatarAssets[0] ?? null
    )

    $effect(() => {
        if (activeTab !== 'avatar') return
        const items = displayedAvatarAssets
        const current = currentAvatarItem
        untrack(() => {
            if (current?.srcPath) requestAvatarPreview(current.srcPath)
            for (const item of items) {
                if (item.srcPath) requestAvatarPreview(item.srcPath)
            }
        })
    })

    let currentAvatarRef = $derived.by(() => {
        sparkStore.revision
        if (avatarRoleTarget === 'char') {
            return sparkStore.avatarCards.characters[currentCharName]?.fixed ?? 'main'
        }
        return sparkStore.avatarCards.personas[selectedPersonaName]?.fixed ?? 'main'
    })

    function setAvatarCardRef(ref: string) {
        if (avatarRoleTarget === 'char') {
            if (!currentCharName) return
            if (ref === 'main') {
                delete sparkStore.avatarCards.characters[currentCharName]
            } else {
                sparkStore.avatarCards.characters[currentCharName] = { mode: 'fixed', pool: [ref], fixed: ref }
            }
        } else {
            if (!selectedPersonaName) return
            if (ref === 'main') {
                delete sparkStore.avatarCards.personas[selectedPersonaName]
            } else {
                sparkStore.avatarCards.personas[selectedPersonaName] = { mode: 'fixed', pool: [ref], fixed: ref }
            }
        }
        saveSparkAvatarCards()
        bumpChatRender()
        showToast('사진 카드 설정을 저장했어요')
    }
</script>

<div class="sp-root">
    <header class="sp-header">
        <div class="sp-title">
            <PaletteIcon size={18} />
            <span>스파크 테마 (내장 · 원본 호환)</span>
        </div>
        <div class="flex items-center gap-1.5">
            <button type="button" class="sp-chip" title="pluginCustomStorage에서 다시 불러오기" onclick={handleReloadPluginStorage}>
                <RefreshCwIcon size={13} /> 동기화
            </button>
            <button type="button" class="sp-close" aria-label="닫기" onclick={() => { minirisuPanels.sparkTheme = false }}>
                <XIcon size={20} />
            </button>
        </div>
    </header>

    {#if toastText}
        <div class="sp-toast">{toastText}</div>
    {/if}

    <!-- Master Enable Switch -->
    <div class="sp-card">
        <label class="sp-toggle-row">
            <div>
                <div class="font-bold text-sm">내장 스파크 테마 켜기</div>
                <div class="text-xs opacity-75">기존 스파크 설정(봇 테마·화자색·사진 카드)을 그대로 읽고 ParseMarkdown 정식 단계에서 그려요</div>
            </div>
            <input
                type="checkbox"
                checked={sparkStore.runtime.enabled}
                onchange={(e) => toggleBuiltIn(e.currentTarget.checked)}
            />
        </label>
    </div>

    <!-- Safe Legacy Spark Conflict Banner (S7) -->
    {#if sparkStore.runtime.enabled && (legacyConflict.plugins.length > 0 || legacyConflict.modules.length > 0)}
        <div class="sp-warn">
            <div class="flex items-start gap-2">
                <AlertTriangleIcon size={16} class="shrink-0 mt-0.5 text-amber-400" />
                <div class="flex-1 text-xs leading-relaxed">
                    <b>옛 스파크 플러그인·레이아웃 모듈이 함께 켜져 있어요</b> (중복 적용 방지)
                    {#if legacyConflict.preservedPhotoCardModules.length > 0}
                        <div class="opacity-80 mt-0.5">※ 사진 카드 모듈({legacyConflict.preservedPhotoCardModules.map((m) => m.name).join(', ')})은 에셋을 써야 하므로 자동으로 보호해요!</div>
                    {/if}
                </div>
            </div>
            <button type="button" class="sp-warn-btn" onclick={handleDisableLegacy}>
                옛 스파크만 확인 후 안전하게 끄기
            </button>
        </div>
    {/if}

    <!-- 4 Main Tabs -->
    <div class="sp-tabs">
        <button type="button" class:active={activeTab === 'skins'} onclick={() => { activeTab = 'skins' }}>
            <SparklesIcon size={14} /> 테마 ({SPARK_SKINS.length})
        </button>
        <button type="button" class:active={activeTab === 'parts'} onclick={() => { activeTab = 'parts' }}>
            <SlidersIcon size={14} /> 세부 파츠 (18)
        </button>
        <button type="button" class:active={activeTab === 'palette'} onclick={() => { activeTab = 'palette' }}>
            <UsersIcon size={14} /> 화자 색 ({sparkStore.palette.entries.length})
        </button>
        <button type="button" class:active={activeTab === 'avatar'} onclick={() => { activeTab = 'avatar' }}>
            <ImageIcon size={14} /> 사진 카드
        </button>
    </div>

{#snippet partControlRow(part: typeof SPARK_PARTS_CATALOG[number])}
    {@const gMode = getGlobalPartMode(part.id)}
    {@const bMode = getBotPartMode(currentChaId || undefined, currentCharName || undefined, currentCharAltName, part.id)}
    {@const effSrc = resolvedCfg.partSourceMap[part.id]}
    {@const effSkin = resolvedCfg.partSkinMap[part.id]}
    <div class="sp-part-row">
        <div class="sp-part-info">
            <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-sm font-medium">{part.label}</span>
                {#if scope === 'bot' && currentChar}
                    <span class="sp-src-badge" class:off={effSrc === 'off'} class:global={effSrc === 'global'}>
                        {#if effSrc === 'off'}
                            꺼짐
                        {:else if effSrc === 'global'}
                            전체 · {skinLabelOf(effSkin)}
                        {:else}
                            봇 · {skinLabelOf(effSkin)}
                        {/if}
                    </span>
                {/if}
            </div>
            <div class="text-[11px] opacity-70">{part.hint}</div>
        </div>
        {#if scope === 'global' || !currentChar}
            <div class="sp-tri">
                <button type="button" class:active={gMode === 'global'} onclick={() => handleGlobalPartMode(part.id, 'global')}>전체 테마</button>
                <button type="button" class:active={gMode === 'bot'} onclick={() => handleGlobalPartMode(part.id, 'bot')}>봇 테마</button>
                <button type="button" class:active={gMode === 'off'} class:off={gMode === 'off'} onclick={() => handleGlobalPartMode(part.id, 'off')}>끄기</button>
            </div>
        {:else}
            <div class="sp-tri">
                <button type="button" class:active={bMode === 'inherit'} onclick={() => handleBotPartMode(part.id, 'inherit')}>전체 따름</button>
                <button type="button" class:active={bMode === 'bot'} onclick={() => handleBotPartMode(part.id, 'bot')}>이 봇 테마</button>
                <button type="button" class:active={bMode === 'off'} class:off={bMode === 'off'} onclick={() => handleBotPartMode(part.id, 'off')}>끄기</button>
            </div>
        {/if}
    </div>
{/snippet}

    <div class="sp-scroll">
        {#if activeTab === 'skins' || activeTab === 'parts'}
            <div class="sp-seg">
                <button type="button" class:active={scope === 'global'} onclick={() => { scope = 'global' }}>
                    전체 기본
                </button>
                {#if currentChar}
                    <button type="button" class:active={scope === 'bot'} onclick={() => { scope = 'bot' }}>
                        이 봇 ({currentCharName})
                    </button>
                {/if}
            </div>
            {#if currentChar}
                <div class="sp-status-bar">
                    <span>
                        <b>{currentCharName}</b> 현재 테마:
                        {#if resolvedCfg.skinSource === 'bot'}
                            <span class="sp-src-badge">이 봇 전용 · {skinLabelOf(resolvedCfg.botSkinId)}</span>
                        {:else}
                            <span class="sp-src-badge global">전체 기본 · {skinLabelOf(resolvedCfg.globalSkinId)}</span>
                        {/if}
                    </span>
                    {#if resolvedCfg.usesMixedSkins}
                        <span class="sp-src-badge mix">파츠 섞어 쓰기</span>
                    {/if}
                </div>
            {/if}
            {#if scope === 'bot' && currentChar}
                <button type="button" class="sp-reset-btn" onclick={handleResetBot}>
                    <RotateCcwIcon size={13} /> 이 봇 개별 설정 초기화 (전체 기본 따르기)
                </button>
            {/if}
        {/if}

        {#if activeTab === 'skins'}
            {#if scope === 'global' && customBotSkins.length > 0}
                <div class="sp-card">
                    <div class="flex items-center justify-between gap-2">
                        <button type="button" class="sp-section-title text-left flex-1" onclick={() => { showCustomBotList = !showCustomBotList }}>
                            개별 테마가 지정된 봇 ({customBotSkins.length}개) {showCustomBotList ? '▴' : '▾'}
                        </button>
                        <button type="button" class="sp-chip text-xs" onclick={handleClearAllBotSkins}>
                            전부 전체 따르기로
                        </button>
                    </div>
                    <div class="text-[11px] opacity-70">
                        개별 테마가 지정된 봇은 '봇 테마' 파츠에서 자기 테마를 써요. 전체 기본 테마로 통일하려면 여기서 풀 수 있어요.
                    </div>
                    {#if showCustomBotList}
                        <div class="flex flex-col gap-1 max-h-40 overflow-y-auto">
                            {#each customBotSkins as entry, eIdx (entry.keyType + ':' + entry.key + ':' + eIdx)}
                                <div class="sp-palette-row">
                                    <span class="text-xs font-semibold truncate flex-1">{entry.displayName}</span>
                                    <span class="text-[11px] opacity-75 truncate max-w-[42%]">{skinLabelOf(entry.skinId)}</span>
                                    <button type="button" class="text-red-400 p-1" title="전체 기본 따르기로 변경" onclick={() => handleClearSingleBotSkin(entry)}>
                                        <XIcon size={13} />
                                    </button>
                                </div>
                            {/each}
                        </div>
                    {/if}
                </div>
            {/if}

            <div class="sp-search">
                <SearchIcon size={14} />
                <input type="text" placeholder="스킨 이름 검색 (예: 카즈키, 고죠, 포켓몬...)" bind:value={skinQuery} />
            </div>
            <div class="sp-skin-list">
                {#if scope === 'bot' && currentChar && !skinQuery.trim()}
                    <button
                        type="button"
                        class="sp-skin-item"
                        class:active={resolvedCfg.skinSource === 'global'}
                        onclick={() => handlePickSkin(null)}
                    >
                        <span class="sp-skin-label">✦ 전체 기본 따르기 (현재: {skinLabelOf(resolvedCfg.globalSkinId)})</span>
                        <span class="sp-skin-desc">이 봇의 전용 테마를 풀고 전체 기본 테마를 따라가요</span>
                    </button>
                {/if}
                {#each filteredSkins as skin (skin.id)}
                    {@const isActive = scope === 'global'
                        ? sparkStore.runtime.defaultSkinId === skin.id
                        : resolvedCfg.skinSource === 'bot' && resolvedCfg.botSkinId === skin.id}
                    <button
                        type="button"
                        class="sp-skin-item"
                        class:active={isActive}
                        onclick={() => handlePickSkin(skin.id)}
                    >
                        <span class="sp-skin-label">{skin.label}</span>
                        <span class="sp-skin-desc">{skin.description}</span>
                    </button>
                {/each}
            </div>
        {:else if activeTab === 'parts'}
            <!-- 3-Way Color Controls -->
            <div class="sp-card">
                <div class="sp-section-title">1. 색상 3분리 (어두운 배경 + 밝은 대사창 겹침 방지!)</div>
                {#each SPARK_PARTS_CATALOG.filter((p) => p.group === 'color') as part (part.id)}
                    {@render partControlRow(part)}
                {/each}
            </div>

            <!-- MINIRisu World Chrome Granular Controls -->
            <div class="sp-card">
                <div class="sp-section-title">2. 미니리스 화면 · 연출 세부 꾸미기</div>
                {#each SPARK_PARTS_CATALOG.filter((p) => p.group === 'world') as part (part.id)}
                    {@render partControlRow(part)}
                {/each}
            </div>

            <!-- Original 8 Spark Skin Parts -->
            <div class="sp-card">
                <div class="sp-section-title">3. 메시지 세부 파츠 (스파크 원본 8종)</div>
                {#each SPARK_PARTS_CATALOG.filter((p) => p.group === 'skin') as part (part.id)}
                    {@render partControlRow(part)}
                {/each}
            </div>
        {:else if activeTab === 'palette'}
            <!-- Reading & TTS Options -->
            <div class="sp-card">
                <div class="sp-section-title">읽기 · 원문 병기 · 음성 연동</div>
                <div class="sp-part-row">
                    <span class="text-sm font-medium">원문 병기 ("외국어" (한국어))</span>
                    <div class="sp-tri">
                        <button type="button" class:active={sparkStore.palette.bilingualMode !== 'original' && sparkStore.palette.bilingualMode !== 'translation'} onclick={() => { sparkStore.palette.bilingualMode = 'parallel'; saveSparkPalette() }}>함께</button>
                        <button type="button" class:active={sparkStore.palette.bilingualMode === 'original'} onclick={() => { sparkStore.palette.bilingualMode = 'original'; saveSparkPalette() }}>원문만</button>
                        <button type="button" class:active={sparkStore.palette.bilingualMode === 'translation'} onclick={() => { sparkStore.palette.bilingualMode = 'translation'; saveSparkPalette() }}>번역만</button>
                    </div>
                </div>
                <label class="sp-toggle-row">
                    <span>나레이션 속 대사 떼어 보기 (r069)</span>
                    <input type="checkbox" checked={sparkStore.palette.splitInlineDialogue} onchange={(e) => {
                        sparkStore.palette.splitInlineDialogue = e.currentTarget.checked
                        saveSparkPalette()
                    }} />
                </label>
                <label class="sp-toggle-row">
                    <span>S2D.TTS 음성 점 표시</span>
                    <input type="checkbox" checked={sparkStore.palette.ttsDots} onchange={(e) => {
                        sparkStore.palette.ttsDots = e.currentTarget.checked
                        saveSparkPalette()
                    }} />
                </label>
            </div>

            <!-- User Aliases (Exact match, zero hardcoded substring!) -->
            <div class="sp-card">
                <div class="sp-section-title">내 이름 별명 (정확 일치만 분홍 적용)</div>
                <div class="flex gap-1.5">
                    <input class="sp-input" type="text" placeholder="예: 정민, 시노자키..." bind:value={newUserAlias} onkeydown={(e) => { if (e.key === 'Enter') addUserAlias() }} />
                    <button type="button" class="sp-btn-primary" onclick={addUserAlias}><PlusIcon size={15} /></button>
                </div>
                <div class="flex flex-wrap gap-1.5 mt-1">
                    {#each sparkStore.skins.userAliases as alias, uIdx (alias + ':' + uIdx)}
                        <span class="sp-tag">
                            {alias}
                            <button type="button" onclick={() => removeUserAlias(alias)}><XIcon size={11} /></button>
                        </span>
                    {/each}
                </div>
            </div>

            <!-- Speaker Color Groups -->
            <div class="sp-card">
                <div class="sp-section-title">화자 고정 색상 그룹 ({sparkStore.palette.entries.length}개)</div>
                <div class="flex gap-1.5 items-center">
                    <input type="color" class="w-9 h-9 rounded border border-darkborderc bg-transparent" bind:value={newGroupColor} />
                    <input class="sp-input" type="text" placeholder="이름·별명 (쉼표로 구분: 고죠, 사토루)" bind:value={newGroupNames} onkeydown={(e) => { if (e.key === 'Enter') addPaletteGroup() }} />
                    <button type="button" class="sp-btn-primary" onclick={addPaletteGroup}><PlusIcon size={15} /></button>
                </div>
                <div class="flex flex-col gap-1.5 mt-1">
                    {#each sparkStore.palette.entries as entry, idx (idx)}
                        <div class="sp-palette-row">
                            <input
                                type="color"
                                class="w-7 h-7 rounded border-0 bg-transparent shrink-0"
                                value={entry.color}
                                onchange={(e) => {
                                    entry.color = e.currentTarget.value.toUpperCase()
                                    saveSparkPalette()
                                    bumpChatRender()
                                }}
                            />
                            <span class="flex-1 text-xs truncate">{entry.names.join(', ')}</span>
                            <button type="button" class="text-red-400 p-1" onclick={() => removePaletteGroup(idx)}>
                                <Trash2Icon size={14} />
                            </button>
                        </div>
                    {/each}
                </div>
            </div>
        {:else if activeTab === 'avatar'}
            <!-- Character / Persona Photo Card Picker (supports 스파크 사진 카드 module assets!) -->
            <div class="sp-card">
                <div class="sp-section-title">사진 카드 설정 (봇 에셋 · 감정 · 스파크 사진 카드 모듈 지원)</div>
                <div class="sp-seg">
                    <button type="button" class:active={avatarRoleTarget === 'char'} onclick={() => { avatarRoleTarget = 'char' }}>
                        캐릭터 ({currentCharName || '없음'})
                    </button>
                    <button type="button" class:active={avatarRoleTarget === 'user'} onclick={() => { avatarRoleTarget = 'user' }}>
                        페르소나
                    </button>
                </div>
                {#if avatarRoleTarget === 'user'}
                    <select class="sp-input" bind:value={selectedPersonaName}>
                        {#each DBState.db.personas ?? [] as p, pIdx ((p.id || p.name || 'p') + ':' + pIdx)}
                            <option value={p.name}>{p.name}</option>
                        {/each}
                    </select>
                {/if}
                <div class="sp-avatar-current">
                    <div class="sp-avatar-current-thumb">
                        {#if currentAvatarItem?.srcPath && avatarPreviewUrls[currentAvatarItem.srcPath]}
                            <img src={avatarPreviewUrls[currentAvatarItem.srcPath]} alt={currentAvatarItem.label} />
                        {:else}
                            <ImageIcon size={22} class="opacity-45" />
                        {/if}
                    </div>
                    <div class="min-w-0 flex-1">
                        <div class="text-xs opacity-70">현재 적용된 사진 카드</div>
                        <div class="text-sm font-bold truncate">{currentAvatarItem?.label ?? currentAvatarRef}</div>
                        <div class="text-[11px] opacity-65 truncate">{currentAvatarItem?.group ?? currentAvatarRef}</div>
                    </div>
                </div>
                <div class="sp-search">
                    <SearchIcon size={15} class="opacity-60" />
                    <input type="text" placeholder="사진 이름 · 모듈 이름 검색..." bind:value={avatarQuery} oninput={() => { avatarVisibleLimit = 48 }} />
                </div>
                <div class="sp-avatar-grid">
                    {#each displayedAvatarAssets as item, aIdx (item.ref + ':' + aIdx)}
                        <button
                            type="button"
                            class="sp-avatar-card"
                            class:active={currentAvatarRef === item.ref}
                            onclick={() => setAvatarCardRef(item.ref)}
                        >
                            <div class="sp-avatar-thumb">
                                {#if item.srcPath && avatarPreviewUrls[item.srcPath]}
                                    <img src={avatarPreviewUrls[item.srcPath]} alt={item.label} loading="lazy" />
                                {:else}
                                    <ImageIcon size={20} class="opacity-40" />
                                {/if}
                            </div>
                            <span class="sp-avatar-label">{item.label}</span>
                            <span class="sp-avatar-group">{item.group}</span>
                        </button>
                    {/each}
                </div>
                {#if filteredAvatarAssets.length > avatarVisibleLimit}
                    <button type="button" class="sp-reset-btn" onclick={() => { avatarVisibleLimit += 48 }}>
                        더 보기 ({displayedAvatarAssets.length} / {filteredAvatarAssets.length})
                    </button>
                {/if}
            </div>
        {/if}
    </div>
</div>

<style>
    .sp-root { position: fixed; inset: 0; z-index: 65; background: var(--risu-theme-bgcolor); color: var(--risu-theme-textcolor); display: flex; flex-direction: column; padding: 10px 14px calc(14px + env(safe-area-inset-bottom, 0px)); gap: 10px; }
    .sp-header { display: flex; align-items: center; justify-content: space-between; padding-bottom: 8px; border-bottom: 1px solid var(--risu-theme-darkborderc); }
    .sp-title { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 15px; }
    .sp-close { width: 34px; height: 34px; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; color: var(--risu-theme-textcolor2); }
    .sp-chip { display: inline-flex; align-items: center; gap: 4px; padding: 5px 9px; border-radius: 8px; font-size: 12px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); }
    .sp-toast { padding: 8px 12px; border-radius: 8px; font-size: 12px; background: rgba(96, 165, 250, 0.16); }
    .sp-warn { padding: 10px 12px; border-radius: 10px; border: 1px solid rgba(251, 191, 36, 0.45); background: rgba(251, 191, 36, 0.12); display: flex; flex-direction: column; gap: 8px; }
    .sp-warn-btn { padding: 7px 10px; border-radius: 7px; font-size: 12px; font-weight: 600; background: rgba(251, 191, 36, 0.25); border: 1px solid rgba(251, 191, 36, 0.5); }
    .sp-tabs { display: flex; gap: 5px; overflow-x: auto; scrollbar-width: none; }
    .sp-tabs button { display: inline-flex; align-items: center; gap: 5px; padding: 7px 11px; border-radius: 8px; font-size: 12px; white-space: nowrap; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor2); }
    .sp-tabs button.active { background: var(--risu-theme-selected); border-color: var(--risu-theme-selected); color: var(--risu-theme-textcolor); font-weight: 600; }
    .sp-scroll { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }
    .sp-card { padding: 11px 12px; border-radius: 10px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); display: flex; flex-direction: column; gap: 9px; }
    .sp-section-title { font-size: 12px; font-weight: 700; color: var(--risu-theme-textcolor2); }
    .sp-toggle-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 13px; cursor: pointer; }
    .sp-toggle-row input[type="checkbox"] { width: 18px; height: 18px; flex-shrink: 0; }
    .sp-seg { display: flex; border-radius: 8px; overflow: hidden; border: 1px solid var(--risu-theme-darkborderc); }
    .sp-seg button { flex: 1; padding: 8px; font-size: 13px; background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor2); }
    .sp-seg button.active { background: var(--risu-theme-selected); color: var(--risu-theme-textcolor); font-weight: 600; }
    .sp-reset-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; padding: 7px; border-radius: 8px; font-size: 12px; border: 1px solid var(--risu-theme-darkborderc); color: var(--risu-theme-textcolor2); }
    .sp-search { display: flex; align-items: center; gap: 7px; padding: 0 10px; height: 38px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); }
    .sp-search input { flex: 1; background: transparent; border: 0; outline: none; color: var(--risu-theme-textcolor); font-size: 13px; }
    .sp-skin-list { display: flex; flex-direction: column; gap: 6px; max-height: 56vh; overflow-y: auto; }
    .sp-avatar-current { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 9px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-bgcolor); }
    .sp-avatar-current-thumb { width: 52px; height: 52px; border-radius: 7px; overflow: hidden; flex-shrink: 0; background: var(--risu-theme-darkbg); display: flex; align-items: center; justify-content: center; border: 1px solid var(--risu-theme-darkborderc); }
    .sp-avatar-current-thumb img { width: 100%; height: 100%; object-fit: cover; object-position: center 20%; }
    .sp-avatar-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; max-height: 50vh; overflow-y: auto; padding-right: 2px; }
    .sp-avatar-card { display: flex; flex-direction: column; gap: 4px; padding: 6px; border-radius: 9px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-bgcolor); text-align: left; min-width: 0; }
    .sp-avatar-card.active { border-color: #60a5fa; background: rgba(96, 165, 250, 0.16); box-shadow: 0 0 0 1px rgba(96, 165, 250, 0.45); }
    .sp-avatar-thumb { width: 100%; aspect-ratio: 16 / 10; border-radius: 6px; overflow: hidden; background: var(--risu-theme-darkbg); display: flex; align-items: center; justify-content: center; }
    .sp-avatar-thumb img { width: 100%; height: 100%; object-fit: cover; object-position: center 20%; }
    .sp-avatar-label { font-size: 12px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sp-avatar-group { font-size: 10px; color: var(--risu-theme-textcolor2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sp-skin-item { display: flex; flex-direction: column; gap: 2px; padding: 9px 11px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-bgcolor); text-align: left; }
    .sp-skin-item.active { border-color: #60a5fa; background: rgba(96, 165, 250, 0.14); }
    .sp-skin-label { font-size: 13px; font-weight: 700; }
    .sp-skin-desc { font-size: 11px; color: var(--risu-theme-textcolor2); }
    .sp-input { flex: 1; min-width: 0; padding: 7px 10px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-bgcolor); color: var(--risu-theme-textcolor); font-size: 13px; }
    .sp-btn-primary { width: 36px; height: 36px; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; background: var(--risu-theme-selected); color: var(--risu-theme-textcolor); flex-shrink: 0; }
    .sp-tag { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 999px; font-size: 12px; background: rgba(243, 169, 196, 0.18); border: 1px solid rgba(243, 169, 196, 0.45); color: #f8c6d8; }
    .sp-palette-row { display: flex; align-items: center; gap: 8px; padding: 5px 8px; border-radius: 8px; background: var(--risu-theme-bgcolor); border: 1px solid var(--risu-theme-darkborderc); }
    .sp-status-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; padding: 7px 10px; border-radius: 8px; font-size: 12px; background: var(--risu-theme-darkbg); border: 1px solid var(--risu-theme-darkborderc); }
    .sp-part-row { display: flex; flex-direction: column; gap: 6px; padding: 4px 0; border-bottom: 1px solid rgba(255,255,255,0.06); }
    .sp-part-row:last-child { border-bottom: 0; padding-bottom: 0; }
    .sp-part-info { display: flex; flex-direction: column; gap: 2px; }
    .sp-tri { display: flex; border-radius: 7px; overflow: hidden; border: 1px solid var(--risu-theme-darkborderc); }
    .sp-tri button { flex: 1; padding: 6px 4px; font-size: 11px; font-weight: 600; background: var(--risu-theme-bgcolor); color: var(--risu-theme-textcolor2); transition: background 0.12s, color 0.12s; }
    .sp-tri button.active { background: var(--risu-theme-selected); color: var(--risu-theme-textcolor); }
    .sp-tri button.active.off { background: rgba(239, 68, 68, 0.25); color: #fca5a5; }
    .sp-src-badge { display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 700; background: rgba(96, 165, 250, 0.18); color: #93c5fd; }
    .sp-src-badge.global { background: rgba(167, 139, 250, 0.18); color: #c4b5fd; }
    .sp-src-badge.mix { background: rgba(52, 211, 153, 0.18); color: #6ee7b7; }
    .sp-src-badge.off { background: rgba(239, 68, 68, 0.16); color: #fca5a5; }
</style>
