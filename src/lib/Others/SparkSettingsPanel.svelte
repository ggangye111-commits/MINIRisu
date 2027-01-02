<script lang="ts">
    // MINIRisu Built-in Spark Theme Settings Panel (Full 1:1 Restoration of 스파크 개인판.js r070 + Module r057)
    // - Pastel watercolor + angled gem-cut aesthetic, mobile-first layout (zero hidden horizontal overflow, zero native dialogs)
    // - Live real-CSS Spark message preview stage on top
    // - Works both inside a chat AND from Global Settings (searchable bot selector + direct bot name input!)
    import { untrack } from "svelte";
    import {
        AlertTriangleIcon,
        ChevronDownIcon,
        ChevronUpIcon,
        DownloadIcon,
        ImageIcon,
        PlusIcon,
        RefreshCwIcon,
        RotateCcwIcon,
        SearchIcon,
        Trash2Icon,
        UploadIcon,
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
    import { updateVnSettings, vnEngineState } from "src/ts/vn/vnStore.svelte";
    import { getSparkWorldPack } from "src/ts/spark/sparkWorldPacks";
    import { hasAftertoneCutin, previewSparkCutin } from "src/ts/spark/sparkCutins.svelte";
    import PersonaBindBar from "./PersonaBindBar.svelte";
    import {
        bindSpeakerAliasToGroup,
        clearAllBotSkins,
        detectLegacySparkConflicts,
        disableConfirmedLegacySpark,
        ensureSparkLoaded,
        exportSparkBackupJson,
        getBotDefaultSpeaker,
        getBotIdentity,
        getGlobalPartMode,
        hasBotOwnLayoutOptions,
        hasBotOwnPartSettings,
        hexToHsl,
        hslToHex,
        importSparkBackupJson,
        isGlobalPartEnabled,
        listActiveRoomSpeakers,
        listBotsWithCustomSkins,
        reloadSparkFromPluginStorage,
        resetAllSparkData,
        resetBotOverrides,
        resetCustomSpeakerPalette,
        resolveLayoutOptionsForBot,
        resolveSparkConfigForBot,
        saveSparkAvatarCards,
        saveSparkPalette,
        saveSparkRuntime,
        saveSparkSkins,
        setBotDefaultSpeaker,
        setBotOwnPartSettings,
        setBotSkin,
        setGlobalPartMode,
        setSpeakerCustomColor,
        setSpeakerDisplayName,
        SPARK_PARTS_CATALOG,
        sparkStore,
        toggleSparkPartForScope,
        triggerSparkUiRefresh,
        updateBotLayoutOptions,
        updateGlobalLayoutOptions,
        type GlobalPartMode,
        type SparkAvatarFocusMode,
        type SparkAvatarRoleConfig,
        type SparkPartId,
    } from "src/ts/spark/sparkSettings.svelte";
    import { isSparkOwnScript, renderBilingualDialogueBody, renderInlineQuotes } from "src/ts/spark/sparkEngine";
    import { moduleUpdate } from "src/ts/process/modules";
    import { loadPlugins } from "src/ts/plugins/plugins.svelte";
    import { getFileSrc } from "src/ts/globalApi.svelte";

    // ------------------------------------------------------------------ Target Bot Resolution (Active Chat OR Picked DB Bot OR Typed Bot Name!)
    interface DbBotOption {
        charIndex: number
        chaId: string
        primaryName: string
        rawName: string
        nickname: string
        charRef: any
    }

    let allDbBots = $derived.by((): DbBotOption[] => {
        const chars = DBState.db?.characters ?? []
        const list: DbBotOption[] = []
        chars.forEach((c: any, idx: number) => {
            if (!c || c.type !== 'character') return
            const id = getBotIdentity(c)
            list.push({
                charIndex: idx,
                chaId: id.chaId ?? '',
                primaryName: id.primaryName ?? String(c.name || `캐릭터 #${idx + 1}`),
                rawName: String(c.name ?? ''),
                nickname: String(c.nickname ?? ''),
                charRef: c,
            })
        })
        return list
    })

    let initialActiveIdx = untrack(() =>
        $selectedCharID >= 0 && DBState.db?.characters?.[$selectedCharID]?.type === 'character'
            ? $selectedCharID
            : -1
    )

    let scope = $state<'bot' | 'global'>(initialActiveIdx >= 0 ? 'bot' : 'global')
    let targetBotMode = $state<'db' | 'manual'>(
        initialActiveIdx >= 0 || (DBState.db?.characters?.some((c: any) => c?.type === 'character') ?? false)
            ? 'db'
            : 'manual'
    )
    let pickedBotCharIdx = $state<number>(
        initialActiveIdx >= 0
            ? initialActiveIdx
            : (DBState.db?.characters?.findIndex((c: any) => c?.type === 'character') ?? -1)
    )
    let manualBotName = $state('')
    let botPickerQuery = $state('')
    let showBotPickerDrawer = $state(false)

    // Keep pickedBotCharIdx valid if character list changes
    $effect(() => {
        const bots = allDbBots
        if (targetBotMode === 'db') {
            if (bots.length === 0) {
                pickedBotCharIdx = -1
            } else if (!bots.some((b) => b.charIndex === pickedBotCharIdx)) {
                pickedBotCharIdx = $selectedCharID >= 0 && bots.some((b) => b.charIndex === $selectedCharID)
                    ? $selectedCharID
                    : bots[0].charIndex
            }
        }
    })

    let filteredDbBots = $derived.by(() => {
        const q = botPickerQuery.trim().toLowerCase()
        if (!q) return allDbBots
        return allDbBots.filter(
            (b) =>
                b.primaryName.toLowerCase().includes(q) ||
                b.rawName.toLowerCase().includes(q) ||
                b.nickname.toLowerCase().includes(q)
        )
    })

    let targetChar = $derived(
        targetBotMode === 'db' && pickedBotCharIdx >= 0 && DBState.db?.characters?.[pickedBotCharIdx]?.type === 'character'
            ? DBState.db.characters[pickedBotCharIdx]
            : null
    )
    let botIdentity = $derived(getBotIdentity(targetChar))
    let currentChaId = $derived(targetBotMode === 'db' ? (botIdentity.chaId ?? '') : '')
    let currentCharName = $derived(
        targetBotMode === 'db'
            ? (botIdentity.primaryName ?? '')
            : manualBotName.trim()
    )
    let currentCharAltName = $derived(targetBotMode === 'db' ? botIdentity.altName : undefined)
    let hasBotTarget = $derived(Boolean(currentChaId || currentCharName))

    type SparkTabId = 'skins' | 'names' | 'parts' | 'palette' | 'avatar'
    let activeTab = $state<SparkTabId>('skins')
    let showPreview = $state(true)
    let skinQuery = $state('')
    let showCustomBotList = $state(false)
    let customBotListQuery = $state('')
    let showAdvancedGlobalPartModes = $state(false)
    let toastText = $state('')

    let resolvedBotCfg = $derived.by(() => {
        sparkStore.revision
        return resolveSparkConfigForBot(currentChaId || undefined, currentCharName || undefined, currentCharAltName)
    })

    let botUsesOwnParts = $derived.by(() => {
        sparkStore.revision
        return hasBotOwnPartSettings(currentChaId || undefined, currentCharName || undefined, currentCharAltName)
    })

    let botUsesOwnLayout = $derived.by(() => {
        sparkStore.revision
        return hasBotOwnLayoutOptions(currentChaId || undefined, currentCharName || undefined, currentCharAltName)
    })

    let activeLayoutOpts = $derived.by(() => {
        sparkStore.revision
        if (scope === 'bot' && hasBotTarget) {
            return resolveLayoutOptionsForBot(currentChaId || undefined, currentCharName || undefined, currentCharAltName)
        }
        return sparkStore.runtime.layoutOptions
    })

    // Preview reflects whichever scope ('bot' vs 'global') Jeongmin is actively editing!
    let previewSkinId = $derived.by(() => {
        sparkStore.revision
        if (scope === 'bot' && hasBotTarget) return resolvedBotCfg.skinId
        return sparkStore.runtime.defaultSkinId || 'star'
    })

    let cutinSkinId = $derived.by(() => {
        sparkStore.revision
        if (scope === 'bot' && hasBotTarget) return resolvedBotCfg.partSkinMap.dailyCutin ?? resolvedBotCfg.skinId
        return previewSkinId
    })

    let previewParts = $derived.by((): Record<SparkPartId, boolean> => {
        sparkStore.revision
        if (scope === 'bot' && hasBotTarget) return resolvedBotCfg.parts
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
        if (!activeLayoutOpts.showCharAvatar) list.push('x-risu-ssp-hide-char-avatar')
        if (!activeLayoutOpts.showUserAvatar) list.push('x-risu-ssp-hide-user-avatar')
        if (activeLayoutOpts.avatarFocus === 'center') list.push('x-risu-ssp-focus-center')
        else if (activeLayoutOpts.avatarFocus === 'top') list.push('x-risu-ssp-focus-top')
        if (activeLayoutOpts.pcViewRail) list.push('x-risu-ssp-rail-on')
        return list.join(' ')
    })

    $effect(() => {
        void ensureSparkLoaded()
    })

    $effect(() => {
        const id = previewSkinId
        void ensurePreviewSkinLoaded(id)
    })

    let previewDisplaySpeaker = $derived.by(() => {
        sparkStore.revision
        const base = currentCharName || '캐릭터'
        const mapped = sparkStore.skins.speakerDisplayNames?.[base]
        return mapped?.trim() || base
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

    let filteredCustomBotSkins = $derived.by(() => {
        const q = customBotListQuery.trim().toLowerCase()
        if (!q) return customBotSkins
        return customBotSkins.filter(
            (e) =>
                e.displayName.toLowerCase().includes(q) ||
                skinLabelOf(e.skinId).toLowerCase().includes(q) ||
                e.aliases.some((a) => a.toLowerCase().includes(q))
        )
    })

    let legacyConflict = $derived.by(() => {
        sparkStore.revision
        return detectLegacySparkConflicts()
    })

    // Count non-Spark editdisplay regex scripts currently active (matches original Spark's yield status line!)
    let activeForeignDisplayRegexCount = $derived.by(() => {
        let count = 0
        for (const s of (DBState.db as any)?.globalscript ?? []) {
            if (s?.type === 'editdisplay' && !isSparkOwnScript(s)) count++
        }
        if (targetChar) {
            for (const s of (targetChar as any).customscript ?? []) {
                if (s?.type === 'editdisplay' && !isSparkOwnScript(s)) count++
            }
        }
        const enabledModIds = collectEnabledModuleIdsForChar(targetChar)
        for (const m of DBState.db?.modules ?? []) {
            if (!m || !enabledModIds.has(m.id)) continue
            for (const s of m.regex ?? []) {
                if (s?.type === 'editdisplay' && !isSparkOwnScript(s)) count++
            }
        }
        return count
    })

    function collectEnabledModuleIdsForChar(charObj: any): Set<string> {
        const ids = new Set<string>([
            ...(DBState.db?.enabledModules ?? []),
            ...String(DBState.db?.moduleIntergration ?? '')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
        ])
        if (charObj) {
            for (const id of charObj.modules ?? []) {
                if (id) ids.add(id)
            }
            const curChat = charObj.chats?.[charObj.chatPage ?? 0]
            for (const id of curChat?.modules ?? []) {
                if (id) ids.add(id)
            }
        }
        return ids
    }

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
        return SPARK_SKINS.filter(
            (s) =>
                s.label.toLowerCase().includes(q) ||
                s.id.toLowerCase().includes(q) ||
                s.description.toLowerCase().includes(q)
        )
    })

    function showToast(msg: string) {
        toastText = msg
        setTimeout(() => {
            if (toastText === msg) toastText = ''
        }, 2800)
    }

    function toggleBuiltIn(next: boolean) {
        sparkStore.runtime.enabled = next
        saveSparkRuntime()
    }

    function jumpToBotEntry(entry: { chaId?: string; name?: string; displayName: string }) {
        if (entry.chaId) {
            const found = allDbBots.find((b) => b.chaId === entry.chaId)
            if (found) {
                targetBotMode = 'db'
                pickedBotCharIdx = found.charIndex
                scope = 'bot'
                showToast(`${found.primaryName} 설정으로 이동했어요`)
                return
            }
        }
        const byName = allDbBots.find(
            (b) => b.primaryName === entry.displayName || b.rawName === entry.name || b.primaryName === entry.name
        )
        if (byName) {
            targetBotMode = 'db'
            pickedBotCharIdx = byName.charIndex
            scope = 'bot'
            showToast(`${byName.primaryName} 설정으로 이동했어요`)
            return
        }
        targetBotMode = 'manual'
        manualBotName = entry.name || entry.displayName
        scope = 'bot'
        showToast(`「${manualBotName}」 이름 직접 설정으로 이동했어요`)
    }

    function handlePickSkin(skinId: string | null) {
        if (scope === 'global' || !hasBotTarget) {
            if (!skinId) return
            sparkStore.runtime.defaultSkinId = skinId
            saveSparkRuntime()
            showToast(`전체 기본 테마: ${skinLabelOf(skinId)}`)
        } else {
            setBotSkin(currentChaId || undefined, currentCharName || undefined, skinId, currentCharAltName)
            showToast(
                skinId ? `${currentCharName} 테마: ${skinLabelOf(skinId)}` : `${currentCharName}: 전체 기본 따르기`
            )
        }
    }

    function handleTapPart(partId: SparkPartId) {
        toggleSparkPartForScope(
            scope === 'bot' && hasBotTarget ? 'bot' : 'global',
            partId,
            currentChaId || undefined,
            currentCharName || undefined,
            currentCharAltName,
        )
    }

    function handleToggleBotOwnParts(checked: boolean) {
        if (!hasBotTarget) return
        setBotOwnPartSettings(currentChaId || undefined, currentCharName || undefined, checked, currentCharAltName)
    }

    function handleToggleBotOwnLayout(checked: boolean) {
        if (!hasBotTarget) return
        if (!checked) {
            updateBotLayoutOptions(currentChaId || undefined, currentCharName || undefined, null, currentCharAltName)
        } else {
            updateBotLayoutOptions(
                currentChaId || undefined,
                currentCharName || undefined,
                { ...sparkStore.runtime.layoutOptions },
                currentCharAltName,
            )
        }
    }

    function applyLayoutPatch(patch: Partial<{ showCharAvatar: boolean; showUserAvatar: boolean; avatarFocus: SparkAvatarFocusMode; pcViewRail: boolean }>) {
        if (scope === 'bot' && hasBotTarget) {
            updateBotLayoutOptions(currentChaId || undefined, currentCharName || undefined, patch, currentCharAltName)
        } else {
            updateGlobalLayoutOptions(patch)
        }
    }

    function handleResetBot() {
        if (!hasBotTarget) return
        resetBotOverrides(currentChaId || undefined, currentCharName || undefined, currentCharAltName)
        showToast(`${currentCharName}의 개별 테마·파츠·주연 설정을 초기화했어요`)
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
        showToast(
            `동기화 완료 · 봇 테마 ${stats.botSkinsCount}개 · 화자 ${stats.paletteGroupsCount}그룹 · 사진 ${stats.avatarCardsCount}개`
        )
    }

    async function handleDisableLegacy() {
        const c = legacyConflict
        if (c.plugins.length === 0 && c.modules.length === 0) return
        const lines: string[] = []
        if (c.plugins.length > 0) lines.push(`플러그인: ${c.plugins.map((p) => p.displayName).join(', ')}`)
        if (c.modules.length > 0) lines.push(`레이아웃 모듈: ${c.modules.map((m) => m.name).join(', ')}`)
        if (c.preservedPhotoCardModules.length > 0) {
            lines.push(
                `\n※ 사진 카드 모듈(${c.preservedPhotoCardModules.map((m) => m.name).join(', ')})은 안전하게 켜 둡니다.`
            )
        }
        const ok = await alertConfirm(`옛 스파크 플러그인·레이아웃 모듈을 완전히 끌까요?\n\n${lines.join('\n')}`)
        if (!ok) return
        const res = disableConfirmedLegacySpark(c)
        if (res.pluginsOff > 0) {
            await loadPlugins()
        }
        moduleUpdate()
        sparkStore.revision++
        triggerSparkUiRefresh()
        showToast(`옛 스파크 종료 완료 (플러그인 ${res.pluginsOff}개 · 모듈 ${res.modulesOff}개)`)
    }

    // ------------------------------------------------------------------ Tab 2: Bot Names, Default Speaker, Aliases & Display Remap
    let nicknameDraft = $state('')
    let defaultSpeakerDraft = $state('')
    let newCharAlias = $state('')
    let newUserAlias = $state('')
    let remapSourceDraft = $state('')
    let remapTargetDraft = $state('')

    $effect(() => {
        const c = targetChar
        nicknameDraft = c ? String(c.nickname ?? '') : ''
    })

    $effect(() => {
        sparkStore.revision
        defaultSpeakerDraft = hasBotTarget
            ? getBotDefaultSpeaker(currentChaId || undefined, currentCharName || undefined, currentCharAltName)
            : ''
    })

    function saveCharNickname() {
        if (!targetChar) return
        const prevPrimary = currentCharName
        const nextNick = nicknameDraft.trim()
        targetChar.nickname = nextNick
        // Keep existing name-keyed Spark settings linked when nickname changes
        const nextPrimary = nextNick || String(targetChar.name ?? '').trim()
        if (prevPrimary && nextPrimary && prevPrimary !== nextPrimary) {
            if (sparkStore.skins.characters[prevPrimary] && !sparkStore.skins.characters[nextPrimary]) {
                sparkStore.skins.characters[nextPrimary] = sparkStore.skins.characters[prevPrimary]
            }
            if (sparkStore.skins.charAliases[prevPrimary] && !sparkStore.skins.charAliases[nextPrimary]) {
                sparkStore.skins.charAliases = {
                    ...sparkStore.skins.charAliases,
                    [nextPrimary]: [...sparkStore.skins.charAliases[prevPrimary]],
                }
            }
            saveSparkSkins()
        } else {
            triggerSparkUiRefresh()
        }
        showToast(nextNick ? `캐릭터 표시 이름을「${nextNick}」으로 저장했어요` : '원래 캐릭터 이름을 표시 이름으로 써요')
    }

    function saveDefaultSpeaker(val?: string) {
        if (!hasBotTarget) {
            showToast('먼저 위에서 설정할 봇을 고르거나 봇 이름을 입력해 주세요')
            return
        }
        const next = (val !== undefined ? val : defaultSpeakerDraft).trim()
        defaultSpeakerDraft = next
        setBotDefaultSpeaker(currentChaId || undefined, currentCharName || undefined, next, currentCharAltName)
        showToast(
            next
                ? `화자 없는 대사의 기본 주연을「${next}」으로 지정했어요`
                : '화자 없는 대사의 기본 주연 지정을 해제했어요'
        )
    }

    let currentCharAliases = $derived.by(() => {
        sparkStore.revision
        if (!currentCharName) return [] as string[]
        return (
            sparkStore.skins.charAliases[currentCharName] ??
            (currentCharAltName ? sparkStore.skins.charAliases[currentCharAltName] : undefined) ??
            []
        )
    })

    function addCharAlias() {
        const items = newCharAlias
            .split(/[,，]/)
            .map((s) => s.trim())
            .filter(Boolean)
        if (items.length === 0 || !currentCharName) return
        const prev = sparkStore.skins.charAliases[currentCharName] ?? []
        const merged = [...prev]
        for (const item of items) {
            if (!merged.includes(item)) merged.push(item)
        }
        sparkStore.skins.charAliases = {
            ...sparkStore.skins.charAliases,
            [currentCharName]: merged,
        }
        saveSparkSkins()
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

    function addUserAlias() {
        const items = newUserAlias
            .split(/[,，]/)
            .map((s) => s.trim())
            .filter(Boolean)
        if (items.length === 0) return
        const merged = [...sparkStore.skins.userAliases]
        for (const item of items) {
            if (!merged.includes(item)) merged.push(item)
        }
        sparkStore.skins.userAliases = merged
        saveSparkSkins()
        newUserAlias = ''
    }

    function removeUserAlias(alias: string) {
        sparkStore.skins.userAliases = sparkStore.skins.userAliases.filter((a) => a !== alias)
        saveSparkSkins()
    }

    let speakerDisplayMapEntries = $derived.by(() => {
        sparkStore.revision
        return Object.entries(sparkStore.skins.speakerDisplayNames ?? {}).filter(([k, v]) => k.trim() && v.trim())
    })

    function addSpeakerDisplayRemap() {
        const src = remapSourceDraft.trim()
        const dst = remapTargetDraft.trim()
        if (!src || !dst) return
        setSpeakerDisplayName(src, dst)
        remapSourceDraft = ''
        remapTargetDraft = ''
        showToast(`이름표「${src}」→「${dst}」표시로 바꿨어요`)
    }

    function removeSpeakerDisplayRemap(src: string) {
        setSpeakerDisplayName(src, '')
    }

    // ------------------------------------------------------------------ Tab 4: Speaker HSL Color Wheel + Sliders + Room Speakers (Exact r070!)
    const NEUTRAL_SWATCHES = ['#383E4C', '#525B6E', '#6E788C', '#8C96AA', '#AEB7C8', '#CFD6E3', '#ECEFF5']
    const WHEEL_SIZE = 196
    const WHEEL_LIGHTNESS_SURFACE = 68

    let paletteSearch = $state('')
    let newGroupNames = $state('')
    let selectedPaletteIdx = $state<number>(-1)
    let wheelHue = $state(214)
    let wheelSat = $state(72)
    let wheelLight = $state(75)
    let hexInputDraft = $state('#8BB6F2')
    let wheelCanvas = $state<HTMLCanvasElement | null>(null)
    let isDraggingWheel = $state(false)

    let activeWheelHex = $derived(hslToHex(wheelHue, wheelSat, wheelLight))

    $effect(() => {
        hexInputDraft = activeWheelHex
    })

    // Sync wheel sliders when selecting a palette group
    function selectPaletteGroupForWheel(idx: number) {
        if (idx < 0 || idx >= sparkStore.palette.entries.length) {
            selectedPaletteIdx = -1
            return
        }
        selectedPaletteIdx = idx
        const c = sparkStore.palette.entries[idx].color
        const hsl = hexToHsl(c)
        wheelHue = Math.round(hsl.h)
        wheelSat = Math.round(hsl.s)
        wheelLight = Math.max(20, Math.min(92, Math.round(hsl.l)))
    }

    function applyCurrentWheelColor(nextHex: string) {
        const upper = nextHex.toUpperCase()
        if (selectedPaletteIdx >= 0 && selectedPaletteIdx < sparkStore.palette.entries.length) {
            sparkStore.palette.entries[selectedPaletteIdx].color = upper
            saveSparkPalette()
        }
    }

    function setWheelFromHex(hexVal: string) {
        const clean = hexVal.trim().toUpperCase()
        if (!/^#[0-9A-F]{6}$/.test(clean)) return
        const hsl = hexToHsl(clean)
        wheelHue = Math.round(hsl.h)
        wheelSat = Math.round(hsl.s)
        wheelLight = Math.max(20, Math.min(92, Math.round(hsl.l)))
        applyCurrentWheelColor(clean)
    }

    function makeNeutralAtCurrentLightness() {
        wheelSat = 0
        applyCurrentWheelColor(hslToHex(wheelHue, 0, wheelLight))
    }

    // Draw the crisp 2D HSL pastel wheel once whenever the canvas mounts
    $effect(() => {
        const canvas = wheelCanvas
        if (!canvas) return
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        const size = WHEEL_SIZE
        const r = size / 2
        const img = ctx.createImageData(size, size)
        const data = img.data
        const l = WHEEL_LIGHTNESS_SURFACE / 100

        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const dx = x + 0.5 - r
                const dy = y + 0.5 - r
                const dist = Math.hypot(dx, dy)
                const offset = (y * size + x) * 4
                if (dist > r) {
                    data[offset + 3] = 0
                    continue
                }
                let hue = (Math.atan2(dy, dx) * 180) / Math.PI
                if (hue < 0) hue += 360
                const sat = Math.min(1, dist / r)
                const chroma = (1 - Math.abs(2 * l - 1)) * sat
                const sec = hue / 60
                const second = chroma * (1 - Math.abs((sec % 2) - 1))
                let r1 = 0, g1 = 0, b1 = 0
                if (sec < 1) [r1, g1] = [chroma, second]
                else if (sec < 2) [r1, g1] = [second, chroma]
                else if (sec < 3) [g1, b1] = [chroma, second]
                else if (sec < 4) [g1, b1] = [second, chroma]
                else if (sec < 5) [r1, b1] = [second, chroma]
                else [r1, b1] = [chroma, second]
                const m = l - chroma / 2
                data[offset] = Math.round((r1 + m) * 255)
                data[offset + 1] = Math.round((g1 + m) * 255)
                data[offset + 2] = Math.round((b1 + m) * 255)
                // Anti-alias outer 1.2px edge
                const edgeAlpha = dist > r - 1.3 ? Math.max(0, (r - dist) / 1.3) : 1
                data[offset + 3] = Math.round(edgeAlpha * 255)
            }
        }
        ctx.putImageData(img, 0, 0)
    })

    function pickOnWheelFromEvent(e: PointerEvent) {
        const canvas = wheelCanvas
        if (!canvas) return
        const rect = canvas.getBoundingClientRect()
        if (!rect.width || !rect.height) return
        const cx = rect.left + rect.width / 2
        const cy = rect.top + rect.height / 2
        const radius = rect.width / 2
        const dx = e.clientX - cx
        const dy = e.clientY - cy
        let hue = (Math.atan2(dy, dx) * 180) / Math.PI
        if (hue < 0) hue += 360
        const sat = Math.min(100, Math.max(0, (Math.hypot(dx, dy) / radius) * 100))
        wheelHue = Math.round(hue)
        wheelSat = Math.round(sat)
        applyCurrentWheelColor(hslToHex(wheelHue, wheelSat, wheelLight))
    }

    let wheelKnobPos = $derived.by(() => {
        const rad = (wheelHue * Math.PI) / 180
        const ratio = Math.max(0, Math.min(1, wheelSat / 100))
        const xPct = 50 + Math.cos(rad) * ratio * 48
        const yPct = 50 + Math.sin(rad) * ratio * 48
        return { xPct, yPct }
    })

    let activeRoomKey = $derived.by(() => {
        if (!targetChar) return undefined
        const curChat = (targetChar as any).chats?.[(targetChar as any).chatPage ?? 0]
        const chatKey = curChat?.id || `page_${(targetChar as any).chatPage ?? 0}`
        return `${currentChaId || currentCharName}::${chatKey}`
    })

    let activeUserPersonaName = $derived(
        DBState.db?.personas?.[DBState.db?.selectedPersona ?? 0]?.name ?? ''
    )

    let roomSpeakers = $derived.by(() => {
        sparkStore.revision
        return listActiveRoomSpeakers(activeRoomKey, activeUserPersonaName)
    })

    let filteredPaletteEntries = $derived.by(() => {
        sparkStore.revision
        const q = paletteSearch.trim().toLowerCase()
        return sparkStore.palette.entries
            .map((entry, index) => ({ entry, index }))
            .filter(({ entry }) => !q || entry.names.some((n) => n.toLowerCase().includes(q)))
    })

    function addPaletteGroup() {
        const names = newGroupNames
            .split(/[,，]/)
            .map((s) => s.trim())
            .filter(Boolean)
        if (names.length === 0) {
            showToast('추가할 화자 이름(쉼표로 별명 구분 가능)을 적어 주세요')
            return
        }
        sparkStore.palette.entries = [{ names, color: activeWheelHex.toUpperCase() }, ...sparkStore.palette.entries]
        saveSparkPalette()
        newGroupNames = ''
        selectedPaletteIdx = 0
        showToast(`「${names[0]}」 화자 색상 그룹을 추가했어요`)
    }

    function removePaletteGroup(idx: number) {
        sparkStore.palette.entries = sparkStore.palette.entries.filter((_, i) => i !== idx)
        if (selectedPaletteIdx === idx) selectedPaletteIdx = -1
        else if (selectedPaletteIdx > idx) selectedPaletteIdx--
        saveSparkPalette()
    }

    function pinRoomSpeakerToWheel(sp: { displayName: string; color: string; paletteGroupIndex: number }) {
        if (sp.paletteGroupIndex >= 0) {
            selectPaletteGroupForWheel(sp.paletteGroupIndex)
            return
        }
        setSpeakerCustomColor(sp.displayName, sp.color)
        const idx = sparkStore.palette.entries.length - 1
        if (idx >= 0) selectPaletteGroupForWheel(idx)
        showToast(`「${sp.displayName}」 색상을 고정하고 색상환에 불러왔어요`)
    }

    function mergeRoomSpeakerIntoSelected(speakerName: string) {
        if (selectedPaletteIdx < 0 || selectedPaletteIdx >= sparkStore.palette.entries.length) {
            showToast('먼저 아래 목록에서 묶을 대상 화자 그룹을 하나 눌러 선택해 주세요')
            return
        }
        const targetTitle = sparkStore.palette.entries[selectedPaletteIdx].names[0] || '선택 그룹'
        if (bindSpeakerAliasToGroup(selectedPaletteIdx, speakerName)) {
            showToast(`「${speakerName}」을(를) 「${targetTitle}」 그룹에 묶었어요`)
        }
    }

    async function handleResetSpeakerPalette(clearAutoToo: boolean) {
        const msg = clearAutoToo
            ? '직접 지정한 화자 색상 그룹과 채팅방 자동 배정 색상 기억을 모두 초기화할까요?'
            : '직접 지정한 화자 색상 그룹을 모두 비우고 자동 색상 배정으로 되돌릴까요?'
        const ok = await alertConfirm(msg)
        if (!ok) return
        resetCustomSpeakerPalette(clearAutoToo)
        selectedPaletteIdx = -1
        showToast('화자 색상을 초기 상태로 복원했어요')
    }

    // ------------------------------------------------------------------ Tab 5: Avatar Cards (Full r070 Parity) + Backup / Restore / Reset
    let avatarRoleTarget = $state<'char' | 'user'>('char')
    let selectedPersonaName = $state(DBState.db?.personas?.[DBState.db?.selectedPersona ?? 0]?.name ?? '')
    let avatarScopeMode = $state<'general' | 'pair'>('general')
    let avatarSourceFilter = $state('__all__')
    let avatarQuery = $state('')
    let avatarChosenOnly = $state(false)
    let avatarVisibleLimit = $state(48)
    let avatarPreviewUrls = $state<Record<string, string>>({})
    let backupFileInput = $state<HTMLInputElement | null>(null)
    const loadingAvatarPaths = new Set<string>()

    let pairKey = $derived(JSON.stringify([currentCharName, selectedPersonaName]))

    let hasExplicitPairAvatarOverride = $derived.by(() => {
        sparkStore.revision
        if (!currentCharName || !selectedPersonaName) return false
        return Boolean(sparkStore.avatarCards.pairs[pairKey]?.[avatarRoleTarget])
    })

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

    function isCbsUnsafeAssetName(name: string): boolean {
        return /::|\{\{|\}\}|["'`\r\n]/.test(name)
    }

    function updateAvatarCfg(mutator: (draft: SparkAvatarRoleConfig) => SparkAvatarRoleConfig | null) {
        const base: SparkAvatarRoleConfig = {
            mode: activeAvatarCfg.mode === 'random' ? 'random' : 'fixed',
            pool: [...(activeAvatarCfg.pool?.length ? activeAvatarCfg.pool : ['main'])],
            fixed: activeAvatarCfg.fixed || 'main',
        }
        const next = mutator(base)
        if (avatarScopeMode === 'pair' && currentCharName && selectedPersonaName) {
            const existingPair = { ...(sparkStore.avatarCards.pairs[pairKey] ?? {}) }
            if (!next) {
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
            if (!currentCharName) {
                showToast('먼저 상단에서 캐릭터를 선택하거나 봇 이름을 입력해 주세요')
                return
            }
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

    function tapAvatarTile(ref: string, unsafe = false) {
        if (unsafe) {
            showToast('이름에 CBS 기호(::, {{, }}, 따옴표)가 들어간 에셋은 사진 카드에 쓸 수 없어요')
            return
        }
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

    function addAllFilteredAvatarsToPool() {
        const validRefs = filteredAvatarAssets.filter((a) => !a.unsafe).map((a) => a.ref)
        if (validRefs.length === 0) return
        updateAvatarCfg((d) => {
            d.mode = 'random'
            const set = new Set(d.pool)
            for (const r of validRefs) set.add(r)
            d.pool = Array.from(set)
            return d
        })
        showToast(`검색 결과 ${validRefs.length}장을 랜덤 뽑기 목록에 넣었어요`)
    }

    function removeAllFilteredAvatarsFromPool() {
        const dropSet = new Set(filteredAvatarAssets.map((a) => a.ref))
        if (dropSet.size === 0) return
        updateAvatarCfg((d) => {
            const left = d.pool.filter((r) => !dropSet.has(r))
            d.pool = left.length > 0 ? left : ['main']
            if (d.mode === 'fixed' && dropSet.has(d.fixed)) d.fixed = 'main'
            return d
        })
        showToast('검색 결과 사진들을 뽑기 목록에서 뺐어요 (최소 기본 사진 1장 유지)')
    }

    function resetAvatarToMainOnly() {
        updateAvatarCfg(() => ({ mode: 'fixed', pool: ['main'], fixed: 'main' }))
        showToast('기본 사진 1장 고정으로 되돌렸어요')
    }

    function clearPairSpecificAvatar() {
        if (avatarScopeMode !== 'pair') return
        updateAvatarCfg(() => null)
        showToast('이 캐릭터×페르소나 조합 전용 설정을 비웠어요 (공통 설정을 따릅니다)')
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

    interface AvatarAssetOption {
        ref: string
        label: string
        group: string
        sourceKey: string
        srcPath: string
        duplicateCount: number
        unsafe: boolean
    }

    let availableAvatarAssets = $derived.by((): AvatarAssetOption[] => {
        const selectedPersonaObj =
            (DBState.db?.personas ?? []).find((p) => p.name === selectedPersonaName) ??
            DBState.db?.personas?.[DBState.db?.selectedPersona ?? 0]
        const mainSrcPath =
            avatarRoleTarget === 'char'
                ? String((targetChar as any)?.image ?? '')
                : String((selectedPersonaObj as any)?.icon ?? '')
        const list: AvatarAssetOption[] = [
            {
                ref: 'main',
                label: avatarRoleTarget === 'char' ? '캐릭터 기본 사진' : '페르소나 기본 사진',
                group: '기본 사진',
                sourceKey: 'src:main',
                srcPath: mainSrcPath,
                duplicateCount: 1,
                unsafe: false,
            },
        ]
        const byRef = new Map<string, AvatarAssetOption>([['main', list[0]]])
        const pushOrCount = (ref: string, label: string, group: string, sourceKey: string, srcPath: string) => {
            const existing = byRef.get(ref)
            if (existing) {
                existing.duplicateCount++
                return
            }
            const item: AvatarAssetOption = {
                ref,
                label,
                group,
                sourceKey,
                srcPath,
                duplicateCount: 1,
                unsafe: isCbsUnsafeAssetName(label),
            }
            byRef.set(ref, item)
            list.push(item)
        }
        if (targetChar) {
            for (const a of (targetChar as any).additionalAssets ?? []) {
                if (a?.[0]) pushOrCount(`asset:${a[0]}`, String(a[0]), '봇 추가 에셋', 'src:asset', String(a[1] ?? ''))
            }
            for (const e of (targetChar as any).emotionImages ?? []) {
                if (e?.[0]) pushOrCount(`emotion:${e[0]}`, String(e[0]), '감정 이미지', 'src:emotion', String(e[1] ?? ''))
            }
        }
        // Include global enabledModules + moduleIntergration + per-bot character.modules + per-chat chat.modules!
        const enabledModIds = collectEnabledModuleIdsForChar(targetChar)
        for (const m of DBState.db?.modules ?? []) {
            if (!m || !enabledModIds.has(m.id) || !Array.isArray(m.assets) || m.assets.length === 0) continue
            const ns = m.namespace || 'hokhok'
            const modTitle = m.name || ns
            const sourceKey = `mod:${m.id}`
            for (const a of m.assets) {
                if (a?.[0]) {
                    pushOrCount(`modasset:${ns}:${a[0]}`, String(a[0]), `모듈 · ${modTitle}`, sourceKey, String(a[1] ?? ''))
                }
            }
        }
        return list
    })

    let avatarSourceOptions = $derived.by(() => {
        const seen = new Map<string, { key: string; label: string; count: number }>()
        for (const item of availableAvatarAssets) {
            const cur = seen.get(item.sourceKey)
            if (cur) cur.count++
            else seen.set(item.sourceKey, { key: item.sourceKey, label: item.group, count: 1 })
        }
        return Array.from(seen.values())
    })

    let chosenRefSet = $derived(
        activeAvatarCfg.mode === 'random'
            ? new Set(activeAvatarCfg.pool)
            : new Set([activeAvatarCfg.fixed || 'main'])
    )

    let avatarSummarySentence = $derived.by(() => {
        const whoPrefix =
            avatarScopeMode === 'pair' && currentCharName && selectedPersonaName
                ? avatarRoleTarget === 'char'
                    ? `페르소나「${selectedPersonaName}」와 있을 때 `
                    : `캐릭터「${currentCharName}」와 있을 때 `
                : '상대가 누구든 '
        if (activeAvatarCfg.mode === 'random') {
            return `${whoPrefix}새 메시지마다 고른 ${activeAvatarCfg.pool?.length ?? 1}장 중에서 한 장이 뽑혀요.`
        }
        const fixedRef = activeAvatarCfg.fixed || 'main'
        const found = availableAvatarAssets.find((a) => a.ref === fixedRef)
        const label = found ? found.label : fixedRef === 'main' ? '기본 사진' : fixedRef
        return `${whoPrefix}항상「${label}」사진이 나와요.`
    })

    let filteredAvatarAssets = $derived.by(() => {
        const q = avatarQuery.trim().toLowerCase()
        return availableAvatarAssets.filter((item) => {
            if (avatarSourceFilter !== '__all__' && item.sourceKey !== avatarSourceFilter) return false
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

    // ------------------------------------------------------------------ Backup / Restore / Factory Reset
    function handleExportSparkBackup() {
        try {
            const json = exportSparkBackupJson()
            const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            const dateTag = new Date().toISOString().slice(0, 10)
            a.href = url
            a.download = `minirisu-spark-backup-${dateTag}.json`
            document.body.appendChild(a)
            a.click()
            a.remove()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
            showToast('스파크 백업 JSON 파일을 저장했어요')
        } catch (err: any) {
            showToast(`백업 내보내기 실패: ${err?.message ?? err}`)
        }
    }

    async function handleImportSparkBackupFile(e: Event) {
        const input = e.currentTarget as HTMLInputElement
        const file = input.files?.[0]
        input.value = ''
        if (!file) return
        try {
            const text = await file.text()
            const res = importSparkBackupJson(text)
            showToast(
                `백업 복원 완료 · 봇 테마 ${res.botSkinsCount}개 · 화자 ${res.paletteGroupsCount}그룹 · 사진 ${res.avatarCardsCount}개`
            )
        } catch (err: any) {
            showToast(`백업 불러오기 실패: ${err?.message ?? err}`)
        }
    }

    async function handleFactoryResetSpark() {
        const ok = await alertConfirm(
            '스파크 테마의 모든 개별 봇 테마, 화자 색상, 이름 별명, 사진 카드 설정을 초기 상태로 되돌릴까요?\n(필요하면 먼저 백업 JSON 저장을 눌러 보관해 주세요.)'
        )
        if (!ok) return
        resetAllSparkData(true)
        selectedPaletteIdx = -1
        showToast('스파크 설정을 모두 초기 상태로 되돌렸어요')
    }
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
            <button type="button" class="sp-top-btn" title="플러그인 저장소 다시 동기화" onclick={handleReloadPluginStorage}>
                <RefreshCwIcon size={13} />
            </button>
            <button
                type="button"
                class="sp-close-btn"
                aria-label="닫기"
                onclick={() => { minirisuPanels.sparkTheme = false }}
            >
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

    <!-- Live Real-CSS Spark Preview Stage -->
    {#if showPreview}
        <div class="sp-preview-wrap" class:sp-preview-dark-bg={!previewParts.bg}>
            <div class="sp-preview-meta">
                <span class="truncate">
                    {scope === 'bot' && hasBotTarget ? `${currentCharName} 미리보기` : '전체 기본 미리보기'}
                </span>
                <span class="sp-preview-skin-tag shrink-0">{skinLabelOf(previewSkinId)}</span>
            </div>
            <div class="chattext sp-preview-stage">
                <section
                    class="x-risu-ssp-message x-risu-ssp-skin-{previewSkinId} x-risu-ssp-message-char x-risu-ssp-message-current {previewOffClassString}"
                    style="margin:0;width:100%;padding:0.65rem 0.9rem 0.75rem;overflow:hidden;"
                >
                    <span class="x-risu-ssp-ambient" aria-hidden="true">
                        <i class="x-risu-ssp-fall x-risu-ssp-f1"></i>
                        <i class="x-risu-ssp-fall x-risu-ssp-white x-risu-ssp-f2"></i>
                        <i class="x-risu-ssp-glint x-risu-ssp-g1"></i>
                    </span>
                    <div class="x-risu-ssp-message-head">
                        <span>{previewDisplaySpeaker}</span>
                    </div>
                    <div class="x-risu-ssp-layout">
                        <div class="x-risu-ssp-copy">
                            <p style="margin:0 0 0.45em;">{@html previewSampleNarrationHtml}</p>
                            <div>
                                <span
                                    class="x-risu-spark-edit-cue-label x-risu-spark-speaker-char"
                                    style="--spark-label-text:#BFD9FF;--spark-accent:#7EB6FF"
                                >
                                    <span class="x-risu-spark-cue-spark" {...({ 'x-risu-cue-spark': 'dialogue' } as Record<string, string>)}></span>
                                    <span {...({ 'x-risu-cue-name': '1' } as Record<string, string>)}>{previewDisplaySpeaker}</span>
                                </span>
                                <span
                                    class="x-risu-spark-edit-cue x-risu-spark-edit-cue-dialogue x-risu-spark-edit-spoken"
                                    {...({ 'x-risu-cue-dialogue': '1', 'x-risu-cue-kind': 'dialogue' } as Record<string, string>)}
                                    style="--spark-accent:#7EB6FF;--spark-cue-background:rgba(126,182,255,0.16);--spark-cue-text:#F8FAFC"
                                >{@html previewSampleDialogueHtml}</span>
                            </div>
                        </div>
                    </div>
                </section>
            </div>
        </div>
    {/if}

    <!-- Always-accessible Scope Switch: [봇별 설정] vs [전체 기본 (모든 봇)] -->
    <div class="sp-scope-wrap">
        <button
            type="button"
            class="sp-scope-btn"
            class:active={scope === 'bot'}
            onclick={() => { scope = 'bot' }}
        >
            {hasBotTarget ? `봇별 · ${currentCharName}` : '봇별 설정 (봇 선택·이름 입력)'}
        </button>
        <button
            type="button"
            class="sp-scope-btn"
            class:active={scope === 'global'}
            onclick={() => { scope = 'global' }}
        >
            전체 기본 (모든 봇)
        </button>
    </div>

    <!-- Bot Selector + Direct Bot Name Input Bar (visible whenever editing per-bot!) -->
    {#if scope === 'bot'}
        <div class="sp-bot-target-bar">
            <div class="flex items-center gap-1.5 flex-wrap">
                <div class="sp-mini-seg shrink-0">
                    <button
                        type="button"
                        class:active={targetBotMode === 'db'}
                        disabled={allDbBots.length === 0}
                        onclick={() => { targetBotMode = 'db' }}
                    >내 봇 목록</button>
                    <button
                        type="button"
                        class:active={targetBotMode === 'manual'}
                        onclick={() => {
                            if (targetBotMode === 'db' && !manualBotName.trim() && currentCharName) {
                                manualBotName = currentCharName
                            }
                            targetBotMode = 'manual'
                        }}
                    >이름 직접 입력</button>
                </div>

                {#if targetBotMode === 'db' && allDbBots.length > 0}
                    <select
                        class="sp-select flex-1 min-w-[130px]"
                        aria-label="설정할 캐릭터 선택"
                        value={pickedBotCharIdx}
                        onchange={(e) => { pickedBotCharIdx = Number(e.currentTarget.value) }}
                    >
                        {#each allDbBots as b (b.charIndex)}
                            <option value={b.charIndex}>
                                {b.primaryName}{b.charIndex === $selectedCharID ? ' (현재 채팅)' : ''}
                            </option>
                        {/each}
                    </select>
                    {#if allDbBots.length > 5}
                        <button
                            type="button"
                            class="sp-mini-btn"
                            class:active={showBotPickerDrawer}
                            title="봇 이름으로 검색해 고르기"
                            onclick={() => { showBotPickerDrawer = !showBotPickerDrawer }}
                        >
                            <SearchIcon size={13} />
                        </button>
                    {/if}
                {:else}
                    <input
                        class="sp-text-input flex-1 min-w-[150px]"
                        type="text"
                        placeholder="설정할 봇·캐릭터 이름 직접 입력 (예: 쿠로사와 카즈키)"
                        bind:value={manualBotName}
                    />
                    {#if manualBotName}
                        <button
                            type="button"
                            class="sp-mini-btn"
                            onclick={() => { manualBotName = '' }}
                        >×</button>
                    {/if}
                {/if}
            </div>

            {#if showBotPickerDrawer && targetBotMode === 'db'}
                <div class="mt-1.5 space-y-1.5 border-t border-[#e5dfee] pt-1.5">
                    <div class="sp-search-row">
                        <SearchIcon size={13} class="text-[#7e889b] shrink-0" />
                        <input type="search" placeholder="내 봇 이름·별명 검색…" bind:value={botPickerQuery} />
                        {#if botPickerQuery}
                            <button type="button" class="text-[#7e889b] px-1" onclick={() => { botPickerQuery = '' }}>×</button>
                        {/if}
                    </div>
                    <div class="sp-bot-chip-list">
                        {#each filteredDbBots.slice(0, 30) as b (b.charIndex)}
                            <button
                                type="button"
                                class="sp-bot-pick-chip"
                                class:active={b.charIndex === pickedBotCharIdx}
                                onclick={() => {
                                    pickedBotCharIdx = b.charIndex
                                    showBotPickerDrawer = false
                                }}
                            >
                                {b.primaryName}{b.charIndex === $selectedCharID ? ' ✦' : ''}
                            </button>
                        {/each}
                    </div>
                </div>
            {/if}
        </div>

        {#if targetChar && pickedBotCharIdx >= 0}
            <PersonaBindBar charIndex={pickedBotCharIdx} variant="pastel" />
        {/if}
    {/if}

    <!-- Gem-Cut 5 Main Tabs (wraps cleanly on ultra-narrow screens, never hides buttons off-screen!) -->
    <nav class="sp-gem-tabs">
        <button type="button" class="sp-gem-tab" class:active={activeTab === 'skins'} onclick={() => { activeTab = 'skins' }}>
            테마
        </button>
        <button type="button" class="sp-gem-tab" class:active={activeTab === 'names'} onclick={() => { activeTab = 'names' }}>
            이름·대사
        </button>
        <button type="button" class="sp-gem-tab" class:active={activeTab === 'parts'} onclick={() => { activeTab = 'parts' }}>
            부분 켜기
        </button>
        <button type="button" class="sp-gem-tab" class:active={activeTab === 'palette'} onclick={() => { activeTab = 'palette' }}>
            화자 색
        </button>
        <button type="button" class="sp-gem-tab" class:active={activeTab === 'avatar'} onclick={() => { activeTab = 'avatar' }}>
            사진·백업
        </button>
    </nav>

    <!-- Single Clean Scroll Body -->
    <div class="sp-body">
        {#if activeTab === 'skins'}
            <!-- Current Selection Banner + Quick Cut-in Preview -->
            <div class="sp-current-banner">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                    <strong class="text-xs text-[#33486e]">
                        {#if scope === 'bot' && hasBotTarget}
                            {#if resolvedBotCfg.skinSource === 'bot'}
                                {currentCharName} 전용 테마 · {skinLabelOf(resolvedBotCfg.botSkinId)}
                            {:else}
                                {currentCharName} · 전체 기본 따르는 중 ({skinLabelOf(resolvedBotCfg.globalSkinId)})
                            {/if}
                        {:else if scope === 'bot'}
                            위 입력칸에 봇 이름을 적거나 내 봇을 골라 주세요
                        {:else}
                            전체 기본 테마 · {skinLabelOf(sparkStore.runtime.defaultSkinId)}
                        {/if}
                    </strong>
                    <div class="flex items-center gap-1.5">
                        <button
                            type="button"
                            class="sp-inline-reset"
                            onclick={() => previewSparkCutin(cutinSkinId, currentCharName || skinLabelOf(cutinSkinId))}
                        >
                            ▶ 컷인 미리보기
                        </button>
                        {#if scope === 'bot' && hasBotTarget && (resolvedBotCfg.skinSource === 'bot' || botUsesOwnParts || botUsesOwnLayout)}
                            <button type="button" class="sp-inline-reset" onclick={handleResetBot}>
                                <RotateCcwIcon size={11} /> 초기화
                            </button>
                        {/if}
                    </div>
                </div>
                <small class="text-[11px] text-[#6d788d] block mt-0.5">
                    {skinDescOf(previewSkinId)}
                </small>
            </div>

            <!-- Assigned Bots Manager (Available in BOTH Global & Bot Scopes, Searchable + Click to Jump!) -->
            {#if customBotSkins.length > 0}
                <div class="sp-panel-box">
                    <div class="flex items-center justify-between gap-2 flex-wrap">
                        <button
                            type="button"
                            class="text-xs font-bold text-[#46546d] text-left flex-1"
                            onclick={() => { showCustomBotList = !showCustomBotList }}
                        >
                            개별 테마가 지정된 봇 {customBotSkins.length}개 {showCustomBotList ? '▴' : '▾'}
                        </button>
                        <button type="button" class="sp-mini-btn" onclick={handleClearAllBotSkins}>
                            모두 기본 따르기로
                        </button>
                    </div>
                    {#if showCustomBotList}
                        <div class="mt-2 space-y-1.5">
                            {#if customBotSkins.length > 4}
                                <div class="sp-search-row">
                                    <SearchIcon size={13} class="text-[#7e889b] shrink-0" />
                                    <input type="search" placeholder="지정된 봇·테마 이름 검색" bind:value={customBotListQuery} />
                                </div>
                            {/if}
                            <div class="flex flex-col gap-1">
                                {#each filteredCustomBotSkins as entry, eIdx (entry.keyType + ':' + entry.key + ':' + eIdx)}
                                    <div class="sp-assigned-row">
                                        <button
                                            type="button"
                                            class="font-semibold truncate text-left flex-1 text-[#364b73] hover:underline"
                                            title="눌러서 이 봇 설정으로 바로 이동"
                                            onclick={() => jumpToBotEntry(entry)}
                                        >
                                            {entry.displayName}
                                        </button>
                                        <span class="text-[#7c8699] text-[11px] truncate">{skinLabelOf(entry.skinId)}</span>
                                        <button
                                            type="button"
                                            class="sp-del-x"
                                            aria-label={`${entry.displayName} 개별 테마 해제`}
                                            onclick={() => handleClearSingleBotSkin(entry)}
                                        >×</button>
                                    </div>
                                {/each}
                            </div>
                        </div>
                    {/if}
                </div>
            {/if}

            <!-- Theme Search -->
            <div class="sp-search-row">
                <SearchIcon size={14} class="text-[#7e889b] shrink-0" />
                <input type="search" placeholder="테마 찾기 (예: 카즈키, 체인소, 고죠, 페르소나, 도감)" bind:value={skinQuery} />
                {#if skinQuery}
                    <button type="button" class="text-[#7e889b] px-1" onclick={() => { skinQuery = '' }}>×</button>
                {/if}
            </div>

            <!-- 2-Column Gem-Cut Skin Grid -->
            <div class="sp-skin-grid">
                {#if scope === 'bot' && hasBotTarget && !skinQuery.trim()}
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
                    {@const isChosen = (scope === 'global' || !hasBotTarget)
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

        {:else if activeTab === 'names'}
            <!-- 1. Per-Bot Character Display Name, Default Orphan Speaker & Character Aliases -->
            <div class="sp-panel-box space-y-2.5">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                    <div class="text-xs font-bold text-[#3d4d68]">
                        봇 · 주연 이름 설정 {hasBotTarget ? `(${currentCharName})` : ''}
                    </div>
                    {#if scope === 'global'}
                        <button
                            type="button"
                            class="sp-mini-btn"
                            onclick={() => { scope = 'bot' }}
                        >봇 선택 열기</button>
                    {/if}
                </div>

                {#if !hasBotTarget}
                    <p class="text-[11.5px] text-[#737e93]">
                        상단에서 <strong>봇별 설정</strong>을 눌러 내 봇을 고르거나 봇 이름을 직접 입력하면, 이 캐릭터의 표시 이름·기본 주연 이름·별명을 모두 지정할 수 있어요.
                    </p>
                {:else}
                    {#if targetChar}
                        <div class="space-y-1">
                            <div class="text-[11.5px] font-semibold text-[#4e5d78]">
                                캐릭터 표시 이름 (별명 / <code class="text-[11px]">{'{{char}}'}</code>)
                            </div>
                            <div class="flex gap-1.5 flex-wrap">
                                <input
                                    class="sp-text-input"
                                    type="text"
                                    placeholder={`비워두면 원본 이름「${targetChar.name}」사용`}
                                    bind:value={nicknameDraft}
                                    onkeydown={(e) => { if (e.key === 'Enter') saveCharNickname() }}
                                />
                                <button type="button" class="sp-mini-btn active" onclick={saveCharNickname}>저장</button>
                            </div>
                        </div>
                    {/if}

                    <!-- Default Speaker for Unlabelled Orphan Quotes -->
                    <div class="space-y-1 pt-1 border-t border-[#ebe6f3]">
                        <div class="text-[11.5px] font-semibold text-[#4e5d78]">
                            화자 없는 대사의 기본 주연 이름
                        </div>
                        <div class="text-[11px] text-[#7a8499]">
                            이름표 없이 <code class="text-[10.5px]">"대사"</code> 또는 <code class="text-[10.5px]">'속마음'</code>만 적힌 줄을 이 인물의 대사창으로 표시해요.
                        </div>
                        <div class="flex gap-1.5 flex-wrap">
                            <input
                                class="sp-text-input"
                                type="text"
                                placeholder="비워두면 이름표 없는 기본 대사띠로 표시"
                                bind:value={defaultSpeakerDraft}
                                onkeydown={(e) => { if (e.key === 'Enter') saveDefaultSpeaker() }}
                            />
                            <button type="button" class="sp-mini-btn active" onclick={() => saveDefaultSpeaker()}>적용</button>
                            {#if currentCharName && defaultSpeakerDraft !== currentCharName}
                                <button
                                    type="button"
                                    class="sp-mini-btn"
                                    onclick={() => saveDefaultSpeaker(currentCharName)}
                                >봇 이름 넣기</button>
                            {/if}
                            {#if defaultSpeakerDraft}
                                <button
                                    type="button"
                                    class="sp-mini-btn"
                                    onclick={() => saveDefaultSpeaker('')}
                                >비우기</button>
                            {/if}
                        </div>
                    </div>

                    <!-- Character Speaker Aliases -->
                    <div class="space-y-1 pt-1 border-t border-[#ebe6f3]">
                        <div class="text-[11.5px] font-semibold text-[#4e5d78]">
                            이 캐릭터로 인식할 대사창 이름표 별명
                        </div>
                        <div class="text-[11px] text-[#7a8499]">
                            2글자 이상 별명은 성·이름이 붙어 나와도 자동으로 함께 인식해요 (예: <code>寿騎</code> → <code>黒澤寿騎</code>).
                        </div>
                        <div class="flex gap-1.5">
                            <input
                                class="sp-text-input"
                                type="text"
                                placeholder="별명 입력 (쉼표로 여러 개 가능, 예: 寿騎, 쿠로사와)"
                                bind:value={newCharAlias}
                                onkeydown={(e) => { if (e.key === 'Enter') addCharAlias() }}
                            />
                            <button type="button" class="sp-action-btn" aria-label="캐릭터 별명 추가" onclick={addCharAlias}>
                                <PlusIcon size={14} />
                            </button>
                        </div>
                        {#if currentCharAliases.length > 0}
                            <div class="flex flex-wrap gap-1.5 pt-1">
                                {#each currentCharAliases as alias (alias)}
                                    <span class="sp-alias-chip">
                                        {alias}
                                        <button type="button" aria-label={`${alias} 삭제`} onclick={() => removeCharAlias(alias)}>×</button>
                                    </span>
                                {/each}
                            </div>
                        {/if}
                    </div>
                {/if}
            </div>

            <!-- 2. User Names (Pink User Cue Box across all bots) -->
            <div class="sp-panel-box space-y-1.5">
                <div class="text-xs font-bold text-[#414e66]">내 이름들 (모든 봇 공통 · 분홍 대사창 적용)</div>
                <div class="text-[11px] text-[#7a8499]">
                    내 페르소나 이름은 자동 포함되며, 성이나 원문 표기(예: <code>蜜杏</code> → <code>篠崎蜜杏</code>)도 자동 인식돼요.
                </div>
                <div class="flex gap-1.5">
                    <input
                        class="sp-text-input"
                        type="text"
                        placeholder="예: 정민, 蜜杏, 시노자키 (쉼표 구분 가능)"
                        bind:value={newUserAlias}
                        onkeydown={(e) => { if (e.key === 'Enter') addUserAlias() }}
                    />
                    <button type="button" class="sp-action-btn" aria-label="내 이름 추가" onclick={addUserAlias}>
                        <PlusIcon size={14} />
                    </button>
                </div>
                {#if sparkStore.skins.userAliases.length > 0}
                    <div class="flex flex-wrap gap-1.5 pt-1">
                        {#each sparkStore.skins.userAliases as alias, uIdx (alias + ':' + uIdx)}
                            <span class="sp-alias-chip pink">
                                {alias}
                                <button type="button" aria-label={`${alias} 삭제`} onclick={() => removeUserAlias(alias)}>×</button>
                            </span>
                        {/each}
                    </div>
                {/if}
                {#if (DBState.db?.personas?.length ?? 0) > 0}
                    <div class="text-[11px] text-[#7c8699] pt-0.5">
                        자동 인식 중인 페르소나: {(DBState.db?.personas ?? []).map((p: any) => p?.name).filter(Boolean).join(', ')}
                    </div>
                {/if}
            </div>

            <!-- 3. Speaker Display Name Remapping (Raw Speaker -> Displayed Cue Label) -->
            <div class="sp-panel-box space-y-1.5">
                <div class="text-xs font-bold text-[#414e66]">화자 이름표 표시 바꾸기 (원본 → 화면 표시)</div>
                <div class="text-[11px] text-[#7a8499]">
                    채팅 원문은 건드리지 않고 화면의 이름표만 원하는 이름으로 바꿔 보여 줘요 (탭 편집도 그대로 작동해요).
                </div>
                <div class="flex gap-1.5 flex-wrap">
                    <input
                        class="sp-text-input min-w-[110px]"
                        type="text"
                        placeholder="원본 이름표 (예: Kazuki)"
                        bind:value={remapSourceDraft}
                    />
                    <input
                        class="sp-text-input min-w-[110px]"
                        type="text"
                        placeholder="표시할 이름 (예: 카즈키)"
                        bind:value={remapTargetDraft}
                        onkeydown={(e) => { if (e.key === 'Enter') addSpeakerDisplayRemap() }}
                    />
                    <button type="button" class="sp-action-btn" aria-label="이름표 표시 바꾸기 추가" onclick={addSpeakerDisplayRemap}>
                        <PlusIcon size={14} />
                    </button>
                </div>
                {#if speakerDisplayMapEntries.length > 0}
                    <div class="flex flex-col gap-1 pt-1">
                        {#each speakerDisplayMapEntries as [src, dst] (src)}
                            <div class="sp-assigned-row">
                                <span class="font-semibold text-[#54627a] truncate">{src}</span>
                                <span class="text-[#8a94a7] text-xs">→</span>
                                <span class="font-bold text-[#364b73] truncate flex-1">{dst}</span>
                                <button
                                    type="button"
                                    class="sp-del-x"
                                    aria-label={`${src} 표시 이름 매핑 삭제`}
                                    onclick={() => removeSpeakerDisplayRemap(src)}
                                >×</button>
                            </div>
                        {/each}
                    </div>
                {/if}
            </div>

            <!-- 4. Dialogue, Bilingual, Reading Mode & Foreign Regex Yield Status -->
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
                    <input
                        type="checkbox"
                        checked={sparkStore.palette.splitInlineDialogue}
                        onchange={(e) => {
                            sparkStore.palette.splitInlineDialogue = e.currentTarget.checked
                            saveSparkPalette()
                        }}
                    />
                </label>
                <label class="sp-check-line">
                    <span>S2D.TTS 대사 음성 점 표시</span>
                    <input
                        type="checkbox"
                        checked={sparkStore.palette.ttsDots}
                        onchange={(e) => {
                            sparkStore.palette.ttsDots = e.currentTarget.checked
                            saveSparkPalette()
                        }}
                    />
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
                        <label class="sp-check-line">
                            <span>풀 플레이 모드 (미연시 안에서 선택지·채팅 입력 바로 이어가기)</span>
                            <input
                                type="checkbox"
                                checked={vnEngineState.settings.fullPlayMode}
                                onchange={(e) => updateVnSettings({ fullPlayMode: e.currentTarget.checked })}
                            />
                        </label>
                        <label class="sp-check-line">
                            <span>실시간 NAI 배경 자동 생성 (장소·시간대 바뀔 때 생성·캐시)</span>
                            <input
                                type="checkbox"
                                checked={vnEngineState.settings.autoGenerateBg}
                                onchange={(e) => updateVnSettings({ autoGenerateBg: e.currentTarget.checked })}
                            />
                        </label>
                        <label class="sp-check-line">
                            <span>즉석 투명 스탠딩 자동 생성 (전용 스탠딩 없는 봇 화자별 1장 캐시)</span>
                            <input
                                type="checkbox"
                                checked={vnEngineState.settings.autoGenerateStanding}
                                onchange={(e) => updateVnSettings({ autoGenerateStanding: e.currentTarget.checked })}
                            />
                        </label>
                        <label class="sp-check-line">
                            <span>BGM 크로스페이드 재생 & S2D.TTS 보이스 덕킹</span>
                            <input
                                type="checkbox"
                                checked={vnEngineState.settings.bgmEnabled}
                                onchange={(e) => updateVnSettings({ bgmEnabled: e.currentTarget.checked })}
                            />
                        </label>
                    {/if}
                </div>

                <div class="pt-1.5 border-t border-[#ebe6f3] text-[11px] text-[#6d788d]">
                    {#if activeForeignDisplayRegexCount > 0}
                        ✦ 다른 모듈·봇 화면 정규식 <strong>{activeForeignDisplayRegexCount}개</strong>가 읽는 줄과 GigaTrans·라이트보드 구간은 스파크가 먼저 비켜 줘요.
                    {:else}
                        ✦ 다른 모듈·봇 화면 정규식, GigaTrans 원문 보기(<code>✦</code>), 주석 툴팁 따옴표를 자동으로 보호해요.
                    {/if}
                </div>
            </div>

        {:else if activeTab === 'parts'}
            {#if scope === 'bot' && hasBotTarget}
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
            {:else}
                <div class="flex items-center justify-between gap-2 flex-wrap px-0.5">
                    <span class="text-[11px] text-[#6d788d]">
                        칩을 누르면 바로 켜지고 꺼져요. 꺼진 부분은 기본 ✦ 별 테마 모양으로 나와요.
                    </span>
                    <button
                        type="button"
                        class="sp-mini-btn"
                        class:active={showAdvancedGlobalPartModes}
                        onclick={() => { showAdvancedGlobalPartModes = !showAdvancedGlobalPartModes }}
                    >
                        {showAdvancedGlobalPartModes ? '간단 칩으로 보기' : '봇/전체 우선순위 설정'}
                    </button>
                </div>
            {/if}

            {#each [
                { key: 'color', title: '배경 · 장식 · 글씨색 분리 (4종 독립 토글)' },
                { key: 'skin', title: '메시지 모양 (스파크 기본 8종)' },
                { key: 'world', title: '미니리스 화면 · 연출 (7종)' },
            ] as grp (grp.key)}
                <div class="sp-panel-box">
                    <div class="text-xs font-bold text-[#46546d] mb-1.5">{grp.title}</div>
                    {#if scope === 'global' && showAdvancedGlobalPartModes}
                        <div class="flex flex-col gap-1.5">
                            {#each SPARK_PARTS_CATALOG.filter((p) => p.group === grp.key) as part (part.id)}
                                {@const curMode = getGlobalPartMode(part.id)}
                                <div class="flex items-center justify-between gap-2 flex-wrap py-0.5 border-b border-[#f0ecf6] last:border-b-0">
                                    <span class="text-xs font-semibold text-[#414e66]" title={part.hint}>{part.label}</span>
                                    <div class="sp-mini-seg">
                                        {#each [
                                            { m: 'bot' as GlobalPartMode, label: '봇 테마 우선' },
                                            { m: 'global' as GlobalPartMode, label: '전체 테마 고정' },
                                            { m: 'off' as GlobalPartMode, label: '끄기' },
                                        ] as opt (opt.m)}
                                            <button
                                                type="button"
                                                class:active={curMode === opt.m}
                                                onclick={() => setGlobalPartMode(part.id, opt.m)}
                                            >{opt.label}</button>
                                        {/each}
                                    </div>
                                </div>
                            {/each}
                        </div>
                    {:else}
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
                    {/if}
                    {#if grp.key === 'world'}
                        <div class="sp-cutin-preview">
                            <button
                                type="button"
                                class="sp-part-chip"
                                onclick={() => previewSparkCutin(cutinSkinId, currentCharName || skinLabelOf(cutinSkinId))}
                            >▶ 진입 컷인 미리 보기</button>
                            <span class="text-[11px] text-[#6d788d]">
                                {skinLabelOf(cutinSkinId)} · {hasAftertoneCutin(cutinSkinId) ? '애프터톤 컷인' : '보석 리본 컷인'} · 화면 탭이나 뒤로가기로 바로 닫혀요
                            </span>
                        </div>
                    {/if}
                </div>
            {/each}

            <!-- Restored Legacy Spark Module Custom Toggles: Avatar Visibility, Focus & PC View Rail -->
            <div class="sp-panel-box space-y-2">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                    <span class="text-xs font-bold text-[#46546d]">사진 카드 표시 · 초점 · PC 세로 레일</span>
                    {#if scope === 'bot' && hasBotTarget}
                        <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#55657f] cursor-pointer">
                            <input
                                type="checkbox"
                                class="accent-[#7f9cd4]"
                                checked={botUsesOwnLayout}
                                onchange={(e) => handleToggleBotOwnLayout(e.currentTarget.checked)}
                            />
                            <span>이 봇만 따로</span>
                        </label>
                    {/if}
                </div>

                <div class="grid grid-cols-2 gap-1.5">
                    <button
                        type="button"
                        class="sp-part-chip text-center"
                        class:off={!activeLayoutOpts.showCharAvatar}
                        onclick={() => applyLayoutPatch({ showCharAvatar: !activeLayoutOpts.showCharAvatar })}
                    >
                        캐릭터 사진 카드 {activeLayoutOpts.showCharAvatar ? '표시' : '숨김'}
                    </button>
                    <button
                        type="button"
                        class="sp-part-chip text-center"
                        class:off={!activeLayoutOpts.showUserAvatar}
                        onclick={() => applyLayoutPatch({ showUserAvatar: !activeLayoutOpts.showUserAvatar })}
                    >
                        페르소나 사진 카드 {activeLayoutOpts.showUserAvatar ? '표시' : '숨김'}
                    </button>
                </div>

                <div class="flex items-center justify-between gap-2 flex-wrap">
                    <span class="text-xs font-semibold text-[#4e5d78]">가로 사진 초점 위치</span>
                    <div class="sp-mini-seg">
                        <button
                            type="button"
                            class:active={activeLayoutOpts.avatarFocus === 'top25'}
                            onclick={() => applyLayoutPatch({ avatarFocus: 'top25' })}
                        >위쪽 25%</button>
                        <button
                            type="button"
                            class:active={activeLayoutOpts.avatarFocus === 'center'}
                            onclick={() => applyLayoutPatch({ avatarFocus: 'center' })}
                        >중앙</button>
                        <button
                            type="button"
                            class:active={activeLayoutOpts.avatarFocus === 'top'}
                            onclick={() => applyLayoutPatch({ avatarFocus: 'top' })}
                        >맨 위</button>
                    </div>
                </div>

                <label class="sp-check-line">
                    <span>PC 넓은 화면 세로 이미지 레일 (메시지 상단 ✦ 버튼과 연동)</span>
                    <input
                        type="checkbox"
                        checked={activeLayoutOpts.pcViewRail}
                        onchange={(e) => applyLayoutPatch({ pcViewRail: e.currentTarget.checked })}
                    />
                </label>
            </div>

        {:else if activeTab === 'palette'}
            <!-- 1. Active Room / Auto-detected Speakers Quick Bar -->
            {#if roomSpeakers.length > 0}
                <div class="sp-panel-box space-y-1.5">
                    <div class="flex items-center justify-between gap-2 flex-wrap">
                        <span class="text-xs font-bold text-[#414e66]">
                            {activeRoomKey ? '이 채팅방 등장 화자' : '자동 인식된 화자'} ({roomSpeakers.length}명)
                        </span>
                        <span class="text-[10.5px] text-[#7a8499]">누르면 색상환에서 바로 색을 조정해요</span>
                    </div>
                    <div class="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                        {#each roomSpeakers as sp (sp.normalizedKey)}
                            <div class="sp-room-sp-pill">
                                <button
                                    type="button"
                                    class="inline-flex items-center gap-1.5 font-semibold text-[11.5px] text-[#3a4a66]"
                                    title="눌러서 색 고정 및 색상환으로 불러오기"
                                    onclick={() => pinRoomSpeakerToWheel(sp)}
                                >
                                    <span class="sp-room-dot" style="background:{sp.color}"></span>
                                    <span>{sp.displayName}</span>
                                    {#if sp.mappedDisplayName}
                                        <span class="text-[10px] text-[#7f92b5]">({sp.mappedDisplayName})</span>
                                    {/if}
                                    {#if sp.isCustom}
                                        <span class="text-[10px] text-[#5472ae]">✦</span>
                                    {/if}
                                </button>
                                {#if selectedPaletteIdx >= 0 && sp.paletteGroupIndex !== selectedPaletteIdx}
                                    <button
                                        type="button"
                                        class="sp-room-merge-btn"
                                        title="현재 선택된 화자 그룹의 별명으로 합치기"
                                        onclick={() => mergeRoomSpeakerIntoSelected(sp.displayName)}
                                    >+묶기</button>
                                {/if}
                            </div>
                        {/each}
                    </div>
                </div>
            {/if}

            <!-- 2. Original Spark HSL Color Wheel + Saturation & Lightness Sliders + Live Spoken/Thought Dual Preview -->
            <div class="sp-panel-box space-y-2.5">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                    <div class="text-xs font-bold text-[#414e66]">
                        {#if selectedPaletteIdx >= 0 && sparkStore.palette.entries[selectedPaletteIdx]}
                            선택 그룹 편집 중 ·「{sparkStore.palette.entries[selectedPaletteIdx].names[0]}」
                        {:else}
                            화자 색상환 · 새 그룹 색상 고르기
                        {/if}
                    </div>
                    {#if selectedPaletteIdx >= 0}
                        <button
                            type="button"
                            class="sp-mini-btn"
                            onclick={() => { selectedPaletteIdx = -1 }}
                        >선택 해제 (새 그룹용)</button>
                    {/if}
                </div>

                <div class="sp-wheel-layout">
                    <!-- Interactive 2D HSL Wheel -->
                    <div class="sp-wheel-box">
                        <canvas
                            bind:this={wheelCanvas}
                            width={WHEEL_SIZE}
                            height={WHEEL_SIZE}
                            class="sp-wheel-canvas"
                            onpointerdown={(e) => {
                                isDraggingWheel = true
                                e.currentTarget.setPointerCapture(e.pointerId)
                                pickOnWheelFromEvent(e)
                            }}
                            onpointermove={(e) => {
                                if (isDraggingWheel) pickOnWheelFromEvent(e)
                            }}
                            onpointerup={() => { isDraggingWheel = false }}
                            onpointercancel={() => { isDraggingWheel = false }}
                        ></canvas>
                        <span
                            class="sp-wheel-knob"
                            style="left:{wheelKnobPos.xPct}%;top:{wheelKnobPos.yPct}%;background:{activeWheelHex};"
                        ></span>
                    </div>

                    <!-- Sliders + Hex + Neutral Preset Bar -->
                    <div class="sp-wheel-controls">
                        <label class="sp-slider-row">
                            <div class="flex justify-between text-[11px] font-semibold text-[#515f78]">
                                <span>채도</span>
                                <span>{wheelSat}%</span>
                            </div>
                            <input
                                type="range"
                                min="0"
                                max="100"
                                value={wheelSat}
                                oninput={(e) => {
                                    wheelSat = Number(e.currentTarget.value)
                                    applyCurrentWheelColor(hslToHex(wheelHue, wheelSat, wheelLight))
                                }}
                            />
                        </label>

                        <label class="sp-slider-row">
                            <div class="flex justify-between text-[11px] font-semibold text-[#515f78]">
                                <span>밝기</span>
                                <span>{wheelLight}%</span>
                            </div>
                            <input
                                type="range"
                                min="20"
                                max="92"
                                value={wheelLight}
                                oninput={(e) => {
                                    wheelLight = Number(e.currentTarget.value)
                                    applyCurrentWheelColor(hslToHex(wheelHue, wheelSat, wheelLight))
                                }}
                            />
                        </label>

                        <div class="flex items-center gap-1.5 flex-wrap">
                            <span class="w-6 h-6 border border-[#d6d0e4] shrink-0" style="background:{activeWheelHex}"></span>
                            <input
                                type="text"
                                class="sp-hex-input"
                                maxlength={7}
                                aria-label="색상 HEX 코드"
                                bind:value={hexInputDraft}
                                onchange={() => setWheelFromHex(hexInputDraft)}
                                onkeydown={(e) => { if (e.key === 'Enter') setWheelFromHex(hexInputDraft) }}
                            />
                            <button
                                type="button"
                                class="sp-mini-btn"
                                onclick={makeNeutralAtCurrentLightness}
                            >현재 밝기 무채색</button>
                        </div>

                        <div class="flex items-center gap-1 flex-wrap">
                            <span class="text-[10.5px] text-[#7a8499] mr-0.5">무채색:</span>
                            {#each NEUTRAL_SWATCHES as gray (gray)}
                                <button
                                    type="button"
                                    class="w-5 h-5 border border-white shadow-sm"
                                    style="background:{gray}"
                                    aria-label={`무채색 ${gray}`}
                                    onclick={() => setWheelFromHex(gray)}
                                ></button>
                            {/each}
                        </div>
                    </div>
                </div>

                <!-- Live Dual Preview: Spoken Quote vs Inner Thought (Exact r070!) -->
                <div class="sp-cue-dual-preview">
                    <div class="sp-cue-sample" style="--sp-c:{activeWheelHex}">
                        <div class="sp-cue-sample-head">✦ 큰따옴표 · 대사</div>
                        <div class="sp-cue-sample-spoken">“기다렸어. 오늘 바람이 꽤 선선하네.”</div>
                    </div>
                    <div class="sp-cue-sample" style="--sp-c:{activeWheelHex}">
                        <div class="sp-cue-sample-head">✧ 작은따옴표 · 속마음</div>
                        <div class="sp-cue-sample-thought">‘조금만 더 같이 걷고 싶다.’</div>
                    </div>
                </div>

                <!-- Add New Group directly with activeWheelHex -->
                <div class="flex gap-1.5 items-center pt-1 border-t border-[#ebe6f3]">
                    <span class="w-7 h-7 border border-[#dfd9eb] shrink-0" style="background:{activeWheelHex}"></span>
                    <input
                        class="sp-text-input"
                        type="text"
                        placeholder="새 화자 그룹 추가 (쉼표로 별명 묶기: 카즈키, 寿騎)"
                        bind:value={newGroupNames}
                        onkeydown={(e) => { if (e.key === 'Enter') addPaletteGroup() }}
                    />
                    <button type="button" class="sp-action-btn" aria-label="새 화자 그룹 추가" onclick={addPaletteGroup}>
                        <PlusIcon size={14} />
                    </button>
                </div>
            </div>

            <!-- 3. Speaker Color Groups List (Always Searchable + Reset Options) -->
            <div class="sp-panel-box space-y-2">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                    <span class="text-xs font-bold text-[#414e66]">
                        화자 색상 그룹 (검색 {filteredPaletteEntries.length}개 · 전체 {sparkStore.palette.entries.length}개)
                    </span>
                    <div class="flex items-center gap-1 flex-wrap">
                        {#if sparkStore.palette.entries.length > 0}
                            <button
                                type="button"
                                class="sp-mini-btn"
                                onclick={() => handleResetSpeakerPalette(false)}
                            >지정색 비우기</button>
                        {/if}
                        <button
                            type="button"
                            class="sp-mini-btn"
                            onclick={() => handleResetSpeakerPalette(true)}
                        >초기 색상 복원</button>
                    </div>
                </div>

                <div class="sp-search-row">
                    <SearchIcon size={13} class="text-[#7e889b] shrink-0" />
                    <input type="search" placeholder="화자 이름·별명 그룹 검색…" bind:value={paletteSearch} />
                    {#if paletteSearch}
                        <button type="button" class="text-[#7e889b] px-1" onclick={() => { paletteSearch = '' }}>×</button>
                    {/if}
                </div>

                {#if filteredPaletteEntries.length === 0}
                    <div class="text-[11.5px] text-[#7c8699] py-2 text-center">
                        {sparkStore.palette.entries.length === 0
                            ? '아직 고정한 화자 그룹이 없어요. 새 화자는 25색 파스텔 팔레트에서 겹치지 않게 자동 배정돼요.'
                            : '검색어와 일치하는 화자 그룹이 없어요.'}
                    </div>
                {:else}
                    <div class="flex flex-col gap-1.5">
                        {#each filteredPaletteEntries as { entry, index } (index)}
                            <div
                                class="sp-speaker-row"
                                class:selected={selectedPaletteIdx === index}
                            >
                                <button
                                    type="button"
                                    class="sp-swatch-pick-btn"
                                    style="background:{entry.color}"
                                    title="눌러서 위 색상환으로 세밀하게 조절"
                                    aria-label={`${entry.names[0] ?? '화자'} 색상환 편집`}
                                    onclick={() => selectPaletteGroupForWheel(index)}
                                ></button>
                                <input
                                    class="sp-speaker-names"
                                    type="text"
                                    aria-label="화자 그룹 이름 및 별명 목록"
                                    value={entry.names.join(', ')}
                                    onfocus={() => selectPaletteGroupForWheel(index)}
                                    onchange={(e) => {
                                        const parsed = e.currentTarget.value
                                            .split(/[,，]/)
                                            .map((s) => s.trim())
                                            .filter(Boolean)
                                        if (parsed.length > 0) {
                                            entry.names = parsed
                                            saveSparkPalette()
                                        }
                                    }}
                                />
                                <button
                                    type="button"
                                    class="sp-del-x"
                                    aria-label="화자 그룹 삭제"
                                    onclick={() => removePaletteGroup(index)}
                                >
                                    <Trash2Icon size={13} />
                                </button>
                            </div>
                        {/each}
                    </div>
                {/if}
            </div>

        {:else if activeTab === 'avatar'}
            <!-- 1. Avatar Card Manager (Full r070 Parity) -->
            <div class="sp-panel-box space-y-2">
                <div class="grid grid-cols-2 gap-1.5">
                    <button
                        type="button"
                        class="sp-mode-btn"
                        class:active={avatarRoleTarget === 'char'}
                        onclick={() => { avatarRoleTarget = 'char' }}
                    >
                        캐릭터 ({currentCharName || '미선택'})
                    </button>
                    <button
                        type="button"
                        class="sp-mode-btn"
                        class:active={avatarRoleTarget === 'user'}
                        onclick={() => { avatarRoleTarget = 'user' }}
                    >
                        내 페르소나 ({selectedPersonaName || '기본'})
                    </button>
                </div>

                {#if (DBState.db?.personas?.length ?? 0) > 0}
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <select class="sp-select flex-1 min-w-[130px]" aria-label="페르소나 선택" bind:value={selectedPersonaName}>
                            {#each DBState.db.personas ?? [] as p, pIdx ((p.id || p.name || 'p') + ':' + pIdx)}
                                <option value={p.name}>
                                    {p.name}{pIdx === (DBState.db.selectedPersona ?? 0) ? ' (지금 페르소나)' : ''}
                                </option>
                            {/each}
                        </select>
                        {#if currentCharName && selectedPersonaName}
                            <div class="sp-mini-seg">
                                <button
                                    type="button"
                                    class:active={avatarScopeMode === 'general'}
                                    onclick={() => { avatarScopeMode = 'general' }}
                                >어떤 상대든 공통</button>
                                <button
                                    type="button"
                                    class:active={avatarScopeMode === 'pair'}
                                    onclick={() => { avatarScopeMode = 'pair' }}
                                >이 조합만</button>
                            </div>
                        {/if}
                    </div>
                {/if}

                <div class="grid grid-cols-2 gap-1.5">
                    <button
                        type="button"
                        class="sp-mode-btn"
                        class:active={activeAvatarCfg.mode === 'random'}
                        onclick={() => setAvatarMode('random')}
                    >
                        새 메시지마다 랜덤 ({activeAvatarCfg.pool?.length ?? 1}장)
                    </button>
                    <button
                        type="button"
                        class="sp-mode-btn"
                        class:active={activeAvatarCfg.mode !== 'random'}
                        onclick={() => setAvatarMode('fixed')}
                    >
                        한 장 고정
                    </button>
                </div>

                <!-- Live human-readable summary sentence (from original Spark!) -->
                <div class="sp-avatar-summary">
                    ✦ {avatarSummarySentence}
                </div>

                <!-- Source Filter + Search + Chosen Only -->
                <div class="flex gap-1.5 items-center flex-wrap">
                    <select
                        class="sp-select max-w-[160px]"
                        aria-label="사진 출처 필터"
                        bind:value={avatarSourceFilter}
                        onchange={() => { avatarVisibleLimit = 48 }}
                    >
                        <option value="__all__">전체 출처 ({availableAvatarAssets.length}장)</option>
                        {#each avatarSourceOptions as src (src.key)}
                            <option value={src.key}>{src.label} ({src.count})</option>
                        {/each}
                    </select>
                    <div class="sp-search-row flex-1 min-w-[130px]">
                        <SearchIcon size={13} class="text-[#7e889b] shrink-0" />
                        <input
                            type="search"
                            placeholder="사진·모듈 이름 검색"
                            bind:value={avatarQuery}
                            oninput={() => { avatarVisibleLimit = 48 }}
                        />
                        {#if avatarQuery}
                            <button type="button" class="text-[#7e889b] px-1" onclick={() => { avatarQuery = '' }}>×</button>
                        {/if}
                    </div>
                    <button
                        type="button"
                        class="sp-mini-btn"
                        class:active={avatarChosenOnly}
                        onclick={() => { avatarChosenOnly = !avatarChosenOnly }}
                    >고른 것만</button>
                </div>

                <!-- Batch Quick Actions -->
                <div class="flex items-center justify-between gap-1.5 flex-wrap">
                    <span class="text-[11px] font-semibold text-[#6d788d]">
                        검색 결과 {filteredAvatarAssets.length}장
                    </span>
                    <div class="flex flex-wrap gap-1">
                        <button type="button" class="sp-mini-btn" onclick={addAllFilteredAvatarsToPool}>
                            검색 결과 전부 넣기
                        </button>
                        <button type="button" class="sp-mini-btn" onclick={removeAllFilteredAvatarsFromPool}>
                            검색 결과 전부 빼기
                        </button>
                        <button type="button" class="sp-mini-btn" onclick={resetAvatarToMainOnly}>
                            기본 사진만
                        </button>
                        {#if avatarScopeMode === 'pair' && hasExplicitPairAvatarOverride}
                            <button type="button" class="sp-mini-btn" onclick={clearPairSpecificAvatar}>
                                이 조합 설정 지우기
                            </button>
                        {/if}
                    </div>
                </div>

                <div class="sp-avatar-grid">
                    {#each displayedAvatarAssets as item, aIdx (item.ref + ':' + aIdx)}
                        {@const isPicked = chosenRefSet.has(item.ref)}
                        <button
                            type="button"
                            class="sp-avatar-tile"
                            class:chosen={isPicked}
                            class:unsafe={item.unsafe}
                            title={item.unsafe ? '이름에 CBS 특수기호(::, {{, }}, 따옴표)가 있어 사용할 수 없어요' : `${item.label} (${item.group})`}
                            onclick={() => tapAvatarTile(item.ref, item.unsafe)}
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
                                {#if item.duplicateCount > 1}
                                    <span class="sp-avatar-dup">{item.duplicateCount}장</span>
                                {/if}
                            </div>
                            <span class="sp-avatar-name">
                                {item.label}{item.unsafe ? ' (기호불가)' : ''}
                            </span>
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

            <!-- 2. Lossless Spark Data Backup / Restore / Factory Reset -->
            <div class="sp-panel-box space-y-2">
                <div class="text-xs font-bold text-[#414e66]">스파크 데이터 백업 · 복원 · 초기화</div>
                <div class="text-[11px] text-[#7a8499]">
                    봇별 테마, 이름 별명, 기본 주연, 화자 색상, 사진 카드 설정을 JSON 파일로 백업하거나 복원할 수 있어요 (원본 스파크 개인판 저장 형식과 100% 호환).
                </div>
                <input
                    bind:this={backupFileInput}
                    type="file"
                    accept=".json,application/json"
                    class="hidden"
                    onchange={handleImportSparkBackupFile}
                />
                <div class="grid grid-cols-2 gap-1.5">
                    <button type="button" class="sp-backup-btn" onclick={handleExportSparkBackup}>
                        <DownloadIcon size={13} /> 백업 JSON 저장
                    </button>
                    <button type="button" class="sp-backup-btn" onclick={() => backupFileInput?.click()}>
                        <UploadIcon size={13} /> 백업 JSON 불러오기
                    </button>
                    <button type="button" class="sp-backup-btn" onclick={handleReloadPluginStorage}>
                        <RefreshCwIcon size={13} /> 플러그인 저장소 동기화
                    </button>
                    <button type="button" class="sp-backup-btn danger" onclick={handleFactoryResetSpark}>
                        <RotateCcwIcon size={13} /> 스파크 전체 초기화
                    </button>
                </div>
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
        gap: 7px;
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
        gap: 8px;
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
        max-height: 142px;
        overflow-y: auto;
        font-size: 13px;
    }

    /* Scope Switch */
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
        min-height: 33px;
        padding: 5px 8px;
        font-size: 12px;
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

    /* Bot Target Picker & Direct Input Bar */
    .sp-bot-target-bar {
        position: relative;
        z-index: 1;
        flex-shrink: 0;
        padding: 6px 8px;
        background: rgba(255, 255, 255, 0.85);
        border: 1px solid #e2dceb;
    }
    .sp-bot-chip-list {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
        max-height: 88px;
        overflow-y: auto;
    }
    .sp-bot-pick-chip {
        padding: 3px 8px;
        font-size: 11.5px;
        font-weight: 650;
        background: #f3f0f8;
        border: 1px solid #dfd9eb;
        color: #4f5c73;
    }
    .sp-bot-pick-chip.active {
        background: #edf3fc;
        border-color: #89a4d8;
        color: #324a78;
        font-weight: 750;
    }

    /* Gem-Cut 5 Tabs — wraps cleanly, zero horizontal scroll hiding */
    .sp-gem-tabs {
        position: relative;
        z-index: 1;
        flex-shrink: 0;
        display: grid;
        grid-template-columns: repeat(5, minmax(0, 1fr));
        gap: 4px;
        border-bottom: 1px solid #e5dfee;
        padding-bottom: 5px;
    }
    .sp-gem-tab {
        min-height: 33px;
        padding: 6px 3px;
        font-size: 11.5px;
        font-weight: 750;
        background: #eae5f1;
        color: #667186;
        clip-path: polygon(6px 0, 100% 0, 100% 100%, 0 100%, 0 6px);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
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
        gap: 8px;
        padding-bottom: 14px;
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
        height: 34px;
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
        height: 33px;
        padding: 0 9px;
        font-size: 12.5px;
        background: #ffffff;
        border: 1px solid #dfd9eb;
        color: #3d485c;
        outline: none;
    }
    .sp-select {
        height: 33px;
        padding: 0 8px;
        font-size: 12px;
        background: #ffffff;
        border: 1px solid #dfd9eb;
        color: #3d485c;
    }
    .sp-action-btn {
        width: 33px;
        height: 33px;
        display: grid;
        place-items: center;
        background: #9db2de;
        color: #ffffff;
        flex-shrink: 0;
    }
    .sp-mini-btn {
        height: 30px;
        padding: 0 8px;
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
        flex-wrap: wrap;
        border: 1px solid #dfd9eb;
        background: #f5f2f9;
    }
    .sp-mini-seg button {
        padding: 5px 8px;
        font-size: 11px;
        font-weight: 700;
        color: #6c768b;
        white-space: nowrap;
    }
    .sp-mini-seg button.active {
        background: #9db2de;
        color: #ffffff;
    }
    .sp-mini-seg button:disabled {
        opacity: 0.4;
    }
    .sp-check-line {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 12.5px;
        color: #46536b;
        cursor: pointer;
    }
    .sp-check-line input {
        width: 16px;
        height: 16px;
        accent-color: #7f9cd4;
        flex-shrink: 0;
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

    /* HSL Color Wheel & Dual Cue Preview */
    .sp-room-sp-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 3px 7px;
        background: #f8f6fc;
        border: 1px solid #e2dceb;
    }
    .sp-room-dot {
        width: 9px;
        height: 9px;
        border-radius: 2px;
        transform: rotate(45deg);
        flex-shrink: 0;
    }
    .sp-room-merge-btn {
        font-size: 10px;
        font-weight: 750;
        padding: 1px 5px;
        background: #e7effc;
        color: #45629a;
        border: 1px solid #c6d7f2;
    }
    .sp-wheel-layout {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: center;
        gap: 12px;
    }
    .sp-wheel-box {
        position: relative;
        width: 172px;
        height: 172px;
        flex-shrink: 0;
        border-radius: 50%;
        box-shadow: 0 2px 10px rgba(72, 85, 118, 0.14), 0 0 0 3px #ffffff;
        touch-action: none;
    }
    .sp-wheel-canvas {
        width: 100%;
        height: 100%;
        border-radius: 50%;
        display: block;
        cursor: crosshair;
    }
    .sp-wheel-knob {
        position: absolute;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        border: 2.5px solid #ffffff;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
        transform: translate(-50%, -50%);
        pointer-events: none;
    }
    .sp-wheel-controls {
        flex: 1;
        min-width: 185px;
        display: flex;
        flex-direction: column;
        gap: 7px;
    }
    .sp-slider-row {
        display: flex;
        flex-direction: column;
        gap: 2px;
    }
    .sp-slider-row input[type="range"] {
        width: 100%;
        accent-color: #7f9cd4;
    }
    .sp-hex-input {
        width: 82px;
        height: 30px;
        padding: 0 7px;
        font-family: ui-monospace, monospace;
        font-size: 12px;
        font-weight: 700;
        background: #ffffff;
        border: 1px solid #dfd9eb;
        color: #3d485c;
        outline: none;
    }
    .sp-cue-dual-preview {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
        gap: 6px;
    }
    .sp-cue-sample {
        padding: 7px 9px;
        background: #1b202e;
        color: #f4f7fc;
        border: 1px solid #2d354a;
    }
    .sp-cue-sample-head {
        font-size: 10.5px;
        font-weight: 750;
        color: var(--sp-c);
        margin-bottom: 4px;
    }
    .sp-cue-sample-spoken {
        font-size: 11.5px;
        line-height: 1.45;
        padding: 5px 8px;
        border-left: 3px solid var(--sp-c);
        background: color-mix(in srgb, var(--sp-c) 18%, transparent);
    }
    .sp-cue-sample-thought {
        font-size: 11.5px;
        line-height: 1.45;
        padding: 5px 8px;
        border: 1px dashed color-mix(in srgb, var(--sp-c) 65%, transparent);
        background: color-mix(in srgb, var(--sp-c) 10%, transparent);
        color: #dbe4f3;
    }

    .sp-swatch-pick-btn {
        width: 26px;
        height: 26px;
        border: 2px solid #ffffff;
        box-shadow: 0 0 0 1px #d6d0e4;
        flex-shrink: 0;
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
    .sp-speaker-row.selected {
        background: #eef4fd;
        border-color: #8ba6d9;
        box-shadow: inset 3px 0 0 #7f9cd4;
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

    /* Avatar & Backup Tab */
    .sp-mode-btn {
        padding: 8px 6px;
        font-size: 12px;
        font-weight: 700;
        background: #f7f5fb;
        border: 1px solid #dfd9eb;
        color: #677287;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .sp-mode-btn.active {
        background: #eaf1fd;
        border-color: #93acd9;
        color: #3a527f;
        box-shadow: inset 3px 0 0 #89a4d8;
    }
    .sp-avatar-summary {
        padding: 6px 9px;
        font-size: 11.5px;
        font-weight: 650;
        background: #f2f6fd;
        border: 1px solid #d4e1f5;
        color: #3c5480;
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
    .sp-avatar-tile.unsafe {
        opacity: 0.45;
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
    .sp-avatar-dup {
        position: absolute;
        bottom: 3px;
        right: 3px;
        padding: 1px 5px;
        font-size: 9.5px;
        font-weight: 750;
        background: rgba(31, 41, 61, 0.76);
        color: #ffffff;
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
    .sp-backup-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        min-height: 35px;
        padding: 6px 8px;
        font-size: 11.5px;
        font-weight: 750;
        background: #f2f5fc;
        border: 1px solid #d3dff2;
        color: #3e5580;
    }
    .sp-backup-btn.danger {
        background: #fdf1f4;
        border-color: #f0cad5;
        color: #9f4962;
    }
</style>
