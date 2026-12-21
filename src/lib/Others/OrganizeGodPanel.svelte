<script lang="ts" module>
    import { UndoStack } from "src/ts/util/undoHistory";
    import type { customscript, loreBook } from "src/ts/storage/database.svelte";

    // Module-scoped per-target Undo maps (15 steps each) so inline panel <-> fullscreen handoff
    // shares Undo history seamlessly while staying 100% isolated per target scope!
    const sharedLoreUndoMap = new Map<string, UndoStack<loreBook[]>>();
    const sharedRegexUndoMap = new Map<string, UndoStack<customscript[]>>();

    function getOrCreateLoreUndoStack(scopeKey: string): UndoStack<loreBook[]> {
        let stack = sharedLoreUndoMap.get(scopeKey);
        if (!stack) {
            stack = new UndoStack<loreBook[]>(15);
            sharedLoreUndoMap.set(scopeKey, stack);
        }
        return stack;
    }

    function getOrCreateRegexUndoStack(scopeKey: string): UndoStack<customscript[]> {
        let stack = sharedRegexUndoMap.get(scopeKey);
        if (!stack) {
            stack = new UndoStack<customscript[]>(15);
            sharedRegexUndoMap.set(scopeKey, stack);
        }
        return stack;
    }
</script>

<script lang="ts">
    // MINIRisu Built-in OrganizeGod — Complete r011 Restoration + Preset/Global Scopes + Mobile One-Hand UX
    import { tick, untrack } from "svelte";
    import { v4 } from "uuid";
    import {
        FolderIcon,
        FolderOpenIcon,
        Maximize2Icon,
        SearchIcon,
        Undo2Icon,
    } from "@lucide/svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import CbsConditionPreview from "./CbsConditionPreview.svelte";
    import { evaluateCbsConditionPreview, hasCbsConditional } from "src/ts/organizeGod/cbsConditionPreview";
    import { safeStructuredClone } from "src/ts/polyfill";
    import { DBState, ReloadGUIPointer, selectedCharID } from "src/ts/stores.svelte";
    import { saveCurrentPreset, type character } from "src/ts/storage/database.svelte";
    import { moduleUpdate, type RisuModule } from "src/ts/process/modules";
    import { isCharacterGenerating, notifyViewedChatChanged } from "src/ts/process/chatTarget";
    import { markCharacterDirtyByIndex } from "src/ts/storage/saveTracker";
    import { hydrateChat, isLazyChat, LAZY_CHAT_HEADER } from "src/ts/storage/lazyChats.svelte";
    import { copyChatsToClipboard, pasteChatsInto, readChatClipboard } from "src/ts/organizeGod/chatClipboard";
    import { planChatNameTidy } from "src/ts/chatNames";
    import { processScriptFull, type ScriptMode } from "src/ts/process/scripts";
    import { downloadFile } from "src/ts/globalApi.svelte";
    import { alertConfirm, alertError } from "src/ts/alert";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { openBigEditor } from "src/ts/gui/bigEditor.svelte";
    import { autoLoadMore } from "src/ts/gui/infiniteScrollAction";
    import {
        ACTIVE_REGEX_TYPES,
        appendLoreEntriesPreservingFolders,
        applyBulkLorePatch,
        applyBulkRegexPatch,
        applyDragReorder,
        buildLoreFolderTree,
        collectDescendantLoreIndices,
        collectLoreWithFolderContext,
        computeInvertedSelection,
        computeRangeSelection,
        copyLoreEntries,
        copyRegexScripts,
        createNewLoreEntry,
        createNewLoreFolder,
        createNewRegexScript,
        detectModuleConflicts,
        findDuplicateLoreIndices,
        getLoreClipboardCount,
        getRegexClipboardCount,
        getRegexOriginalStage,
        getRegexStageBadgeLabel,
        isLoreFolder,
        isLoreUnreachableNoKey,
        moveItemInVisibleOrder,
        moveItemToPosition,
        moveLoreFolderAmongSiblings,
        moveSelectedBlockInVisibleOrder,
        parseRegexImport,
        pasteLoreEntries,
        pasteRegexScripts,
        pickLoreEntriesForExport,
        previewLoreSearchReplace,
        previewRegexSearchReplace,
        REGEX_TYPE_LABELS,
        searchGlobalLore,
        searchGlobalRegex,
        serializeLoreExport,
        serializeRegexExport,
        setRegexScriptEnabled,
        setRegexScriptStage,
        validateAndSanitizeLoreImport,
        type LoreReplaceField,
        type LoreSearchHit,
        type LoreTreeFolderNode,
        type RegexReplaceField,
        type RegexSearchHit,
        type RegexTraceStep,
    } from "src/ts/organizeGod/organizeGodCore";
    import {
        countLoreDecorators,
        createLoreTemplateFromEntries,
        hasLoreDecorator,
        LORE_DECORATOR_PRESETS,
        readLoreTemplates,
        splitLoreDecorators,
        toggleOrUpsertLoreDecorator,
        writeLoreTemplates,
        type LoreTemplateItem,
    } from "src/ts/organizeGod/loreDecorators";
    import {
        parseRegexScriptFlags,
        REGEX_VISUAL_FLAGS,
        setRegexOrderOption,
        testSingleRegexScript,
        toggleRegexMetaOption,
        toggleRegexVisualFlag,
        traceDisappearingWordSuspects,
        validateCbsTemplatePairs,
        validateRegexPatternSyntax,
        type ForensicRegexSuspect,
    } from "src/ts/organizeGod/regexForensicTrace";

    export type PanelMode =
        | 'charLore'
        | 'chatLore'
        | 'moduleLore'
        | 'globalLore'
        | 'charRegex'
        | 'moduleRegex'
        | 'presetRegex'
        | 'globalRegex'
        | 'chatManager'
        | 'hypa'

    let {
        mode = 'charLore',
        charIndex = undefined,
        moduleId = undefined,
        fullscreen = false,
        onClose = undefined,
        initialContext = null,
    }: {
        mode?: PanelMode
        charIndex?: number
        moduleId?: string
        fullscreen?: boolean
        onClose?: () => void
        initialContext?: Record<string, any> | null
    } = $props()

    // Resolve initial context from explicit prop OR minirisuPanels.organizeGodContext handoff
    // Always clear stashed fullscreen handoff context once consumed so subsequent opens never resurrect stale state!
    function consumeInitialContext(): Record<string, any> | null {
        const stashed = fullscreen ? (minirisuPanels as any).organizeGodContext : null
        if (fullscreen && stashed) {
            ;(minirisuPanels as any).organizeGodContext = null
        }
        if (initialContext && typeof initialContext === 'object') return initialContext
        if (stashed && typeof stashed === 'object') return stashed
        return null
    }

    const bootCtx = untrack(() => consumeInitialContext())

    const initialCharIdx = untrack(() => {
        if (typeof bootCtx?.charIndex === 'number' && bootCtx.charIndex >= 0) return bootCtx.charIndex
        if (typeof charIndex === 'number' && charIndex >= 0) return charIndex
        return $selectedCharID >= 0 ? $selectedCharID : 0
    })

    const initialChatIdx = untrack(() => {
        if (typeof bootCtx?.chatIndex === 'number' && bootCtx.chatIndex >= 0) return bootCtx.chatIndex
        const c = DBState.db.characters?.[initialCharIdx]
        return c?.chatPage ?? 0
    })

    let activeMode: PanelMode = $state(untrack(() => (bootCtx?.mode as PanelMode) ?? mode))
    let pickedCharIdx = $state(initialCharIdx)
    let pickedChatIdx = $state(initialChatIdx)
    let pickedModuleId = $state(untrack(() => (typeof bootCtx?.moduleId === 'string' && bootCtx.moduleId ? bootCtx.moduleId : (moduleId ?? DBState.db.modules?.[0]?.id ?? ''))))

    // UI State (initialized from bootCtx when available)
    let searchQuery = $state(untrack(() => typeof bootCtx?.searchQuery === 'string' ? bootCtx.searchQuery : ''))
    let debouncedGlobalQuery = $state(untrack(() => typeof bootCtx?.searchQuery === 'string' ? bootCtx.searchQuery : ''))
    let searchOpen = $state(untrack(() => Boolean(bootCtx?.searchQuery || bootCtx?.globalSearchMode)))
    let filterMenuOpen = $state(false)
    let showToolsSheet = $state(false)
    let globalSearchMode = $state(untrack(() => Boolean(bootCtx?.globalSearchMode)))
    let activeFolderKey = $state(untrack(() => typeof bootCtx?.activeFolderKey === 'string' ? bootCtx.activeFolderKey : '__all__'))
    let regexTypeFilter = $state(untrack(() => typeof bootCtx?.regexTypeFilter === 'string' ? bootCtx.regexTypeFilter : 'all'))
    let selectMode = $state(untrack(() => Boolean(bootCtx?.selectMode)))
    let selectedIndices = $state<Set<number>>(untrack(() => new Set(Array.isArray(bootCtx?.selectedIndices) ? bootCtx.selectedIndices.filter((n: any) => Number.isInteger(n)) : [])))
    let expandedIndices = $state<Set<number>>(new Set())
    let openLoreFolders = $state<Record<string, boolean>>({})
    let loreClipCount = $state(getLoreClipboardCount())
    let regexClipCount = $state(getRegexClipboardCount())
    let toastText = $state('')
    let toastTimer: ReturnType<typeof setTimeout> | null = null
    let flashIndex = $state<number | null>(null)

    // Visible limit for 200+ large lists
    const PAGE_CHUNK = 80
    let visibleLimit = $state(PAGE_CHUNK)

    // Keep pickedChatIdx valid when pickedCharIdx changes
    let prevTrackedCharIdx = untrack(() => pickedCharIdx)
    $effect(() => {
        const ci = pickedCharIdx
        const c = DBState.db.characters?.[ci]
        if (ci !== prevTrackedCharIdx) {
            prevTrackedCharIdx = ci
            pickedChatIdx = c?.chatPage ?? 0
        } else if (c?.chats && (pickedChatIdx < 0 || pickedChatIdx >= c.chats.length)) {
            pickedChatIdx = Math.max(0, c.chatPage ?? 0)
        }
    })

    // Sync inline panel props ONLY when the parent's prop values themselves actually change
    // (never revert internal user switches like charLore -> chatLore/globalLore or search/forensic jumps!)
    let appliedInitialCtxProp: Record<string, any> | null = untrack(() => initialContext)
    let prevModeProp: PanelMode = untrack(() => mode)
    let prevCharIndexProp: number | undefined = untrack(() => charIndex)
    let prevModuleIdProp: string | undefined = untrack(() => moduleId)

    $effect(() => {
        if (initialContext && initialContext !== appliedInitialCtxProp) {
            appliedInitialCtxProp = initialContext
            if (fullscreen && (minirisuPanels as any).organizeGodContext) {
                ;(minirisuPanels as any).organizeGodContext = null
            }
            suppressTargetResetOnce = true
            if (initialContext.mode) activeMode = initialContext.mode
            if (typeof initialContext.charIndex === 'number') pickedCharIdx = initialContext.charIndex
            if (typeof initialContext.chatIndex === 'number') pickedChatIdx = initialContext.chatIndex
            if (typeof initialContext.moduleId === 'string') pickedModuleId = initialContext.moduleId
            if (typeof initialContext.activeFolderKey === 'string') activeFolderKey = initialContext.activeFolderKey
            if (typeof initialContext.regexTypeFilter === 'string') regexTypeFilter = initialContext.regexTypeFilter
            if (typeof initialContext.searchQuery === 'string') {
                searchQuery = initialContext.searchQuery
                debouncedGlobalQuery = initialContext.searchQuery
                if (initialContext.searchQuery) searchOpen = true
            }
            if (typeof initialContext.globalSearchMode === 'boolean') {
                globalSearchMode = initialContext.globalSearchMode
                if (initialContext.globalSearchMode) searchOpen = true
            }
            if (typeof initialContext.selectMode === 'boolean') selectMode = initialContext.selectMode
            if (Array.isArray(initialContext.selectedIndices)) {
                selectedIndices = new Set(initialContext.selectedIndices.filter((n: any) => Number.isInteger(n)))
            }
            void tick().then(() => { suppressTargetResetOnce = false })
            return
        }
        if (!fullscreen && !initialContext) {
            if (mode !== prevModeProp) {
                prevModeProp = mode
                activeMode = mode
            }
            if (charIndex !== prevCharIndexProp) {
                prevCharIndexProp = charIndex
                if (typeof charIndex === 'number' && charIndex >= 0) {
                    pickedCharIdx = charIndex
                    const c = DBState.db.characters?.[charIndex]
                    pickedChatIdx = c?.chatPage ?? 0
                }
            }
            if (moduleId !== prevModuleIdProp) {
                prevModuleIdProp = moduleId
                if (moduleId) {
                    pickedModuleId = moduleId
                }
            }
        }
    })

    let isRegexMode = $derived(
        activeMode === 'charRegex' ||
        activeMode === 'moduleRegex' ||
        activeMode === 'presetRegex' ||
        activeMode === 'globalRegex'
    )
    let isLoreMode = $derived(
        activeMode === 'charLore' ||
        activeMode === 'chatLore' ||
        activeMode === 'moduleLore' ||
        activeMode === 'globalLore'
    )

    let targetKind = $derived<'bot' | 'module' | 'global'>(
        activeMode === 'moduleLore' || activeMode === 'moduleRegex'
            ? 'module'
            : activeMode === 'globalLore' || activeMode === 'presetRegex' || activeMode === 'globalRegex'
                ? 'global'
                : 'bot'
    )

    let topTabKind = $derived<'lore' | 'regex' | 'chats' | 'hypa'>(
        isRegexMode ? 'regex' : activeMode === 'chatManager' ? 'chats' : activeMode === 'hypa' ? 'hypa' : 'lore'
    )

    function switchTopTab(tab: 'lore' | 'regex' | 'chats' | 'hypa') {
        if (tab === 'lore') {
            activeMode = targetKind === 'module' ? 'moduleLore' : targetKind === 'global' ? 'globalLore' : 'charLore'
        } else if (tab === 'regex') {
            activeMode = targetKind === 'module' ? 'moduleRegex' : targetKind === 'global' ? 'presetRegex' : 'charRegex'
        } else if (tab === 'chats') {
            activeMode = 'chatManager'
        } else {
            activeMode = 'hypa'
        }
    }

    function switchTargetKind(kind: 'bot' | 'module' | 'global') {
        if (kind === 'module') {
            if (!pickedModuleId && DBState.db.modules?.[0]?.id) {
                pickedModuleId = DBState.db.modules[0].id
            }
            activeMode = isRegexMode ? 'moduleRegex' : 'moduleLore'
        } else if (kind === 'global') {
            activeMode = isRegexMode ? 'presetRegex' : 'globalLore'
        } else {
            activeMode = isRegexMode ? 'charRegex' : 'charLore'
        }
    }

    function openInFullscreen() {
        ;(minirisuPanels as any).organizeGodContext = {
            mode: activeMode,
            charIndex: pickedCharIdx,
            chatIndex: pickedChatIdx,
            moduleId: pickedModuleId,
            activeFolderKey,
            regexTypeFilter,
            searchQuery,
            globalSearchMode,
            selectMode,
            selectedIndices: Array.from(selectedIndices),
        }
        minirisuPanels.organizeGod = true
    }

    let targetChar = $derived.by((): character | null => {
        const c = DBState.db.characters?.[pickedCharIdx]
        return c && c.type !== 'group' ? (c as character) : (c as any ?? null)
    })

    let targetModule = $derived.by((): RisuModule | null => {
        return (DBState.db.modules ?? []).find((m) => m.id === pickedModuleId) ?? null
    })

    // Single-chat hydrateChat before viewing/editing chatLore or hypa on ANY selected chat room (pickedChatIdx)
    let hydratingChat = $state(false)
    let hydratedChatKey = $state('')

    $effect(() => {
        if (activeMode !== 'chatLore' && activeMode !== 'hypa') {
            hydratingChat = false
            return
        }
        const ci = pickedCharIdx
        const chi = pickedChatIdx
        const c = DBState.db.characters?.[ci]
        if (!c) return
        const chat = c.chats?.[chi]
        if (!chat) {
            hydratingChat = false
            return
        }
        const key = `${c.chaId}:${chat.id ?? chi}:${isLazyChat(chat) ? 'lazy' : 'ready'}`
        if (!isLazyChat(chat)) {
            hydratedChatKey = key
            hydratingChat = false
            return
        }
        if (untrack(() => hydratedChatKey) === key) return
        hydratingChat = true
        void hydrateChat(chat)
            .catch(() => {})
            .finally(() => {
                hydratedChatKey = `${c.chaId}:${chat.id ?? chi}:ready`
                hydratingChat = false
            })
    })

    let loreList = $derived.by((): loreBook[] => {
        if (activeMode === 'charLore') return targetChar?.globalLore ?? []
        if (activeMode === 'chatLore') {
            if (hydratingChat) return []
            const chat = targetChar?.chats?.[pickedChatIdx]
            return chat?.localLore ?? []
        }
        if (activeMode === 'moduleLore') return targetModule?.lorebook ?? []
        if (activeMode === 'globalLore') {
            const page = DBState.db.loreBookPage ?? 0
            return DBState.db.loreBook?.[page]?.data ?? []
        }
        return []
    })

    let regexList = $derived.by((): customscript[] => {
        if (activeMode === 'charRegex') return targetChar?.customscript ?? []
        if (activeMode === 'moduleRegex') return targetModule?.regex ?? []
        if (activeMode === 'presetRegex') return DBState.db.presetRegex ?? []
        if (activeMode === 'globalRegex') return DBState.db.globalscript ?? []
        return []
    })

    let enabledModuleIds = $derived.by((): Set<string> => {
        const ids = new Set<string>(DBState.db.enabledModules ?? [])
        const activeChar = DBState.db.characters?.[pickedCharIdx] ?? DBState.db.characters?.[$selectedCharID]
        for (const m of (activeChar as any)?.modules ?? []) ids.add(m)
        const chat = activeChar?.chats?.[activeChar?.chatPage ?? 0]
        for (const m of chat?.modules ?? []) ids.add(m)
        return ids
    })

    // ------------------------------------------------------------------ Isolated Per-Target Undo Stacks (15 steps, shared across inline <-> fullscreen, ZERO cross-target contamination!)

    let undoRevision = $state(0)

    let currentScopeUndoKey = $derived.by((): string => {
        switch (activeMode) {
            case 'charLore':
                return `charLore:${targetChar?.chaId ?? pickedCharIdx}`
            case 'chatLore': {
                const chat = targetChar?.chats?.[pickedChatIdx]
                return `chatLore:${targetChar?.chaId ?? pickedCharIdx}:${chat?.id ?? pickedChatIdx}`
            }
            case 'moduleLore':
                return `moduleLore:${pickedModuleId}`
            case 'globalLore':
                return `globalLore:${DBState.db.loreBookPage ?? 0}`
            case 'charRegex':
                return `charRegex:${targetChar?.chaId ?? pickedCharIdx}`
            case 'moduleRegex':
                return `moduleRegex:${pickedModuleId}`
            case 'presetRegex':
                return `presetRegex:${DBState.db.botPresetsId ?? 0}`
            case 'globalRegex':
                return `globalRegex:global`
            default:
                return `${activeMode}:${pickedCharIdx}`
        }
    })

    function getActiveLoreUndo(): UndoStack<loreBook[]> {
        return getOrCreateLoreUndoStack(currentScopeUndoKey)
    }

    function getActiveRegexUndo(): UndoStack<customscript[]> {
        return getOrCreateRegexUndoStack(currentScopeUndoKey)
    }

    let undoCount = $derived.by(() => {
        void undoRevision
        const key = currentScopeUndoKey
        if (isRegexMode) return sharedRegexUndoMap.get(key)?.size ?? 0
        if (isLoreMode) return sharedLoreUndoMap.get(key)?.size ?? 0
        return 0
    })

    function pushUndo(label: string) {
        if (isRegexMode) {
            // Unwrap Svelte 5 $state Proxy via $state.snapshot before UndoStack.push calls structuredClone!
            getActiveRegexUndo().push(label, $state.snapshot(regexList))
        } else if (isLoreMode) {
            getActiveLoreUndo().push(label, $state.snapshot(loreList))
        }
        undoRevision++
    }

    function pushLoreUndoForScope(scopeKey: string, label: string, list: loreBook[]) {
        getOrCreateLoreUndoStack(scopeKey).push(label, $state.snapshot(list))
        undoRevision++
    }

    function performUndo() {
        if (isRegexMode) {
            const prev = getActiveRegexUndo().pop()
            if (!prev) return
            commitRegex(prev.snapshot)
            undoRevision++
            showToast(`되돌렸어요: ${prev.label}`)
        } else if (isLoreMode) {
            const prev = getActiveLoreUndo().pop()
            if (!prev) return
            commitLore(prev.snapshot)
            undoRevision++
            showToast(`되돌렸어요: ${prev.label}`)
        }
    }

    // Track target identity resets without lingering suppressTargetResetOnce after mount!
    let suppressTargetResetOnce = false
    let lastResetScopeKey = untrack(() => currentScopeUndoKey)

    $effect(() => {
        const key = currentScopeUndoKey
        if (key === lastResetScopeKey) return
        lastResetScopeKey = key
        visibleLimit = PAGE_CHUNK
        if (suppressTargetResetOnce) {
            suppressTargetResetOnce = false
            return
        }
        selectedIndices = new Set()
        selectMode = false
        expandedIndices = new Set()
        activeFolderKey = '__all__'
        swipedRowKey = null
    })

    // Prune out-of-bounds selectedIndices / expandedIndices whenever the underlying list shrinks
    // (e.g. after deleting items in fullscreen and returning to inline panel, or after undo)
    $effect(() => {
        const len = isRegexMode ? regexList.length : isLoreMode ? loreList.length : -1
        if (len < 0) return
        const curSel = untrack(() => selectedIndices)
        let selDirty = false
        for (const i of curSel) {
            if (i < 0 || i >= len) { selDirty = true; break }
        }
        if (selDirty) {
            const nextSel = new Set<number>()
            for (const i of curSel) if (i >= 0 && i < len) nextSel.add(i)
            selectedIndices = nextSel
        }
        const curExp = untrack(() => expandedIndices)
        let expDirty = false
        for (const i of curExp) {
            if (i < 0 || i >= len) { expDirty = true; break }
        }
        if (expDirty) {
            const nextExp = new Set<number>()
            for (const i of curExp) if (i >= 0 && i < len) nextExp.add(i)
            expandedIndices = nextExp
        }
    })

    // Debounce global search query
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    $effect(() => {
        const q = searchQuery
        if (debounceTimer) clearTimeout(debounceTimer)
        debounceTimer = setTimeout(() => { debouncedGlobalQuery = q }, 240)
        return () => { if (debounceTimer) clearTimeout(debounceTimer) }
    })

    // Reset visibleLimit when filter/search changes so scrolling starts snappy
    $effect(() => {
        void searchQuery
        void activeFolderKey
        void regexTypeFilter
        visibleLimit = PAGE_CHUNK
    })

    function showToast(msg: string) {
        toastText = msg
        if (toastTimer) clearTimeout(toastTimer)
        toastTimer = setTimeout(() => { toastText = '' }, 2600)
    }

    function markCurrentDirty() {
        if (activeMode === 'charLore' || activeMode === 'charRegex' || activeMode === 'chatManager') {
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'chatLore' || activeMode === 'hypa') {
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx, pickedChatIdx)
        } else if (activeMode === 'moduleLore' || activeMode === 'moduleRegex') {
            moduleUpdate()
        } else if (activeMode === 'presetRegex') {
            try { saveCurrentPreset() } catch {}
        }
        // globalLore and globalRegex mutate DBState.db directly which Risu's db auto-saver tracks
    }

    function commitLore(next: loreBook[]) {
        if (hydratingChat) return
        if (activeMode === 'charLore' && targetChar) {
            targetChar.globalLore = next
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'chatLore' && targetChar) {
            const chat = targetChar.chats?.[pickedChatIdx]
            if (chat) {
                chat.localLore = next
                markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx, pickedChatIdx)
            }
        } else if (activeMode === 'moduleLore' && targetModule) {
            targetModule.lorebook = next
            moduleUpdate()
        } else if (activeMode === 'globalLore') {
            if (!Array.isArray(DBState.db.loreBook) || DBState.db.loreBook.length === 0) {
                DBState.db.loreBookPage = 0
                DBState.db.loreBook = [{ name: 'My First LoreBook', data: next }]
            } else {
                const page = Math.max(0, Math.min(DBState.db.loreBook.length - 1, DBState.db.loreBookPage ?? 0))
                DBState.db.loreBook[page].data = next
            }
        }
    }

    function commitRegex(next: customscript[]) {
        if (activeMode === 'charRegex' && targetChar) {
            targetChar.customscript = next
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'moduleRegex' && targetModule) {
            targetModule.regex = next
            moduleUpdate()
        } else if (activeMode === 'presetRegex') {
            DBState.db.presetRegex = next
            try { saveCurrentPreset() } catch {}
        } else if (activeMode === 'globalRegex') {
            DBState.db.globalscript = next
        }
    }

    const LORE_DETAILS_KEY = 'minirisu_og_lore_card_details_v1'
    let showLoreCardDetails = $state<boolean>((() => {
        try { return localStorage.getItem(LORE_DETAILS_KEY) === '1' } catch { return false }
    })())

    function toggleLoreCardDetails() {
        showLoreCardDetails = !showLoreCardDetails
        try { localStorage.setItem(LORE_DETAILS_KEY, showLoreCardDetails ? '1' : '0') } catch {}
    }

    // ------------------------------------------------------------------ Touch & Mouse Drag-to-Reorder (Pointer Capture + Edge Auto-Scroll)

    interface ReorderDragState {
        kind: 'lore' | 'regex'
        fromIndex: number
        overIndex: number
        placement: 'before' | 'after'
        label: string
        pointerId: number
        startY: number
        currentY: number
        active: boolean
    }

    let listScrollEl = $state<HTMLElement | null>(null)
    let reorderDrag = $state<ReorderDragState | null>(null)
    let reorderAutoScrollRaf: number | null = null

    function stopReorderAutoScroll() {
        if (reorderAutoScrollRaf !== null) {
            cancelAnimationFrame(reorderAutoScrollRaf)
            reorderAutoScrollRaf = null
        }
    }

    function updateReorderDropTarget(clientY: number) {
        const drag = reorderDrag
        if (!drag || !listScrollEl) return
        const prefix = drag.kind === 'lore' ? 'lore-' : 'regex-'
        const nodes = listScrollEl.querySelectorAll<HTMLElement>(`[data-og-row^="${prefix}"]`)
        let bestIdx = drag.overIndex
        let bestPlacement: 'before' | 'after' = drag.placement
        let bestDist = Infinity
        for (const el of nodes) {
            const raw = el.dataset.ogRow?.slice(prefix.length)
            const idx = raw !== undefined ? parseInt(raw, 10) : NaN
            if (!Number.isFinite(idx)) continue
            const rect = el.getBoundingClientRect()
            const mid = rect.top + rect.height / 2
            const dist = Math.abs(clientY - mid)
            if (dist < bestDist) {
                bestDist = dist
                bestIdx = idx
                bestPlacement = clientY < mid ? 'before' : 'after'
            }
        }
        drag.overIndex = bestIdx
        drag.placement = bestPlacement
    }

    function stepReorderAutoScroll() {
        const drag = reorderDrag
        if (!drag || !drag.active || !listScrollEl) {
            reorderAutoScrollRaf = null
            return
        }
        const rect = listScrollEl.getBoundingClientRect()
        const edge = 52
        let delta = 0
        if (drag.currentY < rect.top + edge) {
            delta = -Math.max(4, Math.round(((rect.top + edge - drag.currentY) / edge) * 14))
        } else if (drag.currentY > rect.bottom - edge) {
            delta = Math.max(4, Math.round(((drag.currentY - (rect.bottom - edge)) / edge) * 14))
        }
        if (delta !== 0) {
            listScrollEl.scrollTop += delta
            updateReorderDropTarget(drag.currentY)
        }
        reorderAutoScrollRaf = requestAnimationFrame(stepReorderAutoScroll)
    }

    function onReorderHandlePointerDown(e: PointerEvent, kind: 'lore' | 'regex', index: number, label: string) {
        if (e.button !== 0 && e.pointerType === 'mouse') return
        e.stopPropagation()
        clearLongPressTimer()
        swipedRowKey = null
        dragRowKey = null
        isActivelySwiping = false
        try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) } catch {}
        reorderDrag = {
            kind,
            fromIndex: index,
            overIndex: index,
            placement: 'before',
            label,
            pointerId: e.pointerId,
            startY: e.clientY,
            currentY: e.clientY,
            active: false,
        }
    }

    function onReorderHandlePointerMove(e: PointerEvent) {
        const drag = reorderDrag
        if (!drag || drag.pointerId !== e.pointerId) return
        e.stopPropagation()
        drag.currentY = e.clientY
        if (!drag.active) {
            if (Math.abs(e.clientY - drag.startY) < 4) return
            drag.active = true
            try { navigator.vibrate?.(12) } catch {}
            stopReorderAutoScroll()
            reorderAutoScrollRaf = requestAnimationFrame(stepReorderAutoScroll)
        }
        updateReorderDropTarget(e.clientY)
    }

    function flashMovedRow(idx: number) {
        flashIndex = idx
        setTimeout(() => { if (flashIndex === idx) flashIndex = null }, 1200)
    }

    function onReorderHandlePointerUp(e: PointerEvent) {
        const drag = reorderDrag
        if (!drag || drag.pointerId !== e.pointerId) return
        e.stopPropagation()
        try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId) } catch {}
        stopReorderAutoScroll()
        reorderDrag = null
        if (!drag.active) return

        if (drag.kind === 'lore') {
            const targetRow = loreList[drag.overIndex]
            const sourceRow = loreList[drag.fromIndex]
            if (!sourceRow) return
            const targetFolder = targetRow?.folder
            const folderChanged = activeFolderKey === '__all__' && targetRow && (sourceRow.folder ?? '') !== (targetFolder ?? '')
            const next = [...loreList]
            const { moved, finalIndex } = applyDragReorder(next, drag.fromIndex, drag.overIndex, drag.placement)
            if (!moved && !folderChanged) return
            pushUndo('로어 드래그 순서 이동')
            if (folderChanged && next[finalIndex]) {
                next[finalIndex] = { ...next[finalIndex], folder: targetFolder }
            }
            commitLore(next)
            selectedIndices = remapIndexSetOnMoveToPos(selectedIndices, drag.fromIndex, finalIndex)
            expandedIndices = remapIndexSetOnMoveToPos(expandedIndices, drag.fromIndex, finalIndex)
            flashMovedRow(finalIndex)
        } else {
            const next = [...regexList]
            const { moved, finalIndex } = applyDragReorder(next, drag.fromIndex, drag.overIndex, drag.placement)
            if (!moved) return
            pushUndo('정규식 드래그 순서 이동')
            commitRegex(next)
            selectedIndices = remapIndexSetOnMoveToPos(selectedIndices, drag.fromIndex, finalIndex)
            expandedIndices = remapIndexSetOnMoveToPos(expandedIndices, drag.fromIndex, finalIndex)
            flashMovedRow(finalIndex)
        }
    }

    function onReorderHandlePointerCancel(e: PointerEvent) {
        if (!reorderDrag || reorderDrag.pointerId !== e.pointerId) return
        try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId) } catch {}
        stopReorderAutoScroll()
        reorderDrag = null
    }

    $effect(() => {
        return () => stopReorderAutoScroll()
    })

    // ------------------------------------------------------------------ Swipe-to-Reveal + Right-Edge Back Gesture Guard + 350ms Long-Press Select

    const SWIPE_MAX_PX = 164
    const SWIPE_SNAP_PX = 56
    const RIGHT_EDGE_GUARD_PX = 24
    let swipedRowKey = $state<string | null>(null)
    let dragRowKey = $state<string | null>(null)
    let isActivelySwiping = $state(false)
    let dragOffsetX = $state(0)
    let touchOrigin = { x: 0, y: 0, baseX: 0 }
    let touchLock: 'idle' | 'scroll' | 'swipe' | 'blocked' = 'idle'
    let swipeJustEnded = false
    let longPressTimer: ReturnType<typeof setTimeout> | null = null

    function clearLongPressTimer() {
        if (longPressTimer) {
            clearTimeout(longPressTimer)
            longPressTimer = null
        }
    }

    function onRowTouchStart(e: TouchEvent, key: string, itemIndex: number) {
        clearLongPressTimer()
        if (reorderDrag || e.touches.length !== 1) return
        const t = e.touches[0]
        const targetEl = e.target as HTMLElement | null
        if (targetEl?.closest('.og-drag-handle')) return
        const isInteractiveControl = Boolean(targetEl?.closest('input, textarea, select, .og-inline-toggle, .og-more-dots, .og-check, .og-expand-btn, .og-drag-handle'))

        // Android system back-gesture guard: ignore swipes starting within 24px of right viewport edge
        const viewportW = typeof window !== 'undefined' ? window.innerWidth : 9999
        if (t.clientX >= viewportW - RIGHT_EDGE_GUARD_PX) {
            touchLock = 'blocked'
            dragRowKey = null
            isActivelySwiping = false
            return
        }

        touchOrigin = { x: t.clientX, y: t.clientY, baseX: swipedRowKey === key ? -SWIPE_MAX_PX : 0 }
        touchLock = 'idle'

        if (!selectMode) {
            dragRowKey = key
            dragOffsetX = touchOrigin.baseX
            if (!isInteractiveControl) {
                longPressTimer = setTimeout(() => {
                    longPressTimer = null
                    if (touchLock === 'idle') {
                        dragRowKey = null
                        isActivelySwiping = false
                        swipedRowKey = null
                        selectMode = true
                        const next = new Set(selectedIndices)
                        next.add(itemIndex)
                        selectedIndices = next
                        swipeJustEnded = true
                        setTimeout(() => { swipeJustEnded = false }, 260)
                        try { navigator.vibrate?.(18) } catch {}
                    }
                }, 350)
            }
        }
    }

    function onRowTouchMove(e: TouchEvent, key: string) {
        if (e.touches.length !== 1) return
        const t = e.touches[0]
        const dx = t.clientX - touchOrigin.x
        const dy = t.clientY - touchOrigin.y
        if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
            clearLongPressTimer()
        }
        if (selectMode || touchLock === 'blocked' || dragRowKey !== key) return

        if (touchLock === 'idle') {
            if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 6) {
                touchLock = 'scroll'
                dragRowKey = null
                isActivelySwiping = false
                return
            }
            if (Math.abs(dx) > Math.abs(dy) * 1.3 && Math.abs(dx) > 10) {
                touchLock = 'swipe'
                isActivelySwiping = true
                if (swipedRowKey && swipedRowKey !== key) swipedRowKey = null
            } else {
                return
            }
        }
        if (touchLock === 'swipe') {
            e.preventDefault()
            const raw = touchOrigin.baseX + dx
            dragOffsetX = Math.max(-SWIPE_MAX_PX, Math.min(0, raw))
        }
    }

    function onRowTouchEnd(key: string) {
        clearLongPressTimer()
        if (dragRowKey !== key) {
            isActivelySwiping = false
            return
        }
        if (touchLock === 'swipe') {
            swipedRowKey = dragOffsetX <= -SWIPE_SNAP_PX ? key : null
            swipeJustEnded = true
            setTimeout(() => { swipeJustEnded = false }, 220)
        }
        dragRowKey = null
        isActivelySwiping = false
        dragOffsetX = 0
        touchLock = 'idle'
    }

    function rowTranslateX(key: string): number {
        if (dragRowKey === key && touchLock === 'swipe') return dragOffsetX
        return swipedRowKey === key ? -SWIPE_MAX_PX : 0
    }

    function toggleSwipeRow(key: string) {
        swipedRowKey = swipedRowKey === key ? null : key
    }

    function toggleExpandRow(index: number) {
        const next = new Set(expandedIndices)
        if (next.has(index)) next.delete(index)
        else next.add(index)
        expandedIndices = next
    }

    function expandAllVisible() {
        const indices = isRegexMode ? filteredRegex.map((x) => x.index) : filteredLore.map((x) => x.index)
        expandedIndices = new Set(indices)
    }

    function collapseAllExpanded() {
        expandedIndices = new Set()
    }

    // ------------------------------------------------------------------ Hierarchical Lore Folder Tree & Filtering

    let fullLoreTree = $derived.by(() => buildLoreFolderTree(loreList))
    let loreFolders = $derived(fullLoreTree.flatFolders)

    function folderNameOf(folderKey?: string): string {
        if (!folderKey) return ''
        return fullLoreTree.folderByKey.get(folderKey)?.name ?? ''
    }

    let allowedFolderFilterSet = $derived.by((): Set<string> | null => {
        if (activeFolderKey === '__all__' || activeFolderKey === '__unfiled__') return null
        const set = new Set<string>([activeFolderKey])
        const visit = (node: LoreTreeFolderNode | undefined) => {
            if (!node) return
            set.add(node.key)
            for (const sub of node.subFolders) visit(sub)
        }
        visit(fullLoreTree.folderByKey.get(activeFolderKey))
        return set
    })

    let filteredLore = $derived.by(() => {
        const q = searchQuery.trim().toLowerCase()
        const validFolderKeys = fullLoreTree.folderByKey
        const allowedSet = allowedFolderFilterSet
        const out: Array<{ index: number; item: loreBook }> = []
        loreList.forEach((item, index) => {
            if (!item || isLoreFolder(item)) return
            const effectiveFolder = item.folder && validFolderKeys.has(item.folder) ? item.folder : ''
            if (activeFolderKey === '__unfiled__' && effectiveFolder) return
            if (allowedSet && !allowedSet.has(effectiveFolder)) return
            if (q) {
                const hay = `${item.comment ?? ''} ${item.key ?? ''} ${item.secondkey ?? ''} ${item.content ?? ''}`.toLowerCase()
                if (!hay.includes(q)) return
            }
            out.push({ index, item })
        })
        return out
    })

    let visibleLoreTree = $derived.by(() => buildLoreFolderTree(loreList, filteredLore))

    function folderHasVisibleContent(node: LoreTreeFolderNode): boolean {
        if (!searchQuery.trim()) return true
        if (node.items.length > 0) return true
        if (node.name.toLowerCase().includes(searchQuery.trim().toLowerCase())) return true
        return node.subFolders.some(folderHasVisibleContent)
    }

    function countFolderTotalItems(node: LoreTreeFolderNode): number {
        let total = node.items.length
        for (const sub of node.subFolders) total += countFolderTotalItems(sub)
        return total
    }

    function isLoreFolderExpanded(folderKey: string): boolean {
        if (searchQuery.trim()) return true
        return Boolean(openLoreFolders[folderKey])
    }

    function toggleLoreFolderExpanded(folderKey: string) {
        const cur = isLoreFolderExpanded(folderKey)
        openLoreFolders = { ...openLoreFolders, [folderKey]: !cur }
    }

    function expandAllLoreFolders() {
        const next: Record<string, boolean> = {}
        for (const f of loreFolders) next[f.key] = true
        openLoreFolders = next
    }

    function collapseAllLoreFolders() {
        openLoreFolders = {}
    }

    function toggleSelectFolderNode(node: LoreTreeFolderNode) {
        const allIndices = collectDescendantLoreIndices(visibleLoreTree, node.key, false)
        if (allIndices.length === 0) return
        const next = new Set(selectedIndices)
        const allIn = allIndices.every((idx) => next.has(idx))
        if (allIn) allIndices.forEach((idx) => next.delete(idx))
        else allIndices.forEach((idx) => next.add(idx))
        selectedIndices = next
    }

    let filteredRegex = $derived.by(() => {
        const q = searchQuery.trim().toLowerCase()
        const out: Array<{ index: number; item: customscript }> = []
        regexList.forEach((item, index) => {
            if (!item) return
            if (regexTypeFilter !== 'all') {
                if (regexTypeFilter === 'disabled') {
                    if (item.type !== 'disabled') return
                } else if (item.type !== regexTypeFilter) {
                    return
                }
            }
            if (q) {
                const hay = `${item.comment ?? ''} ${item.in ?? ''} ${item.out ?? ''}`.toLowerCase()
                if (!hay.includes(q)) return
            }
            out.push({ index, item })
        })
        return out
    })

    // Paginated slices for smooth 200+ item rendering (budgets expanded folder entries + unfiled entries!)
    let pagedFilteredRegex = $derived(filteredRegex.slice(0, visibleLimit))
    let hasMoreRegex = $derived(filteredRegex.length > visibleLimit)

    let pagedFilteredLore = $derived(filteredLore.slice(0, visibleLimit))

    let loreTreeRenderBudget = $derived.by(() => {
        if (activeFolderKey !== '__all__') {
            return {
                allowedFolderEntrySet: new Set<number>(),
                pagedUnfiled: [] as Array<{ index: number; item: loreBook }>,
                shownCount: Math.min(visibleLimit, filteredLore.length),
                totalRenderable: filteredLore.length,
                hasMore: filteredLore.length > visibleLimit,
            }
        }
        const allowedFolderEntrySet = new Set<number>()
        let totalRenderable = 0
        const walk = (node: LoreTreeFolderNode) => {
            if (!folderHasVisibleContent(node)) return
            if (!isLoreFolderExpanded(node.key)) return
            for (const sub of node.subFolders) walk(sub)
            for (const entry of node.items) {
                totalRenderable++
                if (allowedFolderEntrySet.size < visibleLimit) {
                    allowedFolderEntrySet.add(entry.index)
                }
            }
        }
        for (const root of visibleLoreTree.rootFolders) walk(root)

        const remainingBudget = Math.max(0, visibleLimit - allowedFolderEntrySet.size)
        totalRenderable += visibleLoreTree.unfiledItems.length
        const pagedUnfiled = visibleLoreTree.unfiledItems.slice(0, remainingBudget)
        const shownCount = allowedFolderEntrySet.size + pagedUnfiled.length
        return {
            allowedFolderEntrySet,
            pagedUnfiled,
            shownCount,
            totalRenderable,
            hasMore: totalRenderable > shownCount,
        }
    })

    let pagedUnfiledLore = $derived(loreTreeRenderBudget.pagedUnfiled)
    let hasMoreLore = $derived(loreTreeRenderBudget.hasMore)

    // Read-only Proxy overriding `chatPage` to `pickedChatIdx` when editing a past chat's lorebook,
    // so both `evaluateCbsConditionPreview` and `<CbsConditionPreview>` reflect `pickedChatIdx` without mutating `targetChar.chatPage`!
    let cbsPreviewChara = $derived.by((): character | null => {
        const base = targetChar ?? ((DBState.db.characters?.[$selectedCharID] as character | undefined) ?? null)
        if (!base) return null
        if (activeMode === 'chatLore' && base === targetChar && pickedChatIdx !== base.chatPage) {
            const overridePage = pickedChatIdx
            return new Proxy(base, {
                get(target, prop, receiver) {
                    if (prop === 'chatPage') return overridePage
                    return Reflect.get(target, prop, receiver)
                },
            })
        }
        return base
    })

    // Index-set remapping helpers so `selectedIndices` and `expandedIndices` NEVER drift after single insert/delete/swap/jump!
    function remapIndexSetOnDelete(set: Set<number>, deletedIdx: number): Set<number> {
        if (set.size === 0) return set
        const next = new Set<number>()
        for (const i of set) {
            if (i < deletedIdx) next.add(i)
            else if (i > deletedIdx) next.add(i - 1)
        }
        return next
    }

    function remapIndexSetOnInsertAfter(set: Set<number>, insertedAt: number): Set<number> {
        if (set.size === 0) return set
        const next = new Set<number>()
        for (const i of set) {
            next.add(i >= insertedAt ? i + 1 : i)
        }
        return next
    }

    function remapIndexSetOnSwap(set: Set<number>, a: number, b: number): Set<number> {
        if (!set.has(a) && !set.has(b)) return set
        const next = new Set(set)
        const hadA = next.has(a)
        const hadB = next.has(b)
        next.delete(a)
        next.delete(b)
        if (hadA) next.add(b)
        if (hadB) next.add(a)
        return next
    }

    function remapIndexSetOnMoveToPos(set: Set<number>, fromIdx: number, toIdx: number): Set<number> {
        if (set.size === 0 || fromIdx === toIdx) return set
        const next = new Set<number>()
        for (const i of set) {
            if (i === fromIdx) {
                next.add(toIdx)
            } else if (fromIdx < toIdx && i > fromIdx && i <= toIdx) {
                next.add(i - 1)
            } else if (toIdx < fromIdx && i >= toIdx && i < fromIdx) {
                next.add(i + 1)
            } else {
                next.add(i)
            }
        }
        return next
    }

    function loadMoreItems() {
        visibleLimit += PAGE_CHUNK
    }

    function splitKeywords(raw?: string): string[] {
        if (!raw) return []
        return raw.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 5)
    }

    function loreBodyOneLine(content?: string): string {
        if (!content) return ''
        const { body } = splitLoreDecorators(content)
        return body.replace(/\s+/g, ' ').trim().slice(0, 96)
    }

    function regexStageColor(stage?: string): string {
        switch (stage) {
            case 'editdisplay': return '#7dd3fc'
            case 'editoutput': return '#fcd34d'
            case 'editinput': return '#6ee7b7'
            case 'editprocess': return '#c4b5fd'
            case 'edittrans': return '#f4a8b8'
            case 'disabled': return '#64748b'
            default: return '#93c5fd'
        }
    }

    let currentFilterTitle = $derived.by(() => {
        if (isRegexMode) {
            const scopePrefix =
                activeMode === 'presetRegex' ? '프리셋 정규식'
                : activeMode === 'globalRegex' ? '전역 정규식'
                : activeMode === 'moduleRegex' ? '모듈 정규식'
                : '봇 정규식'
            const label = regexTypeFilter === 'all' ? `${regexList.length}` : (REGEX_TYPE_LABELS[regexTypeFilter] ?? regexTypeFilter)
            return `${scopePrefix} · ${label}`
        }
        const scopeLabel =
            activeMode === 'chatLore' ? '채팅 로어'
            : activeMode === 'moduleLore' ? '모듈 로어'
            : activeMode === 'globalLore' ? '전역 로어'
            : '봇 로어'
        if (activeFolderKey === '__all__') return `${scopeLabel} · ${filteredLore.length}`
        if (activeFolderKey === '__unfiled__') return `${scopeLabel} · 미분류 ${filteredLore.length}`
        return `${scopeLabel} · ${folderNameOf(activeFolderKey) || '폴더'}`
    })

    // ------------------------------------------------------------------ Global Search (All Bots + Chats + Modules + Preset + Global) & Click-to-Jump + Return

    interface GlobalSearchReturnState {
        mode: PanelMode
        charIndex: number
        chatIndex: number
        moduleId: string
        query: string
    }
    let globalSearchReturnState = $state<GlobalSearchReturnState | null>(null)

    let currentPresetName = $derived(DBState.db.botPresets?.[DBState.db.botPresetsId ?? 0]?.name ?? 'Default')

    let globalLoreHits = $derived.by(() => {
        if (!globalSearchMode || isRegexMode || !debouncedGlobalQuery.trim()) return []
        return searchGlobalLore(
            debouncedGlobalQuery,
            DBState.db.characters as any,
            DBState.db.modules ?? [],
            enabledModuleIds,
            pickedCharIdx,
            150,
            {
                globalLoreBooks: DBState.db.loreBook ?? [],
                activeLoreBookPage: DBState.db.loreBookPage ?? 0,
            }
        )
    })

    let globalRegexHits = $derived.by(() => {
        if (!globalSearchMode || !isRegexMode || !debouncedGlobalQuery.trim()) return []
        return searchGlobalRegex(
            debouncedGlobalQuery,
            DBState.db.characters as any,
            DBState.db.modules ?? [],
            enabledModuleIds,
            pickedCharIdx,
            150,
            {
                presetRegex: DBState.db.presetRegex ?? [],
                presetName: currentPresetName,
                globalRegex: DBState.db.globalscript ?? [],
            }
        )
    })

    async function jumpToLoreSearchHit(hit: LoreSearchHit) {
        globalSearchReturnState = {
            mode: activeMode,
            charIndex: pickedCharIdx,
            chatIndex: pickedChatIdx,
            moduleId: pickedModuleId,
            query: searchQuery,
        }
        suppressTargetResetOnce = true
        globalSearchMode = false
        selectMode = false
        selectedIndices = new Set()
        activeFolderKey = '__all__'

        if (hit.scope === 'charLore') {
            pickedCharIdx = Number(hit.targetId) || 0
            activeMode = 'charLore'
        } else if (hit.scope === 'chatLore') {
            pickedCharIdx = Number(hit.targetId) || 0
            pickedChatIdx = hit.chatIndex ?? 0
            activeMode = 'chatLore'
        } else if (hit.scope === 'moduleLore') {
            pickedModuleId = hit.targetId
            activeMode = 'moduleLore'
        } else if (hit.scope === 'globalLore') {
            if (typeof hit.lorePage === 'number') {
                DBState.db.loreBookPage = hit.lorePage
            }
            activeMode = 'globalLore'
        }

        // Expand any ancestor folders containing this entry
        await tick()
        suppressTargetResetOnce = false
        const item = loreList[hit.index]
        if (item?.folder) {
            const nextOpen = { ...openLoreFolders }
            let cur: string | undefined = item.folder
            const guard = new Set<string>()
            while (cur && !guard.has(cur)) {
                guard.add(cur)
                nextOpen[cur] = true
                cur = fullLoreTree.folderByKey.get(cur)?.parentKey ?? undefined
            }
            openLoreFolders = nextOpen
        }
        visibleLimit = Math.max(visibleLimit, hit.index + 20)
        expandedIndices = new Set([hit.index])
        flashIndex = hit.index
        await tick()
        document.querySelector(`[data-og-row="lore-${hit.index}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        setTimeout(() => { if (flashIndex === hit.index) flashIndex = null }, 1800)
    }

    async function jumpToRegexSearchHit(hit: RegexSearchHit) {
        globalSearchReturnState = {
            mode: activeMode,
            charIndex: pickedCharIdx,
            chatIndex: pickedChatIdx,
            moduleId: pickedModuleId,
            query: searchQuery,
        }
        suppressTargetResetOnce = true
        globalSearchMode = false
        selectMode = false
        selectedIndices = new Set()
        regexTypeFilter = 'all'

        if (hit.scope === 'charRegex') {
            pickedCharIdx = Number(hit.targetId) || 0
            activeMode = 'charRegex'
        } else if (hit.scope === 'moduleRegex') {
            pickedModuleId = hit.targetId
            activeMode = 'moduleRegex'
        } else if (hit.scope === 'presetRegex') {
            activeMode = 'presetRegex'
        } else if (hit.scope === 'globalRegex') {
            activeMode = 'globalRegex'
        }

        visibleLimit = Math.max(visibleLimit, hit.index + 20)
        expandedIndices = new Set([hit.index])
        flashIndex = hit.index
        await tick()
        suppressTargetResetOnce = false
        document.querySelector(`[data-og-row="regex-${hit.index}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        setTimeout(() => { if (flashIndex === hit.index) flashIndex = null }, 1800)
    }

    function returnToGlobalSearchResults() {
        if (!globalSearchReturnState) return
        const st = globalSearchReturnState
        suppressTargetResetOnce = true
        activeMode = st.mode
        pickedCharIdx = st.charIndex
        pickedChatIdx = st.chatIndex
        pickedModuleId = st.moduleId
        searchQuery = st.query
        debouncedGlobalQuery = st.query
        searchOpen = true
        globalSearchMode = true
        globalSearchReturnState = null
        void tick().then(() => { suppressTargetResetOnce = false })
    }

    // ------------------------------------------------------------------ Selection Helpers (All / Clear / Invert / Range)

    function getVisibleRawIndices(): number[] {
        return isRegexMode ? filteredRegex.map((x) => x.index) : filteredLore.map((x) => x.index)
    }

    function toggleSelect(idx: number) {
        const next = new Set(selectedIndices)
        if (next.has(idx)) next.delete(idx)
        else next.add(idx)
        selectedIndices = next
    }

    function selectAllVisible() {
        const visible = getVisibleRawIndices()
        const next = new Set(selectedIndices)
        visible.forEach((i) => next.add(i))
        selectedIndices = next
        selectMode = true
    }

    function clearSelectionOnly() {
        selectedIndices = new Set()
    }

    function invertVisibleSelection() {
        selectedIndices = computeInvertedSelection(getVisibleRawIndices(), selectedIndices)
        selectMode = true
    }

    function selectRangeBetweenChecked() {
        const visible = getVisibleRawIndices()
        const checkedInVis = visible.filter((i) => selectedIndices.has(i))
        if (checkedInVis.length < 2) {
            showToast('범위의 시작 항목과 끝 항목 2개 이상을 먼저 체크해 주세요')
            return
        }
        selectedIndices = computeRangeSelection(visible, selectedIndices)
        showToast(`사이 항목까지 총 ${selectedIndices.size}개를 선택했어요`)
    }

    function cancelSelectMode() {
        selectedIndices = new Set()
        selectMode = false
    }

    // ------------------------------------------------------------------ Bottom-Sheet Inline Input UI (Replaces ALL window.prompt() calls — ZERO prompt()!)

    type InputSheetAction =
        | { kind: 'newLoreFolder'; parentKey?: string }
        | { kind: 'renameLoreFolder'; folderIdx: number }
        | { kind: 'jumpLorePos'; itemIdx: number }
        | { kind: 'jumpRegexPos'; itemIdx: number }
        | { kind: 'bulkInsertOrder' }
        | { kind: 'saveLoreTemplate'; entries: loreBook[] }
        | { kind: 'newChatFolder' }
        | { kind: 'renameChatFolder'; folderIdx: number }
        | { kind: 'cleanOldHypa' }

    let inputSheet = $state<{
        title: string
        subtitle?: string
        inputType: 'text' | 'number'
        value: string
        placeholder?: string
        min?: number
        max?: number
        confirmLabel: string
        action: InputSheetAction
    } | null>(null)

    function openNewLoreFolderSheet(parentKey?: string) {
        if (hydratingChat) return
        const parentName = parentKey ? folderNameOf(parentKey) : ''
        inputSheet = {
            title: parentKey ? `하위 폴더 만들기 (${parentName})` : '새 로어북 폴더 만들기',
            inputType: 'text',
            value: '새 폴더',
            placeholder: '폴더 이름 입력',
            confirmLabel: '폴더 추가',
            action: { kind: 'newLoreFolder', parentKey },
        }
    }

    function openRenameLoreFolderSheet(folderIdx: number) {
        const f = loreList[folderIdx]
        if (!f || !isLoreFolder(f)) return
        inputSheet = {
            title: '폴더 이름 변경',
            inputType: 'text',
            value: f.comment || '',
            placeholder: '새 폴더 이름',
            confirmLabel: '이름 저장',
            action: { kind: 'renameLoreFolder', folderIdx },
        }
    }

    function openJumpPositionSheet(kind: 'lore' | 'regex', itemIdx: number) {
        const total = kind === 'lore' ? loreList.length : regexList.length
        const title = kind === 'lore'
            ? (loreList[itemIdx]?.comment || `로어 #${itemIdx + 1}`)
            : (regexList[itemIdx]?.comment || `정규식 #${itemIdx + 1}`)
        inputSheet = {
            title: `목록 위치 이동 · ${title}`,
            subtitle: `배열 내 위치를 1 ~ ${total}번째 사이로 옮깁니다 (로어 삽입 순서 #insertorder와는 별개입니다).`,
            inputType: 'number',
            value: String(itemIdx + 1),
            min: 1,
            max: Math.max(1, total),
            confirmLabel: '위치 이동',
            action: kind === 'lore' ? { kind: 'jumpLorePos', itemIdx } : { kind: 'jumpRegexPos', itemIdx },
        }
    }

    function openBulkInsertOrderSheet() {
        if (selectedIndices.size === 0) return
        inputSheet = {
            title: `선택한 로어 ${selectedIndices.size}개 삽입 순서(#) 일괄 변경`,
            subtitle: '프롬프트 배치 우선순위를 결정하는 삽입 순서(#insertorder, 기본 100)를 한 번에 변경합니다.',
            inputType: 'number',
            value: '100',
            confirmLabel: '일괄 적용',
            action: { kind: 'bulkInsertOrder' },
        }
    }

    async function submitInputSheet() {
        if (!inputSheet) return
        const { value, action } = inputSheet
        const trimmed = value.trim()

        if (action.kind === 'newLoreFolder') {
            if (!trimmed) return
            pushUndo(`폴더 추가: ${trimmed}`)
            const folder = createNewLoreFolder(trimmed, action.parentKey)
            commitLore([...loreList, folder])
            if (action.parentKey) {
                openLoreFolders = { ...openLoreFolders, [action.parentKey]: true, [folder.key]: true }
            } else {
                openLoreFolders = { ...openLoreFolders, [folder.key]: true }
            }
            inputSheet = null
            showToast(`폴더 "${trimmed}"를 만들었어요`)
            return
        }

        if (action.kind === 'renameLoreFolder') {
            if (!trimmed) return
            const f = loreList[action.folderIdx]
            if (!f || !isLoreFolder(f)) { inputSheet = null; return }
            pushUndo(`폴더 이름 변경: ${trimmed}`)
            const next = [...loreList]
            next[action.folderIdx] = { ...f, comment: trimmed }
            commitLore(next)
            inputSheet = null
            showToast('폴더 이름을 바꿨어요')
            return
        }

        if (action.kind === 'jumpLorePos') {
            const pos = parseInt(trimmed, 10)
            if (!Number.isFinite(pos)) return
            pushUndo('로어 목록 위치 이동')
            const next = [...loreList]
            const clampedTarget = Math.max(0, Math.min(next.length - 1, pos - 1))
            if (moveItemToPosition(next, action.itemIdx, clampedTarget)) {
                commitLore(next)
                selectedIndices = remapIndexSetOnMoveToPos(selectedIndices, action.itemIdx, clampedTarget)
                expandedIndices = new Set([clampedTarget])
                showToast(`${clampedTarget + 1}번째 위치로 옮겼어요`)
            }
            inputSheet = null
            return
        }

        if (action.kind === 'jumpRegexPos') {
            const pos = parseInt(trimmed, 10)
            if (!Number.isFinite(pos)) return
            pushUndo('정규식 목록 위치 이동')
            const next = [...regexList]
            const clampedTarget = Math.max(0, Math.min(next.length - 1, pos - 1))
            if (moveItemToPosition(next, action.itemIdx, clampedTarget)) {
                commitRegex(next)
                selectedIndices = remapIndexSetOnMoveToPos(selectedIndices, action.itemIdx, clampedTarget)
                expandedIndices = new Set([clampedTarget])
                showToast(`${clampedTarget + 1}번째 위치로 옮겼어요`)
            }
            inputSheet = null
            return
        }

        if (action.kind === 'bulkInsertOrder') {
            const num = parseInt(trimmed, 10)
            if (!Number.isFinite(num)) return
            const ids = Array.from(selectedIndices)
            pushUndo(`삽입 순서 #${num} 일괄 변경`)
            const next = [...loreList]
            const changed = applyBulkLorePatch(next, ids, { insertorder: num })
            commitLore(next)
            inputSheet = null
            showToast(`${changed}개 로어의 삽입 순서를 #${num}으로 바꿨어요`)
            return
        }

        if (action.kind === 'saveLoreTemplate') {
            if (!trimmed) return
            const tpl = createLoreTemplateFromEntries(trimmed, action.entries)
            if (!tpl) { inputSheet = null; return }
            const nextTpls = [tpl, ...loreTemplates]
            loreTemplates = nextTpls
            writeLoreTemplates(nextTpls)
            inputSheet = null
            showToast(`⭐ "${tpl.name}" 템플릿(${tpl.entries.length}개)을 보관함에 저장했어요`)
            return
        }

        if (action.kind === 'newChatFolder') {
            if (!trimmed || !targetChar) { inputSheet = null; return }
            targetChar.chatFolders ??= []
            targetChar.chatFolders.push({ id: v4(), name: trimmed, folded: false })
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
            inputSheet = null
            showToast(`채팅 폴더 "${trimmed}"를 만들었어요`)
            return
        }

        if (action.kind === 'renameChatFolder') {
            if (!trimmed || !targetChar?.chatFolders?.[action.folderIdx]) { inputSheet = null; return }
            targetChar.chatFolders[action.folderIdx].name = trimmed
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
            inputSheet = null
            showToast('채팅 폴더 이름을 바꿨어요')
            return
        }

        if (action.kind === 'cleanOldHypa') {
            const keepCount = parseInt(trimmed, 10)
            if (!Number.isFinite(keepCount) || keepCount < 0) return
            inputSheet = null
            await executeCleanOldHypa(keepCount)
            return
        }
    }

    // ------------------------------------------------------------------ Lorebook Single & Bulk Actions

    function handleAddLore(targetFolderKey?: string) {
        if (hydratingChat) return
        pushUndo('로어 추가')
        const folderId = targetFolderKey
            ?? (activeFolderKey !== '__all__' && activeFolderKey !== '__unfiled__' ? activeFolderKey : undefined)
        const next = [...loreList, createNewLoreEntry(folderId)]
        commitLore(next)
        if (folderId) openLoreFolders = { ...openLoreFolders, [folderId]: true }
        visibleLimit = Math.max(visibleLimit, next.length + 10)
        expandedIndices = new Set([next.length - 1])
    }

    function handleToggleSingleLoreAlwaysActive(index: number) {
        const item = loreList[index]
        if (!item) return
        pushUndo(item.alwaysActive ? '키워드 활성 전환' : '상시 활성 전환')
        item.alwaysActive = !item.alwaysActive
        markCurrentDirty()
    }

    function handleDuplicateSingleLore(index: number) {
        const src = loreList[index]
        if (!src) return
        pushUndo('로어 복제')
        const copy = safeStructuredClone($state.snapshot(src))
        copy.comment = copy.comment ? `${copy.comment} (복사)` : '복사된 로어'
        const next = [...loreList]
        next.splice(index + 1, 0, copy)
        commitLore(next)
        selectedIndices = remapIndexSetOnInsertAfter(selectedIndices, index + 1)
        expandedIndices = remapIndexSetOnInsertAfter(expandedIndices, index + 1)
        swipedRowKey = null
        showToast('로어를 복제했어요')
    }

    function handleBulkDuplicateLore() {
        const ids = Array.from(selectedIndices).filter((i) => loreList[i] && !isLoreFolder(loreList[i])).sort((a, b) => a - b)
        if (ids.length === 0) return
        pushUndo(`로어 ${ids.length}개 일괄 복제`)
        const clones = ids.map((i) => {
            const copy = safeStructuredClone($state.snapshot(loreList[i]))
            copy.comment = copy.comment ? `${copy.comment} (복사)` : '복사된 로어'
            return copy
        })
        commitLore([...loreList, ...clones])
        showToast(`로어 ${clones.length}개를 일괄 복제했어요`)
    }

    async function handleDeleteSingleLore(index: number) {
        const src = loreList[index]
        if (!src) return
        const ok = await alertConfirm(`"${src.comment || src.key || '이 로어'}"를 삭제할까요? (되돌리기 가능)`)
        if (!ok) return
        pushUndo('로어 삭제')
        const next = loreList.filter((_, i) => i !== index)
        commitLore(next)
        selectedIndices = remapIndexSetOnDelete(selectedIndices, index)
        expandedIndices = remapIndexSetOnDelete(expandedIndices, index)
        swipedRowKey = null
        showToast('로어를 삭제했어요')
    }

    let showFolderManageSheet = $state(false)
    let showBulkLoreFolderMoveSheet = $state(false)

    function handleMoveLoreFolderOrder(folderIdx: number, dir: -1 | 1) {
        const next = [...loreList]
        if (!moveLoreFolderAmongSiblings(next, folderIdx, dir)) {
            showToast(dir < 0 ? '이미 맨 위 폴더예요' : '이미 맨 아래 폴더예요')
            return
        }
        pushUndo('폴더 순서 이동')
        commitLore(next)
    }

    function handleSetLoreFolderParent(folderIdx: number, newParentKey: string | null) {
        const f = loreList[folderIdx]
        if (!f || !isLoreFolder(f)) return
        // Prevent cycle
        if (newParentKey) {
            if (newParentKey === f.key) return
            let cur: string | null | undefined = newParentKey
            const guard = new Set<string>([f.key])
            while (cur) {
                if (guard.has(cur)) {
                    showToast('하위 폴더 안으로는 상위 폴더를 넣을 수 없어요')
                    return
                }
                guard.add(cur)
                cur = fullLoreTree.folderByKey.get(cur)?.parentKey
            }
        }
        pushUndo('폴더 계층 이동')
        const next = [...loreList]
        const copy = { ...f }
        if (newParentKey) copy.folder = newParentKey
        else delete copy.folder
        next[folderIdx] = copy
        commitLore(next)
    }

    function handleToggleLoreFolderAlwaysActive(folderIdx: number) {
        const f = loreList[folderIdx]
        if (!f || !isLoreFolder(f)) return
        pushUndo('폴더 일괄 활성 전환')
        const targetState = !f.alwaysActive
        const descendantSet = new Set(collectDescendantLoreIndices(fullLoreTree, f.key, true))
        const next = loreList.map((item, idx) => {
            if (idx === folderIdx || descendantSet.has(idx)) {
                return { ...item, alwaysActive: targetState }
            }
            return item
        })
        commitLore(next)
        showToast(targetState ? '폴더 안 항목을 모두 상시 활성으로 켰어요' : '폴더 안 항목을 모두 키워드 활성으로 바꿨어요')
    }

    async function handleDeleteLoreFolder(folderIdx: number) {
        const f = loreList[folderIdx]
        if (!f || !isLoreFolder(f)) return
        const parentAfterDelete = fullLoreTree.folderByKey.get(f.key)?.parentKey ?? undefined
        const ok = await alertConfirm(`"${f.comment || '폴더'}"를 삭제할까요? (안의 로어는 지워지지 않고 ${parentAfterDelete ? '상위 폴더' : '미분류'}로 이동해요)`)
        if (!ok) return
        pushUndo(`폴더 삭제: ${f.comment}`)
        const next = loreList
            .filter((_, idx) => idx !== folderIdx)
            .map((item) => {
                if (item.folder === f.key) {
                    const copy = { ...item }
                    if (parentAfterDelete) copy.folder = parentAfterDelete
                    else delete copy.folder
                    return copy
                }
                return item
            })
        if (activeFolderKey === f.key) activeFolderKey = '__all__'
        commitLore(next)
        selectedIndices = remapIndexSetOnDelete(selectedIndices, folderIdx)
        expandedIndices = remapIndexSetOnDelete(expandedIndices, folderIdx)
    }

    function handleBulkMoveLoreToFolder(targetFolderKey: string | null) {
        const ids = Array.from(selectedIndices)
        if (ids.length === 0) return
        pushUndo('선택 로어 폴더 이동')
        const next = [...loreList]
        const n = applyBulkLorePatch(next, ids, { folder: targetFolderKey })
        commitLore(next)
        showBulkLoreFolderMoveSheet = false
        showToast(`${n}개 로어를 ${targetFolderKey ? `"${folderNameOf(targetFolderKey)}" 폴더` : '미분류(폴더 밖)'}로 옮겼어요`)
    }

    async function handleDeleteSelectedLore() {
        const ids = selectedIndices
        if (ids.size === 0) return
        const ok = await alertConfirm(`선택한 로어 ${ids.size}개를 삭제할까요? (되돌리기 가능)`)
        if (!ok) return
        pushUndo(`로어 ${ids.size}개 삭제`)
        commitLore(loreList.filter((_, idx) => !ids.has(idx)))
        selectedIndices = new Set()
        expandedIndices = new Set()
        showToast(`${ids.size}개를 삭제했어요`)
    }

    function handleBulkToggleAlwaysActive(value: boolean) {
        const ids = Array.from(selectedIndices)
        if (ids.length === 0) return
        pushUndo(value ? '일괄 상시 활성' : '일괄 키워드 활성')
        const next = [...loreList]
        const n = applyBulkLorePatch(next, ids, { alwaysActive: value })
        commitLore(next)
        showToast(`${n}개를 ${value ? '상시 활성' : '키워드 활성'}으로 바꿨어요`)
    }

    async function handleDedupeLore() {
        const onlySelected = selectedIndices.size > 0
        const dupes = findDuplicateLoreIndices(loreList, onlySelected ? selectedIndices : undefined)
        if (dupes.length === 0) {
            showToast(onlySelected ? '선택한 항목 중 중복 로어가 없어요' : '중복 로어가 없어요')
            return
        }
        const scopeDesc = onlySelected ? `선택한 ${selectedIndices.size}개 중 중복된 ${dupes.length}개` : `완전히 중복된 로어 ${dupes.length}개`
        const ok = await alertConfirm(`${scopeDesc}를 정리할까요? (되돌리기 가능)`)
        if (!ok) return
        pushUndo(`중복 로어 ${dupes.length}개 정리`)
        const drop = new Set(dupes)
        commitLore(loreList.filter((_, idx) => !drop.has(idx)))
        if (onlySelected) selectedIndices = new Set()
        showToast(`중복 로어 ${dupes.length}개를 정리했어요`)
    }

    function handleMoveLore(idx: number, dir: -1 | 1) {
        const visibleIndices = filteredLore.map((x) => x.index)
        const next = [...loreList]
        const visPos = visibleIndices.indexOf(idx)
        if (visPos < 0) return
        const swapVisPos = visPos + dir
        if (swapVisPos < 0 || swapVisPos >= visibleIndices.length) return
        const nextIdx = visibleIndices[swapVisPos]
        pushUndo('로어 순서 이동')
        if (!moveItemInVisibleOrder(next, visibleIndices, idx, dir)) return
        commitLore(next)
        selectedIndices = remapIndexSetOnSwap(selectedIndices, idx, nextIdx)
        expandedIndices = remapIndexSetOnSwap(expandedIndices, idx, nextIdx)
    }

    function handleToggleLoreDecorator(item: loreBook, presetCode: string) {
        pushUndo(`데코레이터 ${presetCode}`)
        item.content = toggleOrUpsertLoreDecorator(item.content, presetCode)
        markCurrentDirty()
    }

    // ------------------------------------------------------------------ Cross-Lorebook Copy / Move Sheet (Bot <-> Chat <-> Module <-> Global)

    let showLoreTransferSheet = $state(false)
    let loreTransferMoveMode = $state<'copy' | 'move'>('copy')

    interface TransferDestOption {
        id: string
        group: string
        label: string
        sub: string
        apply: (entries: loreBook[]) => Promise<boolean>
    }

    let loreTransferDestinations = $derived.by((): TransferDestOption[] => {
        if (!showLoreTransferSheet) return []
        const opts: TransferDestOption[] = []

        // 1) Current bot & its chats
        if (targetChar) {
            if (activeMode !== 'charLore') {
                const ci = pickedCharIdx
                const cRef = targetChar
                opts.push({
                    id: `char:${ci}`,
                    group: '현재 봇 · 채팅방',
                    label: `📚 ${cRef.name || '현재 봇'} (봇 전체 로어북)`,
                    sub: `${(cRef.globalLore ?? []).filter((x) => !isLoreFolder(x)).length}개`,
                    apply: async (entries) => {
                        cRef.globalLore ??= []
                        pushLoreUndoForScope(`charLore:${cRef.chaId ?? ci}`, '다른 로어북에서 전송받음', cRef.globalLore)
                        appendLoreEntriesPreservingFolders(cRef.globalLore, entries)
                        markCharacterDirtyByIndex(DBState.db.characters, ci)
                        return true
                    },
                })
            }
            const ci = pickedCharIdx
            const cRef = targetChar
            ;(cRef.chats ?? []).forEach((chat, chi) => {
                if (activeMode === 'chatLore' && chi === pickedChatIdx) return
                opts.push({
                    id: `chat:${ci}:${chi}`,
                    group: '현재 봇 · 채팅방',
                    label: `💬 ${chat.name || `채팅 #${chi + 1}`}${chi === cRef.chatPage ? ' (현재 열린 채팅)' : ''}`,
                    sub: isLazyChat(chat) ? '저장된 채팅' : `로어 ${(chat.localLore ?? []).filter((x) => !isLoreFolder(x)).length}개`,
                    apply: async (entries) => {
                        if (isLazyChat(chat)) await hydrateChat(chat)
                        chat.localLore ??= []
                        pushLoreUndoForScope(`chatLore:${cRef.chaId ?? ci}:${chat.id ?? chi}`, '다른 로어북에서 전송받음', chat.localLore)
                        appendLoreEntriesPreservingFolders(chat.localLore, entries)
                        markCharacterDirtyByIndex(DBState.db.characters, ci, chi)
                        return true
                    },
                })
            })
        }

        // 2) Global Lorebook
        const globalBooks = DBState.db.loreBook ?? []
        globalBooks.forEach((gb, page) => {
            if (activeMode === 'globalLore' && page === (DBState.db.loreBookPage ?? 0)) return
            opts.push({
                id: `global:${page}`,
                group: '전역 로어북',
                label: `🌐 전역 로어북 (${gb.name || `#${page + 1}`})`,
                sub: `${(gb.data ?? []).filter((x) => !isLoreFolder(x)).length}개`,
                apply: async (entries) => {
                    gb.data ??= []
                    pushLoreUndoForScope(`globalLore:${page}`, '다른 로어북에서 전송받음', gb.data)
                    appendLoreEntriesPreservingFolders(gb.data, entries)
                    return true
                },
            })
        })

        // 3) Modules
        ;(DBState.db.modules ?? []).forEach((mod) => {
            if (activeMode === 'moduleLore' && mod.id === pickedModuleId) return
            opts.push({
                id: `mod:${mod.id}`,
                group: '모듈 로어북',
                label: `📦 ${mod.name || '이름 없는 모듈'}`,
                sub: `${enabledModuleIds.has(mod.id) ? '켜짐 · ' : ''}${(mod.lorebook ?? []).filter((x) => !isLoreFolder(x)).length}개`,
                apply: async (entries) => {
                    mod.lorebook ??= []
                    pushLoreUndoForScope(`moduleLore:${mod.id}`, '다른 로어북에서 전송받음', mod.lorebook)
                    appendLoreEntriesPreservingFolders(mod.lorebook, entries)
                    moduleUpdate()
                    return true
                },
            })
        })

        // 4) Other characters
        ;(DBState.db.characters ?? []).forEach((c, ci) => {
            if (!c || c.type === 'group' || ci === pickedCharIdx) return
            const charObj = c as character
            opts.push({
                id: `otherchar:${ci}`,
                group: '다른 캐릭터 봇 로어북',
                label: `🤖 ${charObj.name || `캐릭터 #${ci + 1}`}`,
                sub: `${(charObj.globalLore ?? []).filter((x) => !isLoreFolder(x)).length}개`,
                apply: async (entries) => {
                    charObj.globalLore ??= []
                    pushLoreUndoForScope(`charLore:${charObj.chaId ?? ci}`, '다른 로어북에서 전송받음', charObj.globalLore)
                    appendLoreEntriesPreservingFolders(charObj.globalLore, entries)
                    markCharacterDirtyByIndex(DBState.db.characters, ci)
                    return true
                },
            })
        })

        return opts
    })

    async function executeLoreTransfer(dest: TransferDestOption) {
        const ids = Array.from(selectedIndices).sort((a, b) => a - b)
        if (ids.length === 0) return
        const plainSource = $state.snapshot(loreList)
        const payload = collectLoreWithFolderContext(plainSource, ids, true)
        if (payload.length === 0) return

        // Expand any selected folder indices to include all descendant items/subfolders so `move` deletes
        // the exact same items that `collectLoreWithFolderContext(..., includeDescendantsOfSelectedFolders: true)` transferred
        // (while preserving shared ancestor folders in the source if they still hold unselected siblings!).
        const removeSet = new Set<number>()
        for (const idx of ids) {
            const entry = loreList[idx]
            if (!entry) continue
            removeSet.add(idx)
            if (isLoreFolder(entry)) {
                for (const dIdx of collectDescendantLoreIndices(fullLoreTree, entry.key, true)) {
                    removeSet.add(dIdx)
                }
            }
        }
        const movedNonFolderCount = Array.from(removeSet).filter((i) => loreList[i] && !isLoreFolder(loreList[i])).length || removeSet.size

        const ok = await dest.apply(payload)
        if (!ok) return

        if (loreTransferMoveMode === 'move') {
            pushUndo(`다른 로어북으로 ${movedNonFolderCount}개 이동`)
            commitLore(loreList.filter((_, i) => !removeSet.has(i)))
            selectedIndices = new Set()
            expandedIndices = new Set()
            showLoreTransferSheet = false
            showToast(`${dest.label}(으)로 ${movedNonFolderCount}개 이동했어요`)
        } else {
            showLoreTransferSheet = false
            showToast(`${dest.label}에 ${movedNonFolderCount}개 복사했어요`)
        }
    }

    // ------------------------------------------------------------------ Lore Favorite Templates (Snippet Vault)

    let showTemplateVaultSheet = $state(false)
    let loreTemplates = $state<LoreTemplateItem[]>(untrack(() => readLoreTemplates()))

    function openSaveSelectedAsTemplate() {
        const ids = Array.from(selectedIndices).filter((i) => loreList[i] && !isLoreFolder(loreList[i])).sort((a, b) => a - b)
        const entries = ids.length > 0
            ? ids.map((i) => $state.snapshot(loreList[i]))
            : []
        if (entries.length === 0) {
            showToast('템플릿으로 저장할 로어를 먼저 선택해 주세요')
            return
        }
        inputSheet = {
            title: `로어 즐겨찾기 템플릿 저장 (${entries.length}개)`,
            subtitle: '한 번 저장해 두면 어떤 봇·채팅·모듈·전역 로어북에서든 원클릭으로 삽입할 수 있어요.',
            inputType: 'text',
            value: entries[0].comment || entries[0].key || '새 로어 템플릿',
            placeholder: '템플릿 이름',
            confirmLabel: '보관함에 저장',
            action: { kind: 'saveLoreTemplate', entries },
        }
    }

    function openSaveSingleLoreAsTemplate(index: number) {
        const item = loreList[index]
        if (!item || isLoreFolder(item)) return
        inputSheet = {
            title: '이 로어를 즐겨찾기 템플릿으로 저장',
            inputType: 'text',
            value: item.comment || item.key || '새 로어 템플릿',
            placeholder: '템플릿 이름',
            confirmLabel: '보관함에 저장',
            action: { kind: 'saveLoreTemplate', entries: [$state.snapshot(item)] },
        }
    }

    function insertLoreTemplate(tpl: LoreTemplateItem) {
        if (hydratingChat) return
        pushUndo(`템플릿 삽입: ${tpl.name}`)
        const folderId = activeFolderKey !== '__all__' && activeFolderKey !== '__unfiled__' ? activeFolderKey : undefined
        const next = [...loreList]
        const added = appendLoreEntriesPreservingFolders(next, tpl.entries, folderId)
        commitLore(next)
        showToast(`⭐ "${tpl.name}"(${added}개)을 현재 로어북에 삽입했어요`)
    }

    async function deleteLoreTemplate(tplId: string) {
        const tpl = loreTemplates.find((t) => t.id === tplId)
        if (!tpl) return
        if (!(await alertConfirm(`"${tpl.name}" 템플릿을 보관함에서 지울까요? (이미 넣은 로어는 지워지지 않아요)`))) return
        loreTemplates = loreTemplates.filter((t) => t.id !== tplId)
        writeLoreTemplates(loreTemplates)
        showToast('템플릿을 삭제했어요')
    }

    // ------------------------------------------------------------------ Regex Single & Bulk Actions

    function handleAddRegex() {
        pushUndo('정규식 추가')
        const t = regexTypeFilter !== 'all' && regexTypeFilter !== 'disabled' ? regexTypeFilter : 'editdisplay'
        const next = [...regexList, createNewRegexScript(t)]
        commitRegex(next)
        visibleLimit = Math.max(visibleLimit, next.length + 10)
        expandedIndices = new Set([next.length - 1])
    }

    function handleDuplicateSingleRegex(index: number) {
        const src = regexList[index]
        if (!src) return
        pushUndo('정규식 복제')
        const copy = safeStructuredClone($state.snapshot(src))
        copy.comment = copy.comment ? `${copy.comment} (복사)` : '복사된 정규식'
        const next = [...regexList]
        next.splice(index + 1, 0, copy)
        commitRegex(next)
        selectedIndices = remapIndexSetOnInsertAfter(selectedIndices, index + 1)
        expandedIndices = remapIndexSetOnInsertAfter(expandedIndices, index + 1)
        swipedRowKey = null
        showToast('정규식을 복제했어요')
    }

    function handleBulkDuplicateRegex() {
        const ids = Array.from(selectedIndices).filter((i) => Boolean(regexList[i])).sort((a, b) => a - b)
        if (ids.length === 0) return
        pushUndo(`정규식 ${ids.length}개 일괄 복제`)
        const clones = ids.map((i) => {
            const copy = safeStructuredClone($state.snapshot(regexList[i]))
            copy.comment = copy.comment ? `${copy.comment} (복사)` : '복사된 정규식'
            return copy
        })
        commitRegex([...regexList, ...clones])
        showToast(`정규식 ${clones.length}개를 일괄 복제했어요`)
    }

    function handleToggleRegexDisabled(index: number) {
        const src = regexList[index]
        if (!src) return
        const turnOn = src.type === 'disabled'
        pushUndo(turnOn ? '정규식 켜기' : '정규식 끄기')
        setRegexScriptEnabled(src, turnOn)
        markCurrentDirty()
        swipedRowKey = null
        showToast(turnOn ? '정규식을 켰어요' : '정규식을 껐어요')
    }

    function handleBulkRegexEnable(enable: boolean) {
        const ids = Array.from(selectedIndices)
        if (ids.length === 0) return
        pushUndo(enable ? `정규식 ${ids.length}개 일괄 켜기` : `정규식 ${ids.length}개 일괄 끄기`)
        const next = [...regexList]
        const n = applyBulkRegexPatch(next, ids, { enabled: enable })
        commitRegex(next)
        showToast(`정규식 ${n}개를 ${enable ? '켰어요' : '껐어요'}`)
    }

    let showBulkRegexStageSheet = $state(false)

    function handleBulkRegexStageChange(stage: string) {
        const ids = Array.from(selectedIndices)
        if (ids.length === 0) return
        pushUndo(`정규식 단계 일괄 변경: ${REGEX_TYPE_LABELS[stage] ?? stage}`)
        const next = [...regexList]
        const n = applyBulkRegexPatch(next, ids, { stage })
        commitRegex(next)
        showBulkRegexStageSheet = false
        showToast(`${n}개 정규식 단계를 "${REGEX_TYPE_LABELS[stage] ?? stage}"(으)로 바꿨어요`)
    }

    function handleBulkMoveRegexBlock(dir: -1 | 1) {
        if (selectedIndices.size === 0) return
        const visible = filteredRegex.map((x) => x.index)
        const next = [...regexList]
        const movedSelection = moveSelectedBlockInVisibleOrder(next, visible, selectedIndices, dir)
        if (!movedSelection) {
            showToast(dir < 0 ? '이미 맨 위예요' : '이미 맨 아래예요')
            return
        }
        pushUndo(dir < 0 ? '선택 정규식 묶음 위로 이동' : '선택 정규식 묶음 아래로 이동')
        commitRegex(next)
        selectedIndices = movedSelection
    }

    async function handleDeleteSingleRegex(index: number) {
        const src = regexList[index]
        if (!src) return
        const ok = await alertConfirm(`"${src.comment || src.in || '이 정규식'}"을 삭제할까요? (되돌리기 가능)`)
        if (!ok) return
        pushUndo('정규식 삭제')
        const next = regexList.filter((_, i) => i !== index)
        commitRegex(next)
        selectedIndices = remapIndexSetOnDelete(selectedIndices, index)
        expandedIndices = remapIndexSetOnDelete(expandedIndices, index)
        swipedRowKey = null
        showToast('정규식을 삭제했어요')
    }

    async function handleDeleteSelectedRegex() {
        const ids = selectedIndices
        if (ids.size === 0) return
        const ok = await alertConfirm(`선택한 정규식 ${ids.size}개를 삭제할까요? (되돌리기 가능)`)
        if (!ok) return
        pushUndo(`정규식 ${ids.size}개 삭제`)
        commitRegex(regexList.filter((_, idx) => !ids.has(idx)))
        selectedIndices = new Set()
        expandedIndices = new Set()
        showToast(`${ids.size}개를 삭제했어요`)
    }

    function handleMoveRegex(idx: number, dir: -1 | 1) {
        const visibleIndices = filteredRegex.map((x) => x.index)
        const next = [...regexList]
        const visPos = visibleIndices.indexOf(idx)
        if (visPos < 0) return
        const swapVisPos = visPos + dir
        if (swapVisPos < 0 || swapVisPos >= visibleIndices.length) return
        const nextIdx = visibleIndices[swapVisPos]
        pushUndo('정규식 순서 이동')
        if (!moveItemInVisibleOrder(next, visibleIndices, idx, dir)) return
        commitRegex(next)
        selectedIndices = remapIndexSetOnSwap(selectedIndices, idx, nextIdx)
        expandedIndices = remapIndexSetOnSwap(expandedIndices, idx, nextIdx)
    }

    // Single Regex Instant Lab Modal
    let singleRegexLabTarget = $state<{ index: number; script: customscript } | null>(null)
    let singleRegexLabSample = $state('')
    let singleRegexLabResult = $derived.by(() => {
        if (!singleRegexLabTarget) return null
        return testSingleRegexScript(singleRegexLabTarget.script, singleRegexLabSample)
    })

    function openSingleRegexLab(index: number) {
        const script = regexList[index]
        if (!script) return
        singleRegexLabTarget = { index, script }
        if (!singleRegexLabSample && traceInput) {
            singleRegexLabSample = traceInput
        }
    }

    // ------------------------------------------------------------------ Clipboard Copy / Paste & Selective Import From Any Source

    function handleCopySelected() {
        const ids = selectedIndices.size > 0
            ? Array.from(selectedIndices)
            : getVisibleRawIndices()
        if (ids.length === 0) return
        if (isRegexMode) {
            const n = copyRegexScripts($state.snapshot(regexList), ids)
            regexClipCount = getRegexClipboardCount()
            showToast(`정규식 ${n}개를 클립보드에 복사했어요`)
        } else {
            const folderIdx = loreFolders.find((f) => f.key === activeFolderKey)?.index
            const withFolder = folderIdx !== undefined && !ids.includes(folderIdx) ? [folderIdx, ...ids] : ids
            const n = copyLoreEntries($state.snapshot(loreList), withFolder)
            loreClipCount = getLoreClipboardCount()
            showToast(`로어 ${n}개(폴더 구조 포함)를 복사했어요`)
        }
    }

    function handlePaste() {
        if (isRegexMode) {
            if (regexClipCount === 0) return
            pushUndo('정규식 붙여넣기')
            const next = [...regexList]
            const n = pasteRegexScripts(next)
            commitRegex(next)
            showToast(`정규식 ${n}개를 붙여넣었어요`)
        } else {
            if (loreClipCount === 0) return
            pushUndo('로어 붙여넣기')
            const next = [...loreList]
            const folderId = activeFolderKey !== '__all__' && activeFolderKey !== '__unfiled__' ? activeFolderKey : undefined
            const n = pasteLoreEntries(next, folderId)
            commitLore(next)
            showToast(`로어 ${n}개를 폴더 구조 그대로 붙여넣었어요`)
        }
    }

    // Selective Cross-Target Import Sheet (Bots / Chats / Modules / Preset / Global) with Search + Checkboxes!
    interface ImportSourceDescriptor {
        key: string
        group: string
        label: string
        count: number
        loadItems: () => Promise<Array<loreBook | customscript>>
    }

    let showImportFromSheet = $state(false)
    let pickedImportSource = $state<ImportSourceDescriptor | null>(null)
    let importSourceItems = $state<Array<loreBook | customscript>>([])
    let importSourcePicked = $state<Set<number>>(new Set())
    let importSourceQuery = $state('')
    let importSourceLoading = $state(false)

    let availableImportSources = $derived.by((): ImportSourceDescriptor[] => {
        if (!showImportFromSheet) return []
        const sources: ImportSourceDescriptor[] = []
        if (isRegexMode) {
            if (activeMode !== 'presetRegex') {
                sources.push({
                    key: 'presetRegex',
                    group: '프리셋 · 전역',
                    label: `프리셋 정규식 (${currentPresetName})`,
                    count: DBState.db.presetRegex?.length ?? 0,
                    loadItems: async () => DBState.db.presetRegex ?? [],
                })
            }
            if (activeMode !== 'globalRegex') {
                sources.push({
                    key: 'globalRegex',
                    group: '프리셋 · 전역',
                    label: '전역 정규식 (Global Regex)',
                    count: DBState.db.globalscript?.length ?? 0,
                    loadItems: async () => DBState.db.globalscript ?? [],
                })
            }
            ;(DBState.db.modules ?? []).forEach((m) => {
                if (activeMode === 'moduleRegex' && m.id === pickedModuleId) return
                sources.push({
                    key: `mod:${m.id}`,
                    group: '모듈',
                    label: `${enabledModuleIds.has(m.id) ? '● ' : ''}${m.name || '이름 없는 모듈'}`,
                    count: m.regex?.length ?? 0,
                    loadItems: async () => m.regex ?? [],
                })
            })
            ;(DBState.db.characters ?? []).forEach((c, ci) => {
                if (!c || c.type === 'group') return
                if (activeMode === 'charRegex' && ci === pickedCharIdx) return
                sources.push({
                    key: `char:${ci}`,
                    group: '캐릭터',
                    label: c.name || `캐릭터 #${ci + 1}`,
                    count: c.customscript?.length ?? 0,
                    loadItems: async () => c.customscript ?? [],
                })
            })
        } else {
            ;(DBState.db.loreBook ?? []).forEach((gb, page) => {
                if (activeMode === 'globalLore' && page === (DBState.db.loreBookPage ?? 0)) return
                sources.push({
                    key: `globalLore:${page}`,
                    group: '전역 로어북',
                    label: `전역 로어북 (${gb.name || `#${page + 1}`})`,
                    count: (gb.data ?? []).filter((x) => !isLoreFolder(x)).length,
                    loadItems: async () => gb.data ?? [],
                })
            })
            ;(DBState.db.modules ?? []).forEach((m) => {
                if (activeMode === 'moduleLore' && m.id === pickedModuleId) return
                sources.push({
                    key: `mod:${m.id}`,
                    group: '모듈',
                    label: `${enabledModuleIds.has(m.id) ? '● ' : ''}${m.name || '이름 없는 모듈'}`,
                    count: (m.lorebook ?? []).filter((x) => !isLoreFolder(x)).length,
                    loadItems: async () => m.lorebook ?? [],
                })
            })
            if (targetChar) {
                if (activeMode !== 'charLore') {
                    const cRef = targetChar
                    sources.push({
                        key: `selfchar:${pickedCharIdx}`,
                        group: '현재 캐릭터 · 채팅방',
                        label: `${cRef.name} (봇 전체 로어북)`,
                        count: (cRef.globalLore ?? []).filter((x) => !isLoreFolder(x)).length,
                        loadItems: async () => cRef.globalLore ?? [],
                    })
                }
                ;(targetChar.chats ?? []).forEach((chat, chi) => {
                    if (activeMode === 'chatLore' && chi === pickedChatIdx) return
                    sources.push({
                        key: `selfchat:${pickedCharIdx}:${chi}`,
                        group: '현재 캐릭터 · 채팅방',
                        label: `채팅: ${chat.name || `채팅 #${chi + 1}`}`,
                        count: (chat.localLore ?? []).filter((x) => !isLoreFolder(x)).length,
                        loadItems: async () => {
                            if (isLazyChat(chat)) await hydrateChat(chat)
                            return chat.localLore ?? []
                        },
                    })
                })
            }
            ;(DBState.db.characters ?? []).forEach((c, ci) => {
                if (!c || c.type === 'group' || ci === pickedCharIdx) return
                sources.push({
                    key: `char:${ci}`,
                    group: '다른 캐릭터',
                    label: c.name || `캐릭터 #${ci + 1}`,
                    count: (c.globalLore ?? []).filter((x) => !isLoreFolder(x)).length,
                    loadItems: async () => c.globalLore ?? [],
                })
            })
        }
        return sources
    })

    async function selectImportSourceForPicking(src: ImportSourceDescriptor) {
        pickedImportSource = src
        importSourceLoading = true
        importSourceQuery = ''
        try {
            const loaded = await src.loadItems()
            importSourceItems = loaded
            // Pre-select all non-folder entries by default so user can either import all or cherry-pick
            const initSet = new Set<number>()
            loaded.forEach((item, idx) => {
                if (isRegexMode || !isLoreFolder(item as loreBook)) {
                    initSet.add(idx)
                }
            })
            importSourcePicked = initSet
        } finally {
            importSourceLoading = false
        }
    }

    let filteredImportSourceEntries = $derived.by(() => {
        const q = importSourceQuery.trim().toLowerCase()
        const out: Array<{ idx: number; title: string; sub: string; badge: string }> = []
        importSourceItems.forEach((raw, idx) => {
            if (!raw) return
            if (isRegexMode) {
                const s = raw as customscript
                const title = s.comment || s.in || `정규식 #${idx + 1}`
                const sub = s.in || '(빈 패턴)'
                if (q && !`${title} ${s.in} ${s.out}`.toLowerCase().includes(q)) return
                out.push({ idx, title, sub, badge: getRegexStageBadgeLabel(s, true) })
            } else {
                const l = raw as loreBook
                if (isLoreFolder(l)) return
                const title = l.comment || l.key || `로어 #${idx + 1}`
                const sub = l.key ? `키: ${l.key}` : loreBodyOneLine(l.content)
                if (q && !`${title} ${l.key} ${l.secondkey ?? ''} ${l.content}`.toLowerCase().includes(q)) return
                out.push({ idx, title, sub, badge: l.alwaysActive ? '상시' : '키워드' })
            }
        })
        return out
    })

    function toggleImportSourceItem(idx: number) {
        const next = new Set(importSourcePicked)
        if (next.has(idx)) next.delete(idx)
        else next.add(idx)
        importSourcePicked = next
    }

    function selectAllImportSourceFiltered() {
        const next = new Set(importSourcePicked)
        for (const row of filteredImportSourceEntries) next.add(row.idx)
        importSourcePicked = next
    }

    function clearImportSourceSelection() {
        importSourcePicked = new Set()
    }

    function confirmSelectiveImport() {
        if (!pickedImportSource || importSourcePicked.size === 0) {
            showToast('가져올 항목을 1개 이상 체크해 주세요')
            return
        }
        const sorted = Array.from(importSourcePicked).sort((a, b) => a - b)
        if (isRegexMode) {
            const chosen = sorted.map((i) => safeStructuredClone($state.snapshot(importSourceItems[i] as customscript))).filter(Boolean)
            pushUndo(`${pickedImportSource.label}에서 정규식 ${chosen.length}개 가져오기`)
            commitRegex([...regexList, ...chosen])
            showToast(`정규식 ${chosen.length}개를 골라 가져왔어요`)
        } else {
            const srcLore = importSourceItems.map((x) => $state.snapshot(x as loreBook))
            const withFolders = collectLoreWithFolderContext(srcLore, sorted, true)
            pushUndo(`${pickedImportSource.label}에서 로어 ${sorted.length}개 가져오기`)
            const next = [...loreList]
            const folderId = activeFolderKey !== '__all__' && activeFolderKey !== '__unfiled__' ? activeFolderKey : undefined
            appendLoreEntriesPreservingFolders(next, withFolders, folderId)
            commitLore(next)
            showToast(`로어 ${sorted.length}개(폴더 구조 포함)를 골라 가져왔어요`)
        }
        pickedImportSource = null
        showImportFromSheet = false
    }

    // ------------------------------------------------------------------ Risu-Standard JSON Export (Selection-Aware!) & Import

    async function handleExportJson() {
        const onlySelected = selectedIndices.size > 0
        const baseName =
            activeMode === 'moduleLore' || activeMode === 'moduleRegex' ? (targetModule?.name || 'module')
            : activeMode === 'presetRegex' ? (currentPresetName || 'preset')
            : activeMode === 'globalRegex' ? 'global_regex'
            : activeMode === 'globalLore' ? (DBState.db.loreBook?.[DBState.db.loreBookPage ?? 0]?.name || 'global_lore')
            : (targetChar?.name || 'character')

        if (isRegexMode) {
            const plainRegex = $state.snapshot(regexList)
            const exportItems = onlySelected
                ? Array.from(selectedIndices).sort((a, b) => a - b).map((i) => plainRegex[i]).filter(Boolean)
                : plainRegex
            if (exportItems.length === 0) {
                showToast('내보낼 정규식이 없어요')
                return
            }
            const payload = serializeRegexExport(exportItems)
            const bytes = new TextEncoder().encode(JSON.stringify(payload, null, 2))
            const suffix = onlySelected ? `_selected_${exportItems.length}` : ''
            await downloadFile(`${baseName.replace(/[\\/:*?"<>|]/g, '_')}_regex${suffix}.json`, bytes)
            showToast(`정규식 ${exportItems.length}개를 Risu 호환 JSON으로 저장했어요`)
        } else {
            const plainLore = $state.snapshot(loreList)
            const exportItems = pickLoreEntriesForExport(plainLore, onlySelected ? selectedIndices : undefined)
            if (exportItems.length === 0) {
                showToast('내보낼 로어북 항목이 없어요')
                return
            }
            const payload = serializeLoreExport(exportItems)
            const bytes = new TextEncoder().encode(JSON.stringify(payload, null, 2))
            const nonFolderCount = exportItems.filter((x) => !isLoreFolder(x)).length
            const suffix = onlySelected ? `_selected_${nonFolderCount}` : ''
            await downloadFile(`${baseName.replace(/[\\/:*?"<>|]/g, '_')}_lorebook${suffix}.json`, bytes)
            showToast(`로어 ${nonFolderCount}개를 Risu 표준 JSON({ type: "risu", ver: 1 })으로 저장했어요`)
        }
    }

    function handleImportJson() {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.json,application/json'
        input.onchange = async () => {
            const file = input.files?.[0]
            if (!file) return
            try {
                const parsed = JSON.parse(await file.text())
                if (isRegexMode) {
                    const scripts = parseRegexImport(parsed)
                    if (!scripts || scripts.length === 0) {
                        alertError('리스 정규식 형식({ type: "regex", data }) 또는 배열을 찾을 수 없어요')
                        return
                    }
                    pushUndo(`JSON 정규식 ${scripts.length}개 가져오기`)
                    commitRegex([...regexList, ...scripts])
                    showToast(`정규식 ${scripts.length}개를 불러왔어요`)
                } else {
                    const items = validateAndSanitizeLoreImport(parsed)
                    if (!items || items.length === 0) {
                        alertError('로어북 항목을 찾을 수 없어요')
                        return
                    }
                    pushUndo(`JSON 로어 ${items.length}개 가져오기`)
                    const next = [...loreList]
                    const folderId = activeFolderKey !== '__all__' && activeFolderKey !== '__unfiled__' ? activeFolderKey : undefined
                    const n = appendLoreEntriesPreservingFolders(next, items, folderId)
                    commitLore(next)
                    showToast(`로어 ${n}개를 불러왔어요`)
                }
            } catch (err) {
                alertError(`JSON 불러오기 실패: ${err}`)
            }
        }
        input.click()
    }

    // ------------------------------------------------------------------ Bulk Search & Replace Sheet (Lorebook & Regex)

    let showSearchReplaceSheet = $state(false)
    let srFind = $state('')
    let srReplace = $state('')
    let srCaseSensitive = $state(false)
    let srUseRegex = $state(false)
    let srOnlySelected = $state(false)
    let srLoreFields = $state<Record<LoreReplaceField, boolean>>({
        comment: true,
        key: true,
        secondkey: false,
        content: true,
    })
    let srRegexFields = $state<Record<RegexReplaceField, boolean>>({
        comment: true,
        in: true,
        out: true,
    })
    let srUncheckedMatchIds = $state<Set<string>>(new Set())

    function openSearchReplaceSheet() {
        srOnlySelected = selectedIndices.size > 0
        srUncheckedMatchIds = new Set()
        showSearchReplaceSheet = true
    }

    const LORE_FIELD_LABELS: Record<LoreReplaceField, string> = {
        comment: '제목',
        key: '활성 키',
        secondkey: '보조 키',
        content: '내용',
    }
    const REGEX_FIELD_LABELS: Record<RegexReplaceField, string> = {
        comment: '이름',
        in: 'IN (패턴)',
        out: 'OUT (치환)',
    }

    let srPreview = $derived.by(() => {
        if (!showSearchReplaceSheet || !srFind) return { matches: [], error: undefined as string | undefined }
        const onlyIndices = srOnlySelected && selectedIndices.size > 0 ? selectedIndices : undefined
        if (isRegexMode) {
            const fields = (Object.keys(srRegexFields) as RegexReplaceField[]).filter((k) => srRegexFields[k])
            return previewRegexSearchReplace(regexList, srFind, srReplace, {
                fields,
                caseSensitive: srCaseSensitive,
                useRegex: srUseRegex,
                onlyIndices,
            })
        }
        const fields = (Object.keys(srLoreFields) as LoreReplaceField[]).filter((k) => srLoreFields[k])
        return previewLoreSearchReplace(loreList, srFind, srReplace, {
            fields,
            caseSensitive: srCaseSensitive,
            useRegex: srUseRegex,
            onlyIndices,
        })
    })

    function toggleSrMatchChecked(id: string) {
        const next = new Set(srUncheckedMatchIds)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        srUncheckedMatchIds = next
    }

    async function applyBulkSearchReplace() {
        const chosen = srPreview.matches.filter((m) => !srUncheckedMatchIds.has(m.id))
        if (chosen.length === 0) {
            showToast('적용할 항목을 체크해 주세요')
            return
        }
        const totalReplacements = chosen.reduce((acc, m) => acc + m.count, 0)
        if (!(await alertConfirm(`${chosen.length}개 칸(총 ${totalReplacements}곳)을 일괄 치환할까요? (되돌리기 가능)`))) return

        pushUndo(`일괄 찾기·바꾸기 (${totalReplacements}곳)`)
        if (isRegexMode) {
            const next = safeStructuredClone($state.snapshot(regexList))
            for (const m of chosen) {
                const f = m.field as RegexReplaceField
                if (next[m.itemIndex]) next[m.itemIndex][f] = m.after
            }
            commitRegex(next)
        } else {
            const next = safeStructuredClone($state.snapshot(loreList))
            for (const m of chosen) {
                const f = m.field as LoreReplaceField
                if (next[m.itemIndex]) next[m.itemIndex][f] = m.after
            }
            commitLore(next)
        }
        showSearchReplaceSheet = false
        showToast(`${totalReplacements}곳을 일괄 변경했어요`)
    }

    // ------------------------------------------------------------------ Regex Step Tracer + Disappearing-Word Forensic Tracer (2 Tabs!)

    let showTraceSheet = $state(false)
    let traceTab = $state<'forward' | 'forensic'>('forward')
    let traceInput = $state('')
    let traceType = $state<ScriptMode>('editdisplay')
    let traceScope = $state<'current' | 'full'>('current')
    let traceSteps = $state<RegexTraceStep[]>([])
    let traceFinal = $state('')
    let traceRunning = $state(false)

    // Forensic tab state
    let forensicWord = $state('')
    let forensicActiveOnly = $state(true)
    let forensicIncludeSimilar = $state(true)

    let forensicSuspects = $derived.by((): ForensicRegexSuspect[] => {
        if (!showTraceSheet || traceTab !== 'forensic' || !forensicWord.trim()) return []
        const activeChar = targetChar ?? (DBState.db.characters?.[$selectedCharID] as character | undefined)
        const activeCharIdx = targetChar ? pickedCharIdx : ($selectedCharID >= 0 ? $selectedCharID : 0)
        return traceDisappearingWordSuspects({
            query: forensicWord,
            presetRegex: DBState.db.presetRegex ?? [],
            globalRegex: DBState.db.globalscript ?? [],
            charRegex: activeChar?.customscript ?? [],
            charIndex: activeCharIdx,
            charName: activeChar?.name || '현재 봇',
            modules: DBState.db.modules ?? [],
            enabledModuleIds,
            activeOnly: forensicActiveOnly,
            includeSimilar: forensicIncludeSimilar,
        })
    })

    async function jumpToForensicSuspect(suspect: ForensicRegexSuspect) {
        showTraceSheet = false
        suppressTargetResetOnce = true
        selectMode = false
        selectedIndices = new Set()
        regexTypeFilter = 'all'

        if (suspect.scope === 'charRegex') {
            pickedCharIdx = Number(suspect.targetId) || 0
            activeMode = 'charRegex'
        } else if (suspect.scope === 'moduleRegex') {
            pickedModuleId = suspect.targetId
            activeMode = 'moduleRegex'
        } else if (suspect.scope === 'presetRegex') {
            activeMode = 'presetRegex'
        } else if (suspect.scope === 'globalRegex') {
            activeMode = 'globalRegex'
        }

        visibleLimit = Math.max(visibleLimit, suspect.index + 20)
        expandedIndices = new Set([suspect.index])
        flashIndex = suspect.index
        await tick()
        suppressTargetResetOnce = false
        document.querySelector(`[data-og-row="regex-${suspect.index}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        setTimeout(() => { if (flashIndex === suspect.index) flashIndex = null }, 1800)
    }

    // Hydrate lazy-offloaded chat automatically when Regex Tracer or Single Regex Lab opens so recent chat messages are real!
    $effect(() => {
        if (!showTraceSheet && !singleRegexLabTarget) return
        const c = targetChar ?? (DBState.db.characters?.[$selectedCharID] as character | undefined)
        if (!c) return
        const chatIdx = c === targetChar ? pickedChatIdx : (c.chatPage ?? 0)
        const chat = c.chats?.[chatIdx]
        if (chat && isLazyChat(chat)) {
            void hydrateChat(chat).catch(() => {})
        }
    })

    // Active chat messages for tracer (FIXED P0 + #31-4: uses `chats?.[pickedChatIdx]`, NEVER `chats?.[0]`, and filters out LAZY_CHAT_HEADER placeholders!)
    let tracerActiveChatMessages = $derived.by(() => {
        const c = targetChar ?? (DBState.db.characters?.[$selectedCharID] as character | undefined)
        const chatIdx = c === targetChar ? pickedChatIdx : (c?.chatPage ?? 0)
        const chat = c?.chats?.[chatIdx]
        if (!chat || isLazyChat(chat)) return []
        return (chat.message ?? []).filter((m) => !String(m?.data ?? '').startsWith(LAZY_CHAT_HEADER))
    })

    async function runRealTrace() {
        const char = targetChar ?? (DBState.db.characters?.[$selectedCharID] as character | undefined)
        if (!char) {
            showToast('추적할 캐릭터가 없어요')
            return
        }
        traceRunning = true
        const steps: RegexTraceStep[] = []
        try {
            const res = await processScriptFull(
                char,
                traceInput,
                traceType,
                -1,
                {},
                {
                    dryRun: true,
                    customScriptsOverride: traceScope === 'current' ? regexList : undefined,
                    onStepTrace: (step) => { steps.push(step) },
                }
            )
            traceSteps = steps
            traceFinal = res.data
        } catch (err) {
            alertError(`추적 실행 오류: ${err}`)
        } finally {
            traceRunning = false
        }
    }

    function loadRecentMessageIntoTracer(msgIdx: number) {
        const msg = tracerActiveChatMessages[msgIdx]
        if (msg?.data) {
            traceInput = msg.data
            void runRealTrace()
        }
    }

    // Module Conflict Inspector Sheet
    let showConflictSheet = $state(false)
    let moduleConflicts = $derived.by(() => {
        if (!showConflictSheet) return []
        return detectModuleConflicts(DBState.db.modules ?? [], enabledModuleIds)
    })

    // ------------------------------------------------------------------ Chat Manager (`chatManager`) Full Restoration

    let chatPicked = $state<Set<number>>(new Set())
    let chatClipCount = $state(readChatClipboard().length)
    let showChatBulkPersonaSheet = $state(false)
    let showChatFolderMoveSheet = $state(false)

    function toggleChatPicked(chatIdx: number) {
        const next = new Set(chatPicked)
        if (next.has(chatIdx)) next.delete(chatIdx)
        else next.add(chatIdx)
        chatPicked = next
    }

    function selectAllChats() {
        if (!targetChar?.chats) return
        chatPicked = new Set(targetChar.chats.map((_, i) => i))
    }

    function clearChatSelection() {
        chatPicked = new Set()
    }

    function handleBindPersonaToChat(chatIdx: number, personaId: string) {
        if (!targetChar?.chats?.[chatIdx]) return
        targetChar.chats[chatIdx].bindedPersona = personaId
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx, chatIdx)
        showToast('채팅 페르소나를 바꿨어요')
    }

    function handleBulkBindPersonaToChats(personaId: string) {
        if (!targetChar?.chats || chatPicked.size === 0) return
        for (const idx of chatPicked) {
            if (targetChar.chats[idx]) {
                targetChar.chats[idx].bindedPersona = personaId
            }
        }
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        showChatBulkPersonaSheet = false
        showToast(`${chatPicked.size}개 채팅방에 페르소나를 일괄 적용했어요`)
    }

    function handleBulkMoveChatsToFolder(folderId: string | undefined) {
        if (!targetChar?.chats || chatPicked.size === 0) return
        for (const idx of chatPicked) {
            if (targetChar.chats[idx]) {
                targetChar.chats[idx].folderId = folderId
            }
        }
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        showChatFolderMoveSheet = false
        showToast(`${chatPicked.size}개 채팅방을 폴더 이동했어요`)
    }

    function handleToggleChatFolderFolded(folderIdx: number) {
        if (!targetChar?.chatFolders?.[folderIdx]) return
        targetChar.chatFolders[folderIdx].folded = !targetChar.chatFolders[folderIdx].folded
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
    }

    function handleMoveChatFolder(folderIdx: number, dir: -1 | 1) {
        if (!targetChar?.chatFolders) return
        const swap = folderIdx + dir
        if (swap < 0 || swap >= targetChar.chatFolders.length) return
        const tmp = targetChar.chatFolders[folderIdx]
        targetChar.chatFolders[folderIdx] = targetChar.chatFolders[swap]
        targetChar.chatFolders[swap] = tmp
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
    }

    async function handleDeleteChatFolder(folderIdx: number) {
        const folder = targetChar?.chatFolders?.[folderIdx]
        if (!targetChar || !folder) return
        if (!(await alertConfirm(`"${folder.name || '폴더'}"를 삭제할까요? (안의 채팅방은 지워지지 않고 폴더 밖으로 나와요)`))) return
        for (const chat of targetChar.chats ?? []) {
            if (chat.folderId === folder.id) chat.folderId = undefined
        }
        targetChar.chatFolders.splice(folderIdx, 1)
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        showToast('채팅 폴더를 삭제했어요')
    }

    function handleCopyChats() {
        if (!targetChar || chatPicked.size === 0) return
        const copied = copyChatsToClipboard(targetChar, Array.from(chatPicked))
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        chatClipCount = copied.length
        showToast(`채팅 ${copied.length}개를 복사했어요. 다른 봇의 채팅방 탭에서 붙여넣을 수 있어요`)
    }

    async function handlePasteChats() {
        if (!targetChar || chatClipCount === 0) return
        if (!(await alertConfirm(`복사한 채팅 ${chatClipCount}개를 "${targetChar.name}"에 붙여넣을까요?`))) return
        const { pasted, missing } = await pasteChatsInto(targetChar, DBState.db.characters)
        if (pasted > 0) markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        showToast(missing > 0 ? `${pasted}개 붙여넣었어요 (원본이 지워진 ${missing}개는 건너뜀)` : `채팅 ${pasted}개를 붙여넣었어요`)
    }

    let chatNameTidy = $derived(targetChar ? planChatNameTidy((targetChar.chats ?? []).map((c) => c.name)) : [])

    async function handleTidyChatNames() {
        if (!targetChar || chatNameTidy.length === 0) return
        const preview = chatNameTidy.map((r) => `${r.from}  →  ${r.to}`).join('\n')
        if (!(await alertConfirm(`이렇게 이름을 바꿀까요?\n\n${preview}`))) return
        for (const r of chatNameTidy) {
            if (targetChar.chats[r.index]) targetChar.chats[r.index].name = r.to
        }
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        showToast(`채팅 이름 ${chatNameTidy.length}개를 정리했어요`)
    }

    async function handleDeleteChat(chatIdx: number) {
        if (!targetChar || targetChar.chats.length <= 1) {
            showToast('마지막 남은 채팅은 지울 수 없어요')
            return
        }
        if (isCharacterGenerating(pickedCharIdx)) {
            showToast('답장을 생성 중인 봇의 채팅방은 끝난 뒤에 삭제할 수 있어요')
            return
        }
        const chat = targetChar.chats[chatIdx]
        const ok = await alertConfirm(`"${chat?.name || `채팅 #${chatIdx + 1}`}"을 삭제할까요?`)
        if (!ok) return

        const prevActiveChat = targetChar.chats[targetChar.chatPage ?? 0]
        const prevPickedChat = targetChar.chats[pickedChatIdx]

        targetChar.chats.splice(chatIdx, 1)

        // Preserve exact open chat room identity when an earlier index was spliced, or clamp cleanly if the open chat itself was deleted!
        const survivingActiveIdx = prevActiveChat ? targetChar.chats.indexOf(prevActiveChat) : -1
        targetChar.chatPage = survivingActiveIdx >= 0
            ? survivingActiveIdx
            : Math.max(0, Math.min(targetChar.chatPage ?? 0, targetChar.chats.length - 1))

        const survivingPickedIdx = prevPickedChat ? targetChar.chats.indexOf(prevPickedChat) : -1
        pickedChatIdx = survivingPickedIdx >= 0
            ? survivingPickedIdx
            : targetChar.chatPage

        chatPicked = new Set()
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        if (pickedCharIdx === $selectedCharID) {
            notifyViewedChatChanged()
            ReloadGUIPointer.set(Math.random())
        }
        showToast('채팅을 삭제했어요')
    }

    async function handleBulkDeleteChats() {
        if (!targetChar || chatPicked.size === 0) return
        if (chatPicked.size >= targetChar.chats.length) {
            showToast('최소 1개의 채팅방은 남겨 두어야 해요 (남길 채팅 1개의 체크를 풀어 주세요)')
            return
        }
        if (isCharacterGenerating(pickedCharIdx)) {
            showToast('답장을 생성 중인 봇의 채팅방은 끝난 뒤에 삭제할 수 있어요')
            return
        }
        const ok = await alertConfirm(`선택한 채팅방 ${chatPicked.size}개를 삭제할까요?`)
        if (!ok) return

        const prevActiveChat = targetChar.chats[targetChar.chatPage ?? 0]
        const prevPickedChat = targetChar.chats[pickedChatIdx]

        const sortedDesc = Array.from(chatPicked).sort((a, b) => b - a)
        for (const idx of sortedDesc) {
            targetChar.chats.splice(idx, 1)
        }

        const survivingActiveIdx = prevActiveChat ? targetChar.chats.indexOf(prevActiveChat) : -1
        targetChar.chatPage = survivingActiveIdx >= 0
            ? survivingActiveIdx
            : Math.max(0, Math.min(targetChar.chatPage ?? 0, targetChar.chats.length - 1))

        const survivingPickedIdx = prevPickedChat ? targetChar.chats.indexOf(prevPickedChat) : -1
        pickedChatIdx = survivingPickedIdx >= 0
            ? survivingPickedIdx
            : targetChar.chatPage

        const deletedCount = sortedDesc.length
        chatPicked = new Set()
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        if (pickedCharIdx === $selectedCharID) {
            notifyViewedChatChanged()
            ReloadGUIPointer.set(Math.random())
        }
        showToast(`채팅방 ${deletedCount}개를 삭제했어요`)
    }

    let groupedChatManagerSections = $derived.by(() => {
        if (!targetChar) return { folders: [], unfiled: [] }
        const folders = targetChar.chatFolders ?? []
        const byFolder = new Map<string, Array<{ idx: number; chat: character['chats'][number] }>>()
        for (const f of folders) byFolder.set(f.id, [])
        const unfiled: Array<{ idx: number; chat: character['chats'][number] }> = []
        ;(targetChar.chats ?? []).forEach((chat, idx) => {
            if (chat.folderId && byFolder.has(chat.folderId)) {
                byFolder.get(chat.folderId)!.push({ idx, chat })
            } else {
                unfiled.push({ idx, chat })
            }
        })
        return {
            folders: folders.map((folder, folderIdx) => ({
                folder,
                folderIdx,
                chats: byFolder.get(folder.id) ?? [],
            })),
            unfiled,
        }
    })

    // ------------------------------------------------------------------ Hypa Summary Manager (`hypa`) Full Restoration

    let hypaSearchQuery = $state('')
    let hypaSortOrder = $state<'desc' | 'asc'>('desc')
    let hypaCollapsedSet = $state<Set<number>>(new Set())

    let currentHypaChat = $derived(targetChar?.chats?.[pickedChatIdx] ?? null)
    let currentHypaSummaries = $derived(currentHypaChat?.hypaV3Data?.summaries ?? [])

    let filteredHypaEntries = $derived.by(() => {
        const q = hypaSearchQuery.trim().toLowerCase()
        const indexed = currentHypaSummaries.map((sum, index) => ({ sum, index }))
        if (hypaSortOrder === 'desc') indexed.reverse()
        if (!q) return indexed
        return indexed.filter(({ sum, index }) =>
            (sum.text ?? '').toLowerCase().includes(q) || `#${index + 1}`.includes(q)
        )
    })

    function handleToggleHypaImportant(index: number) {
        const sum = currentHypaSummaries[index]
        if (!sum) return
        sum.isImportant = !sum.isImportant
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx, pickedChatIdx)
        showToast(sum.isImportant ? '★ 중요 요약으로 표시했어요' : '중요 표시를 해제했어요')
    }

    async function handleDeleteSingleHypa(index: number) {
        const list = currentHypaChat?.hypaV3Data?.summaries
        if (!list?.[index]) return
        if (!(await alertConfirm(`요약 #${index + 1}을 삭제할까요?`))) return
        list.splice(index, 1)
        hypaCollapsedSet = new Set()
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx, pickedChatIdx)
        showToast(`요약 #${index + 1}을 삭제했어요`)
    }

    function toggleHypaCollapsed(index: number) {
        const next = new Set(hypaCollapsedSet)
        if (next.has(index)) next.delete(index)
        else next.add(index)
        hypaCollapsedSet = next
    }

    function expandAllHypa() {
        hypaCollapsedSet = new Set()
    }

    function collapseAllHypa() {
        hypaCollapsedSet = new Set(currentHypaSummaries.map((_, i) => i))
    }

    function openCleanOldHypaSheet() {
        if (currentHypaSummaries.length === 0) return
        inputSheet = {
            title: '오래된 Hypa 요약 일괄 정리',
            subtitle: '입력한 최근 N개 요약과 ★중요 표시된 요약만 남기고, 그보다 오래된 일반 요약을 정리합니다.',
            inputType: 'number',
            value: '30',
            min: 0,
            max: currentHypaSummaries.length,
            confirmLabel: '정리 실행',
            action: { kind: 'cleanOldHypa' },
        }
    }

    async function executeCleanOldHypa(keepRecentCount: number) {
        const list = currentHypaChat?.hypaV3Data?.summaries
        if (!list?.length) return
        const cutoff = Math.max(0, list.length - keepRecentCount)
        const toKeep = list.filter((s, idx) => Boolean(s.isImportant) || idx >= cutoff)
        const deleteCount = list.length - toKeep.length
        if (deleteCount <= 0) {
            showToast('삭제할 오래된 일반 요약이 없어요')
            return
        }
        if (!(await alertConfirm(`오래된 요약 ${deleteCount}개를 정리할까요?\n(★ 중요 요약과 최근 ${keepRecentCount}개는 안전하게 보존됩니다)`))) return
        list.splice(0, list.length, ...toKeep)
        hypaCollapsedSet = new Set()
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx, pickedChatIdx)
        showToast(`오래된 요약 ${deleteCount}개를 정리했어요`)
    }

    async function handleCopyAllHypaToClipboard() {
        if (currentHypaSummaries.length === 0) return
        const lines = currentHypaSummaries.map((s, i) => `--- 요약 #${i + 1}${s.isImportant ? ' ★중요' : ''} ---\n${s.text ?? ''}`)
        const fullText = `=== ${targetChar?.name ?? '캐릭터'} · ${currentHypaChat?.name || `채팅 #${pickedChatIdx + 1}`} Hypa 요약 (${currentHypaSummaries.length}개) ===\n\n${lines.join('\n\n')}`
        try {
            await navigator.clipboard.writeText(fullText)
            showToast(`요약 ${currentHypaSummaries.length}개를 클립보드에 복사했어요`)
        } catch {
            const ta = document.createElement('textarea')
            ta.value = fullText
            document.body.appendChild(ta)
            ta.select()
            document.execCommand('copy')
            document.body.removeChild(ta)
            showToast(`요약 ${currentHypaSummaries.length}개를 클립보드에 복사했어요`)
        }
    }

    async function handleExportHypaFile(format: 'txt' | 'json') {
        if (currentHypaSummaries.length === 0) return
        const safeName = `${(targetChar?.name || 'bot').replace(/[\\/:*?"<>|]/g, '_')}_hypa_chat${pickedChatIdx + 1}`
        if (format === 'txt') {
            const body = currentHypaSummaries
                .map((s, i) => `[#${i + 1}${s.isImportant ? ' ★중요' : ''}]\n${s.text ?? ''}`)
                .join('\n\n')
            const bytes = new TextEncoder().encode(body)
            await downloadFile(`${safeName}.txt`, bytes)
            showToast('Hypa 요약을 .txt 파일로 저장했어요')
        } else {
            const payload = {
                exportDate: new Date().toISOString(),
                characterName: targetChar?.name ?? '',
                chatIndex: pickedChatIdx,
                chatName: currentHypaChat?.name ?? '',
                summaries: $state.snapshot(currentHypaSummaries),
            }
            const bytes = new TextEncoder().encode(JSON.stringify(payload, null, 2))
            await downloadFile(`${safeName}.json`, bytes)
            showToast('Hypa 요약을 .json 파일로 백업했어요')
        }
    }

    // ------------------------------------------------------------------ BigTextEditor Helper (`openBigEditor`)

    function openNearestTextareaInBigEditor(btn: HTMLElement) {
        const container = btn.closest('.og-field, .og-hypa-card')
        const ta = container?.querySelector('textarea')
        if (ta instanceof HTMLTextAreaElement) {
            openBigEditor(ta)
        }
    }

    function handleClose() {
        if (onClose) onClose()
        else minirisuPanels.organizeGod = false
    }
</script>

<div class="og-root" class:og-fullscreen={fullscreen}>
    <!-- Step-by-step BackLayer handlers for Android system back button -->
    {#if selectMode}
        <BackLayer onback={cancelSelectMode} />
    {/if}
    {#if searchOpen}
        <BackLayer onback={() => { searchOpen = false; searchQuery = ''; globalSearchMode = false; globalSearchReturnState = null }} />
    {/if}
    {#if filterMenuOpen}
        <BackLayer onback={() => { filterMenuOpen = false }} />
    {/if}
    {#if expandedIndices.size > 0 && !selectMode}
        <BackLayer onback={collapseAllExpanded} />
    {/if}

    {#if fullscreen}
        <header class="og-header">
            <div class="og-header-left">
                <span class="og-title">정리의 신</span>
                <div class="og-scope-switch">
                    <button type="button" class:active={targetKind === 'bot'} onclick={() => switchTargetKind('bot')}>봇</button>
                    <button type="button" class:active={targetKind === 'module'} onclick={() => switchTargetKind('module')}>모듈</button>
                    <button type="button" class:active={targetKind === 'global'} onclick={() => switchTargetKind('global')}>프리셋·전역</button>
                </div>
                {#if targetKind === 'module'}
                    <select class="og-target-select" bind:value={pickedModuleId}>
                        {#each DBState.db.modules ?? [] as m, mIdx ((m.id || 'm') + ':' + mIdx)}
                            <option value={m.id}>
                                {enabledModuleIds.has(m.id) ? '● ' : '○ '}{m.name}
                            </option>
                        {/each}
                    </select>
                {:else if targetKind === 'global'}
                    {#if isRegexMode}
                        <select
                            class="og-target-select"
                            value={activeMode}
                            onchange={(e) => { activeMode = e.currentTarget.value as PanelMode }}
                        >
                            <option value="presetRegex">프리셋 정규식 ({currentPresetName})</option>
                            <option value="globalRegex">전역 정규식 (Global)</option>
                        </select>
                    {:else if (DBState.db.loreBook?.length ?? 0) > 0}
                        <select
                            class="og-target-select"
                            value={DBState.db.loreBookPage ?? 0}
                            onchange={(e) => {
                                const p = Number(e.currentTarget.value) || 0
                                DBState.db.loreBookPage = p
                            }}
                        >
                            {#each DBState.db.loreBook ?? [] as gb, gIdx (gIdx)}
                                <option value={gIdx}>전역: {gb.name || `로어북 #${gIdx + 1}`}</option>
                            {/each}
                        </select>
                    {/if}
                {:else}
                    <select class="og-target-select" bind:value={pickedCharIdx}>
                        {#each DBState.db.characters ?? [] as c, idx ((c.chaId || 'c') + ':' + idx)}
                            {#if c && c.type !== 'group'}
                                <option value={idx}>{c.name}</option>
                            {/if}
                        {/each}
                    </select>
                {/if}
            </div>
            <div class="og-header-right">
                {#if undoCount > 0}
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={performUndo}>되돌리기({undoCount})</button>
                {/if}
                <button type="button" class="og-hit-btn og-ghost-btn" aria-label="닫기" onclick={handleClose}>✕</button>
            </div>
        </header>

        <!-- Fixed Underline Tabs (Never clipped by horizontal scroll!) -->
        <nav class="og-underline-nav">
            <button type="button" class:active={topTabKind === 'lore'} onclick={() => switchTopTab('lore')}>로어북</button>
            <button type="button" class:active={topTabKind === 'regex'} onclick={() => switchTopTab('regex')}>정규식</button>
            {#if targetKind === 'bot'}
                <button type="button" class:active={topTabKind === 'chats'} onclick={() => switchTopTab('chats')}>채팅방</button>
                <button type="button" class:active={topTabKind === 'hypa'} onclick={() => switchTopTab('hypa')}>Hypa 요약</button>
            {/if}
        </nav>
    {/if}

    {#if toastText}
        <div class="og-toast">{toastText}</div>
    {/if}

    <!-- ================================================================ CHAT MANAGER TAB -->
    {#if activeMode === 'chatManager'}
        <div class="og-list">
            {#if targetChar}
                <div class="og-chat-tools">
                    <button type="button" class="og-chat-tool" onclick={selectAllChats}>전체 선택</button>
                    <button type="button" class="og-chat-tool" disabled={chatPicked.size === 0} onclick={clearChatSelection}>선택 해제</button>
                    <button type="button" class="og-chat-tool" onclick={() => {
                        inputSheet = {
                            title: '새 채팅 폴더 만들기',
                            inputType: 'text',
                            value: '새 폴더',
                            placeholder: '채팅 폴더 이름',
                            confirmLabel: '폴더 생성',
                            action: { kind: 'newChatFolder' },
                        }
                    }}>+ 새 폴더</button>
                    <button type="button" class="og-chat-tool" disabled={chatPicked.size === 0} onclick={() => { showChatFolderMoveSheet = true }}>
                        폴더 이동{chatPicked.size ? `(${chatPicked.size})` : ''}
                    </button>
                    <button type="button" class="og-chat-tool" disabled={chatPicked.size === 0} onclick={() => { showChatBulkPersonaSheet = true }}>
                        페르소나 고정{chatPicked.size ? `(${chatPicked.size})` : ''}
                    </button>
                    <button type="button" class="og-chat-tool" disabled={chatPicked.size === 0} onclick={handleCopyChats}>
                        복사{chatPicked.size ? `(${chatPicked.size})` : ''}
                    </button>
                    <button type="button" class="og-chat-tool" disabled={chatClipCount === 0} onclick={handlePasteChats}>
                        붙여넣기{chatClipCount ? `(${chatClipCount})` : ''}
                    </button>
                    <button type="button" class="og-chat-tool" disabled={chatNameTidy.length === 0} onclick={handleTidyChatNames}>
                        꼬리표 정리{chatNameTidy.length ? `(${chatNameTidy.length})` : ''}
                    </button>
                    <button type="button" class="og-chat-tool og-danger" disabled={chatPicked.size === 0} onclick={handleBulkDeleteChats}>
                        선택 삭제{chatPicked.size ? `(${chatPicked.size})` : ''}
                    </button>
                </div>

                {#snippet chatManagerRow(cIdx: number, chat: character['chats'][number])}
                    {@const isPicked = chatPicked.has(cIdx)}
                    {@const msgCount = isLazyChat(chat) ? null : (chat.message?.length ?? 0)}
                    <div class="og-chat-row" class:og-chat-picked={isPicked}>
                        <div class="flex items-center gap-2">
                            <button
                                type="button"
                                class="og-check"
                                class:checked={isPicked}
                                onclick={() => toggleChatPicked(cIdx)}
                                aria-label="채팅방 선택"
                            >{isPicked ? '✓' : ''}</button>
                            <input
                                class="og-line-input font-semibold flex-1 min-w-0"
                                type="text"
                                value={chat.name || `채팅 #${cIdx + 1}`}
                                oninput={(e) => {
                                    chat.name = e.currentTarget.value
                                    markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx, cIdx)
                                }}
                            />
                            <span class="og-msg-badge shrink-0">
                                {#if cIdx === targetChar?.chatPage}● 현재 · {/if}{msgCount === null ? '보관됨' : `${msgCount} msg`}
                            </span>
                            <button type="button" class="og-hit-btn og-danger text-xs shrink-0" onclick={() => handleDeleteChat(cIdx)}>삭제</button>
                        </div>
                        <div class="flex items-center gap-2 text-xs mt-1.5 pl-8">
                            <span class="og-muted shrink-0">페르소나:</span>
                            <select
                                class="og-line-select flex-1 min-w-0"
                                value={chat.bindedPersona ?? ''}
                                onchange={(e) => handleBindPersonaToChat(cIdx, e.currentTarget.value)}
                            >
                                <option value="">(봇 기본 / 전역 따르기)</option>
                                {#each DBState.db.personas ?? [] as p, pIdx ((p.id || p.name || 'p') + ':' + pIdx)}
                                    <option value={p.id}>{p.name}</option>
                                {/each}
                            </select>
                        </div>
                    </div>
                {/snippet}

                {#each groupedChatManagerSections.folders as fSec (fSec.folder.id)}
                    <div class="og-folder-block">
                        <div class="og-folder-header">
                            <button
                                type="button"
                                class="og-folder-trigger"
                                onclick={() => handleToggleChatFolderFolded(fSec.folderIdx)}
                            >
                                <span class="text-[11px] text-[#fcd34d] shrink-0">{fSec.folder.folded ? '▸' : '▾'}</span>
                                <FolderIcon size={14} class="text-[#fcd34d] shrink-0" />
                                <span class="og-folder-title truncate">{fSec.folder.name || '이름 없는 폴더'}</span>
                                <span class="og-folder-count">{fSec.chats.length}</span>
                            </button>
                            <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => handleMoveChatFolder(fSec.folderIdx, -1)} disabled={fSec.folderIdx === 0}>↑</button>
                            <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => handleMoveChatFolder(fSec.folderIdx, 1)} disabled={fSec.folderIdx === (targetChar.chatFolders?.length ?? 1) - 1}>↓</button>
                            <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => {
                                inputSheet = {
                                    title: '채팅 폴더 이름 변경',
                                    inputType: 'text',
                                    value: fSec.folder.name || '',
                                    confirmLabel: '저장',
                                    action: { kind: 'renameChatFolder', folderIdx: fSec.folderIdx },
                                }
                            }}>이름</button>
                            <button type="button" class="og-hit-btn og-danger text-xs" onclick={() => handleDeleteChatFolder(fSec.folderIdx)}>삭제</button>
                        </div>
                        {#if !fSec.folder.folded}
                            <div class="og-folder-children">
                                {#if fSec.chats.length === 0}
                                    <div class="py-2.5 px-4 text-xs og-muted">비어 있는 채팅 폴더예요</div>
                                {:else}
                                    {#each fSec.chats as row ((row.chat.id || 'chat') + ':' + row.idx)}
                                        {@render chatManagerRow(row.idx, row.chat)}
                                    {/each}
                                {/if}
                            </div>
                        {/if}
                    </div>
                {/each}

                {#each groupedChatManagerSections.unfiled as row ((row.chat.id || 'chat') + ':' + row.idx)}
                    {@render chatManagerRow(row.idx, row.chat)}
                {/each}
            {/if}
        </div>

    <!-- ================================================================ HYPA SUMMARY TAB -->
    {:else if activeMode === 'hypa'}
        {#if targetChar}
            <div class="og-hypa-toolbar">
                <div class="flex items-center gap-2 w-full">
                    <span class="text-xs og-muted shrink-0">채팅방:</span>
                    <select class="og-line-select flex-1 min-w-0" bind:value={pickedChatIdx}>
                        {#each targetChar.chats ?? [] as chat, chi ((chat.id || 'hc') + ':' + chi)}
                            <option value={chi}>
                                {chat.name || `채팅 #${chi + 1}`}{chi === targetChar.chatPage ? ' (현재)' : ''}{(chat.hypaV3Data?.summaries?.length ?? 0) > 0 ? ` · 🧠${chat.hypaV3Data!.summaries.length}` : ''}
                            </option>
                        {/each}
                    </select>
                    <button
                        type="button"
                        class="og-hit-btn og-ghost-btn shrink-0"
                        onclick={() => { hypaSortOrder = hypaSortOrder === 'desc' ? 'asc' : 'desc' }}
                    >
                        {hypaSortOrder === 'desc' ? '⬇ 최근순' : '⬆ 오래된순'}
                    </button>
                </div>

                <div class="flex items-center gap-1.5 flex-wrap w-full">
                    <input
                        type="search"
                        class="og-line-input flex-1 min-w-[110px]"
                        placeholder="요약 내용 검색..."
                        bind:value={hypaSearchQuery}
                    />
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={expandAllHypa}>펼치기</button>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={collapseAllHypa}>접기</button>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={handleCopyAllHypaToClipboard} disabled={currentHypaSummaries.length === 0}>복사</button>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => handleExportHypaFile('txt')} disabled={currentHypaSummaries.length === 0}>.txt</button>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => handleExportHypaFile('json')} disabled={currentHypaSummaries.length === 0}>.json</button>
                    <button type="button" class="og-hit-btn og-danger text-xs font-semibold" onclick={openCleanOldHypaSheet} disabled={currentHypaSummaries.length === 0}>오래된 요약 정리</button>
                </div>
            </div>

            {#if hydratingChat}
                <div class="og-empty">채팅 데이터를 안전하게 불러오는 중이에요...</div>
            {:else}
                <div class="og-list">
                    {#if currentHypaSummaries.length === 0}
                        <div class="og-empty">이 채팅방에 저장된 HypaV3 요약이 없어요</div>
                    {:else if filteredHypaEntries.length === 0}
                        <div class="og-empty">검색어와 일치하는 요약이 없어요</div>
                    {:else}
                        {#each filteredHypaEntries as { sum, index } (index)}
                            {@const isCollapsed = hypaCollapsedSet.has(index)}
                            <div class="og-chat-row og-hypa-card">
                                <div class="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                                    <div class="flex items-center gap-1.5 min-w-0">
                                        <button
                                            type="button"
                                            class="og-hit-btn og-ghost-btn"
                                            onclick={() => toggleHypaCollapsed(index)}
                                            aria-label={isCollapsed ? '요약 펼치기' : '요약 접기'}
                                        >
                                            {isCollapsed ? '▸' : '▾'} 요약 #{index + 1}
                                        </button>
                                        <button
                                            type="button"
                                            class="og-star-btn"
                                            class:important={Boolean(sum.isImportant)}
                                            onclick={() => handleToggleHypaImportant(index)}
                                            title="중요 요약 토글 (오래된 요약 정리 시 보존됨)"
                                        >
                                            {sum.isImportant ? '★ 중요' : '☆ 일반'}
                                        </button>
                                    </div>
                                    <div class="flex items-center gap-2">
                                        {#if !isCollapsed}
                                            <button
                                                type="button"
                                                class="og-big-edit-btn"
                                                onclick={(e) => openNearestTextareaInBigEditor(e.currentTarget)}
                                            >
                                                ⤢ 크게 편집
                                            </button>
                                        {/if}
                                        <button
                                            type="button"
                                            class="og-hit-btn og-danger text-xs font-semibold"
                                            onclick={() => handleDeleteSingleHypa(index)}
                                        >
                                            삭제
                                        </button>
                                    </div>
                                </div>
                                {#if isCollapsed}
                                    <div
                                        class="text-xs og-muted truncate cursor-pointer py-1"
                                        role="button"
                                        tabindex="0"
                                        onclick={() => toggleHypaCollapsed(index)}
                                        onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') toggleHypaCollapsed(index) }}
                                    >
                                        {(sum.text ?? '').replace(/\s+/g, ' ').slice(0, 110) || '(내용 없음)'}
                                    </div>
                                {:else}
                                    <textarea
                                        class="og-area-input"
                                        rows="4"
                                        placeholder={`Hypa 요약 #${index + 1}`}
                                        value={sum.text ?? ''}
                                        oninput={(e) => {
                                            sum.text = e.currentTarget.value
                                            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx, pickedChatIdx)
                                        }}
                                    ></textarea>
                                {/if}
                            </div>
                        {/each}
                    {/if}
                </div>
            {/if}
        {/if}

    <!-- ================================================================ LOREBOOK & REGEX TABS -->
    {:else}
        <!-- Multi-Row Compact Top Bar (Zero horizontal scroll, works cleanly at 216px narrow sidebar AND keeps [도구]/[검색]/[필터] alive during selectMode!) -->
        <div class="og-topbar">
            <button
                type="button"
                class="og-scope-trigger"
                onclick={() => { filterMenuOpen = !filterMenuOpen }}
            >
                <span class="truncate">{currentFilterTitle}</span>
                <span class="og-caret">{filterMenuOpen ? '▴' : '▾'}</span>
            </button>

            <div class="og-top-actions">
                {#if !fullscreen && undoCount > 0}
                    <button type="button" class="og-hit-btn og-ghost-btn" title="되돌리기 ({undoCount})" onclick={performUndo}>
                        <Undo2Icon size={14} />
                    </button>
                {/if}
                <button
                    type="button"
                    class="og-hit-btn og-ghost-btn"
                    class:active={searchOpen}
                    title="검색"
                    onclick={() => {
                        searchOpen = !searchOpen
                        if (!searchOpen) {
                            searchQuery = ''
                            globalSearchMode = false
                            globalSearchReturnState = null
                        }
                    }}
                >
                    <SearchIcon size={14} />
                </button>
                {#if !selectMode}
                    <button
                        type="button"
                        class="og-hit-btn og-accent-btn whitespace-nowrap"
                        onclick={() => isRegexMode ? handleAddRegex() : handleAddLore()}
                        disabled={hydratingChat}
                    >
                        +추가
                    </button>
                {/if}
                <button
                    type="button"
                    class="og-hit-btn og-ghost-btn whitespace-nowrap"
                    class:active={selectMode}
                    onclick={() => {
                        if (selectMode) cancelSelectMode()
                        else {
                            selectMode = true
                            swipedRowKey = null
                        }
                    }}
                >
                    {selectMode ? '완료' : '선택'}
                </button>
                <button
                    type="button"
                    class="og-hit-btn og-ghost-btn whitespace-nowrap"
                    onclick={() => { showToolsSheet = true }}
                >
                    도구{selectedIndices.size > 0 ? `(${selectedIndices.size})` : ''}
                </button>
                {#if !fullscreen}
                    <button
                        type="button"
                        class="og-hit-btn og-ghost-btn"
                        title="현재 작업 그대로 전체 화면 열기"
                        onclick={openInFullscreen}
                    >
                        <Maximize2Icon size={14} />
                    </button>
                {/if}
            </div>
        </div>

        <!-- Dedicated Wrap-Safe Selection Bar (Never hides Tools/Search/Filter!) -->
        {#if selectMode}
            <div class="og-select-subbar">
                <span class="text-xs font-bold text-[#9bb8ff] shrink-0">{selectedIndices.size}개 선택</span>
                <div class="flex items-center gap-1 flex-wrap">
                    <button type="button" class="og-mini-pill" onclick={selectAllVisible}>전체 선택</button>
                    <button type="button" class="og-mini-pill" onclick={clearSelectionOnly} disabled={selectedIndices.size === 0}>선택 해제</button>
                    <button type="button" class="og-mini-pill" onclick={invertVisibleSelection}>반전</button>
                    <button type="button" class="og-mini-pill" onclick={selectRangeBetweenChecked} title="체크한 첫 항목~끝 항목 사이 일괄 선택">범위</button>
                    <button type="button" class="og-mini-pill og-danger" onclick={cancelSelectMode}>취소</button>
                </div>
            </div>
        {/if}

        <!-- Chat Room Picker Bar when editing Chat Lorebook (`pickedChatIdx`) -->
        {#if activeMode === 'chatLore' && targetChar && (targetChar.chats?.length ?? 0) > 0}
            <div class="og-chat-picker-bar">
                <span class="text-[11px] og-muted shrink-0">대상 채팅방:</span>
                <select class="og-line-select flex-1 min-w-0 text-xs" bind:value={pickedChatIdx}>
                    {#each targetChar.chats as chat, chi ((chat.id || 'cl') + ':' + chi)}
                        <option value={chi}>
                            {chat.name || `채팅 #${chi + 1}`}{chi === targetChar.chatPage ? ' (현재)' : ''}
                            {!isLazyChat(chat) && (chat.localLore?.length ?? 0) > 0 ? ` · 로어 ${chat.localLore.filter((x) => !isLoreFolder(x)).length}` : ''}
                        </option>
                    {/each}
                </select>
            </div>
        {/if}

        <!-- Return Banner after jumping from Global Search -->
        {#if globalSearchReturnState && !globalSearchMode}
            <div class="og-return-banner">
                <button type="button" class="og-return-btn" onclick={returnToGlobalSearchResults}>
                    ← 전체 검색 결과로 돌아가기 ("{globalSearchReturnState.query}")
                </button>
                <button type="button" class="og-ghost-btn text-xs" onclick={() => { globalSearchReturnState = null }}>✕</button>
            </div>
        {/if}

        <!-- Expandable Search Row (Current List vs Global All Bots/Modules/Preset/Global) -->
        {#if searchOpen}
            <div class="og-search-row">
                <input
                    type="search"
                    placeholder={globalSearchMode ? '모든 봇·채팅·모듈·프리셋·전역 검색...' : (isRegexMode ? '이름·IN·OUT 검색...' : '제목·키워드·내용 검색...')}
                    bind:value={searchQuery}
                />
                <button
                    type="button"
                    class="og-scope-badge"
                    class:active={globalSearchMode}
                    onclick={() => { globalSearchMode = !globalSearchMode }}
                >
                    {globalSearchMode ? '🌐 전체 검색' : '현재 목록'}
                </button>
                {#if searchQuery}
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { searchQuery = '' }}>✕</button>
                {/if}
            </div>
        {/if}

        <!-- Unified Scope & Folder/Stage Filter Dropdown -->
        {#if filterMenuOpen}
            <div class="og-dropdown">
                {#if !isRegexMode && (targetKind === 'bot' || (!fullscreen && activeMode === 'globalLore'))}
                    <div class="og-dd-scope-row">
                        <button type="button" class:active={activeMode === 'charLore'} onclick={() => { activeMode = 'charLore'; filterMenuOpen = false }}>
                            봇 로어 ({targetChar?.globalLore?.filter((x) => x && !isLoreFolder(x)).length ?? 0})
                        </button>
                        <button type="button" class:active={activeMode === 'chatLore'} onclick={() => { activeMode = 'chatLore'; filterMenuOpen = false }}>
                            채팅 로어
                        </button>
                        <button type="button" class:active={activeMode === 'globalLore'} onclick={() => { activeMode = 'globalLore'; filterMenuOpen = false }}>
                            전역 로어
                        </button>
                    </div>
                {:else if isRegexMode && targetKind !== 'module'}
                    <div class="og-dd-scope-row">
                        <button type="button" class:active={activeMode === 'charRegex'} onclick={() => { activeMode = 'charRegex'; filterMenuOpen = false }}>
                            봇 정규식
                        </button>
                        <button type="button" class:active={activeMode === 'presetRegex'} onclick={() => { activeMode = 'presetRegex'; filterMenuOpen = false }}>
                            프리셋 정규식
                        </button>
                        <button type="button" class:active={activeMode === 'globalRegex'} onclick={() => { activeMode = 'globalRegex'; filterMenuOpen = false }}>
                            전역 정규식
                        </button>
                    </div>
                {/if}

                {#if isRegexMode}
                    <div class="og-dd-sec">
                        <button type="button" class="og-dd-row" class:active={regexTypeFilter === 'all'} onclick={() => { regexTypeFilter = 'all'; filterMenuOpen = false }}>
                            <span>전체 단계 ({regexList.length})</span>
                            {#if regexTypeFilter === 'all'}<span>✓</span>{/if}
                        </button>
                        {#each Object.entries(REGEX_TYPE_LABELS) as [key, label] (key)}
                            <button type="button" class="og-dd-row" class:active={regexTypeFilter === key} onclick={() => { regexTypeFilter = key; filterMenuOpen = false }}>
                                <span class="flex items-center gap-2">
                                    <span class="og-stage-dot" style="background: {regexStageColor(key)};"></span>
                                    <span>{label}</span>
                                </span>
                                {#if regexTypeFilter === key}<span>✓</span>{/if}
                            </button>
                        {/each}
                    </div>
                    <div class="og-dd-foot">
                        <button type="button" class="og-ghost-btn" onclick={() => { filterMenuOpen = false; expandAllVisible() }}>모두 펼치기</button>
                        <button type="button" class="og-ghost-btn" onclick={() => { filterMenuOpen = false; collapseAllExpanded() }}>모두 접기</button>
                    </div>
                {:else}
                    <div class="og-dd-sec">
                        <button type="button" class="og-dd-row" class:active={activeFolderKey === '__all__'} onclick={() => { activeFolderKey = '__all__'; filterMenuOpen = false }}>
                            <span>전체 폴더 트리 보기</span>
                            {#if activeFolderKey === '__all__'}<span>✓</span>{/if}
                        </button>
                        <button type="button" class="og-dd-row" class:active={activeFolderKey === '__unfiled__'} onclick={() => { activeFolderKey = '__unfiled__'; filterMenuOpen = false }}>
                            <span>미분류 (폴더 밖)</span>
                            {#if activeFolderKey === '__unfiled__'}<span>✓</span>{/if}
                        </button>
                        {#each loreFolders as f, fIdx ((f.key || 'f') + ':' + fIdx)}
                            <button
                                type="button"
                                class="og-dd-row"
                                class:active={activeFolderKey === f.key}
                                style="padding-left: {14 + Math.min(f.depth, 4) * 14}px;"
                                onclick={() => { activeFolderKey = f.key; filterMenuOpen = false }}
                            >
                                <span class="truncate">{f.depth > 0 ? '↳ ' : ''}📁 {f.name}</span>
                                {#if activeFolderKey === f.key}<span>✓</span>{/if}
                            </button>
                        {/each}
                    </div>
                    <div class="og-dd-foot flex-wrap gap-2">
                        <button type="button" class="og-link-accent" onclick={() => { filterMenuOpen = false; openNewLoreFolderSheet() }}>+ 새 폴더</button>
                        {#if loreFolders.length > 0}
                            <button type="button" class="og-ghost-btn" onclick={() => { filterMenuOpen = false; expandAllLoreFolders() }}>폴더 다 펼치기</button>
                            <button type="button" class="og-ghost-btn" onclick={() => { filterMenuOpen = false; collapseAllLoreFolders() }}>폴더 다 접기</button>
                            <button type="button" class="og-ghost-btn" onclick={() => { filterMenuOpen = false; showFolderManageSheet = true }}>폴더 관리</button>
                        {/if}
                        <button type="button" class="og-ghost-btn" onclick={() => { toggleLoreCardDetails() }}>
                            {showLoreCardDetails ? '미리보기: 켬' : '미리보기: 끔'}
                        </button>
                        <button type="button" class="og-ghost-btn" onclick={() => { filterMenuOpen = false; showTemplateVaultSheet = true }}>⭐ 템플릿({loreTemplates.length})</button>
                    </div>
                {/if}
            </div>
        {/if}

        <!-- ============================================================ MAIN LIST AREA -->
        <div class="og-list" class:has-dock={selectMode} bind:this={listScrollEl}>
            {#if hydratingChat}
                <div class="og-empty">내려 둔 채팅의 로어북을 안전하게 불러오는 중이에요...</div>
            {:else if globalSearchMode}
                {#if !debouncedGlobalQuery.trim()}
                    <div class="og-empty">검색어를 입력하면 모든 캐릭터·채팅방·모듈·프리셋·전역에서 한꺼번에 찾아드려요.<br />결과를 탭하면 즉시 해당 위치로 이동해 펼쳐 보여줍니다.</div>
                {:else if isRegexMode}
                    {#if globalRegexHits.length === 0}
                        <div class="og-empty">일치하는 정규식이 없어요</div>
                    {:else}
                        <div class="px-3 py-1.5 text-[11px] og-muted border-b border-white/10">
                            전체에서 <b class="text-white">{globalRegexHits.length}개</b> 정규식 발견 · 탭하면 바로 이동해 펼칩니다
                        </div>
                        {#each globalRegexHits as hit (hit.scope + ':' + hit.targetId + ':' + hit.index)}
                            {@const origStage = getRegexOriginalStage(hit.script)}
                            {@const stageCol = regexStageColor(hit.script.type === 'disabled' ? 'disabled' : origStage)}
                            <button
                                type="button"
                                class="og-hit text-left w-full"
                                style="border-left: 3px solid {stageCol};"
                                onclick={() => jumpToRegexSearchHit(hit)}
                            >
                                <div class="og-hit-head">
                                    <span class="truncate">{hit.moduleEnabled === false ? '⏸ ' : (hit.moduleEnabled ? '● ' : '')}{hit.targetName} · #{hit.index + 1}</span>
                                    <span class="shrink-0" style="color: {stageCol};">{getRegexStageBadgeLabel(hit.script)}</span>
                                </div>
                                <div class="og-hit-title">{hit.script.comment || '이름 없는 정규식'}</div>
                                <div class="og-code-in"><span>IN</span>{hit.script.in || '(비어 있음)'}</div>
                            </button>
                        {/each}
                    {/if}
                {:else if globalLoreHits.length === 0}
                    <div class="og-empty">일치하는 로어북이 없어요</div>
                {:else}
                    <div class="px-3 py-1.5 text-[11px] og-muted border-b border-white/10">
                        전체에서 <b class="text-white">{globalLoreHits.length}개</b> 로어 발견 · 탭하면 바로 이동해 펼칩니다
                    </div>
                    {#each globalLoreHits as hit (hit.scope + ':' + hit.targetId + ':' + (hit.chatIndex ?? '') + ':' + hit.index)}
                        <button
                            type="button"
                            class="og-hit text-left w-full"
                            style="border-left: 3px solid {hit.entry.alwaysActive ? '#6ee7b7' : '#64748b'};"
                            onclick={() => jumpToLoreSearchHit(hit)}
                        >
                            <div class="og-hit-head">
                                <span class="truncate">{hit.moduleEnabled === false ? '⏸ ' : (hit.moduleEnabled ? '● ' : '')}{hit.targetName}</span>
                                <span class={hit.entry.alwaysActive ? 'text-[#6ee7b7] shrink-0' : 'og-muted shrink-0'}>
                                    {hit.entry.alwaysActive ? '● 상시' : (isLoreUnreachableNoKey(hit.entry) ? '⚠ 키 없음' : '키워드')}
                                </span>
                            </div>
                            <div class="og-hit-title">{hit.entry.comment || hit.entry.key || '이름 없는 로어'}</div>
                            {#if hit.entry.key}
                                <div class="text-[11px] text-[#7dd3fc] truncate">키: {hit.entry.key}</div>
                            {/if}
                            <div class="og-hit-sub">{loreBodyOneLine(hit.entry.content)}</div>
                        </button>
                    {/each}
                {/if}

            <!-- ======================================================== REGEX LIST -->
            {:else if isRegexMode}
                {#if filteredRegex.length === 0}
                    <div class="og-empty">정규식이 없어요</div>
                {:else}
                    {#each pagedFilteredRegex as { index, item } (index)}
                        {@const rKey = `rx:${index}`}
                        {@const isOpen = expandedIndices.has(index)}
                        {@const isSel = selectedIndices.has(index)}
                        {@const isOff = item.type === 'disabled'}
                        {@const origStage = getRegexOriginalStage(item)}
                        {@const stageCol = regexStageColor(isOff ? origStage : item.type)}
                        {@const tx = rowTranslateX(rKey)}
                        {@const isSwipingThis = dragRowKey === rKey && isActivelySwiping}
                        {@const isDraggingThis = reorderDrag?.active && reorderDrag.kind === 'regex' && reorderDrag.fromIndex === index}
                        {@const isDropBefore = reorderDrag?.active && reorderDrag.kind === 'regex' && reorderDrag.overIndex === index && reorderDrag.placement === 'before' && reorderDrag.fromIndex !== index}
                        {@const isDropAfter = reorderDrag?.active && reorderDrag.kind === 'regex' && reorderDrag.overIndex === index && reorderDrag.placement === 'after' && reorderDrag.fromIndex !== index}
                        <div
                            class="og-swipe-wrap"
                            class:selected={isSel}
                            class:og-flash={flashIndex === index}
                            class:og-reordering-source={isDraggingThis}
                            class:og-drop-before={isDropBefore}
                            class:og-drop-after={isDropAfter}
                            data-og-row={`regex-${index}`}
                        >
                            <div class="og-swipe-tray">
                                <button type="button" class="og-tray-btn" onclick={() => handleDuplicateSingleRegex(index)}>복제</button>
                                <button type="button" class="og-tray-btn text-[#9bb8ff]" onclick={() => { swipedRowKey = null; openJumpPositionSheet('regex', index) }}>위치</button>
                                <button type="button" class="og-tray-btn og-tray-danger" onclick={() => handleDeleteSingleRegex(index)}>삭제</button>
                            </div>

                            <div
                                class="og-swipe-fg og-regex-row"
                                class:og-no-transition={isSwipingThis}
                                class:og-disabled-row={isOff}
                                role="group"
                                style="transform: translateX({tx}px); border-left: 3px solid {isOff ? '#64748b' : stageCol};"
                                ontouchstart={(e) => onRowTouchStart(e, rKey, index)}
                                ontouchmove={(e) => onRowTouchMove(e, rKey)}
                                ontouchend={() => onRowTouchEnd(rKey)}
                                ontouchcancel={() => onRowTouchEnd(rKey)}
                            >
                                {#if selectMode}
                                    <button type="button" class="og-check" class:checked={isSel} onclick={() => toggleSelect(index)} aria-label="선택">{isSel ? '✓' : ''}</button>
                                {:else}
                                    <button
                                        type="button"
                                        class="og-drag-handle"
                                        aria-label="위아래 드래그로 순서 이동"
                                        title="잡고 위아래로 끌어 순서 이동"
                                        onpointerdown={(e) => onReorderHandlePointerDown(e, 'regex', index, item.comment || item.in || `정규식 #${index + 1}`)}
                                        onpointermove={onReorderHandlePointerMove}
                                        onpointerup={onReorderHandlePointerUp}
                                        onpointercancel={onReorderHandlePointerCancel}
                                    >⠿</button>
                                {/if}

                                <button
                                    type="button"
                                    class="og-row-hit og-row-compact"
                                    onclick={() => {
                                        if (swipeJustEnded) return
                                        if (swipedRowKey === rKey) { swipedRowKey = null; return }
                                        if (selectMode) { toggleSelect(index); return }
                                        toggleExpandRow(index)
                                    }}
                                >
                                    <div class="og-row-top">
                                        <span class="og-row-title og-row-title-wide" class:line-through={isOff}>
                                            {item.comment || item.in || `정규식 #${index + 1}`}
                                        </span>
                                    </div>
                                    {#if showLoreCardDetails || searchQuery.trim().length > 0}
                                        <div class="og-code-stack">
                                            <div class="og-code-in"><span>IN</span>{item.in || '(비어 있음)'}</div>
                                            <div class="og-code-out"><span>OUT</span>{item.out ? item.out.replace(/\s+/g, ' ').slice(0, 90) : '(삭제)'}</div>
                                        </div>
                                    {/if}
                                </button>

                                <!-- Sibling buttons (NEVER nested inside og-row-hit!) -->
                                {#if selectMode}
                                    <button
                                        type="button"
                                        class="og-expand-btn"
                                        title={isOpen ? '내용 접기' : '내용 펼쳐 보기'}
                                        onclick={() => toggleExpandRow(index)}
                                    >
                                        {isOpen ? '▴' : '▾'}
                                    </button>
                                {:else}
                                    <button
                                        type="button"
                                        class="og-dot-toggle og-rx-dot"
                                        class:on={!isOff}
                                        title={isOff ? `켜기 (${REGEX_TYPE_LABELS[origStage] ?? origStage})` : `끄기 (${REGEX_TYPE_LABELS[origStage] ?? origStage})`}
                                        onclick={() => handleToggleRegexDisabled(index)}
                                    >
                                        {isOff ? 'OFF' : 'ON'}
                                    </button>
                                {/if}
                            </div>
                        </div>

                        {#if isOpen}
                            {@const parsedFlags = parseRegexScriptFlags(item)}
                            {@const rxSyntaxErr = validateRegexPatternSyntax(item.in, item)}
                            {@const inCbsErr = parsedFlags.metaTags.includes('cbs') ? validateCbsTemplatePairs(item.in) : null}
                            {@const outCbsErr = validateCbsTemplatePairs(item.out)}
                            <div class="og-drawer">
                                <div class="og-drawer-bar">
                                    <div class="flex items-center gap-1.5">
                                        <button type="button" class="og-hit-btn og-link-accent whitespace-nowrap" onclick={() => openSingleRegexLab(index)}>🧪 시험</button>
                                        <button type="button" class="og-hit-btn og-ghost-btn whitespace-nowrap" onclick={() => handleDuplicateSingleRegex(index)}>복제</button>
                                    </div>
                                    <button type="button" class="og-hit-btn og-danger text-xs font-semibold whitespace-nowrap" onclick={() => handleDeleteSingleRegex(index)}>삭제</button>
                                </div>

                                <label class="og-field">
                                    <span>이름</span>
                                    <input class="og-line-input" type="text" value={item.comment} oninput={(e) => { item.comment = e.currentTarget.value; markCurrentDirty() }} />
                                </label>

                                <div class="og-field">
                                    <div class="flex items-center justify-between">
                                        <span>IN (찾을 정규식)</span>
                                        <button
                                            type="button"
                                            class="og-big-edit-btn"
                                            onclick={(e) => openNearestTextareaInBigEditor(e.currentTarget)}
                                        >⤢ 크게 편집</button>
                                    </div>
                                    <textarea
                                        class="og-area-input font-mono"
                                        rows="2"
                                        placeholder="찾을 정규식 패턴 (IN)"
                                        value={item.in}
                                        oninput={(e) => { item.in = e.currentTarget.value; markCurrentDirty() }}
                                    ></textarea>
                                    {#if rxSyntaxErr}
                                        <div class="og-warn-box og-err-box">⚠ {rxSyntaxErr}</div>
                                    {/if}
                                    {#if inCbsErr}
                                        <div class="og-warn-box og-err-box">⚠ IN CBS 짝 오류: {inCbsErr}</div>
                                    {/if}
                                </div>

                                <div class="og-field">
                                    <div class="flex items-center justify-between">
                                        <span>OUT (바꿀 내용)</span>
                                        <button
                                            type="button"
                                            class="og-big-edit-btn"
                                            onclick={(e) => openNearestTextareaInBigEditor(e.currentTarget)}
                                        >⤢ 크게 편집</button>
                                    </div>
                                    <textarea
                                        class="og-area-input font-mono"
                                        rows="3"
                                        placeholder="바꿀 문자열 (OUT)"
                                        value={item.out}
                                        oninput={(e) => { item.out = e.currentTarget.value; markCurrentDirty() }}
                                    ></textarea>
                                    {#if outCbsErr}
                                        <div class="og-warn-box og-err-box">⚠ OUT CBS 짝 오류: {outCbsErr}</div>
                                    {/if}
                                </div>

                                <details class="og-adv-details">
                                    <summary>고급 설정 · {getRegexStageBadgeLabel(item, true)} · 플래그 {item.ableFlag ? (item.flag || '없음') : 'g'}</summary>
                                    <div class="og-adv-body">
                                        <div class="flex items-center gap-1.5 flex-wrap">
                                            <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => handleMoveRegex(index, -1)}>위로 ↑</button>
                                            <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => handleMoveRegex(index, 1)}>아래로 ↓</button>
                                            <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => openJumpPositionSheet('regex', index)}>위치 #{index + 1}</button>
                                            <button type="button" class="og-hit-btn og-link-accent" onclick={() => { traceTab = 'forward'; showTraceSheet = true; void runRealTrace() }}>▶ 추적</button>
                                        </div>

                                        <div class="og-field-grid-2">
                                            <label class="og-field">
                                                <span>실행 단계 {isOff ? '(꺼짐)' : ''}</span>
                                                <select
                                                    class="og-line-select"
                                                    value={isOff ? origStage : item.type}
                                                    onchange={(e) => {
                                                        pushUndo('정규식 단계 변경')
                                                        setRegexScriptStage(item, e.currentTarget.value)
                                                        markCurrentDirty()
                                                    }}
                                                >
                                                    {#each Array.from(ACTIVE_REGEX_TYPES) as k (k)}
                                                        <option value={k}>{REGEX_TYPE_LABELS[k] ?? k}</option>
                                                    {/each}
                                                </select>
                                            </label>
                                            <label class="og-field">
                                                <span>실행 순서 (&lt;order N&gt;)</span>
                                                <input
                                                    class="og-line-input"
                                                    type="number"
                                                    placeholder="기본 (0)"
                                                    value={parsedFlags.order ?? ''}
                                                    oninput={(e) => {
                                                        const v = e.currentTarget.value.trim()
                                                        setRegexOrderOption(item, v === '' ? null : parseInt(v, 10))
                                                        markCurrentDirty()
                                                    }}
                                                />
                                            </label>
                                        </div>

                                        <div class="og-field">
                                            <span>플래그 &amp; 실행 옵션 {!item.ableFlag ? '(기본 g)' : ''}</span>
                                            <div class="og-chip-bar">
                                                {#each REGEX_VISUAL_FLAGS as fl (fl)}
                                                    <button
                                                        type="button"
                                                        class="og-flag-chip"
                                                        class:active={parsedFlags.letters.includes(fl)}
                                                        onclick={() => {
                                                            toggleRegexVisualFlag(item, fl)
                                                            markCurrentDirty()
                                                        }}
                                                    >
                                                        {fl}
                                                    </button>
                                                {/each}
                                                <button
                                                    type="button"
                                                    class="og-flag-chip"
                                                    class:active={parsedFlags.metaTags.includes('cbs')}
                                                    title="IN 패턴 안에서 CBS 매크로를 먼저 파싱"
                                                    onclick={() => { toggleRegexMetaOption(item, 'cbs'); markCurrentDirty() }}
                                                >&lt;cbs&gt;</button>
                                                <button
                                                    type="button"
                                                    class="og-flag-chip"
                                                    class:active={parsedFlags.metaTags.includes('move_top')}
                                                    onclick={() => { toggleRegexMetaOption(item, 'move_top'); markCurrentDirty() }}
                                                >&lt;move_top&gt;</button>
                                                <button
                                                    type="button"
                                                    class="og-flag-chip"
                                                    class:active={parsedFlags.metaTags.includes('move_bottom')}
                                                    onclick={() => { toggleRegexMetaOption(item, 'move_bottom'); markCurrentDirty() }}
                                                >&lt;move_bottom&gt;</button>
                                            </div>
                                            <input
                                                class="og-line-input font-mono text-xs mt-1"
                                                type="text"
                                                placeholder="직접 플래그 편집 (예: gm<cbs><order 1>)"
                                                value={item.ableFlag ? (item.flag ?? '') : 'g'}
                                                oninput={(e) => {
                                                    item.flag = e.currentTarget.value
                                                    item.ableFlag = true
                                                    markCurrentDirty()
                                                }}
                                            />
                                        </div>
                                    </div>
                                </details>
                            </div>
                        {/if}
                    {/each}

                    {#if hasMoreRegex}
                        <div class="og-load-more" use:autoLoadMore={{ hasMore: hasMoreRegex, onLoadMore: loadMoreItems }}>
                            <button type="button" class="og-ghost-btn text-xs" onclick={loadMoreItems}>
                                더 보기 ({pagedFilteredRegex.length} / {filteredRegex.length})
                            </button>
                        </div>
                    {/if}
                {/if}

            <!-- ======================================================== LOREBOOK LIST (Hierarchical Folders + Rich Previews) -->
            {:else if filteredLore.length === 0 && loreFolders.length === 0}
                <div class="og-empty">
                    <div>로어북 항목이 없어요</div>
                    {#if loreTemplates.length > 0}
                        <button type="button" class="og-link-accent mt-2" onclick={() => { showTemplateVaultSheet = true }}>
                            ⭐ 보관함 템플릿({loreTemplates.length}개)에서 바로 넣기
                        </button>
                    {/if}
                </div>
            {:else}
                {#snippet loreEntryRow(index: number, item: loreBook)}
                    {@const lKey = `lr:${index}`}
                    {@const isOpen = expandedIndices.has(index)}
                    {@const isSel = selectedIndices.has(index)}
                    {@const tx = rowTranslateX(lKey)}
                    {@const isSwipingThis = dragRowKey === lKey && isActivelySwiping}
                    {@const noKeyWarn = isLoreUnreachableNoKey(item)}
                    {@const decoCount = countLoreDecorators(item.content)}
                    {@const kwChips = splitKeywords(item.key)}
                    {@const bodyPreview = loreBodyOneLine(item.content)}
                    {@const showRichMeta = showLoreCardDetails || searchQuery.trim().length > 0}
                    {@const isDraggingThis = reorderDrag?.active && reorderDrag.kind === 'lore' && reorderDrag.fromIndex === index}
                    {@const isDropBefore = reorderDrag?.active && reorderDrag.kind === 'lore' && reorderDrag.overIndex === index && reorderDrag.placement === 'before' && reorderDrag.fromIndex !== index}
                    {@const isDropAfter = reorderDrag?.active && reorderDrag.kind === 'lore' && reorderDrag.overIndex === index && reorderDrag.placement === 'after' && reorderDrag.fromIndex !== index}
                    <div
                        class="og-swipe-wrap"
                        class:selected={isSel}
                        class:og-flash={flashIndex === index}
                        class:og-reordering-source={isDraggingThis}
                        class:og-drop-before={isDropBefore}
                        class:og-drop-after={isDropAfter}
                        data-og-row={`lore-${index}`}
                    >
                        <div class="og-swipe-tray">
                            <button type="button" class="og-tray-btn" onclick={() => handleDuplicateSingleLore(index)}>복제</button>
                            <button type="button" class="og-tray-btn text-[#9bb8ff]" onclick={() => { swipedRowKey = null; openJumpPositionSheet('lore', index) }}>위치</button>
                            <button type="button" class="og-tray-btn og-tray-danger" onclick={() => handleDeleteSingleLore(index)}>삭제</button>
                        </div>

                        <div
                            class="og-swipe-fg og-lore-row"
                            class:og-no-transition={isSwipingThis}
                            role="group"
                            style="transform: translateX({tx}px); border-left: 3px solid {item.alwaysActive ? '#6ee7b7' : (noKeyWarn ? '#f59e0b' : '#64748b')};"
                            ontouchstart={(e) => onRowTouchStart(e, lKey, index)}
                            ontouchmove={(e) => onRowTouchMove(e, lKey)}
                            ontouchend={() => onRowTouchEnd(lKey)}
                            ontouchcancel={() => onRowTouchEnd(lKey)}
                        >
                            {#if selectMode}
                                <button type="button" class="og-check" class:checked={isSel} onclick={() => toggleSelect(index)} aria-label="선택">{isSel ? '✓' : ''}</button>
                            {:else}
                                <button
                                    type="button"
                                    class="og-drag-handle"
                                    aria-label="위아래 드래그로 순서 이동"
                                    title="잡고 위아래로 끌어 순서 이동"
                                    onpointerdown={(e) => onReorderHandlePointerDown(e, 'lore', index, item.comment || item.key || `로어 #${index + 1}`)}
                                    onpointermove={onReorderHandlePointerMove}
                                    onpointerup={onReorderHandlePointerUp}
                                    onpointercancel={onReorderHandlePointerCancel}
                                >⠿</button>
                            {/if}

                            <button
                                type="button"
                                class="og-row-hit"
                                class:og-row-compact={!showRichMeta}
                                onclick={() => {
                                    if (swipeJustEnded) return
                                    if (swipedRowKey === lKey) { swipedRowKey = null; return }
                                    if (selectMode) { toggleSelect(index); return }
                                    toggleExpandRow(index)
                                }}
                            >
                                <div class="og-row-top">
                                    <div class="flex items-center gap-1.5 min-w-0 flex-1">
                                        {#if showRichMeta}
                                            <span class="og-order-mono">#{item.insertorder}</span>
                                        {/if}
                                        <span class="og-row-title og-row-title-wide">{item.comment || item.key || `로어 #${index + 1}`}</span>
                                        {#if showRichMeta && decoCount > 0}
                                            <span class="og-badge-deco" title={`@@ 데코레이터 ${decoCount}줄`}>@@{decoCount}</span>
                                        {/if}
                                        {#if showRichMeta && hasCbsConditional(item.content)}
                                            {@const cbsStat = evaluateCbsConditionPreview(item.content, { chara: cbsPreviewChara, chatIndex: activeMode === 'chatLore' ? pickedChatIdx : undefined })}
                                            <span
                                                class="og-cbs-chip"
                                                class:og-cbs-on={cbsStat.activeBranchCount > 0}
                                                class:og-cbs-off={cbsStat.activeBranchCount === 0}
                                                title={`조건 분기 켜짐 ${cbsStat.activeBranchCount}개 · 꺼짐 ${cbsStat.inactiveBranchCount}개`}
                                            >
                                                {#if cbsStat.activeBranchCount === 0}
                                                    IF OFF
                                                {:else if cbsStat.inactiveBranchCount === 0}
                                                    IF ON
                                                {:else}
                                                    IF {cbsStat.activeBranchCount}/{cbsStat.activeBranchCount + cbsStat.inactiveBranchCount}
                                                {/if}
                                            </span>
                                        {/if}
                                    </div>
                                </div>

                                {#if showRichMeta && !item.alwaysActive && kwChips.length > 0}
                                    <div class="og-kw-row">
                                        {#each kwChips.slice(0, 3) as kw, kIdx (kIdx)}
                                            <span class="og-kw-chip">{kw}</span>
                                        {/each}
                                        {#if kwChips.length > 3}
                                            <span class="og-kw-more">+{kwChips.length - 3}</span>
                                        {/if}
                                    </div>
                                {/if}

                                {#if showRichMeta && !isOpen && bodyPreview}
                                    <div class="og-body-preview">{bodyPreview}</div>
                                {/if}
                            </button>

                            <!-- Sibling buttons (NEVER nested role="button" inside og-row-hit!) -->
                            {#if selectMode}
                                <button
                                    type="button"
                                    class="og-expand-btn"
                                    title={isOpen ? '내용 접기' : '내용 펼쳐 보기'}
                                    onclick={() => toggleExpandRow(index)}
                                >
                                    {isOpen ? '▴' : '▾'}
                                </button>
                            {:else}
                                <button
                                    type="button"
                                    class="og-dot-toggle"
                                    class:always={item.alwaysActive}
                                    class:warn={noKeyWarn}
                                    title={item.alwaysActive ? '상시 활성 (눌러서 키워드로 전환)' : (noKeyWarn ? '키 없음 — 눌러서 상시 활성 켜기' : '키워드 활성 (눌러서 상시로 전환)')}
                                    onclick={() => handleToggleSingleLoreAlwaysActive(index)}
                                >
                                    {item.alwaysActive ? '●' : (noKeyWarn ? '!' : '○')}
                                </button>
                            {/if}
                        </div>
                    </div>

                    {#if isOpen}
                        {@const contentCbsErr = validateCbsTemplatePairs(item.content)}
                        <div class="og-drawer">
                            <div class="og-drawer-bar">
                                <div class="flex items-center gap-1.5">
                                    <button type="button" class="og-hit-btn og-link-accent whitespace-nowrap" onclick={() => handleToggleSingleLoreAlwaysActive(index)}>
                                        {item.alwaysActive ? '● 상시' : '○ 키워드'}
                                    </button>
                                    <button type="button" class="og-hit-btn og-ghost-btn whitespace-nowrap" onclick={() => handleDuplicateSingleLore(index)}>복제</button>
                                </div>
                                <button type="button" class="og-hit-btn og-danger text-xs font-semibold whitespace-nowrap" onclick={() => handleDeleteSingleLore(index)}>삭제</button>
                            </div>

                            <label class="og-field">
                                <span>이름</span>
                                <input class="og-line-input" type="text" value={item.comment} oninput={(e) => { item.comment = e.currentTarget.value; markCurrentDirty() }} />
                            </label>

                            {#if !item.alwaysActive}
                                <label class="og-field">
                                    <span>활성 키 (쉼표로 구분)</span>
                                    <input class="og-line-input" type="text" placeholder="키워드를 입력하세요" value={item.key} oninput={(e) => { item.key = e.currentTarget.value; markCurrentDirty() }} />
                                </label>
                                {#if isLoreUnreachableNoKey(item)}
                                    <div class="og-warn-box">⚠ 활성 키가 비어 있어 발동하지 않아요.</div>
                                {/if}
                            {/if}

                            <div class="og-field">
                                <div class="flex items-center justify-between">
                                    <span>내용 (Prompt)</span>
                                    <button
                                        type="button"
                                        class="og-big-edit-btn"
                                        onclick={(e) => openNearestTextareaInBigEditor(e.currentTarget)}
                                    >⤢ 크게 편집</button>
                                </div>
                                <textarea
                                    class="og-area-input"
                                    rows="5"
                                    placeholder="로어북 프롬프트 내용"
                                    value={item.content}
                                    oninput={(e) => { item.content = e.currentTarget.value; markCurrentDirty() }}
                                ></textarea>
                                {#if contentCbsErr}
                                    <div class="og-warn-box og-err-box">⚠ CBS 짝 오류: {contentCbsErr}</div>
                                {/if}
                            </div>

                            <CbsConditionPreview
                                content={item.content}
                                chara={cbsPreviewChara}
                            />

                            <details class="og-adv-details">
                                <summary>고급 설정 · #{item.insertorder}{decoCount > 0 ? ` · @@${decoCount}` : ''}{item.activationPercent !== undefined && item.activationPercent !== 100 ? ` · ${item.activationPercent}%` : ''}</summary>
                                <div class="og-adv-body">
                                    <div class="flex items-center gap-1.5 flex-wrap">
                                        <button type="button" class="og-hit-btn og-ghost-btn whitespace-nowrap" onclick={() => openJumpPositionSheet('lore', index)}>위치 ({index + 1}번째)</button>
                                        <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => handleMoveLore(index, -1)}>↑</button>
                                        <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => handleMoveLore(index, 1)}>↓</button>
                                        <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => openSaveSingleLoreAsTemplate(index)}>⭐ 템플릿</button>
                                    </div>

                                    <label class="og-field">
                                        <span>모드 (Mode)</span>
                                        <select class="og-line-select" value={item.mode ?? 'normal'} onchange={(e) => { item.mode = e.currentTarget.value as loreBook['mode']; markCurrentDirty() }}>
                                            <option value="normal">일반 (normal)</option>
                                            <option value="constant">상시 (constant)</option>
                                            <option value="multiple">다중 (multiple)</option>
                                            <option value="child">자식 (child)</option>
                                        </select>
                                    </label>

                                    <div class="og-field-grid-2">
                                        <label class="og-field">
                                            <span>삽입 순서 (#insertorder)</span>
                                            <input class="og-line-input" type="number" value={item.insertorder} oninput={(e) => {
                                                const parsed = parseInt(e.currentTarget.value, 10)
                                                item.insertorder = Number.isFinite(parsed) ? parsed : 0
                                                markCurrentDirty()
                                            }} />
                                        </label>
                                        <label class="og-field">
                                            <span>발동 확률 (%)</span>
                                            <input class="og-line-input" type="number" min="0" max="100" placeholder="100" value={item.activationPercent ?? ''} oninput={(e) => {
                                                const v = e.currentTarget.value.trim()
                                                item.activationPercent = v === '' ? undefined : Math.max(0, Math.min(100, Number(v) || 0))
                                                markCurrentDirty()
                                            }} />
                                        </label>
                                    </div>

                                    {#if !item.alwaysActive}
                                        <div class="og-check-grid">
                                            <label class="og-check-label">
                                                <input type="checkbox" checked={Boolean(item.selective)} onchange={(e) => { item.selective = e.currentTarget.checked; markCurrentDirty() }} />
                                                <span>보조 키 필요</span>
                                            </label>
                                            <label class="og-check-label">
                                                <input type="checkbox" checked={Boolean(item.useRegex)} onchange={(e) => { item.useRegex = e.currentTarget.checked; markCurrentDirty() }} />
                                                <span>정규식 키</span>
                                            </label>
                                            <label class="og-check-label">
                                                <input type="checkbox" checked={Boolean(item.extentions?.risu_case_sensitive)} onchange={(e) => {
                                                    item.extentions = { ...(item.extentions ?? {}), risu_case_sensitive: e.currentTarget.checked }
                                                    markCurrentDirty()
                                                }} />
                                                <span>대소문자 구분</span>
                                            </label>
                                        </div>
                                        {#if item.selective}
                                            <label class="og-field">
                                                <span>보조 키 (Secondary Key)</span>
                                                <input class="og-line-input" type="text" value={item.secondkey ?? ''} oninput={(e) => { item.secondkey = e.currentTarget.value; markCurrentDirty() }} />
                                            </label>
                                        {/if}
                                    {/if}

                                    {#if loreFolders.length > 0}
                                        <label class="og-field">
                                            <span>소속 폴더</span>
                                            <select class="og-line-select" value={item.folder ?? ''} onchange={(e) => {
                                                const v = e.currentTarget.value
                                                if (v) item.folder = v
                                                else delete item.folder
                                                markCurrentDirty()
                                            }}>
                                                <option value="">미분류 (폴더 밖)</option>
                                                {#each loreFolders as f, fIdx ((f.key || 'f') + ':' + fIdx)}
                                                    <option value={f.key}>{'　'.repeat(Math.min(f.depth, 4))}{f.depth > 0 ? '↳ ' : ''}📁 {f.name}</option>
                                                {/each}
                                            </select>
                                        </label>
                                    {/if}

                                    <details class="og-deco-details">
                                        <summary>@@ 데코레이터 프리셋 칩 {decoCount > 0 ? `(${decoCount}개 적용 중)` : ''}</summary>
                                        <div class="og-chip-bar mt-1.5">
                                            {#each LORE_DECORATOR_PRESETS as preset (preset.code)}
                                                <button
                                                    type="button"
                                                    class="og-flag-chip"
                                                    class:active={hasLoreDecorator(item.content, preset.code)}
                                                    title={`${preset.code} — ${preset.hint}`}
                                                    onclick={() => handleToggleLoreDecorator(item, preset.code)}
                                                >
                                                    {preset.label}
                                                </button>
                                            {/each}
                                        </div>
                                    </details>
                                </div>
                            </details>
                        </div>
                    {/if}
                {/snippet}

                {#snippet renderFolderTreeNode(node: LoreTreeFolderNode)}
                    {#if folderHasVisibleContent(node)}
                        {@const fOpen = isLoreFolderExpanded(node.key)}
                        {@const descIndices = collectDescendantLoreIndices(visibleLoreTree, node.key, false)}
                        {@const allFolderSel = descIndices.length > 0 && descIndices.every((idx) => selectedIndices.has(idx))}
                        {@const totalCount = countFolderTotalItems(node)}
                        {@const budgetedNodeItems = activeFolderKey === '__all__'
                            ? node.items.filter((entry) => loreTreeRenderBudget.allowedFolderEntrySet.has(entry.index))
                            : node.items}
                        {@const hiddenInThisFolder = node.items.length - budgetedNodeItems.length}
                        <div class="og-folder-block" style={node.depth > 0 ? `margin-left: ${Math.min(node.depth * 10, 36)}px;` : ''}>
                            <div class="og-folder-header">
                                {#if selectMode}
                                    <button
                                        type="button"
                                        class="og-check"
                                        class:checked={allFolderSel}
                                        title="이 폴더(하위 포함) 전체 선택/해제"
                                        onclick={() => toggleSelectFolderNode(node)}
                                    >
                                        {allFolderSel ? '✓' : ''}
                                    </button>
                                {/if}
                                <button
                                    type="button"
                                    class="og-folder-trigger"
                                    onclick={() => toggleLoreFolderExpanded(node.key)}
                                >
                                    <span class="text-[11px] text-[#fcd34d] shrink-0">{fOpen ? '▾' : '▸'}</span>
                                    {#if fOpen}
                                        <FolderOpenIcon size={14} class="text-[#fcd34d] shrink-0" />
                                    {:else}
                                        <FolderIcon size={14} class="text-[#fcd34d] shrink-0" />
                                    {/if}
                                    <span class="og-folder-title truncate">{node.name}</span>
                                    <span class="og-folder-count">{totalCount}{node.subFolders.length > 0 ? ` · 하위${node.subFolders.length}` : ''}</span>
                                </button>
                                {#if !selectMode}
                                    <button
                                        type="button"
                                        class="og-hit-btn og-ghost-btn text-[11px]"
                                        title="이 폴더에 로어 추가"
                                        onclick={() => handleAddLore(node.key)}
                                    >+로어</button>
                                    <button
                                        type="button"
                                        class="og-hit-btn og-ghost-btn text-[11px]"
                                        title="하위 폴더 추가"
                                        onclick={() => openNewLoreFolderSheet(node.key)}
                                    >+폴더</button>
                                    <button
                                        type="button"
                                        class="og-inline-toggle og-status-btn"
                                        class:always={node.alwaysActive}
                                        title="폴더 전체 상시/키워드 전환"
                                        onclick={() => handleToggleLoreFolderAlwaysActive(node.index)}
                                    >
                                        {node.alwaysActive ? '● 상시' : '폴더'}
                                    </button>
                                {/if}
                            </div>
                            {#if fOpen}
                                <div class="og-folder-children">
                                    {#each node.subFolders as subNode (subNode.key)}
                                        {@render renderFolderTreeNode(subNode)}
                                    {/each}
                                    {#if node.items.length === 0 && node.subFolders.length === 0}
                                        <div class="py-2.5 px-4 text-xs og-muted">비어 있는 폴더예요</div>
                                    {:else}
                                        {#each budgetedNodeItems as { index, item } (index)}
                                            {@render loreEntryRow(index, item)}
                                        {/each}
                                        {#if hiddenInThisFolder > 0}
                                            <div class="py-1.5 px-3">
                                                <button type="button" class="og-ghost-btn text-xs text-[#9bb8ff]" onclick={loadMoreItems}>
                                                    이 폴더 안 나머지 {hiddenInThisFolder}개 더 보기...
                                                </button>
                                            </div>
                                        {/if}
                                    {/if}
                                </div>
                            {/if}
                        </div>
                    {/if}
                {/snippet}

                {#if activeFolderKey === '__all__'}
                    {#if visibleLoreTree.rootFolders.length === 0 && visibleLoreTree.unfiledItems.length === 0}
                        <div class="og-empty">일치하는 로어북 항목이 없어요</div>
                    {:else}
                        {#each visibleLoreTree.rootFolders as rootNode (rootNode.key)}
                            {@render renderFolderTreeNode(rootNode)}
                        {/each}

                        {#each pagedUnfiledLore as { index, item } (index)}
                            {@render loreEntryRow(index, item)}
                        {/each}
                    {/if}
                {:else}
                    {#if filteredLore.length === 0}
                        <div class="og-empty">이 폴더에 항목이 없어요</div>
                    {:else}
                        {#each pagedFilteredLore as { index, item } (index)}
                            {@render loreEntryRow(index, item)}
                        {/each}
                    {/if}
                {/if}

                {#if hasMoreLore}
                    <div class="og-load-more" use:autoLoadMore={{ hasMore: hasMoreLore, onLoadMore: loadMoreItems }}>
                        <button type="button" class="og-ghost-btn text-xs" onclick={loadMoreItems}>
                            더 보기 ({loreTreeRenderBudget.shownCount} / {loreTreeRenderBudget.totalRenderable})
                        </button>
                    </div>
                {/if}
            {/if}
        </div>

        <!-- ============================================================ MULTI-ROW BOTTOM SELECTION DOCK (Zero Horizontal Scroll, All Bulk Ops!) -->
        {#if selectMode}
            <div class="og-thumb-dock" class:og-dock-fixed={fullscreen}>
                {#if isRegexMode}
                    <div class="og-dock-grid cols-4">
                        <button type="button" class="text-[#6ee7b7]" onclick={() => handleBulkRegexEnable(true)} disabled={selectedIndices.size === 0}>일괄 켜기</button>
                        <button type="button" class="text-[#fca5a5]" onclick={() => handleBulkRegexEnable(false)} disabled={selectedIndices.size === 0}>일괄 끄기</button>
                        <button type="button" onclick={() => { showBulkRegexStageSheet = true }} disabled={selectedIndices.size === 0}>단계 변경</button>
                        <button type="button" onclick={handleCopySelected} disabled={selectedIndices.size === 0}>복사</button>
                        <button type="button" onclick={() => handleBulkMoveRegexBlock(-1)} disabled={selectedIndices.size === 0}>묶음 ↑</button>
                        <button type="button" onclick={() => handleBulkMoveRegexBlock(1)} disabled={selectedIndices.size === 0}>묶음 ↓</button>
                        <button type="button" onclick={handleBulkDuplicateRegex} disabled={selectedIndices.size === 0}>일괄 복제</button>
                        <button type="button" onclick={handleExportJson} disabled={selectedIndices.size === 0}>선택 JSON</button>
                    </div>
                    <div class="og-dock-grid cols-2 mt-1">
                        <button type="button" onclick={openSearchReplaceSheet} disabled={selectedIndices.size === 0}>선택 치환</button>
                        <button type="button" class="og-danger" onclick={handleDeleteSelectedRegex} disabled={selectedIndices.size === 0}>삭제({selectedIndices.size})</button>
                    </div>
                {:else}
                    <div class="og-dock-grid cols-4">
                        <button type="button" class="text-[#6ee7b7]" onclick={() => handleBulkToggleAlwaysActive(true)} disabled={selectedIndices.size === 0}>상시로</button>
                        <button type="button" onclick={() => handleBulkToggleAlwaysActive(false)} disabled={selectedIndices.size === 0}>키워드</button>
                        <button type="button" onclick={() => { showBulkLoreFolderMoveSheet = true }} disabled={selectedIndices.size === 0}>폴더 이동</button>
                        <button type="button" onclick={openBulkInsertOrderSheet} disabled={selectedIndices.size === 0}>순서(#)</button>
                        <button type="button" onclick={() => { loreTransferMoveMode = 'copy'; showLoreTransferSheet = true }} disabled={selectedIndices.size === 0}>타로어 전송</button>
                        <button type="button" onclick={handleBulkDuplicateLore} disabled={selectedIndices.size === 0}>일괄 복제</button>
                        <button type="button" onclick={handleExportJson} disabled={selectedIndices.size === 0}>선택 JSON</button>
                        <button type="button" class="og-danger" onclick={handleDeleteSelectedLore} disabled={selectedIndices.size === 0}>삭제({selectedIndices.size})</button>
                    </div>
                {/if}
            </div>
        {/if}
    {/if}

    <!-- ================================================================ BOTTOM SHEETS (All max-height: 85dvh + BackLayer) -->

    <!-- 1. Universal Inline Input Bottom Sheet (Replaces ALL window.prompt() calls!) -->
    {#if inputSheet}
        <BackLayer onback={() => { inputSheet = null }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { inputSheet = null }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>{inputSheet.title}</h3>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { inputSheet = null }}>✕</button>
                </div>
                {#if inputSheet.subtitle}
                    <p class="text-xs og-muted leading-relaxed m-0">{inputSheet.subtitle}</p>
                {/if}
                <input
                    class="og-sheet-input"
                    type={inputSheet.inputType}
                    min={inputSheet.min}
                    max={inputSheet.max}
                    placeholder={inputSheet.placeholder ?? ''}
                    bind:value={inputSheet.value}
                    onkeydown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault()
                            void submitInputSheet()
                        }
                    }}
                />
                <div class="flex items-center justify-end gap-2 pt-1">
                    <button type="button" class="og-hit-btn og-ghost-btn px-3" onclick={() => { inputSheet = null }}>취소</button>
                    <button type="button" class="og-primary-btn" onclick={() => void submitInputSheet()}>{inputSheet.confirmLabel}</button>
                </div>
            </div>
        </div>
    {/if}

    <!-- 2. Tools Sheet (Selection-aware counts `(선택 N개)` / `(전체 M개)`) -->
    {#if showToolsSheet}
        {@const selCount = selectedIndices.size}
        {@const totalCount = isRegexMode ? regexList.length : loreList.filter((x) => !isLoreFolder(x)).length}
        {@const targetBadge = selCount > 0 ? `(선택 ${selCount}개)` : `(전체 ${totalCount}개)`}
        <BackLayer onback={() => { showToolsSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showToolsSheet = false }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>정리의 신 도구 <span class="text-xs text-[#9bb8ff] font-semibold">{targetBadge}</span></h3>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { showToolsSheet = false }}>✕</button>
                </div>
                <div class="og-tool-list">
                    {#if selCount > 0}
                        <button type="button" class="og-tool-row og-tool-hl" onclick={() => { showToolsSheet = false; handleCopySelected() }}>
                            <span>선택한 항목 클립보드 복사 ({selCount}개)</span>
                            <small>폴더 구조 보존</small>
                        </button>
                    {/if}
                    {#if (isRegexMode ? regexClipCount : loreClipCount) > 0}
                        <button type="button" class="og-tool-row og-tool-hl" onclick={() => { showToolsSheet = false; handlePaste() }}>
                            <span>복사한 항목 여기에 붙여넣기 ({isRegexMode ? regexClipCount : loreClipCount}개)</span>
                            <small>폴더 구조 보존</small>
                        </button>
                    {/if}

                    <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; openSearchReplaceSheet() }}>
                        <span>일괄 찾기 · 바꾸기 {targetBadge}</span>
                        <small>정규식·전후 미리보기</small>
                    </button>

                    {#if isRegexMode}
                        <button type="button" class="og-tool-row og-tool-hl" onclick={() => { showToolsSheet = false; traceTab = 'forward'; showTraceSheet = true; void runRealTrace() }}>
                            <span>실제 채팅 문장 단계별 순방향 추적기</span>
                            <small>processScriptFull</small>
                        </button>
                        <button type="button" class="og-tool-row og-tool-hl" onclick={() => { showToolsSheet = false; traceTab = 'forensic'; showTraceSheet = true }}>
                            <span>🔎 사라지는 단어 범인 역추적기</span>
                            <small>프리셋·전역·봇·모듈 검사</small>
                        </button>
                        <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; expandAllVisible() }}>
                            <span>목록 모두 펼치기 / 모두 접기</span>
                            <small onclick={(e) => { e.stopPropagation(); showToolsSheet = false; collapseAllExpanded() }}>모두 접기</small>
                        </button>
                    {:else}
                        <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; showTemplateVaultSheet = true }}>
                            <span>⭐ 로어 즐겨찾기 템플릿 보관함</span>
                            <small>{loreTemplates.length}개 템플릿</small>
                        </button>
                        {#if selCount > 0}
                            <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; openSaveSelectedAsTemplate() }}>
                                <span>선택한 로어를 즐겨찾기 템플릿으로 저장 ({selCount}개)</span>
                                <small>원클릭 재사용</small>
                            </button>
                            <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; loreTransferMoveMode = 'copy'; showLoreTransferSheet = true }}>
                                <span>다른 로어북으로 복사 · 이동 ({selCount}개)</span>
                                <small>봇↔채팅↔모듈↔전역</small>
                            </button>
                        {/if}
                        <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; void handleDedupeLore() }}>
                            <span>중복 로어 항목 자동 정리 {targetBadge}</span>
                            <small>같은 제목·키·내용</small>
                        </button>
                        <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; showFolderManageSheet = true }}>
                            <span>로어북 폴더 관리 · 중첩 트리 순서</span>
                            <small>{loreFolders.length}개 폴더</small>
                        </button>
                    {/if}

                    <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; pickedImportSource = null; showImportFromSheet = true }}>
                        <span>다른 봇 · 모듈 · 프리셋 · 전역에서 골라 가져오기</span>
                        <small>체크박스 선택</small>
                    </button>
                    <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; showConflictSheet = true }}>
                        <span>켜진 모듈 간 충돌 점검</span>
                        <small>겹치는 키워드·정규식</small>
                    </button>
                    <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; void handleExportJson() }}>
                        <span>JSON 파일로 내보내기 {targetBadge}</span>
                        <small>Risu 표준 호환</small>
                    </button>
                    <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; handleImportJson() }}>
                        <span>JSON 파일 불러오기</span>
                        <small>폴더 구조 보존</small>
                    </button>
                </div>
            </div>
        </div>
    {/if}

    <!-- 3. Lore Folder Management Sheet (Nested Hierarchy + Up/Down + Rename + Delete) -->
    {#if showFolderManageSheet}
        <BackLayer onback={() => { showFolderManageSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showFolderManageSheet = false }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>로어북 폴더 관리 ({loreFolders.length}개)</h3>
                    <div class="flex items-center gap-2">
                        <button type="button" class="og-link-accent" onclick={() => openNewLoreFolderSheet()}>+ 새 폴더</button>
                        <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { showFolderManageSheet = false }}>✕</button>
                    </div>
                </div>
                {#if loreFolders.length === 0}
                    <div class="og-empty">아직 폴더가 없어요. 우측 상단 `+ 새 폴더`를 눌러 만들어 보세요.</div>
                {:else}
                    <div class="flex items-center gap-2 pb-1">
                        <button type="button" class="og-mini-pill" onclick={expandAllLoreFolders}>모두 펼치기</button>
                        <button type="button" class="og-mini-pill" onclick={collapseAllLoreFolders}>모두 접기</button>
                    </div>
                    <div class="og-tool-list">
                        {#each loreFolders as f, fIdx ((f.key || 'f') + ':' + fIdx)}
                            <div class="og-folder-manage-card" style="margin-left: {Math.min(f.depth, 4) * 12}px;">
                                <div class="flex items-center gap-1.5">
                                    <span class="flex-1 text-xs font-semibold truncate">{f.depth > 0 ? '↳ ' : ''}📁 {f.name}</span>
                                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => handleMoveLoreFolderOrder(f.index, -1)} title="위로">↑</button>
                                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => handleMoveLoreFolderOrder(f.index, 1)} title="아래로">↓</button>
                                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => openNewLoreFolderSheet(f.key)} title="하위 폴더 추가">+하위</button>
                                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => openRenameLoreFolderSheet(f.index)}>이름</button>
                                    <button type="button" class="og-hit-btn og-danger text-xs" onclick={() => handleDeleteLoreFolder(f.index)}>삭제</button>
                                </div>
                                {#if loreFolders.length > 1}
                                    <div class="flex items-center gap-2 text-[11px] mt-1">
                                        <span class="og-muted shrink-0">상위 폴더:</span>
                                        <select
                                            class="og-line-select text-xs flex-1"
                                            value={f.parentKey ?? ''}
                                            onchange={(e) => handleSetLoreFolderParent(f.index, e.currentTarget.value || null)}
                                        >
                                            <option value="">(최상위 폴더)</option>
                                            {#each loreFolders as cand (cand.key)}
                                                {#if cand.key !== f.key}
                                                    <option value={cand.key}>{'　'.repeat(Math.min(cand.depth, 3))}📁 {cand.name}</option>
                                                {/if}
                                            {/each}
                                        </select>
                                    </div>
                                {/if}
                            </div>
                        {/each}
                    </div>
                {/if}
            </div>
        </div>
    {/if}

    <!-- 4. Bulk Lore Folder Move Sheet -->
    {#if showBulkLoreFolderMoveSheet}
        <BackLayer onback={() => { showBulkLoreFolderMoveSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showBulkLoreFolderMoveSheet = false }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>선택한 로어 {selectedIndices.size}개 폴더 이동</h3>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { showBulkLoreFolderMoveSheet = false }}>✕</button>
                </div>
                <div class="og-tool-list">
                    <button type="button" class="og-tool-row" onclick={() => handleBulkMoveLoreToFolder(null)}>
                        <span>📂 미분류 (폴더 밖으로 빼기)</span>
                    </button>
                    {#each loreFolders as f (f.key)}
                        <button
                            type="button"
                            class="og-tool-row"
                            style="padding-left: {4 + Math.min(f.depth, 4) * 14}px;"
                            onclick={() => handleBulkMoveLoreToFolder(f.key)}
                        >
                            <span>{f.depth > 0 ? '↳ ' : ''}📁 {f.name}</span>
                        </button>
                    {/each}
                    <button type="button" class="og-tool-row og-tool-hl" onclick={() => { showBulkLoreFolderMoveSheet = false; openNewLoreFolderSheet() }}>
                        <span>+ 새 폴더 만들기</span>
                    </button>
                </div>
            </div>
        </div>
    {/if}

    <!-- 5. Cross-Lorebook Copy / Move Sheet (Bot <-> Chat <-> Module <-> Global) -->
    {#if showLoreTransferSheet}
        <BackLayer onback={() => { showLoreTransferSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showLoreTransferSheet = false }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>선택한 로어 {selectedIndices.size}개 다른 로어북으로 전송</h3>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { showLoreTransferSheet = false }}>✕</button>
                </div>
                <div class="flex items-center gap-2">
                    <button
                        type="button"
                        class="og-tab-pill flex-1"
                        class:active={loreTransferMoveMode === 'copy'}
                        onclick={() => { loreTransferMoveMode = 'copy' }}
                    >복사 (원본 유지)</button>
                    <button
                        type="button"
                        class="og-tab-pill flex-1"
                        class:active={loreTransferMoveMode === 'move'}
                        onclick={() => { loreTransferMoveMode = 'move' }}
                    >이동 (원본에서 제거)</button>
                </div>
                <div class="og-tool-list">
                    {#each loreTransferDestinations as dest (dest.id)}
                        <button type="button" class="og-tool-row" onclick={() => void executeLoreTransfer(dest)}>
                            <span class="truncate">{dest.label}</span>
                            <small class="shrink-0">{dest.sub}</small>
                        </button>
                    {/each}
                </div>
            </div>
        </div>
    {/if}

    <!-- 6. Lore Favorite Templates (Snippet Vault) Sheet -->
    {#if showTemplateVaultSheet}
        <BackLayer onback={() => { showTemplateVaultSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showTemplateVaultSheet = false }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>⭐ 로어 즐겨찾기 템플릿 보관함</h3>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { showTemplateVaultSheet = false }}>✕</button>
                </div>
                <p class="text-xs og-muted m-0">자주 쓰는 로어나 조각을 보관해 두고 다른 봇·채팅·모듈·전역 로어북에 원클릭으로 삽입하세요.</p>
                {#if selectedIndices.size > 0}
                    <button type="button" class="og-primary-full" onclick={openSaveSelectedAsTemplate}>
                        + 현재 선택한 로어 {selectedIndices.size}개를 새 템플릿으로 저장
                    </button>
                {/if}
                {#if loreTemplates.length === 0}
                    <div class="og-empty">보관된 템플릿이 없어요.<br />로어를 선택하거나 펼쳐서 `⭐ 템플릿` 버튼으로 등록해 보세요.</div>
                {:else}
                    <div class="og-tool-list">
                        {#each loreTemplates as tpl (tpl.id)}
                            <div class="og-folder-row justify-between">
                                <div class="min-w-0 flex-1">
                                    <div class="text-xs font-bold truncate">⭐ {tpl.name} <span class="og-muted font-normal">({tpl.entries.length}개)</span></div>
                                    <div class="text-[11px] og-muted truncate">{tpl.entries.map((e) => e.comment || e.key || '로어').join(', ')}</div>
                                </div>
                                <button type="button" class="og-primary-btn text-xs shrink-0" onclick={() => insertLoreTemplate(tpl)}>여기에 삽입</button>
                                <button type="button" class="og-hit-btn og-danger text-xs shrink-0" onclick={() => void deleteLoreTemplate(tpl.id)}>삭제</button>
                            </div>
                        {/each}
                    </div>
                {/if}
            </div>
        </div>
    {/if}

    <!-- 7. Bulk Regex Stage Change Sheet -->
    {#if showBulkRegexStageSheet}
        <BackLayer onback={() => { showBulkRegexStageSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showBulkRegexStageSheet = false }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>선택한 정규식 {selectedIndices.size}개 실행 단계 일괄 변경</h3>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { showBulkRegexStageSheet = false }}>✕</button>
                </div>
                <div class="og-tool-list">
                    {#each Object.entries(REGEX_TYPE_LABELS) as [stageKey, label] (stageKey)}
                        <button type="button" class="og-tool-row" onclick={() => handleBulkRegexStageChange(stageKey)}>
                            <span class="flex items-center gap-2">
                                <span class="og-stage-dot" style="background: {regexStageColor(stageKey)};"></span>
                                <span>{label} ({stageKey})</span>
                            </span>
                        </button>
                    {/each}
                </div>
            </div>
        </div>
    {/if}

    <!-- 8. Selective Cross-Target Import Sheet (Checkboxes + Select All/Clear + Search!) -->
    {#if showImportFromSheet}
        <BackLayer onback={() => {
            if (pickedImportSource) pickedImportSource = null
            else showImportFromSheet = false
        }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { pickedImportSource = null; showImportFromSheet = false }}>
            <div class="og-sheet og-sheet-tall" onclick={(e) => e.stopPropagation()}>
                {#if !pickedImportSource}
                    <div class="og-sheet-head">
                        <h3>어디에서 {isRegexMode ? '정규식을' : '로어북을'} 골라 가져올까요?</h3>
                        <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { showImportFromSheet = false }}>✕</button>
                    </div>
                    <div class="og-tool-list">
                        {#each availableImportSources as src (src.key)}
                            <button
                                type="button"
                                class="og-tool-row"
                                disabled={src.count === 0}
                                onclick={() => void selectImportSourceForPicking(src)}
                            >
                                <span class="truncate"><small class="mr-1.5 og-muted">[{src.group}]</small>{src.label}</span>
                                <small class="shrink-0">{src.count}개 ›</small>
                            </button>
                        {/each}
                    </div>
                {:else}
                    <div class="og-sheet-head">
                        <div class="flex items-center gap-2 min-w-0">
                            <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { pickedImportSource = null }}>← 대상</button>
                            <h3 class="truncate">{pickedImportSource.label}</h3>
                        </div>
                        <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { pickedImportSource = null; showImportFromSheet = false }}>✕</button>
                    </div>

                    <div class="flex items-center gap-1.5 flex-wrap">
                        <input
                            type="search"
                            class="og-line-input flex-1 min-w-[120px]"
                            placeholder="가져올 항목 검색..."
                            bind:value={importSourceQuery}
                        />
                        <button type="button" class="og-mini-pill" onclick={selectAllImportSourceFiltered}>전체 선택</button>
                        <button type="button" class="og-mini-pill" onclick={clearImportSourceSelection}>선택 해제</button>
                    </div>

                    {#if importSourceLoading}
                        <div class="og-empty">항목을 불러오는 중이에요...</div>
                    {:else if filteredImportSourceEntries.length === 0}
                        <div class="og-empty">표시할 항목이 없어요</div>
                    {:else}
                        <div class="og-picker-scroll">
                            {#each filteredImportSourceEntries as row (row.idx)}
                                {@const checked = importSourcePicked.has(row.idx)}
                                <button
                                    type="button"
                                    class="og-picker-item"
                                    class:checked={checked}
                                    onclick={() => toggleImportSourceItem(row.idx)}
                                >
                                    <span class="og-check" class:checked={checked}>{checked ? '✓' : ''}</span>
                                    <div class="flex-1 min-w-0 text-left">
                                        <div class="text-xs font-semibold truncate">{row.title}</div>
                                        {#if row.sub}
                                            <div class="text-[11px] og-muted truncate">{row.sub}</div>
                                        {/if}
                                    </div>
                                    <span class="text-[10.5px] og-muted shrink-0">{row.badge}</span>
                                </button>
                            {/each}
                        </div>
                    {/if}

                    <button
                        type="button"
                        class="og-primary-full"
                        disabled={importSourcePicked.size === 0}
                        onclick={confirmSelectiveImport}
                    >
                        체크한 {importSourcePicked.size}개 가져오기
                    </button>
                {/if}
            </div>
        </div>
    {/if}

    <!-- 9. Bulk Search & Replace Sheet (Lorebook & Regex) -->
    {#if showSearchReplaceSheet}
        <BackLayer onback={() => { showSearchReplaceSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showSearchReplaceSheet = false }}>
            <div class="og-sheet og-sheet-tall" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>{isRegexMode ? '정규식' : '로어북'} 일괄 찾기 · 바꾸기</h3>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { showSearchReplaceSheet = false }}>✕</button>
                </div>

                <div class="og-field-grid-2">
                    <label class="og-field">
                        <span>찾을 내용</span>
                        <input class="og-line-input" type="text" placeholder="찾을 문자열 또는 패턴" bind:value={srFind} />
                    </label>
                    <label class="og-field">
                        <span>바꿀 내용 (비우면 삭제)</span>
                        <input class="og-line-input" type="text" placeholder="치환할 문자열" bind:value={srReplace} />
                    </label>
                </div>

                <div class="og-check-grid">
                    <label class="og-check-label">
                        <input type="checkbox" bind:checked={srCaseSensitive} />
                        <span>대소문자 구분</span>
                    </label>
                    <label class="og-check-label">
                        <input type="checkbox" bind:checked={srUseRegex} />
                        <span>정규식 사용</span>
                    </label>
                    <label class="og-check-label">
                        <input type="checkbox" bind:checked={srOnlySelected} disabled={selectedIndices.size === 0} />
                        <span>선택한 항목만 ({selectedIndices.size}개)</span>
                    </label>
                </div>

                <div class="og-check-grid">
                    <span class="text-xs og-muted">대상 필드:</span>
                    {#if isRegexMode}
                        {#each Object.entries(REGEX_FIELD_LABELS) as [fk, fl] (fk)}
                            <label class="og-check-label">
                                <input type="checkbox" bind:checked={srRegexFields[fk as RegexReplaceField]} />
                                <span>{fl}</span>
                            </label>
                        {/each}
                    {:else}
                        {#each Object.entries(LORE_FIELD_LABELS) as [fk, fl] (fk)}
                            <label class="og-check-label">
                                <input type="checkbox" bind:checked={srLoreFields[fk as LoreReplaceField]} />
                                <span>{fl}</span>
                            </label>
                        {/each}
                    {/if}
                </div>

                {#if srPreview.error}
                    <div class="og-warn-box og-err-box">⚠ {srPreview.error}</div>
                {:else if !srFind}
                    <div class="text-xs og-muted py-4 text-center">찾을 내용을 입력하면 변경 전 → 변경 후 미리보기가 즉시 표시됩니다.</div>
                {:else if srPreview.matches.length === 0}
                    <div class="text-xs og-muted py-4 text-center">일치하거나 바뀌는 항목이 없어요.</div>
                {:else}
                    <div class="text-xs og-muted">
                        총 <b class="text-white">{srPreview.matches.length}개 칸</b> 발견 · 적용할 항목만 체크해 주세요.
                    </div>
                    <div class="og-picker-scroll">
                        {#each srPreview.matches as m (m.id)}
                            {@const checked = !srUncheckedMatchIds.has(m.id)}
                            {@const fieldLabel = isRegexMode ? REGEX_FIELD_LABELS[m.field as RegexReplaceField] : LORE_FIELD_LABELS[m.field as LoreReplaceField]}
                            <div class="og-sr-card">
                                <button type="button" class="flex items-center gap-2 w-full text-left" onclick={() => toggleSrMatchChecked(m.id)}>
                                    <span class="og-check" class:checked={checked}>{checked ? '✓' : ''}</span>
                                    <span class="text-xs font-bold truncate flex-1">{m.itemTitle}</span>
                                    <span class="text-[11px] text-[#9bb8ff] shrink-0">{fieldLabel} · {m.count}곳</span>
                                </button>
                                <div class="og-sr-diff before">전: {m.before.slice(0, 180)}{m.before.length > 180 ? '…' : ''}</div>
                                <div class="og-sr-diff after">후: {m.after.slice(0, 180)}{m.after.length > 180 ? '…' : ''}</div>
                            </div>
                        {/each}
                    </div>
                    <button type="button" class="og-primary-full" onclick={() => void applyBulkSearchReplace()}>
                        체크한 {srPreview.matches.filter((m) => !srUncheckedMatchIds.has(m.id)).length}개 칸 치환 적용
                    </button>
                {/if}
            </div>
        </div>
    {/if}

    <!-- 10. Single Regex Instant Lab Modal -->
    {#if singleRegexLabTarget}
        <BackLayer onback={() => { singleRegexLabTarget = null }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { singleRegexLabTarget = null }}>
            <div class="og-sheet og-sheet-tall" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>🧪 개별 정규식 즉시 시험 · {singleRegexLabTarget.script.comment || `#${singleRegexLabTarget.index + 1}`}</h3>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { singleRegexLabTarget = null }}>✕</button>
                </div>
                <div class="og-code-stack">
                    <div class="og-code-in"><span>IN</span>{singleRegexLabTarget.script.in || '(비어 있음)'}</div>
                    <div class="og-code-out"><span>OUT</span>{singleRegexLabTarget.script.out || '(삭제)'}</div>
                </div>
                {#if tracerActiveChatMessages.length > 0}
                    <div class="flex items-center gap-2 flex-wrap text-xs">
                        <span class="og-muted">최근 채팅 불러오기:</span>
                        {#each tracerActiveChatMessages.slice(-4) as m, offset (offset)}
                            {@const realIdx = tracerActiveChatMessages.length - Math.min(4, tracerActiveChatMessages.length) + offset}
                            <button type="button" class="og-mini-pill" onclick={() => { singleRegexLabSample = m.data ?? '' }}>
                                #{realIdx + 1}({m.role === 'user' ? '나' : '봇'})
                            </button>
                        {/each}
                    </div>
                {/if}
                <textarea
                    class="og-area-input"
                    rows="3"
                    placeholder="시험할 문장을 입력하면 즉시 매칭 및 치환 결과가 표시됩니다..."
                    bind:value={singleRegexLabSample}
                ></textarea>
                {#if singleRegexLabResult}
                    {#if singleRegexLabResult.error}
                        <div class="og-warn-box og-err-box">⚠ {singleRegexLabResult.error}</div>
                    {:else}
                        <div class="text-xs og-muted">
                            실행 플래그: <code class="text-[#9bb8ff]">{singleRegexLabResult.effectiveFlags}</code> · 매칭: <b class="text-white">{singleRegexLabResult.matchCount}곳</b>
                        </div>
                        <div class="og-trace-final">
                            <div class="text-xs font-bold og-muted mb-1">변환 결과</div>
                            <pre class="og-pre">{singleRegexLabResult.output}</pre>
                        </div>
                    {/if}
                {/if}
            </div>
        </div>
    {/if}

    <!-- 11. Regex Tracer Sheet (2 Tabs: [순방향 단계 추적] & [사라지는 단어 역추적]) -->
    {#if showTraceSheet}
        <BackLayer onback={() => { showTraceSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showTraceSheet = false }}>
            <div class="og-sheet og-sheet-tall" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>정규식 정밀 추적기</h3>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { showTraceSheet = false }}>✕</button>
                </div>

                <div class="flex items-center gap-2">
                    <button
                        type="button"
                        class="og-tab-pill flex-1"
                        class:active={traceTab === 'forward'}
                        onclick={() => { traceTab = 'forward' }}
                    >▶ 순방향 단계 추적</button>
                    <button
                        type="button"
                        class="og-tab-pill flex-1"
                        class:active={traceTab === 'forensic'}
                        onclick={() => { traceTab = 'forensic' }}
                    >🔎 사라지는 단어 역추적</button>
                </div>

                {#if traceTab === 'forward'}
                    <div class="og-field-grid-2">
                        <select class="og-line-select" bind:value={traceType} onchange={() => void runRealTrace()}>
                            <option value="editdisplay">화면 표시 (editdisplay)</option>
                            <option value="editoutput">출력문 (editoutput)</option>
                            <option value="editinput">입력문 (editinput)</option>
                            <option value="editprocess">요청문 (editprocess)</option>
                        </select>
                        <select class="og-line-select" bind:value={traceScope} onchange={() => void runRealTrace()}>
                            <option value="current">현재 목록만</option>
                            <option value="full">실제 전체(프리셋+봇+모듈)</option>
                        </select>
                    </div>
                    {#if tracerActiveChatMessages.length > 0}
                        <div class="flex items-center gap-1.5 flex-wrap text-xs">
                            <span class="og-muted shrink-0">현재 채팅 최근 메시지:</span>
                            {#each tracerActiveChatMessages.slice(-4) as m, offset (offset)}
                                {@const realIdx = tracerActiveChatMessages.length - Math.min(4, tracerActiveChatMessages.length) + offset}
                                <button type="button" class="og-mini-pill" onclick={() => loadRecentMessageIntoTracer(realIdx)}>
                                    #{realIdx + 1}({m.role === 'user' ? '나' : '봇'})
                                </button>
                            {/each}
                        </div>
                    {/if}
                    <textarea class="og-area-input" rows="3" placeholder="테스트할 문장을 넣거나 위에서 최근 채팅을 고르세요" bind:value={traceInput}></textarea>
                    <button type="button" class="og-primary-full" onclick={() => void runRealTrace()} disabled={traceRunning}>
                        {traceRunning ? '실행 중...' : '실제 처리기로 추적 실행'}
                    </button>
                    <div class="og-trace-final">
                        <div class="text-xs font-bold og-muted mb-1">최종 결과 ({traceSteps.filter((s) => s.matched).length}개 변경됨 / 총 {traceSteps.length}개 검사)</div>
                        <pre class="og-pre">{traceFinal}</pre>
                    </div>
                    <div class="og-trace-steps">
                        {#each traceSteps as step (step.index)}
                            <div class="og-step" class:matched={step.matched} class:err={Boolean(step.error)}>
                                <div class="og-step-head">
                                    <span>#{step.index + 1} {step.comment}</span>
                                    <span class="text-xs">{step.error ? '오류' : (step.matched ? '변경됨' : '통과')}</span>
                                </div>
                                {#if step.error}
                                    <div class="text-xs text-red-400">{step.error}</div>
                                {:else if step.matched}
                                    <pre class="og-pre">{step.after}</pre>
                                {/if}
                            </div>
                        {/each}
                    </div>
                {:else}
                    <p class="text-xs og-muted m-0">
                        채팅에서 자꾸 증발하거나 이상하게 바뀌는 단어를 넣으면 프리셋·전역·현재 봇·모듈 정규식 중 그 단어를 지우거나 바꾸는 범인을 위험도순으로 찾아줍니다.
                    </p>
                    <input
                        class="og-sheet-input"
                        type="search"
                        placeholder="사라지거나 변형된 단어 입력 (예: 마치, 카즈키)"
                        bind:value={forensicWord}
                    />
                    <div class="og-check-grid">
                        <label class="og-check-label">
                            <input type="checkbox" bind:checked={forensicActiveOnly} />
                            <span>현재 켜진 정규식/모듈만</span>
                        </label>
                        <label class="og-check-label">
                            <input type="checkbox" bind:checked={forensicIncludeSimilar} />
                            <span>유사 단어 포함</span>
                        </label>
                    </div>

                    {#if !forensicWord.trim()}
                        <div class="og-empty">추적할 단어를 입력해 주세요</div>
                    {:else if forensicSuspects.length === 0}
                        <div class="og-empty">해당 단어를 건드리는 의심 정규식을 찾지 못했어요.<br />`현재 켜진 정규식/모듈만`을 끄고 다시 확인해 보세요.</div>
                    {:else}
                        <div class="text-xs og-muted">
                            의심 정규식 <b class="text-white">{forensicSuspects.length}개</b> 발견 (삭제/변형 위험 <b class="text-[#fca5a5]">{forensicSuspects.filter((s) => s.behavior?.removedOrChanged).length}개</b>)
                        </div>
                        <div class="og-picker-scroll">
                            {#each forensicSuspects as sus (sus.scope + ':' + sus.targetId + ':' + sus.index)}
                                {@const highRisk = Boolean(sus.behavior?.removedOrChanged)}
                                <div class="og-forensic-card" class:high-risk={highRisk}>
                                    <div class="flex items-center justify-between gap-2">
                                        <span class="text-xs font-bold truncate">
                                            {sus.targetName} · #{sus.index + 1} {sus.script.comment || '이름 없음'}
                                        </span>
                                        <button
                                            type="button"
                                            class="og-primary-btn text-xs shrink-0"
                                            onclick={() => void jumpToForensicSuspect(sus)}
                                        >열기</button>
                                    </div>
                                    <div class="flex items-center gap-1.5 flex-wrap text-[10.5px]">
                                        <span class="og-mini-tag">{getRegexStageBadgeLabel(sus.script, true)}</span>
                                        {#each sus.reasons as r, rIdx (rIdx)}
                                            <span class="og-mini-tag" class:danger={r.kind === 'danger'} class:match={r.kind === 'match'}>{r.text}</span>
                                        {/each}
                                    </div>
                                    {#if sus.behavior && !sus.behavior.error}
                                        <div class="text-[11px] leading-snug" class:text-[#fca5a5]={highRisk} class:text-[#7dd3fc]={!highRisk}>
                                            문맥({sus.behavior.context}): "{sus.behavior.before}" → <b>"{sus.behavior.after || '(삭제됨)'}"</b>
                                        </div>
                                    {/if}
                                    <div class="og-code-stack">
                                        <div class="og-code-in"><span>IN</span>{sus.script.in || '(비어 있음)'}</div>
                                        <div class="og-code-out"><span>OUT</span>{sus.script.out || '(삭제)'}</div>
                                    </div>
                                </div>
                            {/each}
                        </div>
                    {/if}
                {/if}
            </div>
        </div>
    {/if}

    <!-- 12. Module Conflict Inspector Sheet -->
    {#if showConflictSheet}
        <BackLayer onback={() => { showConflictSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showConflictSheet = false }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>켜진 모듈 간 충돌 점검</h3>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { showConflictSheet = false }}>✕</button>
                </div>
                {#if moduleConflicts.length === 0}
                    <div class="og-empty">켜진 모듈들 사이에 겹치는 로어 키나 중복 정규식이 없어요!</div>
                {:else}
                    <div class="og-tool-list">
                        {#each moduleConflicts.slice(0, 50) as c, cIdx (c.kind + ':' + c.signature + ':' + cIdx)}
                            <div class="og-conflict-row">
                                <div class="font-bold text-xs">
                                    {c.kind === 'loreKeyOverlap' ? '로어 키워드 겹침' : '동일 정규식 패턴'}: {c.signature}
                                </div>
                                <div class="text-xs og-muted">
                                    {c.sources.map((s) => `${s.moduleName}(${s.entryName})`).join(' · ')}
                                </div>
                            </div>
                        {/each}
                    </div>
                {/if}
            </div>
        </div>
    {/if}

    <!-- 13. Chat Manager Bulk Persona Bind Sheet -->
    {#if showChatBulkPersonaSheet}
        <BackLayer onback={() => { showChatBulkPersonaSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showChatBulkPersonaSheet = false }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>선택한 채팅방 {chatPicked.size}개 일괄 페르소나 고정</h3>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { showChatBulkPersonaSheet = false }}>✕</button>
                </div>
                <div class="og-tool-list">
                    <button type="button" class="og-tool-row" onclick={() => handleBulkBindPersonaToChats('')}>
                        <span>고정 해제 (봇 기본 / 전역 페르소나 따르기)</span>
                    </button>
                    {#each DBState.db.personas ?? [] as p, pIdx ((p.id || p.name || 'p') + ':' + pIdx)}
                        <button type="button" class="og-tool-row" onclick={() => handleBulkBindPersonaToChats(p.id ?? '')}>
                            <span>👤 {p.name}</span>
                            {#if p.note}<small class="truncate max-w-[140px]">{p.note}</small>{/if}
                        </button>
                    {/each}
                </div>
            </div>
        </div>
    {/if}

    <!-- 14. Chat Manager Bulk Folder Move Sheet -->
    {#if showChatFolderMoveSheet && targetChar}
        <BackLayer onback={() => { showChatFolderMoveSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showChatFolderMoveSheet = false }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>선택한 채팅방 {chatPicked.size}개 폴더 이동</h3>
                    <button type="button" class="og-hit-btn og-ghost-btn" onclick={() => { showChatFolderMoveSheet = false }}>✕</button>
                </div>
                <div class="og-tool-list">
                    <button type="button" class="og-tool-row" onclick={() => handleBulkMoveChatsToFolder(undefined)}>
                        <span>📂 폴더 밖으로 빼기</span>
                    </button>
                    {#each targetChar.chatFolders ?? [] as cf (cf.id)}
                        <button type="button" class="og-tool-row" onclick={() => handleBulkMoveChatsToFolder(cf.id)}>
                            <span>📁 {cf.name || '이름 없는 폴더'}</span>
                        </button>
                    {/each}
                </div>
            </div>
        </div>
    {/if}
</div>

    {#if reorderDrag?.active}
        <div class="og-drag-ghost" style="top: {Math.max(16, reorderDrag.currentY - 18)}px;">
            <span class="og-drag-ghost-grip">⠿</span>
            <span class="truncate">{reorderDrag.label}</span>
        </div>
    {/if}

    <style>
    .og-root {
        display: flex;
        flex-direction: column;
        color: var(--risu-theme-textcolor, #e8ebf2);
        width: 100%;
        position: relative;
        background: transparent;
    }
    .og-fullscreen {
        position: fixed;
        inset: 0;
        z-index: 65;
        background: var(--risu-theme-bgcolor, #14161c);
        padding-bottom: env(safe-area-inset-bottom, 0px);
        overflow: hidden;
    }
    .og-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px 10px;
        padding: 8px 12px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        background: rgba(0, 0, 0, 0.18);
        flex-shrink: 0;
    }
    .og-header-left { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; min-width: 0; flex: 1; }
    .og-header-right { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
    .og-title { font-weight: 800; font-size: 14px; flex-shrink: 0; }
    .og-scope-switch { display: inline-flex; gap: 4px; font-size: 12px; flex-shrink: 0; }
    .og-scope-switch button {
        min-height: 36px;
        padding: 4px 7px;
        color: var(--risu-theme-textcolor2, #858ea1);
        border-bottom: 2px solid transparent;
    }
    .og-scope-switch button.active { color: #9bb8ff; font-weight: 700; border-bottom-color: #9bb8ff; }
    .og-target-select {
        flex: 1;
        min-width: 110px;
        max-width: 220px;
        min-height: 36px;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 6px;
        color: var(--risu-theme-textcolor, #eef1f7);
        font-size: 12px;
        padding: 4px 8px;
        outline: none;
    }
    .og-target-select option { background: #161922; color: #eef1f7; }

    .og-underline-nav {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 14px;
        padding: 0 12px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        background: rgba(0, 0, 0, 0.1);
        font-size: 12.5px;
        flex-shrink: 0;
    }
    .og-underline-nav button {
        min-height: 40px;
        padding: 8px 4px;
        color: var(--risu-theme-textcolor2, #7c8496);
        border-bottom: 2px solid transparent;
        font-weight: 600;
    }
    .og-underline-nav button.active {
        color: #ffffff;
        font-weight: 700;
        border-bottom-color: #9bb8ff;
    }

    /* Multi-row Wrap-Safe Top Bar (Works at 216px narrow sidebar AND fullscreen, 36px+ touch targets) */
    .og-topbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 4px 6px;
        padding: 6px 6px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        flex-shrink: 0;
    }
    .og-fullscreen .og-topbar { padding: 6px 12px; }
    .og-scope-trigger {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        min-height: 36px;
        padding: 4px 6px;
        font-size: 12.5px;
        font-weight: 700;
        color: var(--risu-theme-textcolor, #eef1f7);
        min-width: 0;
        max-width: 100%;
    }
    .og-caret { font-size: 10px; color: var(--risu-theme-textcolor2, #8d96a8); }
    .og-top-actions {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 2px;
        margin-left: auto;
    }
    .og-hit-btn {
        min-height: 36px;
        min-width: 34px;
        padding: 4px 7px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        touch-action: manipulation;
    }
    .og-ghost-btn { font-size: 12px; color: var(--risu-theme-textcolor2, #aeb6c7); }
    .og-ghost-btn:hover, .og-ghost-btn.active { color: #ffffff; font-weight: 700; }
    .og-accent-btn {
        font-size: 12px;
        font-weight: 700;
        color: #b8ceff;
        background: rgba(155, 184, 255, 0.12);
        border-radius: 6px;
    }
    .og-link-accent { font-size: 12px; font-weight: 700; color: #9bb8ff; }
    .og-danger { color: #f87171; }
    .og-muted { color: var(--risu-theme-textcolor2, #8d96a8); }

    .og-select-subbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px;
        padding: 6px 8px;
        background: rgba(155, 184, 255, 0.08);
        border-bottom: 1px solid rgba(155, 184, 255, 0.28);
        flex-shrink: 0;
    }
    .og-mini-pill {
        min-height: 32px;
        padding: 4px 9px;
        font-size: 11.5px;
        font-weight: 600;
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: #e2e8f0;
        touch-action: manipulation;
    }
    .og-mini-pill:disabled { opacity: 0.35; }
    .og-mini-pill.og-danger { color: #fca5a5; border-color: rgba(248, 113, 113, 0.35); }

    .og-chat-picker-bar {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 5px 10px;
        background: rgba(255, 255, 255, 0.025);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        flex-shrink: 0;
    }

    .og-return-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 10px;
        background: rgba(122, 162, 247, 0.16);
        border-bottom: 1px solid rgba(155, 184, 255, 0.35);
        flex-shrink: 0;
    }
    .og-return-btn {
        font-size: 12px;
        font-weight: 700;
        color: #c7d9ff;
        text-align: left;
        min-height: 32px;
    }

    .og-search-row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
        padding: 6px 10px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        background: rgba(255, 255, 255, 0.025);
        flex-shrink: 0;
    }
    .og-search-row input {
        flex: 1;
        min-width: 110px;
        min-height: 36px;
        background: transparent;
        border: 0;
        outline: none;
        color: #eef1f7;
        font-size: 13px;
    }
    .og-scope-badge {
        min-height: 34px;
        font-size: 11.5px;
        padding: 4px 9px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.18);
        color: #cbd5e1;
        flex-shrink: 0;
    }
    .og-scope-badge.active {
        color: #9bb8ff;
        border-color: #9bb8ff;
        background: rgba(155, 184, 255, 0.14);
        font-weight: 700;
    }

    .og-dropdown {
        background: rgba(18, 21, 29, 0.98);
        border-bottom: 1px solid rgba(255, 255, 255, 0.15);
        font-size: 12.5px;
        max-height: 62dvh;
        overflow-y: auto;
        flex-shrink: 0;
    }
    .og-dd-scope-row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px 12px;
        padding: 8px 12px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .og-dd-scope-row button { min-height: 34px; color: #8d96a8; font-weight: 600; }
    .og-dd-scope-row button.active { color: #9bb8ff; font-weight: 700; }
    .og-dd-sec { padding: 4px 0; border-bottom: 1px solid rgba(255, 255, 255, 0.07); }
    .og-dd-row {
        width: 100%;
        min-height: 38px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 7px 14px;
        text-align: left;
        color: #d5dbe7;
    }
    .og-dd-row.active { color: #9bb8ff; font-weight: 700; background: rgba(155, 184, 255, 0.08); }
    .og-dd-foot { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; }
    .og-stage-dot { width: 8px; height: 8px; border-radius: 999px; flex-shrink: 0; }

    .og-toast {
        padding: 7px 12px;
        font-size: 12px;
        background: rgba(122, 162, 247, 0.16);
        border-bottom: 1px solid rgba(122, 162, 247, 0.28);
        flex-shrink: 0;
    }

    .og-list { flex: 1; overflow-y: auto; display: block; min-height: 150px; }
    .og-list.has-dock { padding-bottom: 124px; }
    .og-empty { padding: 30px 12px; text-align: center; font-size: 12.5px; color: var(--risu-theme-textcolor2, #8d96a8); line-height: 1.5; }
    .og-load-more { padding: 12px; text-align: center; }

    /* Collapsible Nested Folder Block */
    .og-folder-block { border-bottom: 1px solid rgba(255, 255, 255, 0.075); }
    .og-folder-header {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 4px;
        min-height: 40px;
        padding: 5px 6px 5px 10px;
        background: rgba(252, 211, 77, 0.055);
        border-left: 3px solid rgba(252, 211, 77, 0.65);
    }
    .og-folder-trigger {
        flex: 1;
        min-width: 90px;
        min-height: 36px;
        display: flex;
        align-items: center;
        gap: 6px;
        text-align: left;
    }
    .og-folder-title { font-size: 12.5px; font-weight: 700; color: #fef3c7; }
    .og-folder-count {
        font-size: 10.5px;
        font-weight: 700;
        color: #fcd34d;
        padding: 1px 6px;
        border-radius: 999px;
        background: rgba(252, 211, 77, 0.14);
        flex-shrink: 0;
    }
    .og-folder-children {
        margin-left: 6px;
        border-left: 1.5px solid rgba(252, 211, 77, 0.25);
        background: rgba(255, 255, 255, 0.012);
    }

    /* Swipe-to-Reveal Wrapper */
    .og-swipe-wrap {
        position: relative;
        overflow: hidden;
        flex-shrink: 0;
        border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    }
    .og-swipe-wrap.selected { background: rgba(122, 162, 247, 0.11); }
    .og-swipe-wrap.og-flash { box-shadow: inset 0 0 0 2px #9bb8ff; background: rgba(155, 184, 255, 0.14); }
    .og-swipe-tray {
        position: absolute;
        top: 0;
        right: 0;
        bottom: 0;
        width: 164px;
        display: flex;
        align-items: stretch;
        background: #1a1e29;
        border-left: 1px solid rgba(255, 255, 255, 0.1);
    }
    .og-tray-btn {
        flex: 1;
        font-size: 12px;
        font-weight: 600;
        color: #cbd5e1;
        display: flex;
        align-items: center;
        justify-content: center;
    }
    .og-tray-danger { background: rgba(244, 63, 94, 0.22); color: #fda4af; font-weight: 700; }

    .og-swipe-fg {
        position: relative;
        z-index: 1;
        background: var(--risu-theme-bgcolor, #14161c);
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 8px 6px 8px 10px;
        transition: transform 0.16s ease-out;
        touch-action: pan-y;
    }
    .og-swipe-fg.og-no-transition { transition: none !important; }
    .og-swipe-wrap.selected .og-swipe-fg { background: rgba(30, 38, 56, 0.95); }
    .og-disabled-row { opacity: 0.62; }

    .og-row-hit {
        flex: 1;
        min-width: 0;
        min-height: 38px;
        text-align: left;
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 4px;
    }
    .og-row-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; }
    .og-order-mono { font-family: monospace; font-size: 10.5px; color: #7e879b; flex-shrink: 0; }
    .og-row-title {
        font-size: 13px;
        font-weight: 700;
        color: var(--risu-theme-textcolor, #eef1f7);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
    }

    /* Sibling Action Controls (36~40px touch targets, zero nested button misfires!) */
    .og-inline-toggle {
        min-height: 34px;
        padding: 4px 8px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 700;
        flex-shrink: 0;
        touch-action: manipulation;
    }
    .og-status-btn {
        color: #94a3b8;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.1);
    }
    .og-status-btn.always {
        color: #6ee7b7;
        background: rgba(16, 185, 129, 0.14);
        border-color: rgba(52, 211, 153, 0.38);
    }
    .og-expand-btn {
        min-width: 36px;
        min-height: 36px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 13px;
        color: #9bb8ff;
        background: rgba(155, 184, 255, 0.09);
        border-radius: 6px;
        flex-shrink: 0;
    }

    /* Lore Badges, Keyword Chips & 1-Line Body Preview */
    .og-badge-deco {
        font-size: 10px;
        font-weight: 700;
        padding: 1px 5px;
        border-radius: 4px;
        background: rgba(196, 181, 253, 0.15);
        border: 1px solid rgba(196, 181, 253, 0.35);
        color: #c4b5fd;
        flex-shrink: 0;
    }
    .og-cbs-chip {
        font-size: 9.5px;
        font-weight: 700;
        padding: 1px 5px;
        border-radius: 4px;
        white-space: nowrap;
        flex-shrink: 0;
    }
    .og-cbs-on { background: rgba(52, 211, 153, 0.16); border: 1px solid rgba(52, 211, 153, 0.4); color: #6ee7b7; }
    .og-cbs-off { background: rgba(148, 163, 184, 0.12); border: 1px solid rgba(148, 163, 184, 0.25); color: #94a3b8; }

    .og-kw-row { display: flex; flex-wrap: wrap; gap: 3px; }
    .og-kw-chip {
        font-size: 10.5px;
        padding: 1px 6px;
        border-radius: 999px;
        background: rgba(14, 165, 233, 0.12);
        color: #7dd3fc;
        max-width: 120px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .og-body-preview {
        font-size: 11.5px;
        color: var(--risu-theme-textcolor2, #8d96a8);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    /* Regex Distinct Code Pipeline */
    .og-code-stack { display: flex; flex-direction: column; gap: 2px; font-family: monospace; font-size: 11px; }
    .og-code-in, .og-code-out {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        background: rgba(0, 0, 0, 0.28);
        padding: 2px 6px;
        border-radius: 3px;
    }
    .og-code-in { color: #fca5a5; }
    .og-code-out { color: #86efac; }
    .og-code-in span, .og-code-out span { color: #7c8496; margin-right: 6px; font-weight: 700; }

    .og-check {
        width: 24px;
        height: 24px;
        border-radius: 5px;
        border: 1.5px solid rgba(255, 255, 255, 0.35);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 12px;
        font-weight: 800;
        flex-shrink: 0;
        touch-action: manipulation;
    }
    .og-check.checked { background: #9bb8ff; border-color: #9bb8ff; color: #10131a; }

    /* Inline Editorial Drawer */
    .og-drawer {
        padding: 10px 10px 14px;
        background: rgba(255, 255, 255, 0.025);
        border-bottom: 1px solid rgba(255, 255, 255, 0.12);
        display: flex;
        flex-direction: column;
        gap: 10px;
    }
    .og-drawer-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px;
        padding-bottom: 6px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        font-size: 12px;
    }
    .og-field { display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; color: #94a0b8; min-width: 0; }
    .og-field-grid-2 {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
    }
    .og-check-grid { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; }
    .og-check-label { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; font-size: 12px; color: #d5dbe7; cursor: pointer; }
    .og-line-input, .og-line-select {
        width: 100%;
        min-height: 36px;
        background: transparent;
        border: 0;
        border-bottom: 1px solid rgba(255, 255, 255, 0.2);
        padding: 5px 3px;
        font-size: 13px;
        color: #eef1f7;
        outline: none;
    }
    .og-line-input:focus, .og-line-select:focus { border-bottom-color: #9bb8ff; }
    .og-line-select option { background: #161922; color: #eef1f7; }
    .og-area-input {
        width: 100%;
        background: rgba(0, 0, 0, 0.28);
        border: 0;
        border-left: 2px solid rgba(155, 184, 255, 0.45);
        padding: 8px 10px;
        font-size: 12.5px;
        color: #eef1f7;
        outline: none;
        resize: vertical;
        line-height: 1.5;
    }

    .og-big-edit-btn {
        min-height: 28px;
        padding: 2px 8px;
        border-radius: 5px;
        font-size: 11px;
        font-weight: 700;
        color: #b8ceff;
        background: rgba(155, 184, 255, 0.13);
        border: 1px solid rgba(155, 184, 255, 0.32);
    }

    .og-chip-bar { display: flex; flex-wrap: wrap; gap: 5px; }
    .og-flag-chip {
        min-height: 30px;
        padding: 3px 8px;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 600;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: #cbd5e1;
        touch-action: manipulation;
    }
    .og-flag-chip.active {
        background: rgba(14, 165, 233, 0.2);
        border-color: #38bdf8;
        color: #bae6fd;
    }

    .og-deco-details {
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 6px;
        padding: 6px 8px;
        background: rgba(0, 0, 0, 0.16);
    }
    .og-deco-details summary {
        font-size: 11.5px;
        font-weight: 600;
        color: #c4b5fd;
        cursor: pointer;
    }

    .og-warn-box {
        padding: 6px 9px;
        border-radius: 6px;
        font-size: 11.5px;
        background: rgba(245, 158, 11, 0.12);
        border: 1px solid rgba(245, 158, 11, 0.38);
        color: #fcd34d;
    }
    .og-err-box {
        background: rgba(239, 68, 68, 0.13);
        border-color: rgba(239, 68, 68, 0.45);
        color: #fca5a5;
    }

    /* Chat Manager & Hypa Summary */
    .og-chat-row { padding: 10px 12px; border-bottom: 1px solid rgba(255, 255, 255, 0.07); }
    .og-chat-row.og-chat-picked { background: rgba(155, 184, 255, 0.09); }
    .og-msg-badge {
        font-size: 11px;
        color: #94a3b8;
        padding: 2px 6px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.05);
    }
    .og-chat-tools {
        position: sticky;
        top: 0;
        z-index: 5;
        display: flex;
        flex-wrap: wrap;
        gap: 6px 12px;
        padding: 8px 12px;
        background: rgba(16, 19, 27, 0.96);
        border-bottom: 1px solid rgba(155, 184, 255, 0.22);
    }
    .og-chat-tool {
        min-height: 34px;
        padding: 4px 2px;
        background: none;
        border: 0;
        border-bottom: 1.5px solid transparent;
        color: #c9d6ff;
        font-size: 12px;
        font-weight: 600;
    }
    .og-chat-tool.og-danger { color: #fca5a5; }
    .og-chat-tool:disabled { opacity: 0.35; }

    .og-hypa-toolbar {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 8px 12px;
        background: rgba(16, 19, 27, 0.95);
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        flex-shrink: 0;
    }
    .og-star-btn {
        min-height: 32px;
        padding: 3px 9px;
        border-radius: 999px;
        font-size: 11.5px;
        font-weight: 700;
        color: #94a3b8;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.12);
    }
    .og-star-btn.important {
        color: #fcd34d;
        background: rgba(251, 191, 36, 0.16);
        border-color: rgba(251, 191, 36, 0.45);
    }

    /* Multi-Row Bottom Selection Dock (Zero horizontal scroll, works at 216px!) */
    .og-thumb-dock {
        position: sticky;
        bottom: 0;
        left: 0;
        right: 0;
        z-index: 25;
        background: rgba(16, 19, 27, 0.96);
        backdrop-filter: blur(18px);
        border-top: 1px solid rgba(155, 184, 255, 0.32);
        padding: 7px 8px calc(8px + env(safe-area-inset-bottom, 0px));
        font-size: 11.5px;
    }
    .og-dock-fixed { position: fixed; }
    .og-dock-grid { display: grid; gap: 4px; }
    .og-dock-grid.cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .og-dock-grid.cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .og-dock-grid button {
        min-height: 36px;
        padding: 5px 2px;
        font-size: 11.5px;
        font-weight: 700;
        text-align: center;
        border-radius: 5px;
        background: rgba(255, 255, 255, 0.065);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        touch-action: manipulation;
    }
    .og-dock-grid button:disabled { opacity: 0.35; }

    /* Global Search Clickable Hits */
    .og-hit {
        padding: 10px 12px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.075);
        display: flex;
        flex-direction: column;
        gap: 4px;
        background: transparent;
        cursor: pointer;
    }
    .og-hit:hover, .og-hit:active { background: rgba(155, 184, 255, 0.08); }
    .og-hit-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11px; color: #8d96a8; }
    .og-hit-title { font-size: 13px; font-weight: 700; color: #eef1f7; }
    .og-hit-sub { font-size: 11.5px; color: #8d96a8; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    /* Bottom Sheets (All strictly max-height: 85dvh for Android Virtual Keyboard!) */
    .og-sheet-backdrop {
        position: fixed;
        inset: 0;
        z-index: 80;
        background: rgba(6, 8, 12, 0.65);
        backdrop-filter: blur(5px);
        display: flex;
        align-items: flex-end;
        justify-content: center;
    }
    .og-sheet {
        width: 100%;
        max-width: 580px;
        max-height: 85dvh;
        overflow-y: auto;
        background: rgba(20, 23, 31, 0.98);
        border-top: 1px solid rgba(255, 255, 255, 0.16);
        border-radius: 14px 14px 0 0;
        padding: 14px 14px calc(18px + env(safe-area-inset-bottom, 0px));
        display: flex;
        flex-direction: column;
        gap: 10px;
        color: #eef1f7;
    }
    .og-sheet-tall { max-height: 85dvh; }
    .og-sheet-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding-bottom: 6px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .og-sheet-head h3 { font-size: 14px; font-weight: 700; margin: 0; }
    .og-sheet-input {
        width: 100%;
        min-height: 42px;
        padding: 8px 10px;
        border-radius: 8px;
        background: rgba(0, 0, 0, 0.35);
        border: 1px solid rgba(155, 184, 255, 0.38);
        color: #eef1f7;
        font-size: 14px;
        outline: none;
    }
    .og-primary-btn {
        min-height: 38px;
        padding: 6px 14px;
        border-radius: 8px;
        background: rgba(142, 178, 255, 0.24);
        border: 1px solid rgba(142, 178, 255, 0.58);
        color: #eef1f7;
        font-size: 12.5px;
        font-weight: 700;
    }
    .og-tab-pill {
        min-height: 36px;
        padding: 6px 10px;
        border-radius: 8px;
        font-size: 12px;
        font-weight: 700;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: #94a3b8;
    }
    .og-tab-pill.active {
        background: rgba(155, 184, 255, 0.18);
        border-color: #9bb8ff;
        color: #ffffff;
    }

    .og-tool-list { display: flex; flex-direction: column; }
    .og-tool-row {
        width: 100%;
        min-height: 44px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 10px 4px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.065);
        font-size: 13px;
        text-align: left;
    }
    .og-tool-row:disabled { opacity: 0.38; }
    .og-tool-row small { font-size: 11px; color: #7c8496; }
    .og-tool-hl span { color: #9bb8ff; font-weight: 700; }
    .og-folder-row { display: flex; align-items: center; gap: 8px; padding: 9px 2px; border-bottom: 1px solid rgba(255, 255, 255, 0.065); }
    .og-folder-manage-card {
        padding: 8px 6px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.07);
        border-left: 2px solid rgba(252, 211, 77, 0.5);
    }

    .og-picker-scroll {
        display: flex;
        flex-direction: column;
        gap: 5px;
        max-height: 44dvh;
        overflow-y: auto;
        padding-right: 2px;
    }
    .og-picker-item {
        display: flex;
        align-items: center;
        gap: 8px;
        min-height: 42px;
        padding: 7px 8px;
        border-radius: 7px;
        background: rgba(255, 255, 255, 0.035);
        border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .og-picker-item.checked {
        background: rgba(155, 184, 255, 0.12);
        border-color: rgba(155, 184, 255, 0.4);
    }

    .og-sr-card {
        padding: 8px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.035);
        border: 1px solid rgba(255, 255, 255, 0.09);
        display: flex;
        flex-direction: column;
        gap: 4px;
    }
    .og-sr-diff {
        font-family: monospace;
        font-size: 11px;
        padding: 3px 6px;
        border-radius: 4px;
        white-space: pre-wrap;
        word-break: break-all;
    }
    .og-sr-diff.before { background: rgba(239, 68, 68, 0.1); color: #fca5a5; }
    .og-sr-diff.after { background: rgba(34, 197, 94, 0.1); color: #86efac; }

    .og-forensic-card {
        padding: 9px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.035);
        border: 1px solid rgba(255, 255, 255, 0.1);
        display: flex;
        flex-direction: column;
        gap: 5px;
    }
    .og-forensic-card.high-risk {
        border-color: rgba(239, 68, 68, 0.55);
        background: rgba(127, 29, 29, 0.16);
    }
    .og-mini-tag {
        padding: 1px 6px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.07);
        color: #cbd5e1;
    }
    .og-mini-tag.danger { background: rgba(239, 68, 68, 0.25); color: #fca5a5; font-weight: 700; }
    .og-mini-tag.match { background: rgba(14, 165, 233, 0.2); color: #7dd3fc; }

    .og-conflict-row { padding: 9px 2px; border-bottom: 1px solid rgba(255, 255, 255, 0.065); display: flex; flex-direction: column; gap: 2px; }
    .og-primary-full {
        width: 100%;
        min-height: 42px;
        padding: 10px;
        border-radius: 8px;
        background: rgba(142, 178, 255, 0.22);
        border: 1px solid rgba(142, 178, 255, 0.55);
        color: #eef1f7;
        font-size: 13px;
        font-weight: 700;
    }
    .og-primary-full:disabled { opacity: 0.4; }
    .og-trace-final { padding: 8px 10px; border-left: 2px solid #9bb8ff; background: rgba(0, 0, 0, 0.24); }
    .og-trace-steps { display: flex; flex-direction: column; gap: 6px; }
    .og-step { padding: 7px 9px; border-left: 2px solid rgba(255, 255, 255, 0.15); background: rgba(255, 255, 255, 0.02); }
    .og-step.matched { border-left-color: #6ee7b7; }
    .og-step.err { border-left-color: #f87171; }
    .og-step-head { display: flex; justify-content: space-between; font-size: 12px; font-weight: 600; }
    .og-pre { margin: 4px 0 0; font-size: 11px; white-space: pre-wrap; word-break: break-word; font-family: monospace; max-height: 130px; overflow-y: auto; }

    /* Compact Lore Rows & Touch Drag-to-Reorder Handle */
    .og-swipe-fg.og-lore-row {
        padding: 5px 4px 5px 4px;
        gap: 4px;
    }
    .og-row-hit.og-row-compact {
        min-height: 34px;
        gap: 0;
    }
    .og-kw-more {
        font-size: 10px;
        padding: 1px 5px;
        border-radius: 999px;
        background: rgba(148, 163, 184, 0.14);
        color: #94a3b8;
        flex-shrink: 0;
    }
    .og-drag-handle {
        min-width: 26px;
        min-height: 34px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: #6b7488;
        font-size: 15px;
        line-height: 1;
        cursor: grab;
        touch-action: none;
        user-select: none;
        -webkit-user-select: none;
        flex-shrink: 0;
        border-radius: 5px;
    }
    .og-drag-handle:active {
        cursor: grabbing;
        color: #9bb8ff;
        background: rgba(155, 184, 255, 0.12);
    }
    .og-swipe-wrap.og-reordering-source .og-swipe-fg {
        opacity: 0.42;
        background: rgba(155, 184, 255, 0.1);
    }
    .og-swipe-wrap.og-drop-before {
        box-shadow: inset 0 2.5px 0 #9bb8ff;
    }
    .og-swipe-wrap.og-drop-after {
        box-shadow: inset 0 -2.5px 0 #9bb8ff;
    }
    .og-drag-ghost {
        position: fixed;
        left: 50%;
        transform: translateX(-50%);
        z-index: 9999;
        pointer-events: none;
        max-width: min(86vw, 320px);
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 12px;
        border-radius: 999px;
        background: rgba(24, 30, 44, 0.94);
        border: 1px solid rgba(155, 184, 255, 0.65);
        color: #f1f5f9;
        font-size: 12.5px;
        font-weight: 700;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
    }
    .og-drag-ghost-grip {
        color: #9bb8ff;
        flex-shrink: 0;
    }

    /* Wide 2-line titles, tiny status dot button, and collapsed advanced settings */
    .og-swipe-fg.og-regex-row {
        padding: 5px 4px 5px 4px;
        gap: 4px;
    }
    .og-row-title.og-row-title-wide {
        white-space: normal;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        line-height: 1.32;
        word-break: break-word;
    }
    .og-dot-toggle {
        min-width: 28px;
        min-height: 28px;
        padding: 0 4px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 12px;
        font-weight: 800;
        color: #94a3b8;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.12);
        flex-shrink: 0;
        touch-action: manipulation;
    }
    .og-dot-toggle.always {
        color: #6ee7b7;
        background: rgba(16, 185, 129, 0.16);
        border-color: rgba(52, 211, 153, 0.45);
    }
    .og-dot-toggle.warn {
        color: #fbbf24;
        background: rgba(245, 158, 11, 0.16);
        border-color: rgba(245, 158, 11, 0.45);
    }
    .og-dot-toggle.og-rx-dot {
        min-width: 34px;
        font-size: 10px;
        color: #fca5a5;
        background: rgba(127, 29, 29, 0.32);
        border-color: rgba(239, 68, 68, 0.42);
    }
    .og-dot-toggle.og-rx-dot.on {
        color: #86efac;
        background: rgba(22, 101, 52, 0.35);
        border-color: rgba(34, 197, 94, 0.48);
    }
    .og-adv-details {
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.02);
        padding: 6px 8px;
    }
    .og-adv-details > summary {
        cursor: pointer;
        font-size: 11.5px;
        font-weight: 600;
        color: #9aa2b2;
        user-select: none;
        padding: 2px 0;
    }
    .og-adv-body {
        display: flex;
        flex-direction: column;
        gap: 8px;
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px solid rgba(255, 255, 255, 0.06);
    }
</style>
