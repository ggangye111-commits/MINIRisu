<script lang="ts">
    // MINIRisu Built-in Spark Theme Settings Panel
    // Visual style selected by Jeongmin:
    //  - Option A (Original Spark pastel watercolor + angled gem-cut tiles & one-tap part chips)
    //  - + Option C's live real-CSS Spark message preview bar on top!
    import { untrack } from "svelte";
    import {
        AlertTriangleIcon,
        ChevronDownIcon,
        ChevronUpIcon,
        ImageIcon,
        PlusIcon,
        RefreshCwIcon,
        RotateCcwIcon,
        SearchIcon,
        Trash2Icon,
        XIcon,
    } from "@lucide/svelte";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { autoLoadMore } from "src/ts/gui/infiniteScrollAction";
    import { alertConfirm } from "src/ts/alert";
    import { ensurePreviewSkinLoaded, SPARK_SKINS } from "src/ts/spark/sparkSkins";
    import {
        readingModeState,
        setBreathSplitEnabled,
        setSparkReadingMode,
        setVnTypewriterSpeed,
    } from "src/ts/spark/sparkReadingMode.svelte";
    import { getSparkWorldPack } from "src/ts/spark/sparkWorldPacks";
    import { hasAftertoneCutin, previewSparkCutin } from "src/ts/spark/sparkCutins.svelte";
    import PersonaBindBar from "./PersonaBindBar.svelte";
    import {
        clearAllBotSkins,
        detectLegacySparkConflicts,
        disableConfirmedLegacySpark,
        ensureSparkLoaded,
        getBotIdentity,
        hasBotOwnPartSettings,
        isGlobalPartEnabled,
        listBotsWithCustomSkins,
        reloadSparkFromPluginStorage,
        resetBotOverrides,
        resolveSparkConfigForBot,
        saveSparkAvatarCards,
        saveSparkPalette,
        saveSparkRuntime,
        saveSparkSkins,
        setBotOwnPartSettings,
        setBotSkin,
        SPARK_PARTS_CATALOG,
        sparkStore,
        toggleSparkPartForScope,
        triggerSparkUiRefresh,
        type SparkAvatarRoleConfig,
        type SparkPartId,
    } from "src/ts/spark/sparkSettings.svelte";
    import { renderBilingualDialogueBody, renderInlineQuotes } from "src/ts/spark/sparkEngine";
    import { moduleUpdate } from "src/ts/process/modules";
    import { loadPlugins } from "src/ts/plugins/plugins.svelte";
    import { getFileSrc } from "src/ts/globalApi.svelte";

    let currentChar = $derived(
        $selectedCharID >= 0 && DBState.db.characters?.[$selectedCharID]?.type === 'character'
            ? DBState.db.characters[$selectedCharID]
            : null
    )
    let botIdentity = $derived(getBotIdentity(currentChar))
    let currentChaId = $derived(botIdentity.chaId ?? '')
    let currentCharName = $derived(botIdentity.primaryName ?? '')
    let currentCharAltName = $derived(botIdentity.altName)

    // Always open on 'bot' tab whenever a character is selected (even when opened via Settings -> MINIRisu!)
    let scope = $state<'bot' | 'global'>(
        $selectedCharID >= 0 && DBState.db.characters?.[$selectedCharID]?.type === 'character' ? 'bot' : 'global'
    )
    let activeTab = $state<'skins' | 'parts' | 'palette' | 'avatar'>('skins')
    let showPreview = $state(true)
    let skinQuery = $state('')
    let showCustomBotList = $state(false)
    let toastText = $state('')

    let resolvedBotCfg = $derived.by(() => {
        sparkStore.revision
        return resolveSparkConfigForBot(currentChaId || undefined, currentCharName || undefined, currentCharAltName)
    })

    let botUsesOwnParts = $derived.by(() => {
        sparkStore.revision
        return hasBotOwnPartSettings(currentChaId || undefined, currentCharName || undefined, currentCharAltName)
    })

    // Preview reflects whichever scope ('bot' vs 'global') Jeongmin is actively editing!
    let previewSkinId = $derived.by(() => {
        sparkStore.revision
        if (scope === 'bot' && currentChar) return resolvedBotCfg.skinId
        return sparkStore.runtime.defaultSkinId || 'star'
    })

    // The cut-in this scope would play: the bot's own cut-in part skin if it has one, else the preview skin.
    let cutinSkinId = $derived.by(() => {
        sparkStore.revision
        if (scope === 'bot' && currentChar) return resolvedBotCfg.partSkinMap.dailyCutin ?? resolvedBotCfg.skinId
        return previewSkinId
    })

    let previewParts = $derived.by((): Record<SparkPartId, boolean> => {
        sparkStore.revision
        if (scope === 'bot' && currentChar) return resolvedBotCfg.parts
        const map = {} as Record<SparkPartId, boolean>
        for (const def of SPARK_PARTS_CATALOG) {
            map[def.id] = isGlobalPartEnabled(def.id)
        }
        return map
    })

    let previewOffClassString = $derived.by(() => {
        const list: string[] = []
        for (const def of SPARK_PARTS_CATALOG) {
            if (!previewParts[def.id] && def.cssOffClass) {
                list.push(`x-risu-${def.cssOffClass}`)
            }
        }
        return list.join(' ')
    })

    $effect(() => {
        void ensureSparkLoaded()
    })

    $effect(() => {
        const id = previewSkinId
        void ensurePreviewSkinLoaded(id)
    })

    let previewSampleNarrationHtml = $derived.by(() => {
        const raw = '창밖 불빛이 스미는 방 안, 『기다렸어』라는 듯 시선이 조용히 머물렀다. <em>숨결이 조금 가까워진다.</em>'
        return renderInlineQuotes(raw).replace(/\b(spark-[\w-]+)/g, 'x-risu-$1')
    })

    let previewSampleDialogueHtml = $derived.by(() => {
        sparkStore.revision
        const raw = '「そっか。ならちょうどよかった。」 (그렇구나. 그럼 마침 잘됐네.)'
        return renderBilingualDialogueBody(raw, sparkStore.palette.bilingualMode, false, '#7EB6FF', 215)
            .replace(/\b(spark-[\w-]+)/g, 'x-risu-$1')
    })

    let customBotSkins = $derived.by(() => {
        sparkStore.revision
        return listBotsWithCustomSkins()
    })

    let legacyConflict = $derived.by(() => {
        sparkStore.revision
        return detectLegacySparkConflicts()
    })

    function skinLabelOf(skinId: string | null | undefined): string {
        if (!skinId) return '없음'
        return SPARK_SKINS.find((s) => s.id === skinId)?.label ?? skinId
    }

    function skinDescOf(skinId: string | null | undefined): string {
        if (!skinId) return ''
        return SPARK_SKINS.find((s) => s.id === skinId)?.description ?? ''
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

    function showToast(msg: string) {
        toastText = msg
        setTimeout(() => { if (toastText === msg) toastText = '' }, 2600)
    }

    function toggleBuiltIn(next: boolean) {
        sparkStore.runtime.enabled = next
        saveSparkRuntime()
    }

    function handlePickSkin(skinId: string | null) {
        if (scope === 'global' || !currentChar) {
            if (!skinId) return
            sparkStore.runtime.defaultSkinId = skinId
            saveSparkRuntime()
            showToast(`전체 기본 테마: ${skinLabelOf(skinId)}`)
        } else {
            setBotSkin(currentChaId || undefined, currentCharName || undefined, skinId, currentCharAltName)
            showToast(skinId ? `${currentCharName} 테마: ${skinLabelOf(skinId)}` : `${currentCharName}: 전체 기본 따르기`)
        }
    }

    function handleTapPart(partId: SparkPartId) {
        toggleSparkPartForScope(
            scope === 'bot' && currentChar ? 'bot' : 'global',
            partId,
            currentChaId || undefined,
            currentCharName || undefined,
            currentCharAltName,
        )
    }

    function handleToggleBotOwnParts(checked: boolean) {
        if (!currentChar) return
        setBotOwnPartSettings(currentChaId || undefined, currentCharName || undefined, checked, currentCharAltName)
    }

    function handleResetBot() {
        if (!currentChar) return
        resetBotOverrides(currentChaId || undefined, currentCharName || undefined, currentCharAltName)
        showToast(`${currentCharName}의 개별 테마·파츠 설정을 초기화했어요`)
    }

    async function handleClearAllBotSkins() {
        const count = customBotSkins.length
        if (count === 0) return
        const ok = await alertConfirm(
            `개별 테마가 지정된 봇 ${count}개를 모두「전체 기본 따르기」로 바꿀까요?\n(화자 색과 사진 카드 설정은 그대로 유지됩니다.)`
        )
        if (!ok) return
        const cleared = clearAllBotSkins()
        showToast(`봇 ${cleared}개를 전체 기본 따르기로 바꿨어요`)
    }

    function handleClearSingleBotSkin(entry: { chaId?: string; name?: string; displayName: string }) {
        setBotSkin(entry.chaId, entry.name, null)
        showToast(`${entry.displayName}: 전체 기본 따르기`)
    }

    async function handleReloadPluginStorage() {
        const stats = await reloadSparkFromPluginStorage()
        triggerSparkUiRefresh()
        showToast(`동기화 완료 · 봇 테마 ${stats.botSkinsCount}개 · 화자 ${stats.paletteGroupsCount}그룹 · 사진 ${stats.avatarCardsCount}개`)
    }

    async function handleDisableLegacy() {
        const c = legacyConflict
        if (c.plugins.length === 0 && c.modules.length === 0) return
        const lines: string[] = []
        if (c.plugins.length > 0) lines.push(`플러그인: ${c.plugins.map((p) => p.displayName).join(', ')}`)
        if (c.modules.length > 0) lines.push(`레이아웃 모듈: ${c.modules.map((m) => m.name).join(', ')}`)
        if (c.preservedPhotoCardModules.length > 0) {
            lines.push(`\n※ 사진 카드 모듈(${c.preservedPhotoCardModules.map((m) => m.name).join(', ')})은 안전하게 켜 둡니다.`)
        }
        const ok = await alertConfirm(`옛 스파크 플러그인·레이아웃 모듈을 완전히 끌까요?\n\n${lines.join('\n')}`)
        if (!ok) return
        const res = disableConfirmedLegacySpark(c)
        if (res.pluginsOff > 0) {
            // Unload live legacy Spark plugin handlers immediately so they stop intercepting messages!
            await loadPlugins()
        }
        moduleUpdate()
        sparkStore.revision++
        triggerSparkUiRefresh()
        showToast(`옛 스파크 종료 완료 (플러그인 ${res.pluginsOff}개 · 모듈 ${res.modulesOff}개)`)
    }

    // ------------------------------------------------------------------ Bot Speaker Aliases (for char cue detection)
    let newCharAlias = $state('')
    let currentCharAliases = $derived.by(() => {
        sparkStore.revision
        if (!currentCharName) return []
        return sparkStore.skins.charAliases[currentCharName] ?? []
    })

    function addCharAlias() {
        const clean = newCharAlias.trim()
        if (!clean || !currentCharName) return
        const prev = sparkStore.skins.charAliases[currentCharName] ?? []
        if (!prev.includes(clean)) {
            sparkStore.skins.charAliases = {
                ...sparkStore.skins.charAliases,
                [currentCharName]: [...prev, clean],
            }
            saveSparkSkins()
        }
        newCharAlias = ''
    }

    function removeCharAlias(alias: string) {
        if (!currentCharName) return
        const next = (sparkStore.skins.charAliases[currentCharName] ?? []).filter((a) => a !== alias)
        if (next.length > 0) {
            sparkStore.skins.charAliases = { ...sparkStore.skins.charAliases, [currentCharName]: next }
        } else {
            const copy = { ...sparkStore.skins.charAliases }
            delete copy[currentCharName]
            sparkStore.skins.charAliases = copy
        }
        saveSparkSkins()
    }

    // ------------------------------------------------------------------ Tab 3: Speaker Palette & User Aliases
    let paletteSearch = $state('')
    let newGroupNames = $state('')
    let newGroupColor = $state('#7EB6FF')
    let newUserAlias = $state('')

    const NEUTRAL_SWATCHES = ['#383E4C', '#525B6E', '#6E788C', '#8C96AA', '#AEB7C8', '#CFD6E3', '#ECEFF5']

    let filteredPaletteEntries = $derived.by(() => {
        const q = paletteSearch.trim().toLowerCase()
        return sparkStore.palette.entries
            .map((entry, index) => ({ entry, index }))
            .filter(({ entry }) => !q || entry.names.some((n) => n.toLowerCase().includes(q)))
    })

    function addPaletteGroup() {
        const names = newGroupNames.split(/[,，]/).map((s) => s.trim()).filter(Boolean)
        if (names.length === 0) return
        sparkStore.palette.entries = [{ names, color: newGroupColor.toUpperCase() }, ...sparkStore.palette.entries]
        saveSparkPalette()
        newGroupNames = ''
    }

    function removePaletteGroup(idx: number) {
        sparkStore.palette.entries = sparkStore.palette.entries.filter((_, i) => i !== idx)
        saveSparkPalette()
    }

    function addUserAlias() {
        const clean = newUserAlias.trim()
        if (!clean) return
        if (!sparkStore.skins.userAliases.includes(clean)) {
            sparkStore.skins.userAliases = [...sparkStore.skins.userAliases, clean]
            saveSparkSkins()
        }
        newUserAlias = ''
    }

    function removeUserAlias(alias: string) {
        sparkStore.skins.userAliases = sparkStore.skins.userAliases.filter((a) => a !== alias)
        saveSparkSkins()
    }

    // ------------------------------------------------------------------ Tab 4: Character x Persona Avatar Cards (Random Pool + Fixed + Pair)
    let avatarRoleTarget = $state<'char' | 'user'>('char')
    let selectedPersonaName = $state(DBState.db.personas?.[DBState.db.selectedPersona ?? 0]?.name ?? '')
    let avatarScopeMode = $state<'general' | 'pair'>('general')
    let avatarQuery = $state('')
    let avatarChosenOnly = $state(false)
    let avatarVisibleLimit = $state(48)
    let avatarPreviewUrls = $state<Record<string, string>>({})
    const loadingAvatarPaths = new Set<string>()

    let pairKey = $derived(JSON.stringify([currentCharName, selectedPersonaName]))

    let activeAvatarCfg = $derived.by((): SparkAvatarRoleConfig => {
        sparkStore.revision
        if (avatarScopeMode === 'pair' && currentCharName && selectedPersonaName) {
            const p = sparkStore.avatarCards.pairs[pairKey]?.[avatarRoleTarget]
            if (p) return p
        }
        if (avatarRoleTarget === 'char') {
            return sparkStore.avatarCards.characters[currentCharName] ?? { mode: 'fixed', pool: ['main'], fixed: 'main' }
        }
        return sparkStore.avatarCards.personas[selectedPersonaName] ?? { mode: 'fixed', pool: ['main'], fixed: 'main' }
    })

    function updateAvatarCfg(mutator: (draft: SparkAvatarRoleConfig) => SparkAvatarRoleConfig | null) {
        const base: SparkAvatarRoleConfig = {
            mode: activeAvatarCfg.mode === 'random' ? 'random' : 'fixed',
            pool: [...(activeAvatarCfg.pool?.length ? activeAvatarCfg.pool : ['main'])],
            fixed: activeAvatarCfg.fixed || 'main',
        }
        const next = mutator(base)
        if (avatarScopeMode === 'pair' && currentCharName && selectedPersonaName) {
            const existingPair = { ...(sparkStore.avatarCards.pairs[pairKey] ?? {}) }
            if (!next || (next.mode === 'fixed' && next.fixed === 'main')) {
                delete existingPair[avatarRoleTarget]
            } else {
                existingPair[avatarRoleTarget] = next
            }
            if (existingPair.char || existingPair.user) {
                sparkStore.avatarCards.pairs[pairKey] = existingPair
            } else {
                delete sparkStore.avatarCards.pairs[pairKey]
            }
        } else if (avatarRoleTarget === 'char') {
            if (!currentCharName) return
            if (!next || (next.mode === 'fixed' && next.fixed === 'main')) {
                delete sparkStore.avatarCards.characters[currentCharName]
            } else {
                sparkStore.avatarCards.characters[currentCharName] = next
            }
        } else {
            if (!selectedPersonaName) return
            if (!next || (next.mode === 'fixed' && next.fixed === 'main')) {
                delete sparkStore.avatarCards.personas[selectedPersonaName]
            } else {
                sparkStore.avatarCards.personas[selectedPersonaName] = next
            }
        }
        saveSparkAvatarCards()
    }

    function setAvatarMode(mode: 'fixed' | 'random') {
        updateAvatarCfg((d) => {
            d.mode = mode
            if (mode === 'random' && d.pool.length === 0) d.pool = [d.fixed || 'main']
            return d
        })
    }

    function tapAvatarTile(ref: string) {
        updateAvatarCfg((d) => {
            if (d.mode === 'fixed') {
                d.fixed = ref
                d.pool = [ref]
                return d
            }
            if (d.pool.includes(ref)) {
                const filtered = d.pool.filter((r) => r !== ref)
                d.pool = filtered.length > 0 ? filtered : ['main']
            } else {
                d.pool = [...d.pool, ref]
            }
            return d
        })
    }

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
                    pushUnique(`modasset:${ns}:${a[0]}`, `${a[0]}`, m.name || '모듈', String(a[1] ?? ''))
                }
            }
        }
        return list
    })

    let chosenRefSet = $derived(
        activeAvatarCfg.mode === 'random'
            ? new Set(activeAvatarCfg.pool)
            : new Set([activeAvatarCfg.fixed || 'main'])
    )

    let filteredAvatarAssets = $derived.by(() => {
        const q = avatarQuery.trim().toLowerCase()
        return availableAvatarAssets.filter((item) => {
            if (avatarChosenOnly && !chosenRefSet.has(item.ref)) return false
            if (!q) return true
            return item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q)
        })
    })

    let displayedAvatarAssets = $derived(filteredAvatarAssets.slice(0, avatarVisibleLimit))

    $effect(() => {
        if (activeTab !== 'avatar') return
        const items = displayedAvatarAssets
        untrack(() => {
            for (const item of items) {
                if (item.srcPath) requestAvatarPreview(item.srcPath)
            }
        })
    })
</script>

<div class="sp-pastel-root">
    <!-- Top Header -->
    <header class="sp-top-bar">
        <div class="sp-brand">
            <span class="sp-gem-icon"></span>
            <span class="sp-brand-title">스파크 테마</span>
            <label class="sp-master-pill">
                <input
                    type="checkbox"
                    checked={sparkStore.runtime.enabled}
                    onchange={(e) => toggleBuiltIn(e.currentTarget.checked)}
                />
                <span>{sparkStore.runtime.enabled ? '켜짐' : '꺼짐'}</span>
            </label>
        </div>
        <div class="sp-top-actions">
            <button type="button" class="sp-top-btn" onclick={() => { showPreview = !showPreview }}>
                미리보기 {#if showPreview}<ChevronUpIcon size={13} />{:else}<ChevronDownIcon size={13} />{/if}
            </button>
            <button type="button" class="sp-top-btn" title="저장소 동기화" onclick={handleReloadPluginStorage}>
                <RefreshCwIcon size={13} />
            </button>
            <button type="button" class="sp-close-btn" aria-label="닫기" onclick={() => { minirisuPanels.sparkTheme = false }}>
                <XIcon size={19} />
            </button>
        </div>
    </header>

    {#if toastText}
        <div class="sp-toast">{toastText}</div>
    {/if}

    {#if sparkStore.runtime.enabled && (legacyConflict.plugins.length > 0 || legacyConflict.modules.length > 0)}
        <div class="sp-conflict-bar">
            <div class="flex items-center gap-1.5 text-xs font-semibold text-[#7c4a15]">
                <AlertTriangleIcon size={14} class="shrink-0" />
                <span>옛 스파크가 함께 켜져 있어요</span>
            </div>
            <button type="button" class="sp-conflict-btn" onclick={handleDisableLegacy}>
                옛 스파크 끄기
            </button>
        </div>
    {/if}

    <!-- Live Real-CSS Spark Preview Stage (Option C on top of Option A!) -->
    {#if showPreview}
        <div class="sp-preview-wrap" class:sp-preview-dark-bg={!previewParts.bg}>
            <div class="sp-preview-meta">
                <span>
                    {scope === 'bot' && currentChar ? `${currentCharName} 미리보기` : '전체 기본 미리보기'}
                </span>
                <span class="sp-preview-skin-tag">{skinLabelOf(previewSkinId)}</span>
            </div>
            <div class="chattext sp-preview-stage">
                <section class="x-risu-ssp-message x-risu-ssp-skin-{previewSkinId} x-risu-ssp-message-char x-risu-ssp-message-current {previewOffClassString}" style="margin:0;width:100%;padding:0.65rem 0.9rem 0.75rem;overflow:hidden;">
                    <span class="x-risu-ssp-ambient" aria-hidden="true"><i class="x-risu-ssp-fall x-risu-ssp-f1"></i><i class="x-risu-ssp-fall x-risu-ssp-white x-risu-ssp-f2"></i><i class="x-risu-ssp-glint x-risu-ssp-g1"></i></span>
                    <div class="x-risu-ssp-message-head">
                        <span>{currentCharName || '캐릭터'}</span>
                    </div>
                    <div class="x-risu-ssp-layout">
                        <div class="x-risu-ssp-copy">
                            <p style="margin:0 0 0.45em;">{@html previewSampleNarrationHtml}</p>
                            <div>
                                <span
                                    class="x-risu-spark-edit-cue-label x-risu-spark-speaker-char"
                                    style="--spark-label-text:#BFD9FF;--spark-accent:#7EB6FF"
                                >
                                    <span class="x-risu-spark-cue-spark" x-risu-cue-spark="dialogue"></span>
                                    <span x-risu-cue-name="1">{currentCharName || '캐릭터'}</span>
                                </span>
                                <span
                                    class="x-risu-spark-edit-cue x-risu-spark-edit-cue-dialogue x-risu-spark-edit-spoken"
                                    x-risu-cue-dialogue="1"
                                    x-risu-cue-kind="dialogue"
                                    style="--spark-accent:#7EB6FF;--spark-cue-background:rgba(126,182,255,0.16);--spark-cue-text:#F8FAFC"
                                >{@html previewSampleDialogueHtml}</span>
                            </div>
                        </div>
                    </div>
                </section>
            </div>
        </div>
    {/if}

    <!-- Clear Un-collapsible Scope Switch: [이 봇 · 이름] vs [전체 기본] -->
    <div class="sp-scope-wrap">
        {#if currentChar}
            <button
                type="button"
                class="sp-scope-btn"
                class:active={scope === 'bot'}
                onclick={() => { scope = 'bot' }}
            >
                이 봇 · {currentCharName}
            </button>
        {/if}
        <button
            type="button"
            class="sp-scope-btn"
            class:active={scope === 'global' || !currentChar}
            onclick={() => { scope = 'global' }}
        >
            전체 기본 (모든 봇)
        </button>
    </div>

    {#if scope === 'bot' && currentChar}
        <PersonaBindBar charIndex={$selectedCharID} variant="pastel" />
    {/if}

    <!-- Gem-Cut 4 Main Tabs -->
    <nav class="sp-gem-tabs">
        <button type="button" class="sp-gem-tab" class:active={activeTab === 'skins'} onclick={() => { activeTab = 'skins' }}>
            테마
        </button>
        <button type="button" class="sp-gem-tab" class:active={activeTab === 'parts'} onclick={() => { activeTab = 'parts' }}>
            부분 켜기
        </button>
        <button type="button" class="sp-gem-tab" class:active={activeTab === 'palette'} onclick={() => { activeTab = 'palette' }}>
            화자 색
        </button>
        <button type="button" class="sp-gem-tab" class:active={activeTab === 'avatar'} onclick={() => { activeTab = 'avatar' }}>
            사진 카드
        </button>
    </nav>

    <!-- Single Clean Scroll Body (No nested scroll traps!) -->
    <div class="sp-body">
        {#if activeTab === 'skins'}
            <!-- Current Selection Banner (1 concise block, just like original Spark) -->
            <div class="sp-current-banner">
                <div class="flex items-center justify-between gap-2">
                    <strong class="text-xs text-[#33486e]">
                        {#if scope === 'bot' && currentChar}
                            {#if resolvedBotCfg.skinSource === 'bot'}
                                {currentCharName} 전용 테마 · {skinLabelOf(resolvedBotCfg.botSkinId)}
                            {:else}
                                {currentCharName} · 전체 기본 따르는 중 ({skinLabelOf(resolvedBotCfg.globalSkinId)})
                            {/if}
                        {:else}
                            전체 기본 테마 · {skinLabelOf(sparkStore.runtime.defaultSkinId)}
                        {/if}
                    </strong>
                    {#if scope === 'bot' && currentChar && (resolvedBotCfg.skinSource === 'bot' || botUsesOwnParts)}
                        <button type="button" class="sp-inline-reset" onclick={handleResetBot}>
                            <RotateCcwIcon size={11} /> 초기화
                        </button>
                    {/if}
                </div>
                <small class="text-[11px] text-[#6d788d] block mt-0.5">
                    {skinDescOf(previewSkinId)}
                </small>
            </div>

            {#if scope === 'global' && customBotSkins.length > 0}
                <div class="sp-panel-box">
                    <div class="flex items-center justify-between gap-2">
                        <button type="button" class="text-xs font-bold text-[#46546d] text-left flex-1" onclick={() => { showCustomBotList = !showCustomBotList }}>
                            개별 테마가 지정된 봇 {customBotSkins.length}개 {showCustomBotList ? '▴' : '▾'}
                        </button>
                        <button type="button" class="sp-mini-btn" onclick={handleClearAllBotSkins}>
                            모두 기본 따르기로
                        </button>
                    </div>
                    {#if showCustomBotList}
                        <div class="flex flex-col gap-1 mt-2">
                            {#each customBotSkins as entry, eIdx (entry.keyType + ':' + entry.key + ':' + eIdx)}
                                <div class="sp-assigned-row">
                                    <span class="font-semibold truncate">{entry.displayName}</span>
                                    <span class="text-[#7c8699] text-[11px] truncate">{skinLabelOf(entry.skinId)}</span>
                                    <button type="button" class="sp-del-x" onclick={() => handleClearSingleBotSkin(entry)}>×</button>
                                </div>
                            {/each}
                        </div>
                    {/if}
                </div>
            {/if}

            <!-- Search -->
            <div class="sp-search-row">
                <SearchIcon size={14} class="text-[#7e889b] shrink-0" />
                <input type="search" placeholder="테마 찾기 (예: 카즈키, 고죠, 페르소나, 도감)" bind:value={skinQuery} />
                {#if skinQuery}
                    <button type="button" class="text-[#7e889b] px-1" onclick={() => { skinQuery = '' }}>×</button>
                {/if}
            </div>

            <!-- 2-Column Gem-Cut Skin Grid -->
            <div class="sp-skin-grid">
                {#if scope === 'bot' && currentChar && !skinQuery.trim()}
                    <button
                        type="button"
                        class="sp-skin-tile"
                        class:chosen={resolvedBotCfg.skinSource === 'global'}
                        onclick={() => handlePickSkin(null)}
                    >
                        <div class="flex items-center justify-between">
                            <span class="sp-swatch-dot" style="background:#9db2de;box-shadow:0 0 0 2px #eef3fc"></span>
                            {#if resolvedBotCfg.skinSource === 'global'}<span class="sp-chosen-mark">✦</span>{/if}
                        </div>
                        <span class="sp-tile-name">전체 기본 따르기</span>
                        <span class="sp-tile-sub">현재: {skinLabelOf(resolvedBotCfg.globalSkinId)}</span>
                    </button>
                {/if}
                {#each filteredSkins as skin (skin.id)}
                    {@const pack = getSparkWorldPack(skin.id)}
                    {@const isChosen = (scope === 'global' || !currentChar)
                        ? sparkStore.runtime.defaultSkinId === skin.id
                        : resolvedBotCfg.skinSource === 'bot' && resolvedBotCfg.botSkinId === skin.id}
                    <button
                        type="button"
                        class="sp-skin-tile"
                        class:chosen={isChosen}
                        onclick={() => handlePickSkin(skin.id)}
                    >
                        <div class="flex items-center justify-between">
                            <span class="sp-swatch-dot" style="background:{pack.accent};box-shadow:0 0 0 2.5px {pack.surface}"></span>
                            {#if isChosen}<span class="sp-chosen-mark">✦</span>{/if}
                        </div>
                        <span class="sp-tile-name">{skin.label}</span>
                        <span class="sp-tile-sub">{skin.description}</span>
                    </button>
                {/each}
            </div>

            {#if scope === 'bot' && currentChar}
                <div class="sp-panel-box mt-1">
                    <div class="text-xs font-bold text-[#46546d]">이 캐릭터의 대사창 이름표 별명</div>
                    <div class="flex gap-1.5 mt-1">
                        <input
                            class="sp-text-input"
                            type="text"
                            placeholder="이름표가 다를 때 추가 (예: 寿騎, 쿠로사와)"
                            bind:value={newCharAlias}
                            onkeydown={(e) => { if (e.key === 'Enter') addCharAlias() }}
                        />
                        <button type="button" class="sp-action-btn" onclick={addCharAlias}><PlusIcon size={14} /></button>
                    </div>
                    {#if currentCharAliases.length > 0}
                        <div class="flex flex-wrap gap-1.5 mt-1.5">
                            {#each currentCharAliases as alias (alias)}
                                <span class="sp-alias-chip">
                                    {alias}
                                    <button type="button" onclick={() => removeCharAlias(alias)}>×</button>
                                </span>
                            {/each}
                        </div>
                    {/if}
                </div>
            {/if}

        {:else if activeTab === 'parts'}
            {#if scope === 'bot' && currentChar}
                <label class="sp-own-parts-bar">
                    <div>
                        <div class="text-xs font-bold text-[#38465e]">{currentCharName}만 부분 설정 따로 정하기</div>
                        <div class="text-[11px] text-[#778298]">
                            {botUsesOwnParts ? '이 봇 전용 부분 설정을 쓰고 있어요' : '전체 기본 부분 설정을 그대로 따르고 있어요'}
                        </div>
                    </div>
                    <input
                        type="checkbox"
                        checked={botUsesOwnParts}
                        onchange={(e) => handleToggleBotOwnParts(e.currentTarget.checked)}
                    />
                </label>
            {/if}

            <div class="text-[11px] text-[#6d788d] px-0.5">
                칩을 누르면 바로 켜지고 꺼져요. 꺼진 부분은 기본 ✦ 별 테마 모양으로 나와요.
            </div>

            {#each [
                { key: 'color', title: '배경 · 장식 · 글씨색 분리' },
                { key: 'skin', title: '메시지 모양 (스파크 기본 8종)' },
                { key: 'world', title: '미니리스 화면 · 연출' },
            ] as grp (grp.key)}
                <div class="sp-panel-box">
                    <div class="text-xs font-bold text-[#46546d] mb-1.5">{grp.title}</div>
                    <div class="flex flex-wrap gap-1.5">
                        {#each SPARK_PARTS_CATALOG.filter((p) => p.group === grp.key) as part (part.id)}
                            {@const isOn = previewParts[part.id]}
                            <button
                                type="button"
                                class="sp-part-chip"
                                class:off={!isOn}
                                title={part.hint}
                                onclick={() => handleTapPart(part.id)}
                            >
                                {part.label}
                            </button>
                        {/each}
                    </div>
                    {#if grp.key === 'world'}
                        <div class="sp-cutin-preview">
                            <button
                                type="button"
                                class="sp-part-chip"
                                onclick={() => previewSparkCutin(cutinSkinId, currentCharName || skinLabelOf(cutinSkinId))}
                            >▶ 진입 컷인 미리 보기</button>
                            <span class="text-[11px] text-[#6d788d]">
                                {skinLabelOf(cutinSkinId)} · {hasAftertoneCutin(cutinSkinId) ? '애프터톤 컷인' : '애프터톤 컷인이 없는 테마라 글자 띠'} · 미리 보기는 "오늘 봤음"으로 세지 않아요
                            </span>
                        </div>
                    {/if}
                </div>
            {/each}

        {:else if activeTab === 'palette'}
            <!-- Bilingual & Dialogue Options -->
            <div class="sp-panel-box space-y-2">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                    <span class="text-xs font-bold text-[#414e66]">원문 병행 표시</span>
                    <div class="sp-mini-seg">
                        <button
                            type="button"
                            class:active={sparkStore.palette.bilingualMode !== 'original' && sparkStore.palette.bilingualMode !== 'translation'}
                            onclick={() => { sparkStore.palette.bilingualMode = 'parallel'; saveSparkPalette() }}
                        >원문+번역</button>
                        <button
                            type="button"
                            class:active={sparkStore.palette.bilingualMode === 'original'}
                            onclick={() => { sparkStore.palette.bilingualMode = 'original'; saveSparkPalette() }}
                        >원문만</button>
                        <button
                            type="button"
                            class:active={sparkStore.palette.bilingualMode === 'translation'}
                            onclick={() => { sparkStore.palette.bilingualMode = 'translation'; saveSparkPalette() }}
                        >번역만</button>
                    </div>
                </div>
                <label class="sp-check-line">
                    <span>나레이션 속 대사 줄 떼어 보기</span>
                    <input type="checkbox" checked={sparkStore.palette.splitInlineDialogue} onchange={(e) => {
                        sparkStore.palette.splitInlineDialogue = e.currentTarget.checked
                        saveSparkPalette()
                    }} />
                </label>
                <label class="sp-check-line">
                    <span>S2D.TTS 대사 음성 점 표시</span>
                    <input type="checkbox" checked={sparkStore.palette.ttsDots} onchange={(e) => {
                        sparkStore.palette.ttsDots = e.currentTarget.checked
                        saveSparkPalette()
                    }} />
                </label>

                <div class="pt-2 border-t border-[#d8e1f0] space-y-2">
                    <div class="flex items-center justify-between gap-2 flex-wrap">
                        <span class="text-xs font-bold text-[#414e66]">읽기 모드</span>
                        <div class="sp-mini-seg">
                            <button
                                type="button"
                                class:active={readingModeState.settings.mode === 'normal'}
                                onclick={() => setSparkReadingMode('normal')}
                            >기본</button>
                            <button
                                type="button"
                                class:active={readingModeState.settings.mode === 'blur'}
                                onclick={() => setSparkReadingMode('blur')}
                            >포커스 블러</button>
                            <button
                                type="button"
                                class:active={readingModeState.settings.mode === 'vn'}
                                onclick={() => setSparkReadingMode('vn')}
                            >미연시</button>
                        </div>
                    </div>
                    <label class="sp-check-line">
                        <span>호흡 쪼개기 (긴 서술 문단을 1~2문장 단위로 자동 줄나눔)</span>
                        <input
                            type="checkbox"
                            checked={readingModeState.settings.breathSplit}
                            onchange={(e) => setBreathSplitEnabled(e.currentTarget.checked)}
                        />
                    </label>
                    {#if readingModeState.settings.mode === 'vn'}
                        <div class="flex items-center justify-between gap-2 flex-wrap">
                            <span class="text-xs font-semibold text-[#55657f]">미연시 타자기 속도</span>
                            <div class="sp-mini-seg">
                                <button
                                    type="button"
                                    class:active={readingModeState.settings.vnSpeed === 'fast'}
                                    onclick={() => setVnTypewriterSpeed('fast')}
                                >빠름</button>
                                <button
                                    type="button"
                                    class:active={readingModeState.settings.vnSpeed === 'normal'}
                                    onclick={() => setVnTypewriterSpeed('normal')}
                                >보통</button>
                                <button
                                    type="button"
                                    class:active={readingModeState.settings.vnSpeed === 'instant'}
                                    onclick={() => setVnTypewriterSpeed('instant')}
                                >즉시</button>
                            </div>
                        </div>
                    {/if}
                </div>
            </div>

            <!-- User Aliases -->
            <div class="sp-panel-box">
                <div class="text-xs font-bold text-[#414e66] mb-1">내 이름들 (분홍 대사창 적용)</div>
                <div class="flex gap-1.5">
                    <input class="sp-text-input" type="text" placeholder="예: 정민, 시노자키..." bind:value={newUserAlias} onkeydown={(e) => { if (e.key === 'Enter') addUserAlias() }} />
                    <button type="button" class="sp-action-btn" onclick={addUserAlias}><PlusIcon size={14} /></button>
                </div>
                {#if sparkStore.skins.userAliases.length > 0}
                    <div class="flex flex-wrap gap-1.5 mt-2">
                        {#each sparkStore.skins.userAliases as alias, uIdx (alias + ':' + uIdx)}
                            <span class="sp-alias-chip pink">
                                {alias}
                                <button type="button" onclick={() => removeUserAlias(alias)}>×</button>
                            </span>
                        {/each}
                    </div>
                {/if}
            </div>

            <!-- Speaker Color Groups -->
            <div class="sp-panel-box space-y-2">
                <div class="text-xs font-bold text-[#414e66]">화자 색상 그룹 ({sparkStore.palette.entries.length}개)</div>
                <div class="flex gap-1.5 items-center">
                    <input type="color" class="sp-color-well" bind:value={newGroupColor} />
                    <input class="sp-text-input" type="text" placeholder="이름, 별칭 (쉼표 구분)" bind:value={newGroupNames} onkeydown={(e) => { if (e.key === 'Enter') addPaletteGroup() }} />
                    <button type="button" class="sp-action-btn" onclick={addPaletteGroup}><PlusIcon size={14} /></button>
                </div>
                <div class="flex items-center gap-1">
                    <span class="text-[11px] text-[#7a8499] mr-1">무채색:</span>
                    {#each NEUTRAL_SWATCHES as gray (gray)}
                        <button
                            type="button"
                            class="w-5 h-5 border border-white shadow-sm"
                            style="background:{gray}"
                            aria-label={gray}
                            onclick={() => { newGroupColor = gray }}
                        ></button>
                    {/each}
                </div>

                {#if sparkStore.palette.entries.length > 5}
                    <div class="sp-search-row">
                        <SearchIcon size={13} class="text-[#7e889b]" />
                        <input type="search" placeholder="화자 이름 검색" bind:value={paletteSearch} />
                    </div>
                {/if}

                <div class="flex flex-col gap-1.5">
                    {#each filteredPaletteEntries as { entry, index } (index)}
                        <div class="sp-speaker-row">
                            <input
                                type="color"
                                class="sp-color-well small"
                                value={entry.color}
                                onchange={(e) => {
                                    entry.color = e.currentTarget.value.toUpperCase()
                                    saveSparkPalette()
                                }}
                            />
                            <input
                                class="sp-speaker-names"
                                type="text"
                                value={entry.names.join(', ')}
                                onchange={(e) => {
                                    const parsed = e.currentTarget.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean)
                                    if (parsed.length > 0) {
                                        entry.names = parsed
                                        saveSparkPalette()
                                    }
                                }}
                            />
                            <button type="button" class="sp-del-x" onclick={() => removePaletteGroup(index)}>
                                <Trash2Icon size={13} />
                            </button>
                        </div>
                    {/each}
                </div>
            </div>

        {:else if activeTab === 'avatar'}
            <div class="sp-panel-box space-y-2">
                <div class="grid grid-cols-2 gap-1.5">
                    <button type="button" class="sp-mode-btn" class:active={avatarRoleTarget === 'char'} onclick={() => { avatarRoleTarget = 'char' }}>
                        캐릭터 ({currentCharName || '없음'})
                    </button>
                    <button type="button" class="sp-mode-btn" class:active={avatarRoleTarget === 'user'} onclick={() => { avatarRoleTarget = 'user' }}>
                        내 페르소나
                    </button>
                </div>

                {#if (DBState.db.personas?.length ?? 0) > 0}
                    <div class="flex items-center gap-2">
                        <select class="sp-select flex-1" bind:value={selectedPersonaName}>
                            {#each DBState.db.personas ?? [] as p, pIdx ((p.id || p.name || 'p') + ':' + pIdx)}
                                <option value={p.name}>{p.name}</option>
                            {/each}
                        </select>
                        {#if currentCharName && selectedPersonaName}
                            <div class="sp-mini-seg">
                                <button type="button" class:active={avatarScopeMode === 'general'} onclick={() => { avatarScopeMode = 'general' }}>공통</button>
                                <button type="button" class:active={avatarScopeMode === 'pair'} onclick={() => { avatarScopeMode = 'pair' }}>이 조합만</button>
                            </div>
                        {/if}
                    </div>
                {/if}

                <div class="grid grid-cols-2 gap-1.5">
                    <button type="button" class="sp-mode-btn" class:active={activeAvatarCfg.mode === 'random'} onclick={() => setAvatarMode('random')}>
                        새 메시지마다 랜덤 ({activeAvatarCfg.pool?.length ?? 1}장)
                    </button>
                    <button type="button" class="sp-mode-btn" class:active={activeAvatarCfg.mode !== 'random'} onclick={() => setAvatarMode('fixed')}>
                        한 장 고정
                    </button>
                </div>

                <div class="flex gap-1.5 items-center">
                    <div class="sp-search-row flex-1">
                        <SearchIcon size={13} class="text-[#7e889b]" />
                        <input type="search" placeholder="사진·모듈 이름 검색" bind:value={avatarQuery} oninput={() => { avatarVisibleLimit = 48 }} />
                    </div>
                    <button
                        type="button"
                        class="sp-mini-btn"
                        class:active={avatarChosenOnly}
                        onclick={() => { avatarChosenOnly = !avatarChosenOnly }}
                    >고른 것만</button>
                </div>

                <div class="sp-avatar-grid">
                    {#each displayedAvatarAssets as item, aIdx (item.ref + ':' + aIdx)}
                        {@const isPicked = chosenRefSet.has(item.ref)}
                        <button
                            type="button"
                            class="sp-avatar-tile"
                            class:chosen={isPicked}
                            onclick={() => tapAvatarTile(item.ref)}
                        >
                            <div class="sp-avatar-img-box">
                                {#if item.srcPath && avatarPreviewUrls[item.srcPath]}
                                    <img src={avatarPreviewUrls[item.srcPath]} alt={item.label} loading="lazy" />
                                {:else}
                                    <ImageIcon size={20} class="text-[#9aa4b8]" />
                                {/if}
                                {#if isPicked}
                                    <span class="sp-avatar-mark">✦</span>
                                {/if}
                            </div>
                            <span class="sp-avatar-name">{item.label}</span>
                            <span class="sp-avatar-kind">{item.group}</span>
                        </button>
                    {/each}
                </div>

                {#if filteredAvatarAssets.length > avatarVisibleLimit}
                    <button
                        type="button"
                        class="sp-more-btn"
                        use:autoLoadMore={{
                            hasMore: filteredAvatarAssets.length > avatarVisibleLimit,
                            onLoadMore: () => { avatarVisibleLimit += 48 },
                        }}
                        onclick={() => { avatarVisibleLimit += 48 }}
                    >
                        스크롤 시 자동 로딩 ({displayedAvatarAssets.length} / {filteredAvatarAssets.length})
                    </button>
                {/if}
            </div>
        {/if}
    </div>
</div>

<style>
    .sp-pastel-root {
        position: fixed;
        inset: 0;
        z-index: 65;
        display: flex;
        flex-direction: column;
        background: linear-gradient(148deg, #fff9f3 0%, #f6f2ff 46%, #eef9f5 100%);
        color: #3d485c;
        font-family: "Pretendard", ui-rounded, system-ui, -apple-system, sans-serif;
        padding: 10px 12px calc(12px + env(safe-area-inset-bottom, 0px));
        gap: 8px;
        overflow: hidden;
    }
    .sp-pastel-root::before,
    .sp-pastel-root::after {
        content: "";
        position: fixed;
        border-radius: 50%;
        pointer-events: none;
        opacity: 0.55;
        z-index: 0;
    }
    .sp-pastel-root::before {
        width: 210px;
        height: 210px;
        right: -65px;
        top: -70px;
        background: #ffdce8;
    }
    .sp-pastel-root::after {
        width: 180px;
        height: 180px;
        left: -60px;
        bottom: -65px;
        background: #d7f1e3;
    }

    .sp-top-bar {
        position: relative;
        z-index: 1;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
    }
    .sp-brand {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
    }
    .sp-gem-icon {
        width: 16px;
        height: 16px;
        flex-shrink: 0;
        background: linear-gradient(135deg, #edabc2, #9db2de);
        clip-path: polygon(50% 0, 61% 39%, 100% 50%, 61% 61%, 50% 100%, 39% 61%, 0 50%, 39% 39%);
    }
    .sp-brand-title {
        font-size: 16px;
        font-weight: 800;
        color: #354156;
        letter-spacing: -0.02em;
        white-space: nowrap;
    }
    .sp-master-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 3px 8px;
        background: rgba(255, 255, 255, 0.8);
        border: 1px solid #e2dceb;
        font-size: 11px;
        font-weight: 700;
        color: #4f5d75;
        cursor: pointer;
    }
    .sp-master-pill input {
        accent-color: #7f9cd4;
        width: 14px;
        height: 14px;
    }
    .sp-top-actions {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
    }
    .sp-top-btn {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        height: 30px;
        padding: 0 9px;
        font-size: 11px;
        font-weight: 700;
        color: #55627a;
        background: rgba(255, 255, 255, 0.82);
        border: 1px solid #e2dceb;
    }
    .sp-close-btn {
        width: 32px;
        height: 32px;
        display: grid;
        place-items: center;
        color: #59657b;
    }

    .sp-toast {
        position: relative;
        z-index: 2;
        flex-shrink: 0;
        padding: 6px 11px;
        font-size: 12px;
        font-weight: 650;
        background: #eaf1fd;
        border-left: 3px solid #7f9cd4;
        color: #364b73;
    }

    .sp-conflict-bar {
        position: relative;
        z-index: 2;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 7px 10px;
        background: #fff6e5;
        border: 1px solid #f2d49b;
    }
    .sp-conflict-btn {
        padding: 5px 10px;
        font-size: 11px;
        font-weight: 750;
        background: #e9a93b;
        color: #ffffff;
        flex-shrink: 0;
    }

    /* Live Preview Stage */
    .sp-preview-wrap {
        position: relative;
        z-index: 1;
        flex-shrink: 0;
        border: 1px solid #dfd8ea;
        background: #171c28;
        overflow: hidden;
        clip-path: polygon(0 0, calc(100% - 10px) 0, 100% 10px, 100% 100%, 0 100%);
    }
    .sp-preview-dark-bg {
        background: #141720;
    }
    .sp-preview-meta {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 4px 10px;
        font-size: 11px;
        font-weight: 700;
        background: rgba(255, 255, 255, 0.9);
        color: #4a5770;
        border-bottom: 1px solid #e6e0ee;
    }
    .sp-preview-skin-tag {
        color: #446299;
    }
    .sp-preview-stage {
        max-height: 150px;
        overflow-y: auto;
        font-size: 13px;
    }

    /* Scope Switch — flex-shrink: 0 guarantees it NEVER collapses! */
    .sp-scope-wrap {
        position: relative;
        z-index: 1;
        flex-shrink: 0;
        display: flex;
        gap: 4px;
        padding: 3px;
        background: rgba(255, 255, 255, 0.78);
        border: 1px solid #e2dceb;
    }
    .sp-scope-btn {
        flex: 1;
        min-height: 34px;
        padding: 6px 10px;
        font-size: 12.5px;
        font-weight: 750;
        color: #737e93;
        background: transparent;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        transition: background 0.14s ease, color 0.14s ease;
    }
    .sp-scope-btn.active {
        background: #3f5378;
        color: #ffffff;
        clip-path: polygon(0 0, calc(100% - 7px) 0, 100% 7px, 100% 100%, 0 100%);
    }

    /* Gem-Cut Tabs */
    .sp-gem-tabs {
        position: relative;
        z-index: 1;
        flex-shrink: 0;
        display: flex;
        gap: 5px;
        border-bottom: 1px solid #e5dfee;
        padding-bottom: 6px;
    }
    .sp-gem-tab {
        flex: 1;
        min-height: 33px;
        padding: 7px 6px;
        font-size: 12px;
        font-weight: 750;
        background: #eae5f1;
        color: #667186;
        clip-path: polygon(7px 0, 100% 0, 100% 100%, 0 100%, 0 7px);
        white-space: nowrap;
    }
    .sp-gem-tab.active {
        background: #9db2de;
        color: #ffffff;
    }

    /* Scrollable Main Area */
    .sp-body {
        position: relative;
        z-index: 1;
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 9px;
        padding-bottom: 12px;
    }

    .sp-current-banner {
        padding: 9px 11px;
        background: #edf3fc;
        border: 1px solid #cddbf2;
        box-shadow: inset 3px 0 0 #89a4d8;
    }
    .sp-inline-reset {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 3px 7px;
        font-size: 11px;
        font-weight: 700;
        background: #ffffff;
        border: 1px solid #cddbf2;
        color: #4c628a;
        flex-shrink: 0;
    }

    .sp-panel-box {
        padding: 10px 11px;
        background: rgba(255, 255, 255, 0.86);
        border: 1px solid #e6e0ef;
        clip-path: polygon(0 0, calc(100% - 9px) 0, 100% 9px, 100% 100%, 0 100%);
    }

    .sp-search-row {
        display: flex;
        align-items: center;
        gap: 7px;
        height: 36px;
        padding: 0 10px;
        background: rgba(255, 255, 255, 0.92);
        border: 1px solid #dfd9eb;
    }
    .sp-search-row input {
        flex: 1;
        min-width: 0;
        border: 0;
        outline: none;
        background: transparent;
        font-size: 12.5px;
        color: #3d485c;
    }

    .sp-skin-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 6px;
    }
    .sp-skin-tile {
        display: flex;
        flex-direction: column;
        gap: 3px;
        padding: 9px 10px;
        background: rgba(255, 255, 255, 0.9);
        border: 1px solid #e7e2f0;
        text-align: left;
        min-width: 0;
    }
    .sp-skin-tile.chosen {
        background: #edf3fd;
        border-color: #90aad9;
        box-shadow: inset 3px 0 0 #7f9cd4;
    }
    .sp-swatch-dot {
        width: 10px;
        height: 10px;
        border-radius: 999px;
    }
    .sp-chosen-mark {
        font-size: 11px;
        font-weight: 800;
        color: #4f6fae;
        line-height: 1;
    }
    .sp-tile-name {
        font-size: 12.5px;
        font-weight: 750;
        color: #364154;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        margin-top: 2px;
    }
    .sp-tile-sub {
        font-size: 10.5px;
        color: #7d879b;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .sp-own-parts-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 9px 11px;
        background: rgba(255, 255, 255, 0.88);
        border: 1px solid #dfd9eb;
        cursor: pointer;
    }
    .sp-own-parts-bar input {
        width: 17px;
        height: 17px;
        accent-color: #7f9cd4;
        flex-shrink: 0;
    }

    .sp-part-chip {
        padding: 7px 10px;
        font-size: 12px;
        font-weight: 650;
        background: #edf3fc;
        border: 1px solid #cbdaf2;
        color: #39517c;
    }
    .sp-cutin-preview {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 8px;
        margin-top: 8px;
    }
    .sp-part-chip.off {
        background: rgba(255, 255, 255, 0.65);
        border-color: #e4dfec;
        color: #a1a9b8;
        text-decoration: line-through;
    }

    .sp-text-input {
        flex: 1;
        min-width: 0;
        height: 34px;
        padding: 0 10px;
        font-size: 12.5px;
        background: #ffffff;
        border: 1px solid #dfd9eb;
        color: #3d485c;
        outline: none;
    }
    .sp-select {
        height: 34px;
        padding: 0 8px;
        font-size: 12.5px;
        background: #ffffff;
        border: 1px solid #dfd9eb;
        color: #3d485c;
    }
    .sp-action-btn {
        width: 34px;
        height: 34px;
        display: grid;
        place-items: center;
        background: #9db2de;
        color: #ffffff;
        flex-shrink: 0;
    }
    .sp-mini-btn {
        height: 32px;
        padding: 0 9px;
        font-size: 11px;
        font-weight: 700;
        background: #ebe7f1;
        color: #5c677d;
        white-space: nowrap;
    }
    .sp-mini-btn.active {
        background: #9db2de;
        color: #ffffff;
    }
    .sp-mini-seg {
        display: inline-flex;
        border: 1px solid #dfd9eb;
        background: #f5f2f9;
    }
    .sp-mini-seg button {
        padding: 5px 9px;
        font-size: 11px;
        font-weight: 700;
        color: #6c768b;
    }
    .sp-mini-seg button.active {
        background: #9db2de;
        color: #ffffff;
    }
    .sp-check-line {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 12.5px;
        color: #46536b;
        cursor: pointer;
    }
    .sp-check-line input {
        width: 16px;
        height: 16px;
        accent-color: #7f9cd4;
    }
    .sp-alias-chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 8px;
        font-size: 11.5px;
        font-weight: 650;
        background: #edf3fc;
        border: 1px solid #cbdaf2;
        color: #3d5582;
    }
    .sp-alias-chip.pink {
        background: #fdf0f5;
        border-color: #f2cade;
        color: #9e4b6c;
    }
    .sp-color-well {
        width: 34px;
        height: 34px;
        padding: 2px;
        background: #ffffff;
        border: 1px solid #dfd9eb;
        flex-shrink: 0;
    }
    .sp-color-well.small {
        width: 28px;
        height: 28px;
    }
    .sp-speaker-row,
    .sp-assigned-row {
        display: flex;
        align-items: center;
        gap: 7px;
        padding: 5px 7px;
        background: #ffffff;
        border: 1px solid #eae5f2;
        font-size: 12px;
    }
    .sp-speaker-names {
        flex: 1;
        min-width: 0;
        border: 0;
        outline: none;
        background: transparent;
        font-size: 12px;
        color: #3d485c;
    }
    .sp-del-x {
        width: 26px;
        height: 26px;
        display: grid;
        place-items: center;
        background: #f5eff3;
        color: #a16879;
        flex-shrink: 0;
    }

    /* Avatar Tab */
    .sp-mode-btn {
        padding: 8px 6px;
        font-size: 12px;
        font-weight: 700;
        background: #f7f5fb;
        border: 1px solid #dfd9eb;
        color: #677287;
    }
    .sp-mode-btn.active {
        background: #eaf1fd;
        border-color: #93acd9;
        color: #3a527f;
        box-shadow: inset 3px 0 0 #89a4d8;
    }
    .sp-avatar-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 6px;
    }
    .sp-avatar-tile {
        position: relative;
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: 4px;
        background: #ffffff;
        border: 1.5px solid #eae5f2;
        text-align: left;
        min-width: 0;
    }
    .sp-avatar-tile.chosen {
        border-color: #8faad9;
        background: #eef3fc;
    }
    .sp-avatar-img-box {
        position: relative;
        width: 100%;
        aspect-ratio: 3 / 4;
        background: linear-gradient(135deg, #f2eef7, #eaf4ef);
        display: grid;
        place-items: center;
        overflow: hidden;
    }
    .sp-avatar-img-box img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center 20%;
    }
    .sp-avatar-mark {
        position: absolute;
        top: 4px;
        right: 4px;
        width: 20px;
        height: 20px;
        display: grid;
        place-items: center;
        background: #9db2de;
        color: #ffffff;
        font-size: 11px;
        clip-path: polygon(50% 0, 61% 39%, 100% 50%, 61% 61%, 50% 100%, 39% 61%, 0 50%, 39% 39%);
    }
    .sp-avatar-name {
        font-size: 11px;
        font-weight: 700;
        color: #3d485c;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .sp-avatar-kind {
        font-size: 10px;
        color: #8a94a7;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .sp-more-btn {
        width: 100%;
        padding: 8px;
        font-size: 12px;
        font-weight: 700;
        background: #ebe7f1;
        color: #556178;
    }
</style>
