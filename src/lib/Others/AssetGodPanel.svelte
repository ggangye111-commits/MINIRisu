<script lang="ts">
    // MINIRisu Built-in AssetGod (r017 lossless port + Android narrow-sidebar mobile complete restoration)
    // Used directly inside:
    //  1) Bot edit screen -> Assets tab & Emotion tab (CharConfig.svelte)
    //  2) Module edit screen -> Assets tab (ModuleMenu.svelte)
    //  3) Fullscreen tool from Settings -> MINIRisu -> Tools (minirisuPanels.assetGod)
    import { untrack } from "svelte";
    import {
        ArrowUpDownIcon,
        ClockIcon,
        ImageIcon,
        ImageOffIcon,
        Maximize2Icon,
        SearchIcon,
        SendIcon,
        Undo2Icon,
    } from "@lucide/svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import { saveImage as saveAsset, type character } from "src/ts/storage/database.svelte";
    import type { RisuModule } from "src/ts/process/modules";
    import { checkCharOrder, downloadFile, getFileSrc, readImage } from "src/ts/globalApi.svelte";
    import { selectFileByDom, selectSingleFile } from "src/ts/util";
    import { open as openNativeDialog } from "@tauri-apps/plugin-dialog";
    import { readFile as readNativeFile } from "@tauri-apps/plugin-fs";
    import { basename as nativeBasename } from "@tauri-apps/api/path";
    import { alertConfirm, alertError } from "src/ts/alert";
    import { openImageQuickZoom } from "src/ts/gui/imageQuickZoom.svelte";
    import { markCharacterDirty, markCharacterDirtyByIndex } from "src/ts/storage/saveTracker";
    import { moduleUpdate } from "src/ts/process/modules";
    import { createBlankChar } from "src/ts/characters";
    import { isTauri } from "src/ts/platform";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { autoLoadMore } from "src/ts/gui/infiniteScrollAction";
    import { UndoStack } from "src/ts/util/undoHistory";
    import {
        analyzeAssetSlimming,
        applyBatchRenamePlan,
        assetEntriesToEmotionTuples,
        assignAssetsToFolder,
        buildBatchRenamePlan,
        buildCharacterFromModule,
        buildModuleFromCharacter,
        captureOwnerReferenceTexts,
        cloneAssetFolderState,
        clonePlainData,
        computeInvertedSelectionIndices,
        computeRangeSelectionIndices,
        copyAssetsToClipboard,
        createAssetFolder,
        deleteAssetFolder,
        detectCommonAffixes,
        detectRenameCollisions,
        emotionTuplesToAssetEntries,
        findDuplicateAssets,
        findDuplicateAssetsByContent,
        findUnusedAssetIndices,
        folderOfAsset,
        getClipboardAssetCount,
        getLastImportBatchRecords,
        getRecentImportRecordsWithinMinutes,
        getScopedRecentImports,
        getUniqueAssetName,
        inferAssetExtension,
        inspectImageMetadataDeep,
        isAssetMaidProtectedAsset,
        isAudioExtension,
        isImageExtension,
        isVideoExtension,
        loadAssetFoldersFromOwner,
        matchRecentImportIndices,
        nextRecentImportBatchId,
        pasteClipboardAssets,
        pruneFolderMapForAssets,
        recordScopedRecentImports,
        reencodeCleanImageBytes,
        removeAssetIndices,
        renameAssetFolder,
        replaceAssetReferences,
        restoreOwnerReferenceTexts,
        scanAssetReferences,
        sortIndexedAssetItems,
        syncFolderMapOnRename,
        transferAssetsBetweenCollections,
        validateBatchRenameRegex,
        writeAssetFoldersToOwner,
        type AssetEntry,
        type AssetFolderState,
        type AssetGodMode,
        type AssetOwner,
        type AssetSortOrder,
        type BatchRenameMode,
        type DuplicateAnalysis,
        type DuplicateTransferPolicy,
        type OwnerReferenceSnapshot,
        type RecentImportRecord,
        type SequentialSeparator,
    } from "src/ts/assetGod/assetGodCore";
    import {
        buildAssetZipBlob,
        forEachZipEntry,
        parseZipManifest,
        ZIP_MANIFEST_NAME,
        ZIP_META_FILE_NAMES,
    } from "src/ts/assetGod/assetGodZip";

    // Module-level UndoStacks isolated per scopeKey so switching inline <-> fullscreen or A <-> B never pollutes or loses undo history!
    interface UndoSnapshot {
        assets: AssetEntry[]
        folders: AssetFolderState
        /** Lore / regex / first-message texts that a rename-with-references rewrote (restored together on Undo) */
        refs?: OwnerReferenceSnapshot
    }
    const scopedUndoStacks = new Map<string, UndoStack<UndoSnapshot>>()
    function getScopedUndoStack(key: string): UndoStack<UndoSnapshot> {
        let st = scopedUndoStacks.get(key)
        if (!st) {
            st = new UndoStack<UndoSnapshot>(15)
            scopedUndoStacks.set(key, st)
        }
        return st
    }

    let {
        mode = 'bot',
        charIndex = undefined,
        moduleId = undefined,
        fullscreen = false,
        onClose = undefined,
        initialContext = null,
    }: {
        mode?: AssetGodMode
        charIndex?: number
        moduleId?: string
        fullscreen?: boolean
        onClose?: () => void
        initialContext?: Record<string, any> | null
    } = $props()

    function resolveInitialContext(): Record<string, any> | null {
        if (initialContext && typeof initialContext === 'object') return initialContext
        if (fullscreen) {
            const panelCtx = (minirisuPanels as any).assetGodContext
            if (panelCtx && typeof panelCtx === 'object') {
                ;(minirisuPanels as any).assetGodContext = null
                return panelCtx
            }
        }
        return null
    }

    const bootCtx = untrack(() => resolveInitialContext())

    let activeMode: AssetGodMode = $state(
        untrack(() => {
            const m = bootCtx?.mode
            if (m === 'bot' || m === 'module' || m === 'emotion') return m
            return mode
        })
    )
    let pickedCharIdx = $state(
        untrack(() => {
            if (typeof bootCtx?.charIndex === 'number' && Number.isInteger(bootCtx.charIndex)) return bootCtx.charIndex
            return charIndex ?? $selectedCharID ?? 0
        })
    )
    let pickedModuleId = $state(
        untrack(() => {
            if (typeof bootCtx?.moduleId === 'string' && bootCtx.moduleId) return bootCtx.moduleId
            return moduleId ?? DBState.db.modules?.[0]?.id ?? ''
        })
    )

    // UI State (initialized from bootCtx when handed over!)
    let assetSection = $state<'bot' | 'am'>(untrack(() => (bootCtx?.assetSection === 'am' ? 'am' : 'bot')))
    let viewMode = $state<'grid' | 'list'>('grid')
    let sortOrder: AssetSortOrder = $state(
        untrack(() => {
            const s = bootCtx?.sortOrder
            if (s === 'default' || s === 'recent' || s === 'nameAsc' || s === 'nameDesc') return s
            return 'default'
        })
    )
    let searchOpen = $state(untrack(() => Boolean(bootCtx?.searchQuery)))
    let folderMenuOpen = $state(false)
    let searchQuery = $state(untrack(() => (typeof bootCtx?.searchQuery === 'string' ? bootCtx.searchQuery : '')))
    let activeFolder: string = $state(
        untrack(() => (typeof bootCtx?.activeFolder === 'string' && bootCtx.activeFolder ? bootCtx.activeFolder : '__all__'))
    )
    let selectMode = $state(untrack(() => Boolean(bootCtx?.selectMode)))
    let selectedIndices = $state<Set<number>>(
        untrack(() => {
            if (Array.isArray(bootCtx?.selectedIndices)) {
                return new Set<number>(bootCtx.selectedIndices.filter((n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0))
            }
            return new Set<number>()
        })
    )
    let visibleLimit = $state(60)
    let clipboardCount = $state(getClipboardAssetCount())
    let justImportedCount = $state(0)
    let busyText = $state('')
    let toastText = $state('')
    let toastTimer: ReturnType<typeof setTimeout> | null = null

    // Track whether the first scope load should preserve bootCtx instead of resetting
    let pendingBootContextRestore = Boolean(bootCtx)

    // Also support late prop updates on inline panels
    $effect(() => {
        if (!fullscreen) {
            activeMode = mode
            if ((mode === 'bot' || mode === 'emotion') && Number.isInteger(charIndex)) pickedCharIdx = charIndex!
            if (mode === 'module' && moduleId) pickedModuleId = moduleId
        }
    })

    let targetChar = $derived.by((): character | null => {
        if (activeMode !== 'bot' && activeMode !== 'emotion') return null
        const c = DBState.db.characters?.[pickedCharIdx]
        return c && c.type === 'character' ? (c as character) : null
    })

    let targetModule = $derived.by((): RisuModule | null => {
        if (activeMode !== 'module') return null
        return (DBState.db.modules ?? []).find((m) => m.id === pickedModuleId) ?? null
    })

    let targetOwner = $derived<AssetOwner | null>(
        (activeMode === 'module' ? targetModule : targetChar) as AssetOwner | null
    )

    let rawAssets = $derived.by((): AssetEntry[] => {
        if (activeMode === 'bot') return (targetChar?.additionalAssets ?? []) as AssetEntry[]
        if (activeMode === 'emotion') return emotionTuplesToAssetEntries(targetChar?.emotionImages)
        return (targetModule?.assets ?? []) as AssetEntry[]
    })

    let scopeKey = $derived(
        activeMode === 'bot'
            ? (targetChar?.chaId ? `char:${targetChar.chaId}` : '')
            : activeMode === 'emotion'
              ? (targetChar?.chaId ? `emo:${targetChar.chaId}` : '')
              : (targetModule?.id ? `mod:${targetModule.id}` : '')
    )

    function openFullscreenWithContext() {
        ;(minirisuPanels as any).assetGodContext = {
            mode: activeMode,
            charIndex: pickedCharIdx,
            moduleId: pickedModuleId,
            activeFolder,
            assetSection,
            searchQuery,
            selectMode,
            selectedIndices: Array.from(selectedIndices),
            sortOrder,
        }
        minirisuPanels.assetGod = true
    }

    const FOLDER_ACCENTS = ['#f4a8b8', '#93c5fd', '#6ee7b7', '#fcd34d', '#c4b5fd', '#7dd3fc']
    function folderColor(name: string): string {
        if (!name) return '#8d96a8'
        const idx = folderState.folders.indexOf(name)
        return FOLDER_ACCENTS[(idx >= 0 ? idx : name.length) % FOLDER_ACCENTS.length]
    }

    const SORT_LABELS: Record<AssetSortOrder, string> = {
        default: '기본순',
        recent: '최근순',
        nameAsc: 'A→Z',
        nameDesc: 'Z→A',
    }

    function cycleSortOrder() {
        const order: AssetSortOrder[] = ['default', 'recent', 'nameAsc', 'nameDesc']
        const idx = order.indexOf(sortOrder)
        sortOrder = order[(idx + 1) % order.length]
        showToast(`정렬: ${
            sortOrder === 'default'
                ? '기본 저장 순서'
                : sortOrder === 'recent'
                  ? '최근 추가순(역순)'
                  : sortOrder === 'nameAsc'
                    ? '이름순 (A→Z)'
                    : '이름 역순 (Z→A)'
        }`)
    }

    let currentScopeTitle = $derived.by(() => {
        if (assetSection === 'am' && activeMode === 'bot') {
            return `에셋메이드 삽화 ${partitioned.am.length}`
        }
        const unitLabel = activeMode === 'emotion' ? '감정' : '에셋'
        if (activeFolder === '__all__') return `전체 ${unitLabel} ${partitioned.bot.length}`
        if (activeFolder === '__unfiled__') {
            const c = partitioned.bot.filter(({ entry }) => !folderOfAsset(folderState, entry)).length
            return `미분류 ${c}`
        }
        const c = partitioned.bot.filter(({ entry }) => folderOfAsset(folderState, entry) === activeFolder).length
        return `${activeFolder} ${c}`
    })

    // Scoped recent import log (shared across inline <-> fullscreen via module-level Map, isolated per bot/emotion/module!)
    let recentLogVersion = $state(0)
    let scopedRecentLog = $derived.by((): RecentImportRecord[] => {
        void recentLogVersion
        return getScopedRecentImports(scopeKey)
    })

    function pushRecentRecords(items: ReadonlyArray<{ path: string; name: string }>, batchId = nextRecentImportBatchId()) {
        if (!scopeKey || items.length === 0) return
        recordScopedRecentImports(scopeKey, items, Date.now(), batchId)
        recentLogVersion++
    }

    // Long-press to enter select mode (350ms, cancelled immediately if finger scrolls > 8px, never stuck on pointerup/cancel!)
    let lpTimer: ReturnType<typeof setTimeout> | null = null
    let lpClearTriggerTimer: ReturnType<typeof setTimeout> | null = null
    let lpStart = { x: 0, y: 0 }
    let lpTriggered = false

    function onAssetPointerDown(e: PointerEvent, idx: number) {
        if (selectMode || e.button > 0) return
        lpTriggered = false
        if (lpClearTriggerTimer) {
            clearTimeout(lpClearTriggerTimer)
            lpClearTriggerTimer = null
        }
        lpStart = { x: e.clientX, y: e.clientY }
        if (lpTimer) clearTimeout(lpTimer)
        lpTimer = setTimeout(() => {
            lpTimer = null
            lpTriggered = true
            navigator.vibrate?.(15)
            selectMode = true
            const next = new Set(selectedIndices)
            next.add(idx)
            selectedIndices = next
        }, 350)
    }

    function onAssetPointerMove(e: PointerEvent) {
        if (!lpTimer) return
        if (Math.abs(e.clientX - lpStart.x) > 8 || Math.abs(e.clientY - lpStart.y) > 8) {
            clearTimeout(lpTimer)
            lpTimer = null
        }
    }

    function onAssetPointerUp() {
        if (lpTimer) {
            clearTimeout(lpTimer)
            lpTimer = null
        }
        if (lpTriggered) {
            if (lpClearTriggerTimer) clearTimeout(lpClearTriggerTimer)
            // Reset lpTriggered right after any synthetic click event passes so it can never get stuck!
            lpClearTriggerTimer = setTimeout(() => {
                lpTriggered = false
                lpClearTriggerTimer = null
            }, 80)
        }
    }

    function onAssetPointerCancel() {
        if (lpTimer) {
            clearTimeout(lpTimer)
            lpTimer = null
        }
        lpTriggered = false
        if (lpClearTriggerTimer) {
            clearTimeout(lpClearTriggerTimer)
            lpClearTriggerTimer = null
        }
    }

    // Undo stack (15 steps per scopeKey!)
    let undoCount = $state(0)
    let undoTopLabel = $state('')

    function refreshUndoBadge() {
        if (!scopeKey) {
            undoCount = 0
            undoTopLabel = ''
            return
        }
        const st = getScopedUndoStack(scopeKey)
        undoCount = st.size
        undoTopLabel = st.peek()?.label ?? ''
    }

    function pushUndoSnapshot(label: string, withRefs = false) {
        if (!scopeKey) return
        const st = getScopedUndoStack(scopeKey)
        st.push(label, {
            assets: rawAssets.map((a) => [a[0], a[1], a[2]]),
            folders: cloneAssetFolderState($state.snapshot(folderState)),
            refs: withRefs && targetOwner && activeMode !== 'emotion' ? captureOwnerReferenceTexts(targetOwner) : undefined,
        })
        refreshUndoBadge()
    }

    function performUndo() {
        if (opBusy) {
            showToast('다른 작업이 진행 중이에요. 끝난 뒤 다시 눌러 주세요')
            return
        }
        if (!scopeKey) return
        const st = getScopedUndoStack(scopeKey)
        const entry = st.pop()
        if (!entry) return
        commitAssets(entry.snapshot.assets, entry.snapshot.folders)
        if (entry.snapshot.refs && targetOwner) {
            const restored = restoreOwnerReferenceTexts(targetOwner, entry.snapshot.refs)
            if (restored < 0) showToast('로어·정규식 구성이 바뀌어 본문 참조는 되돌리지 못했어요')
            else if (restored > 0) markOwnerDirty()
        }
        refreshUndoBadge()
        selectedIndices = new Set()
        showToast(`되돌렸어요: ${entry.label}`)
    }

    // Extensions-backed folder state (A1, X1)
    let folderState = $state<AssetFolderState>({ folders: [], map: {}, collapsed: {} })

    // Lazy preview URL cache — bounded & cleared whenever target scope changes (A6 + OOM safety)
    const MAX_LIVE_PREVIEW_URLS = 180
    let previewUrls = $state<Record<string, string>>({})
    const previewOrder: string[] = []
    const loadingPreviews = new Set<string>()

    function revokePreviewCache() {
        const urls = untrack(() => Object.values(previewUrls))
        for (const url of urls) {
            if (url.startsWith('blob:')) {
                try { URL.revokeObjectURL(url) } catch {}
            }
        }
        previewUrls = {}
        previewOrder.length = 0
        loadingPreviews.clear()
    }

    let prevScopeKey = ''
    $effect(() => {
        const key = scopeKey
        const isEmo = activeMode === 'emotion'
        untrack(() => {
            const owner = targetOwner
            const entries = rawAssets
            revokePreviewCache()
            folderState = loadAssetFoldersFromOwner(owner, entries, key, isEmo)
            refreshUndoBadge()
            if (pendingBootContextRestore) {
                pendingBootContextRestore = false
                prevScopeKey = key
                // Validate folder & selectedIndices against live entries
                if (
                    activeFolder !== '__all__' &&
                    activeFolder !== '__unfiled__' &&
                    !folderState.folders.includes(activeFolder)
                ) {
                    activeFolder = '__all__'
                }
                if (activeMode !== 'bot' && assetSection === 'am') {
                    assetSection = 'bot'
                }
                const validSel = new Set<number>()
                for (const idx of selectedIndices) {
                    if (idx >= 0 && idx < entries.length) validSel.add(idx)
                }
                selectedIndices = validSel
                visibleLimit = Math.max(60, validSel.size)
            } else if (key !== prevScopeKey) {
                prevScopeKey = key
                activeFolder = '__all__'
                if (activeMode !== 'bot') assetSection = 'bot'
                selectedIndices = new Set()
                selectMode = false
                justImportedCount = 0
                visibleLimit = 60
            }
        })
        return () => {
            revokePreviewCache()
        }
    })

    function showToast(msg: string) {
        toastText = msg
        if (toastTimer) clearTimeout(toastTimer)
        toastTimer = setTimeout(() => { toastText = '' }, 2800)
    }

    function commitAssets(nextAssets: AssetEntry[], nextFolders?: AssetFolderState) {
        rememberSelectionPaths(nextAssets)
        const isEmo = activeMode === 'emotion'
        const cleanedFolders = pruneFolderMapForAssets(nextFolders ?? folderState, nextAssets)
        folderState = cleanedFolders
        if (activeMode === 'bot' && targetChar) {
            targetChar.additionalAssets = nextAssets.map((a): [string, string, string] => [
                a[0],
                a[1],
                inferAssetExtension(a),
            ])
            writeAssetFoldersToOwner(targetChar as AssetOwner, cleanedFolders, false)
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'emotion' && targetChar) {
            targetChar.emotionImages = assetEntriesToEmotionTuples(nextAssets)
            writeAssetFoldersToOwner(targetChar as AssetOwner, cleanedFolders, true)
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'module' && targetModule) {
            targetModule.assets = nextAssets.map((a): [string, string, string] => [
                a[0],
                a[1],
                inferAssetExtension(a),
            ])
            writeAssetFoldersToOwner(targetModule as AssetOwner, cleanedFolders, false)
            moduleUpdate()
        }
    }

    function markOwnerDirty() {
        if ((activeMode === 'bot' || activeMode === 'emotion') && targetChar) {
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'module' && targetModule) {
            moduleUpdate()
        }
    }

    // ------------------------------------------------------------------ Async operation guard (F1)
    // Long async work (upload / ZIP import / metadata clean / file replace) pins the target it started on,
    // refuses to run concurrently with another write, and aborts instead of writing into a different target.
    let opBusy = $state(false)

    function beginOp(): { key: string } | null {
        if (opBusy) {
            showToast('다른 작업이 진행 중이에요. 끝난 뒤 다시 눌러 주세요')
            return null
        }
        if (!scopeKey) {
            showToast('대상 봇/모듈을 찾을 수 없어요')
            return null
        }
        opBusy = true
        return { key: scopeKey }
    }

    function endOp() {
        opBusy = false
        busyText = ''
    }

    function opTargetChanged(op: { key: string }): boolean {
        if (op.key === scopeKey) return false
        showToast('작업 중 대상이 바뀌어 반영을 중단했어요')
        return true
    }

    // ------------------------------------------------------------------ Selection hygiene (P2)
    // selectedIndices are positions in rawAssets. If the list is changed from elsewhere (fullscreen <-> inline,
    // other tools), drop selections whose position no longer holds the same stored file.
    const selectionPathMemo = new Map<number, string>()

    function rememberSelectionPaths(entries: readonly AssetEntry[]) {
        for (const idx of untrack(() => selectedIndices)) {
            selectionPathMemo.set(idx, entries[idx]?.[1] ?? '')
        }
    }

    $effect(() => {
        const sel = selectedIndices
        untrack(() => {
            for (const idx of Array.from(selectionPathMemo.keys())) {
                if (!sel.has(idx)) selectionPathMemo.delete(idx)
            }
            for (const idx of sel) {
                if (!selectionPathMemo.has(idx)) selectionPathMemo.set(idx, rawAssets[idx]?.[1] ?? '')
            }
        })
    })

    $effect(() => {
        const entries = rawAssets
        const sel = selectedIndices
        untrack(() => {
            if (sel.size === 0) return
            const kept = new Set<number>()
            for (const idx of sel) {
                const entry = entries[idx]
                if (entry && selectionPathMemo.get(idx) === (entry[1] ?? '')) kept.add(idx)
            }
            if (kept.size !== sel.size) selectedIndices = kept
        })
    })

    function persistFoldersOnly(nextFolders: AssetFolderState) {
        const isEmo = activeMode === 'emotion'
        folderState = nextFolders
        if ((activeMode === 'bot' || activeMode === 'emotion') && targetChar) {
            writeAssetFoldersToOwner(targetChar as AssetOwner, nextFolders, isEmo)
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'module' && targetModule) {
            writeAssetFoldersToOwner(targetModule as AssetOwner, nextFolders, false)
            moduleUpdate()
        }
    }

    // Separate bot/emotion/module assets vs Asset Maid assets
    let partitioned = $derived.by(() => {
        const bot: Array<{ index: number; entry: AssetEntry }> = []
        const am: Array<{ index: number; entry: AssetEntry }> = []
        for (let i = 0; i < rawAssets.length; i++) {
            const entry = rawAssets[i]
            if (!entry) continue
            if (activeMode === 'bot' && isAssetMaidProtectedAsset(entry[0])) {
                am.push({ index: i, entry })
            } else {
                bot.push({ index: i, entry })
            }
        }
        return { bot, am }
    })

    let sectionItems = $derived(assetSection === 'am' && activeMode === 'bot' ? partitioned.am : partitioned.bot)

    // Items in the current section + folder (ignoring search query, used for scoped "끝에서 직접 N개 선택"!)
    let folderScopedItems = $derived.by(() => {
        if (assetSection !== 'bot') return sectionItems
        return sectionItems.filter(({ entry }) => {
            const folder = folderOfAsset(folderState, entry)
            if (activeFolder === '__unfiled__' && folder) return false
            if (activeFolder !== '__all__' && activeFolder !== '__unfiled__' && folder !== activeFolder) return false
            return true
        })
    })

    let filteredUnsortedItems = $derived.by(() => {
        const q = searchQuery.trim().toLowerCase()
        if (!q) return folderScopedItems
        return folderScopedItems.filter(({ entry }) => (entry[0] ?? '').toLowerCase().includes(q))
    })

    let filteredItems = $derived.by(() => sortIndexedAssetItems(filteredUnsortedItems, sortOrder))

    let displayedItems = $derived(filteredItems.slice(0, visibleLimit))

    async function ensurePreview(path: string) {
        if (!path || previewUrls[path] || loadingPreviews.has(path)) return
        loadingPreviews.add(path)
        try {
            const src = await getFileSrc(path)
            if (src) {
                const next = { ...previewUrls, [path]: src }
                previewOrder.push(path)
                while (previewOrder.length > MAX_LIVE_PREVIEW_URLS) {
                    const oldestKey = previewOrder.shift()
                    if (oldestKey && oldestKey !== path && next[oldestKey]) {
                        const oldUrl = next[oldestKey]
                        if (oldUrl.startsWith('blob:')) {
                            try { URL.revokeObjectURL(oldUrl) } catch {}
                        }
                        delete next[oldestKey]
                    }
                }
                previewUrls = next
            }
        } catch {
            // Leave placeholder
        } finally {
            loadingPreviews.delete(path)
        }
    }

    function lazyPreview(node: HTMLElement, path: string) {
        let currentPath = path
        if (typeof IntersectionObserver === 'undefined') {
            void ensurePreview(currentPath)
            return { update(p: string) { currentPath = p; void ensurePreview(p) } }
        }
        // Keep observing while mounted so if LRU eviction revokes this preview while offscreen,
        // scrolling back into view automatically reloads it (fixes F5).
        const obs = new IntersectionObserver((entries) => {
            for (const e of entries) {
                if (e.isIntersecting) {
                    void ensurePreview(currentPath)
                    break
                }
            }
        }, { rootMargin: '140px' })
        obs.observe(node)
        return {
            update(nextPath: string) {
                if (nextPath !== currentPath) {
                    currentPath = nextPath
                    void ensurePreview(currentPath)
                }
            },
            destroy() { obs.disconnect() },
        }
    }

    // ------------------------------------------------------------------ Selection Helpers (P0-1)

    function toggleSelectIndex(idx: number) {
        const next = new Set(selectedIndices)
        if (next.has(idx)) next.delete(idx)
        else next.add(idx)
        selectedIndices = next
    }

    let allFilteredSelected = $derived(
        filteredItems.length > 0 && filteredItems.every((it) => selectedIndices.has(it.index))
    )

    function selectAllFilteredOnly() {
        const next = new Set(selectedIndices)
        for (const it of filteredItems) next.add(it.index)
        selectedIndices = next
        selectMode = true
    }

    function deselectAllOnly() {
        selectedIndices = new Set()
    }

    function invertFilteredSelection() {
        const visibleIndices = filteredItems.map((it) => it.index)
        selectedIndices = computeInvertedSelectionIndices(visibleIndices, selectedIndices)
        selectMode = true
    }

    function selectRangeBetweenEndpoints() {
        const visibleIndices = filteredItems.map((it) => it.index)
        const res = computeRangeSelectionIndices(visibleIndices, selectedIndices)
        if (!res.validRange) {
            showToast('범위의 시작과 끝 에셋 2개 이상을 먼저 체크해 주세요')
            return
        }
        selectedIndices = res.nextSelected
        selectMode = true
        showToast(`사이 항목 ${res.addedCount}개를 포함해 총 ${res.nextSelected.size}개 선택했어요`)
    }

    function clearSelection() {
        selectedIndices = new Set()
        selectMode = false
    }

    function activeTargetIndices(): number[] {
        if (selectedIndices.size > 0) return Array.from(selectedIndices).sort((a, b) => a - b)
        return filteredItems.map((it) => it.index)
    }

    let targetScopeBadgeText = $derived(
        selectedIndices.size > 0 ? `선택 ${selectedIndices.size}개` : `현재 ${filteredItems.length}개`
    )

    // ------------------------------------------------------------------ Dedicated Recent Selection Bottom Sheet (P1-1)

    const RECENT_MINUTE_PRESETS = [3, 5, 10, 30] as const
    let showRecentSheet = $state(false)
    let recentDirectCountInput = $state(10)

    let folderAllowedIndexSet = $derived.by(() => new Set(folderScopedItems.map((it) => it.index)))

    let lastBatchStats = $derived.by(() => {
        const recs = getLastImportBatchRecords(scopedRecentLog)
        const total = matchRecentImportIndices(rawAssets, recs).length
        const inView = matchRecentImportIndices(rawAssets, recs, folderAllowedIndexSet).length
        return { recs, total, inView }
    })

    function getMinutePresetStats(minutes: number): { inView: number; total: number } {
        const recs = getRecentImportRecordsWithinMinutes(scopedRecentLog, minutes)
        if (recs.length === 0) return { inView: 0, total: 0 }
        const total = matchRecentImportIndices(rawAssets, recs).length
        const inView = matchRecentImportIndices(rawAssets, recs, folderAllowedIndexSet).length
        return { inView, total }
    }

    function applyRecentRecordsSelection(records: readonly RecentImportRecord[], label: string) {
        // Match within current section/folder first; if none in current folder, match across entire current bot/module (excluding AM when in bot section)
        let matched = matchRecentImportIndices(rawAssets, records, folderAllowedIndexSet)
        if (matched.length === 0) {
            const sectionSet = new Set(sectionItems.map((it) => it.index))
            matched = matchRecentImportIndices(rawAssets, records, sectionSet)
            if (matched.length > 0 && activeFolder !== '__all__') {
                activeFolder = '__all__'
            }
        }
        if (matched.length === 0) {
            showToast(`${label}에 해당하는 에셋이 없어요`)
            return
        }
        selectedIndices = new Set(matched)
        selectMode = true
        showRecentSheet = false
        showToast(`${label} ${matched.length}개를 선택했어요`)
    }

    function selectLastUploadedBatch() {
        applyRecentRecordsSelection(lastBatchStats.recs, '마지막 업로드 묶음')
    }

    function selectRecentByMinutes(minutes: number) {
        const recs = getRecentImportRecordsWithinMinutes(scopedRecentLog, minutes)
        applyRecentRecordsSelection(recs, `최근 ${minutes}분 추가`)
    }

    function selectRecentFromCurrentTail(customCount?: number) {
        // Strictly uses `folderScopedItems` (current section + current folder, ordered in storage order) so AssetMaid never leaks in!
        const pool = folderScopedItems
        if (pool.length === 0) {
            showToast('현재 목록에 선택할 에셋이 없어요')
            return
        }
        const n = Math.max(1, Math.min(pool.length, Math.floor(Number(customCount ?? recentDirectCountInput) || 10)))
        const picked = pool.slice(pool.length - n).map((it) => it.index)
        selectedIndices = new Set(picked)
        selectMode = true
        showRecentSheet = false
        showToast(`현재 목록 끝에서 ${picked.length}개를 선택했어요`)
    }

    // ------------------------------------------------------------------ Single-Tap Detail & Inline Edit Sheet (P1-5, A6)

    let detailTarget = $state<{
        index: number
        oldName: string
        newName: string
        ext: string
        url: string
        isProtected: boolean
        refCount: number
        refLocations: string[]
        updateRefs: boolean
        allowDuplicateName: boolean
    } | null>(null)

    let isDetailDirty = $derived(
        Boolean(
            detailTarget &&
            !detailTarget.isProtected &&
            detailTarget.newName.trim() !== '' &&
            detailTarget.newName.trim() !== detailTarget.oldName
        )
    )

    async function confirmDiscardDetailEdits(): Promise<boolean> {
        if (!isDetailDirty || !detailTarget) return true
        return await alertConfirm(
            `이름을 "${detailTarget.oldName}" → "${detailTarget.newName.trim()}"(으)로 수정 중이에요.\n저장하지 않고 닫거나 이동할까요?`
        )
    }

    async function requestCloseDetailSheet() {
        if (!(await confirmDiscardDetailEdits())) return
        detailTarget = null
    }

    async function handleAssetTap(item: { index: number; entry: AssetEntry }) {
        if (lpTriggered) {
            lpTriggered = false
            return
        }
        if (selectMode) {
            toggleSelectIndex(item.index)
            return
        }
        await openDetailSheet(item)
    }

    async function openDetailSheet(item: { index: number; entry: AssetEntry }) {
        const ext = inferAssetExtension(item.entry)
        const path = item.entry[1]
        const url = path ? (previewUrls[path] || (await getFileSrc(path)) || '') : ''
        if (path && url && !previewUrls[path]) {
            previewUrls = { ...previewUrls, [path]: url }
        }
        const isProtected = activeMode === 'bot' && isAssetMaidProtectedAsset(item.entry[0])
        const refs =
            !isProtected && activeMode !== 'emotion' && targetOwner
                ? scanAssetReferences(targetOwner, item.entry[0])
                : { count: 0, locations: [] }
        detailTarget = {
            index: item.index,
            oldName: item.entry[0],
            newName: item.entry[0],
            ext,
            url,
            isProtected,
            refCount: refs.count,
            refLocations: refs.locations,
            updateRefs: refs.count > 0,
            allowDuplicateName: false,
        }
    }

    async function stepDetailAsset(delta: number) {
        if (!detailTarget) return
        if (!(await confirmDiscardDetailEdits())) return
        const pos = filteredItems.findIndex((it) => it.index === detailTarget!.index)
        if (pos < 0) return
        const nextItem = filteredItems[pos + delta]
        if (nextItem) await openDetailSheet(nextItem)
    }

    let detailRenameCollision = $derived.by(() => {
        if (!detailTarget || detailTarget.isProtected) return ''
        const clean = detailTarget.newName.trim()
        if (!clean || clean === detailTarget.oldName) return ''
        const rep = detectRenameCollisions(
            rawAssets,
            [{ index: detailTarget.index, oldName: detailTarget.oldName, newName: clean }],
            { allowDuplicateNames: detailTarget.allowDuplicateName }
        )
        return rep.collisions.get(detailTarget.index) ?? ''
    })

    function applyDetailRename() {
        if (!detailTarget || detailTarget.isProtected) {
            detailTarget = null
            return
        }
        const clean = detailTarget.newName.trim()
        if (!clean || clean === detailTarget.oldName) {
            detailTarget = null
            return
        }
        if (detailRenameCollision) {
            showToast(detailRenameCollision)
            return
        }
        const willUpdateRefs = Boolean(detailTarget.updateRefs && activeMode !== 'emotion' && targetOwner)
        pushUndoSnapshot(`이름 변경: ${detailTarget.oldName}`, willUpdateRefs)
        const nextAssets = rawAssets.map((a): AssetEntry => [a[0], a[1], a[2]])
        const plan = [{ index: detailTarget.index, oldName: detailTarget.oldName, newName: clean }]
        applyBatchRenamePlan(nextAssets, plan)
        const nextFolders = syncFolderMapOnRename(folderState, plan, rawAssets)
        let refUpdated = 0
        if (willUpdateRefs && targetOwner) {
            refUpdated = replaceAssetReferences(targetOwner, detailTarget.oldName, clean)
        }
        commitAssets(nextAssets, nextFolders)
        detailTarget = null
        showToast(refUpdated > 0 ? `이름을 바꾸고 참조 ${refUpdated}곳도 함께 고쳤어요` : '이름을 바꿨어요')
    }

    async function handleReplaceSingleAssetFile(idx: number) {
        if (opBusy) {
            showToast('다른 작업이 진행 중이에요. 끝난 뒤 다시 눌러 주세요')
            return
        }
        const entry = rawAssets[idx]
        if (!entry) return
        const pinnedKey = scopeKey
        const origName = entry[0]
        const origPath = entry[1]
        const allowedExts =
            activeMode === 'emotion'
                ? ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg']
                : [
                      'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg',
                      'mp4', 'webm', 'mp3', 'ogg', 'wav',
                      'ttf', 'otf', 'woff', 'woff2', 'css',
                  ]
        const picked = await selectSingleFile(allowedExts)
        if (!picked || !picked.data) return
        if (scopeKey !== pinnedKey) {
            showToast('파일 선택 중 대상이 바뀌어 교체를 취소했어요')
            return
        }
        const op = beginOp()
        if (!op) return
        busyText = '새 파일로 교체하는 중...'
        try {
            const savedPath = await saveAsset(picked.data)
            if (opTargetChanged(op)) return
            const liveEntry = rawAssets[idx]
            if (!liveEntry || liveEntry[0] !== origName || liveEntry[1] !== origPath) {
                showToast('교체 중 에셋 목록이 바뀌어 반영하지 않았어요')
                return
            }
            pushUndoSnapshot(`파일 교체: ${origName}`)
            const newExt = picked.name.split('.').pop()?.toLowerCase() || inferAssetExtension([origName, savedPath], picked.data)
            const nextAssets = rawAssets.map((a): AssetEntry => [a[0], a[1], a[2]])
            nextAssets[idx] = [origName, savedPath, newExt]
            commitAssets(nextAssets)
            const newUrl = (await getFileSrc(savedPath)) || ''
            if (newUrl && scopeKey === op.key) {
                previewUrls = { ...previewUrls, [savedPath]: newUrl }
            }
            if (detailTarget && detailTarget.index === idx && scopeKey === op.key) {
                detailTarget = {
                    ...detailTarget,
                    ext: newExt,
                    url: newUrl,
                }
            }
            showToast(`"${origName}"의 이름·폴더·참조는 유지하고 그림만 바꿨어요`)
        } catch (err) {
            alertError(`파일 교체 실패: ${err}`)
        } finally {
            endOp()
        }
    }

    function moveSingleAssetToFolder(idx: number, folderName: string | null) {
        pushUndoSnapshot(folderName ? `폴더 이동: ${folderName}` : '폴더 해제')
        persistFoldersOnly(assignAssetsToFolder(folderState, rawAssets, [idx], folderName))
        showToast(folderName ? `"${folderName}" 폴더로 옮겼어요` : '미분류로 옮겼어요')
    }

    async function handleDeleteSingleAsset(idx: number) {
        if (opBusy) {
            showToast('다른 작업이 진행 중이에요. 끝난 뒤 다시 눌러 주세요')
            return
        }
        const entry = rawAssets[idx]
        if (!entry) return
        if (activeMode === 'bot' && isAssetMaidProtectedAsset(entry[0])) {
            const amOk = await alertConfirm(
                '이 에셋은 에셋메이드(Asset Maid) 그림이에요.\n채팅에서 쓰고 있으면 그림이 깨질 수 있어요. 그래도 삭제할까요?'
            )
            if (!amOk) return
        } else {
            const ok = await alertConfirm(`"${entry[0]}" 에셋을 삭제할까요? (되돌리기 가능)`)
            if (!ok) return
        }
        pushUndoSnapshot(`에셋 삭제: ${entry[0]}`)
        commitAssets(removeAssetIndices(rawAssets, [idx]))
        detailTarget = null
        showToast('에셋을 삭제했어요')
    }

    // ------------------------------------------------------------------ Add / Delete Assets (A5 + Streaming OOM-safe Import)

    async function handleAddAssets() {
        if (opBusy) {
            showToast('다른 작업이 진행 중이에요. 끝난 뒤 다시 눌러 주세요')
            return
        }
        const pinnedKey = scopeKey
        const allowedExts =
            activeMode === 'emotion'
                ? ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg']
                : [
                      'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg',
                      'mp4', 'webm', 'mp3', 'ogg', 'wav',
                      'ttf', 'otf', 'woff', 'woff2', 'css',
                  ]

        // WebView / DOM picker: stream File -> arrayBuffer one by one
        if (!isTauri) {
            const domFiles = await selectFileByDom(allowedExts, 'multiple')
            if (!domFiles || domFiles.length === 0) return
            if (scopeKey !== pinnedKey) {
                showToast('파일 선택 중 대상이 바뀌어 추가를 취소했어요')
                return
            }
            await ingestUploadedItems(
                domFiles.length,
                async (i) => {
                    const f = domFiles[i]
                    return { name: f.name, data: new Uint8Array(await f.arrayBuffer()) }
                }
            )
            return
        }

        // Tauri native / Android app: pick file paths first, then readFile one-by-one inside ingestUploadedItems (fixes F4 OOM!)
        const selected = await openNativeDialog({
            filters: [{ name: allowedExts.join(', '), extensions: allowedExts }],
            multiple: true,
        })
        if (!selected) return
        const paths = Array.isArray(selected) ? selected : [selected]
        if (paths.length === 0) return
        if (scopeKey !== pinnedKey) {
            showToast('파일 선택 중 대상이 바뀌어 추가를 취소했어요')
            return
        }
        await ingestUploadedItems(
            paths.length,
            async (i) => {
                const filePath = paths[i]
                const name = await nativeBasename(filePath)
                const data = await readNativeFile(filePath)
                return { name, data }
            }
        )
    }

    async function ingestUploadedItems(
        totalCount: number,
        getItem: (idx: number) => Promise<{ name: string; data: Uint8Array }>
    ) {
        const op = beginOp()
        if (!op) return
        const pinnedMode = activeMode
        const pinnedTargetFolder =
            assetSection === 'bot' && activeFolder !== '__all__' && activeFolder !== '__unfiled__'
                ? activeFolder
                : ''
        busyText = `에셋 ${totalCount}개 추가 중...`
        try {
            const batchId = nextRecentImportBatchId()
            const savedEntries: AssetEntry[] = []
            const newRecent: Array<{ path: string; name: string }> = []
            for (let i = 0; i < totalCount; i++) {
                if (opTargetChanged(op)) return
                const f = await getItem(i)
                busyText = `에셋 저장 중 (${i + 1}/${totalCount}) · ${f.name}`
                const savedPath = await saveAsset(f.data)
                const ext = f.name.split('.').pop()?.toLowerCase() || inferAssetExtension([f.name, savedPath], f.data)
                const assetName =
                    pinnedMode === 'emotion'
                        ? f.name.replace(/\.(png|jpe?g|webp|gif|avif|svg)$/i, '') || f.name
                        : f.name
                savedEntries.push([assetName, savedPath, ext])
                newRecent.push({ path: savedPath, name: assetName })
            }
            if (opTargetChanged(op) || savedEntries.length === 0) return
            pushUndoSnapshot(`에셋 ${savedEntries.length}개 추가`)
            const baseLen = rawAssets.length
            const nextAssets: AssetEntry[] = [
                ...rawAssets.map((a): AssetEntry => [a[0], a[1], a[2]]),
                ...savedEntries,
            ]
            let nextFolders = folderState
            if (pinnedTargetFolder) {
                const addedIdxs = savedEntries.map((_, offset) => baseLen + offset)
                nextFolders = assignAssetsToFolder(nextFolders, nextAssets, addedIdxs, pinnedTargetFolder)
            }
            commitAssets(nextAssets, nextFolders)
            pushRecentRecords(newRecent, batchId)
            justImportedCount = savedEntries.length
            showToast(`에셋 ${savedEntries.length}개를 추가했어요`)
        } catch (err) {
            alertError(`에셋 추가 실패: ${err}`)
        } finally {
            endOp()
        }
    }

    async function handleDeleteSelected() {
        if (opBusy) {
            showToast('다른 작업이 진행 중이에요. 끝난 뒤 다시 눌러 주세요')
            return
        }
        const indices = Array.from(selectedIndices)
        if (indices.length === 0) return
        const amCount =
            activeMode === 'bot'
                ? indices.filter((i) => rawAssets[i] && isAssetMaidProtectedAsset(rawAssets[i][0])).length
                : 0
        if (amCount > 0) {
            const amOk = await alertConfirm(
                `이 중 ${amCount}개는 에셋메이드(Asset Maid) 그림이에요.\n채팅에서 쓰고 있으면 그 채팅 그림이 깨져요!\n안 쓰는 그림만 지우려면 에셋메이드의 '저장공간 정리'를 쓰는 게 안전해요.\n\n그래도 지울까요?`
            )
            if (!amOk) return
        }
        const ok = await alertConfirm(`선택한 에셋 ${indices.length}개를 삭제할까요? (되돌리기 가능)`)
        if (!ok) return
        pushUndoSnapshot(`에셋 ${indices.length}개 삭제`)
        const nextAssets = removeAssetIndices(rawAssets, indices)
        commitAssets(nextAssets)
        clearSelection()
        showToast(`${indices.length}개를 삭제했어요`)
    }

    // ------------------------------------------------------------------ Streaming ZIP64 + Manifest Export / Import (A2, A3)

    let pendingZipImport = $state<{
        pinnedKey: string
        files: Array<{ name: string; key: string; ext: string; folder: string }>
        folders: string[]
        failed: string[]
        hasManifest: boolean
        duplicateCount: number
        policy: 'skip' | 'rename' | 'overwrite'
    } | null>(null)

    async function handleExportZip() {
        const indices = activeTargetIndices()
        if (indices.length === 0) {
            showToast('내보낼 에셋이 없어요')
            return
        }
        const isPartialSelection = selectedIndices.size > 0
        busyText = `ZIP 백업 준비 중 (0/${indices.length})...`
        try {
            const baseLabel =
                activeMode === 'module'
                    ? (targetModule?.name || 'module')
                    : activeMode === 'emotion'
                      ? `${targetChar?.name || 'char'}_emotions`
                      : (targetChar?.name || 'assets')
            const usedFolderSet = new Set<string>()
            for (const idx of indices) {
                const entry = rawAssets[idx]
                if (!entry) continue
                const f = folderOfAsset(folderState, entry)
                if (f) usedFolderSet.add(f)
            }
            const exportFolders = isPartialSelection ? Array.from(usedFolderSet).sort() : folderState.folders
            const { blob, count, failed } = await buildAssetZipBlob({
                items: indices.map((idx) => {
                    const entry = rawAssets[idx]
                    return {
                        name: entry[0],
                        ext: inferAssetExtension(entry),
                        folder: folderOfAsset(folderState, entry),
                        readBytes: async () => {
                            if (!entry[1]) return null
                            const data = await readImage(entry[1])
                            return data && data.length > 0 ? new Uint8Array(data) : null
                        },
                    }
                }),
                folders: exportFolders,
                sourceLabel: baseLabel,
                onProgress: (done, total, cur) => {
                    busyText = `ZIP 묶는 중 (${done}/${total}) ${cur}`
                },
            })
            if (count === 0) {
                showToast('읽을 수 있는 에셋 파일이 없어요')
                return
            }
            const outBytes = new Uint8Array(await blob.arrayBuffer())
            const suffix = isPartialSelection ? `selected_${count}` : `assets_${count}`
            await downloadFile(`${baseLabel.replace(/[\\/:*?"<>|]/g, '_')}_${suffix}.zip`, outBytes)
            showToast(
                failed.length > 0
                    ? `${count}개 ZIP 저장 완료 (${failed.length}개 건너뜀)`
                    : `${isPartialSelection ? `선택한 ${count}개` : `에셋 ${count}개`}를 ZIP(폴더 매니페스트 포함)으로 저장했어요`
            )
        } catch (err) {
            alertError(`ZIP 내보내기 실패: ${err}`)
        } finally {
            busyText = ''
        }
    }

    function triggerZipImport() {
        if (opBusy) {
            showToast('다른 작업이 진행 중이에요. 끝난 뒤 다시 눌러 주세요')
            return
        }
        const pinnedKey = scopeKey
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.zip,application/zip'
        input.onchange = async () => {
            const file = input.files?.[0]
            if (!file) return
            if (scopeKey !== pinnedKey) {
                showToast('파일 선택 중 대상이 바뀌어 ZIP 불러오기를 취소했어요')
                return
            }
            await handleImportZipBlob(file)
        }
        input.click()
    }

    async function handleImportZipBlob(blob: Blob) {
        const op = beginOp()
        if (!op) return
        const pinnedMode = activeMode
        busyText = 'ZIP 목차(중앙 디렉터리) 읽는 중...'
        try {
            let manifestBytes: Uint8Array | null = null
            const stored: Array<{ path: string; filename: string; key: string; ext: string }> = []
            const failed: string[] = []
            let count = 0

            const { skipped } = await forEachZipEntry(
                blob,
                async (path, bytes) => {
                    if (scopeKey !== op.key) return
                    const filename = path.split('/').pop() || ''
                    if (!filename) return
                    if (path === ZIP_MANIFEST_NAME) {
                        manifestBytes = bytes
                        return
                    }
                    if (ZIP_META_FILE_NAMES.has(filename)) return
                    try {
                        const key = await saveAsset(bytes)
                        const ext = filename.split('.').pop()?.toLowerCase() || inferAssetExtension([filename, key], bytes)
                        stored.push({ path, filename, key, ext })
                        count++
                    } catch {
                        failed.push(filename)
                    }
                },
                (done, total, currentName) => {
                    const pct = total > 0 ? Math.round((done / total) * 100) : 0
                    busyText = `ZIP 불러오는 중 ${pct}% (${count}개) · ${currentName.split('/').pop() || ''}`
                }
            )
            if (opTargetChanged(op)) return
            failed.push(...skipped)

            const manifest = parseZipManifest(manifestBytes)
            const files = stored.map((item) => {
                const m = manifest?.byPath.get(item.path)
                const rawSubfolder = !m && item.path.includes('/') ? item.path.split('/').slice(0, -1).pop() || '' : ''
                const baseName = m ? m.name : item.filename
                return {
                    name:
                        pinnedMode === 'emotion' && !m
                            ? baseName.replace(/\.(png|jpe?g|webp|gif|avif|svg)$/i, '') || baseName
                            : baseName,
                    key: item.key,
                    ext: item.ext,
                    folder: m?.folder || rawSubfolder,
                }
            })

            const existingNames = new Set(rawAssets.map((a) => a[0]))
            const duplicateCount = files.filter((f) => existingNames.has(f.name)).length

            if (duplicateCount > 0) {
                pendingZipImport = {
                    pinnedKey: op.key,
                    files,
                    folders: manifest?.folders ?? [],
                    failed,
                    hasManifest: Boolean(manifest),
                    duplicateCount,
                    policy: 'skip',
                }
            } else {
                applyZipImportFiles(files, manifest?.folders ?? [], failed, 'rename', op.key)
            }
        } catch (err) {
            alertError(`ZIP 불러오기 실패: ${err}`)
        } finally {
            endOp()
        }
    }

    function applyZipImportFiles(
        files: Array<{ name: string; key: string; ext: string; folder: string }>,
        manifestFolders: string[],
        failed: string[],
        policy: 'skip' | 'rename' | 'overwrite',
        expectedScopeKey?: string
    ) {
        if (expectedScopeKey && expectedScopeKey !== scopeKey) {
            pendingZipImport = null
            showToast('대상이 바뀌어 ZIP 적용을 취소했어요')
            return
        }
        pushUndoSnapshot(`ZIP ${files.length}개 불러오기`)
        const nextAssets = rawAssets.map((a): AssetEntry => [a[0], a[1], a[2]])
        let nextFolders: AssetFolderState = {
            folders: Array.from(new Set([...folderState.folders, ...manifestFolders])).sort((a, b) => a.localeCompare(b)),
            map: { ...folderState.map },
            collapsed: { ...folderState.collapsed },
        }
        const nameToIdx = new Map<string, number>()
        const existingNames = new Set<string>()
        nextAssets.forEach((a, i) => {
            existingNames.add(a[0])
            if (!nameToIdx.has(a[0])) nameToIdx.set(a[0], i)
        })

        let added = 0
        let overwritten = 0
        let skippedCount = 0
        const batchId = nextRecentImportBatchId()
        const newRecent: Array<{ path: string; name: string }> = []

        for (const f of files) {
            let finalName = f.name
            if (existingNames.has(f.name)) {
                if (policy === 'skip') {
                    skippedCount++
                    continue
                }
                if (policy === 'overwrite') {
                    const idx = nameToIdx.get(f.name)
                    if (idx !== undefined) {
                        nextAssets[idx] = [f.name, f.key, f.ext]
                        overwritten++
                    }
                } else {
                    finalName = getUniqueAssetName(existingNames, f.name)
                    existingNames.add(finalName)
                    nameToIdx.set(finalName, nextAssets.length)
                    nextAssets.push([finalName, f.key, f.ext])
                    added++
                }
            } else {
                existingNames.add(f.name)
                nameToIdx.set(f.name, nextAssets.length)
                nextAssets.push([f.name, f.key, f.ext])
                added++
            }
            newRecent.push({ path: f.key, name: finalName })
            const targetFolder = f.folder || (assetSection === 'bot' && activeFolder !== '__all__' && activeFolder !== '__unfiled__' ? activeFolder : '')
            if (targetFolder) {
                if (!nextFolders.folders.includes(targetFolder)) {
                    nextFolders.folders = [...nextFolders.folders, targetFolder].sort((a, b) => a.localeCompare(b))
                }
                nextFolders.map[finalName] = targetFolder
            }
        }

        commitAssets(nextAssets, nextFolders)
        pushRecentRecords(newRecent, batchId)
        justImportedCount = added + overwritten
        pendingZipImport = null
        showToast(
            `ZIP 완료 · 추가 ${added}${overwritten ? `, 덮어씀 ${overwritten}` : ''}${skippedCount ? `, 건너뜀 ${skippedCount}` : ''}${failed.length ? `, 실패 ${failed.length}` : ''}`
        )
    }

    // ------------------------------------------------------------------ Copy / Paste & Direct Bot <-> Module Send Sheet (P1-4)

    function handleCopySelected() {
        const indices = activeTargetIndices()
        if (indices.length === 0) return
        const n = copyAssetsToClipboard(rawAssets, indices, folderState)
        clipboardCount = getClipboardAssetCount()
        showToast(`에셋 ${n}개(폴더 포함)를 클립보드에 복사했어요`)
    }

    function handlePasteClipboard() {
        if (clipboardCount === 0) {
            showToast('복사해 둔 에셋이 없어요')
            return
        }
        pushUndoSnapshot('에셋 붙여넣기')
        const nextAssets = rawAssets.map((a): AssetEntry => [a[0], a[1], a[2]])
        const beforeLen = nextAssets.length
        const res = pasteClipboardAssets(nextAssets, 'rename', folderState)
        const addedRecords = nextAssets.slice(beforeLen).map((a) => ({ path: a[1] ?? '', name: a[0] }))
        commitAssets(nextAssets, res.nextFolderState ?? folderState)
        pushRecentRecords(addedRecords)
        showToast(`붙여넣기 완료 (추가 ${res.added}개)`)
    }

    // Direct Transfer Sheet State
    let showTransferSheet = $state(false)
    let transferDestType = $state<'bot' | 'emotion' | 'module'>('module')
    let transferSearchQuery = $state('')
    let transferDestCharIdx = $state(0)
    let transferDestModuleId = $state('')
    let transferActionMode = $state<'copy' | 'move'>('copy')
    let transferUsePrefix = $state(false)
    let transferPrefix = $state('')
    let transferDuplicatePolicy = $state<DuplicateTransferPolicy>('rename')
    let transferIncludeFolders = $state(true)
    let transferSkipSameFile = $state(false)

    function openTransferSheet() {
        showToolsSheet = false
        const srcLabel =
            activeMode === 'module'
                ? (targetModule?.name || 'module')
                : (targetChar?.name || 'char')
        transferPrefix = `${srcLabel}_`
        transferUsePrefix = false
        transferActionMode = 'copy'
        transferDuplicatePolicy = 'rename'
        transferIncludeFolders = true
        transferSkipSameFile = false
        transferSearchQuery = ''

        if (activeMode === 'module') {
            transferDestType = 'bot'
            const firstCharIdx = (DBState.db.characters ?? []).findIndex((c) => c && c.type === 'character')
            transferDestCharIdx = firstCharIdx >= 0 ? firstCharIdx : 0
        } else {
            if ((DBState.db.modules?.length ?? 0) > 0) {
                transferDestType = 'module'
                transferDestModuleId = DBState.db.modules[0].id
            } else {
                transferDestType = 'bot'
                const otherIdx = (DBState.db.characters ?? []).findIndex(
                    (c, idx) => c && c.type === 'character' && idx !== pickedCharIdx
                )
                transferDestCharIdx = otherIdx >= 0 ? otherIdx : pickedCharIdx
            }
        }
        showTransferSheet = true
    }

    let transferCandidateBots = $derived.by(() => {
        const q = transferSearchQuery.trim().toLowerCase()
        const list: Array<{ idx: number; name: string; count: number; isSameScope: boolean }> = []
        ;(DBState.db.characters ?? []).forEach((c, idx) => {
            if (!c || c.type !== 'character') return
            const name = c.name || `캐릭터 #${idx + 1}`
            if (q && !name.toLowerCase().includes(q)) return
            const isSameScope =
                (transferDestType === 'bot' && activeMode === 'bot' && idx === pickedCharIdx) ||
                (transferDestType === 'emotion' && activeMode === 'emotion' && idx === pickedCharIdx)
            const count =
                transferDestType === 'emotion'
                    ? ((c as character).emotionImages?.length ?? 0)
                    : ((c as character).additionalAssets?.length ?? 0)
            list.push({ idx, name, count, isSameScope })
        })
        return list
    })

    let transferCandidateModules = $derived.by(() => {
        const q = transferSearchQuery.trim().toLowerCase()
        return (DBState.db.modules ?? [])
            .filter((m) => m && (!q || (m.name || '').toLowerCase().includes(q)))
            .map((m) => ({
                id: m.id,
                name: m.name || m.id,
                count: m.assets?.length ?? 0,
                isSameScope: activeMode === 'module' && m.id === pickedModuleId,
            }))
    })

    async function executeDirectTransfer() {
        const indices = activeTargetIndices()
        if (indices.length === 0) {
            showToast('보낼 에셋이 없어요')
            return
        }

        const isSameTarget =
            (transferDestType === 'bot' && activeMode === 'bot' && transferDestCharIdx === pickedCharIdx) ||
            (transferDestType === 'emotion' && activeMode === 'emotion' && transferDestCharIdx === pickedCharIdx) ||
            (transferDestType === 'module' && activeMode === 'module' && transferDestModuleId === pickedModuleId)
        if (isSameTarget) {
            showToast('현재 열려 있는 같은 대상으로는 보낼 수 없어요')
            return
        }

        let destOwner: AssetOwner | null = null
        let destEntries: AssetEntry[] = []
        let destIsEmotion = false
        let destScopeKey = ''
        let destLabel = ''

        if (transferDestType === 'bot' || transferDestType === 'emotion') {
            const c = DBState.db.characters?.[transferDestCharIdx]
            if (!c || c.type !== 'character') {
                showToast('대상 캐릭터를 선택해 주세요')
                return
            }
            destOwner = c as AssetOwner
            destIsEmotion = transferDestType === 'emotion'
            destEntries = destIsEmotion
                ? emotionTuplesToAssetEntries((c as character).emotionImages)
                : (((c as character).additionalAssets ?? []) as AssetEntry[])
            destScopeKey = destIsEmotion ? `emo:${(c as character).chaId}` : `char:${(c as character).chaId}`
            destLabel = `${c.name}${destIsEmotion ? ' (감정)' : ''}`
        } else {
            const m = (DBState.db.modules ?? []).find((mod) => mod.id === transferDestModuleId)
            if (!m) {
                showToast('대상 모듈을 선택해 주세요')
                return
            }
            destOwner = m as AssetOwner
            destEntries = (m.assets ?? []) as AssetEntry[]
            destScopeKey = `mod:${m.id}`
            destLabel = m.name || '모듈'
        }

        if (transferActionMode === 'move') {
            const ok = await alertConfirm(
                `에셋 ${indices.length}개를 "${destLabel}"(으)로 이동(원본에서 잘라내기)할까요? (되돌리기 가능)`
            )
            if (!ok) return
        }

        const destFolders = loadAssetFoldersFromOwner(destOwner, destEntries, destScopeKey, destIsEmotion)

        // Push undo snapshots on BOTH target and source scopes so either side can safely undo!
        if (destScopeKey) {
            getScopedUndoStack(destScopeKey).push(`전송 받기 (${indices.length}개)`, {
                assets: destEntries.map((a) => [a[0], a[1], a[2]]),
                folders: cloneAssetFolderState(destFolders),
            })
        }
        if (transferActionMode === 'move') {
            pushUndoSnapshot(`"${destLabel}"(으)로 ${indices.length}개 이동`)
        }

        const res = transferAssetsBetweenCollections(
            rawAssets,
            indices,
            folderState,
            destEntries,
            destFolders,
            {
                mode: transferActionMode,
                prefix: transferUsePrefix ? transferPrefix : '',
                duplicatePolicy: transferDuplicatePolicy,
                includeFolders: transferIncludeFolders,
                skipIdenticalPath: transferSkipSameFile,
            }
        )

        // Persist target
        const cleanedDestFolders = pruneFolderMapForAssets(res.nextTargetFolders, res.nextTargetEntries)
        if (transferDestType === 'bot') {
            const c = destOwner as character
            c.additionalAssets = res.nextTargetEntries.map((a): [string, string, string] => [
                a[0],
                a[1],
                inferAssetExtension(a),
            ])
            writeAssetFoldersToOwner(destOwner, cleanedDestFolders, false)
            markCharacterDirtyByIndex(DBState.db.characters, transferDestCharIdx)
        } else if (transferDestType === 'emotion') {
            const c = destOwner as character
            c.emotionImages = assetEntriesToEmotionTuples(res.nextTargetEntries)
            writeAssetFoldersToOwner(destOwner, cleanedDestFolders, true)
            markCharacterDirtyByIndex(DBState.db.characters, transferDestCharIdx)
        } else {
            const m = destOwner as RisuModule
            m.assets = res.nextTargetEntries.map((a): [string, string, string] => [
                a[0],
                a[1],
                inferAssetExtension(a),
            ])
            writeAssetFoldersToOwner(destOwner, cleanedDestFolders, false)
            moduleUpdate()
        }

        if (destScopeKey && res.transferredRecords.length > 0) {
            recordScopedRecentImports(destScopeKey, res.transferredRecords)
            recentLogVersion++
        }

        // Persist source if moved
        if (transferActionMode === 'move' && res.movedRemoved > 0) {
            commitAssets(res.nextSourceEntries, res.nextSourceFolders)
            clearSelection()
        }

        showTransferSheet = false
        showToast(
            `"${destLabel}"에 ${transferActionMode === 'move' ? '이동' : '복사'} 완료 · 추가 ${res.added}${
                res.overwritten ? `, 덮어씀 ${res.overwritten}` : ''
            }${res.skipped ? `, 건너뜀 ${res.skipped}` : ''}`
        )
    }

    // ------------------------------------------------------------------ Complete Batch Rename Sheet (P1-3, A6)

    let showRenameSheet = $state(false)
    let renameMode = $state<BatchRenameMode>('replace')
    // replace
    let renameFind = $state('')
    let renameReplace = $state('')
    let renameCaseSensitive = $state(true)
    let renameUseRegex = $state(false)
    let renameKeepExt = $state(true)
    let renameAllowDuplicates = $state(false)
    // prefixSuffix
    let renamePrefix = $state('')
    let renameSuffix = $state('')
    let renameRemovePrefix = $state('')
    let renameRemoveSuffix = $state('')
    // sequential
    let renameSeqBase = $state('')
    let renameSeqStart = $state(1)
    let renameSeqPad = $state(1)
    let renameSeqSep = $state<SequentialSeparator>('_')
    let renameStripOldNumber = $state(true)
    // randomSet
    let renameRandomDir = $state<'toSame' | 'toNumbered'>('toSame')
    let renameRandomSep = $state<SequentialSeparator>('.')
    // smartClean
    let cleanSpacesToUnder = $state(false)
    let cleanUnderToSpace = $state(false)
    let cleanDupSeps = $state(true)
    let cleanDoubleExt = $state(true)
    let cleanCopyTag = $state(true)
    let cleanLower = $state(false)
    // references
    let renameAlsoUpdateRefs = $state(true)

    let detectedAffixes = $derived.by(() => {
        if (!showRenameSheet) return { commonPrefix: '', commonSuffix: '', sampleStemCount: 0 }
        return detectCommonAffixes(rawAssets, activeTargetIndices())
    })

    let renameRegexError = $derived.by(() => {
        if (!showRenameSheet) return ''
        return validateBatchRenameRegex({
            mode: renameMode,
            find: renameFind,
            useRegex: renameUseRegex,
            caseSensitive: renameCaseSensitive,
        })
    })

    let effectiveAllowDuplicateNames = $derived(
        renameAllowDuplicates || (renameMode === 'randomSet' && renameRandomDir === 'toSame')
    )

    let renamePlan = $derived.by(() => {
        if (!showRenameSheet || renameRegexError) return []
        return buildBatchRenamePlan(rawAssets, activeTargetIndices(), {
            mode: renameMode,
            find: renameFind,
            replaceWith: renameReplace,
            caseSensitive: renameCaseSensitive,
            useRegex: renameUseRegex,
            keepExtension: renameKeepExt,
            allowDuplicateNames: effectiveAllowDuplicateNames,
            prefix: renamePrefix,
            suffix: renameSuffix,
            removePrefix: renameRemovePrefix,
            removeSuffix: renameRemoveSuffix,
            seqBase: renameSeqBase,
            seqStart: renameSeqStart,
            seqPad: renameSeqPad,
            seqSeparator: renameSeqSep,
            stripTrailingNumber: renameStripOldNumber,
            randomDirection: renameRandomDir,
            randomSeparator: renameRandomSep,
            cleanSpacesToUnderscore: cleanSpacesToUnder,
            cleanUnderscoreToSpace: cleanUnderToSpace,
            cleanDuplicateSeparators: cleanDupSeps,
            cleanDoubleExtension: cleanDoubleExt,
            cleanCopySuffix: cleanCopyTag,
            cleanToLowerCase: cleanLower,
        })
    })

    let renameCollisionReport = $derived.by(() =>
        detectRenameCollisions(rawAssets, renamePlan, {
            allowDuplicateNames: effectiveAllowDuplicateNames,
        })
    )

    function applyRenameSheet() {
        if (renameRegexError) {
            showToast(renameRegexError)
            return
        }
        if (renamePlan.length === 0) {
            showToast('바뀔 이름이 없어요')
            return
        }
        if (renameCollisionReport.hasCollisions) {
            showToast('이름이 겹치는 항목이 있어요 (의도한 랜덤 세트라면 동명 허용을 켜 주세요)')
            return
        }
        const willUpdateRefs = Boolean(
            renameAlsoUpdateRefs && activeMode !== 'emotion' && targetOwner && !effectiveAllowDuplicateNames
        )
        pushUndoSnapshot(`일괄 이름 변경 (${renamePlan.length}개)`, willUpdateRefs)
        const nextAssets = rawAssets.map((a): AssetEntry => [a[0], a[1], a[2]])
        const changed = applyBatchRenamePlan(nextAssets, renamePlan)
        const nextFolders = syncFolderMapOnRename(folderState, renamePlan, rawAssets)
        let refUpdated = 0
        if (willUpdateRefs && targetOwner) {
            for (const item of renamePlan) {
                refUpdated += replaceAssetReferences(targetOwner, item.oldName, item.newName)
            }
        }
        commitAssets(nextAssets, nextFolders)
        showRenameSheet = false
        showToast(refUpdated > 0 ? `${changed}개 이름 변경 · 참조 ${refUpdated}곳 함께 수정` : `${changed}개 이름을 바꿨어요`)
    }

    // ------------------------------------------------------------------ Folder Sheet (with Undo Snapshots P1-5)

    let showFolderSheet = $state(false)
    let newFolderName = $state('')
    let renamingFolder: string | null = $state(null)
    let renameFolderInput = $state('')

    function handleCreateFolder() {
        const clean = newFolderName.trim()
        if (!clean) return
        if (folderState.folders.includes(clean)) {
            showToast('이미 같은 이름의 폴더가 있어요')
            return
        }
        pushUndoSnapshot(`폴더 생성: ${clean}`)
        persistFoldersOnly(createAssetFolder(folderState, clean))
        newFolderName = ''
        showToast(`폴더 "${clean}"를 만들었어요`)
    }

    function handleMoveSelectedToFolder(folderName: string | null) {
        const indices = Array.from(selectedIndices)
        if (indices.length === 0) return
        pushUndoSnapshot(folderName ? `폴더 이동: ${folderName}` : '폴더 해제')
        persistFoldersOnly(assignAssetsToFolder(folderState, rawAssets, indices, folderName))
        showFolderSheet = false
        clearSelection()
        showToast(folderName ? `${indices.length}개를 "${folderName}"로 옮겼어요` : `${indices.length}개를 미분류로 옮겼어요`)
    }

    function handleConfirmRenameFolder() {
        if (!renamingFolder) return
        const clean = renameFolderInput.trim()
        if (!clean || clean === renamingFolder) {
            renamingFolder = null
            renameFolderInput = ''
            return
        }
        if (folderState.folders.includes(clean)) {
            showToast('이미 같은 이름의 폴더가 있어요')
            return
        }
        const prev = renamingFolder
        pushUndoSnapshot(`폴더 이름 변경: ${prev} → ${clean}`)
        persistFoldersOnly(renameAssetFolder(folderState, prev, clean))
        if (activeFolder === prev) activeFolder = clean
        renamingFolder = null
        renameFolderInput = ''
        showToast(`폴더 이름을 "${clean}"(으)로 바꿨어요`)
    }

    async function handleDeleteFolder(name: string) {
        const ok = await alertConfirm(`"${name}" 폴더를 삭제할까요? (안의 에셋은 지워지지 않고 미분류로 남아요 · 되돌리기 가능)`)
        if (!ok) return
        pushUndoSnapshot(`폴더 삭제: ${name}`)
        persistFoldersOnly(deleteAssetFolder(folderState, name))
        if (activeFolder === name) activeFolder = '__all__'
        showToast(`폴더 "${name}"를 삭제했어요`)
    }

    // ------------------------------------------------------------------ Tools Sheet (Selection & Folder Scope Respected! P0-1)

    let showToolsSheet = $state(false)
    let duplicateReport = $state<(DuplicateAnalysis & { pinnedKey?: string }) | null>(null)
    let showDuplicateSheet = $state(false)

    async function runDuplicateScan(deepHash: boolean) {
        showToolsSheet = false
        const targetIdxs = activeTargetIndices()
        if (targetIdxs.length === 0) {
            showToast('검사할 에셋이 없어요')
            return
        }
        const skipAm = activeMode === 'bot' && assetSection !== 'am'
        if (!deepHash) {
            duplicateReport = { ...findDuplicateAssets(rawAssets, skipAm, targetIdxs), pinnedKey: scopeKey }
            showDuplicateSheet = true
            return
        }
        const op = beginOp()
        if (!op) return
        busyText = `같은 파일(SHA-256 해시) 검사 중 (0/${targetIdxs.length})...`
        try {
            const res = await findDuplicateAssetsByContent(
                rawAssets,
                async (p) => {
                    const data = await readImage(p)
                    return data ? new Uint8Array(data) : null
                },
                skipAm,
                (done, total) => { busyText = `파일 해시 검사 중 (${done}/${total})...` },
                targetIdxs
            )
            if (opTargetChanged(op)) return
            duplicateReport = { ...res, pinnedKey: op.key }
            showDuplicateSheet = true
        } finally {
            endOp()
        }
    }

    function applyRemoveDuplicates() {
        if (!duplicateReport || duplicateReport.duplicateIndices.length === 0) return
        if (duplicateReport.pinnedKey && duplicateReport.pinnedKey !== scopeKey) {
            showDuplicateSheet = false
            showToast('대상이 바뀌어 중복 정리를 취소했어요')
            return
        }
        const dropSet = new Set(duplicateReport.duplicateIndices)
        pushUndoSnapshot(`중복 파일 ${duplicateReport.duplicateIndices.length}개 정리`)
        const nextAssets = removeAssetIndices(rawAssets, duplicateReport.duplicateIndices)
        commitAssets(nextAssets)
        if (selectedIndices.size > 0) {
            // Re-index remaining selection cleanly or clear
            const nextSel = new Set<number>()
            let newIdx = 0
            for (let oldIdx = 0; oldIdx < rawAssets.length + dropSet.size; oldIdx++) {
                if (dropSet.has(oldIdx)) continue
                if (selectedIndices.has(oldIdx)) nextSel.add(newIdx)
                newIdx++
            }
            selectedIndices = nextSel
        }
        const removedCount = duplicateReport.duplicateIndices.length
        showDuplicateSheet = false
        showToast(`같은 파일 ${removedCount}개를 정리했어요`)
    }

    function selectUnusedAssets() {
        showToolsSheet = false
        if (!targetOwner || activeMode === 'emotion') {
            showToast('감정 이미지는 감정 이름으로 자동 매칭되어 미사용 검사를 하지 않아요')
            return
        }
        const scopeIdxs = activeTargetIndices()
        const unused = findUnusedAssetIndices(targetOwner, rawAssets, scopeIdxs)
        if (unused.length === 0) {
            showToast('현재 범위에서 안 쓰는 에셋이 없어요!')
            return
        }
        selectedIndices = new Set(unused)
        selectMode = true
        showToast(`안 쓰는 에셋 ${unused.length}개를 선택했어요 (확인 후 지우거나 옮기세요)`)
    }

    function selectSlimmingCandidates() {
        showToolsSheet = false
        const scopeIdxs = activeTargetIndices()
        const res = analyzeAssetSlimming(rawAssets, scopeIdxs)
        if (res.recommendedDropIndices.length === 0) {
            showToast('현재 범위에서 감정별로 줄일 중복 변형이 없어요')
            return
        }
        selectedIndices = new Set(res.recommendedDropIndices)
        selectMode = true
        showToast(`감정별 줄이기 후보 ${res.recommendedDropIndices.length}개(${res.groups.length}개 감정)를 선택했어요`)
    }

    function selectAllAssetMaid() {
        showToolsSheet = false
        const indices: number[] = []
        rawAssets.forEach((a, i) => {
            if (isAssetMaidProtectedAsset(a[0])) indices.push(i)
        })
        if (indices.length === 0) {
            showToast('에셋메이드 그림이 없어요')
            return
        }
        assetSection = 'am'
        selectedIndices = new Set(indices)
        selectMode = true
        showToast(`에셋메이드 그림 ${indices.length}개를 선택했어요`)
    }

    async function runMetadataCleaner() {
        showToolsSheet = false
        const scopeIdxs = activeTargetIndices()
        if (scopeIdxs.length === 0) {
            showToast('검사할 에셋이 없어요')
            return
        }
        const op = beginOp()
        if (!op) return
        const pinnedMode = activeMode
        const scopeLabel = selectedIndices.size > 0 ? `선택한 ${scopeIdxs.length}개` : `현재 목록 ${scopeIdxs.length}개`
        busyText = `${scopeLabel} 그림 메타데이터(프롬프트·Stealth) 검사 중...`
        try {
            const targets: Array<{
                index: number
                name: string
                oldPath: string
                format: 'png' | 'jpeg' | 'webp'
                bytes: Uint8Array
                hasAlpha: boolean
                stealthRgb: boolean
            }> = []
            let skippedAnimated = 0
            for (let step = 0; step < scopeIdxs.length; step++) {
                if (opTargetChanged(op)) return
                const i = scopeIdxs[step]
                const a = rawAssets[i]
                if (!a || !a[1] || (pinnedMode === 'bot' && isAssetMaidProtectedAsset(a[0]))) continue
                const ext = inferAssetExtension(a)
                if (!['png', 'jpg', 'jpeg', 'webp'].includes(ext)) continue
                busyText = `메타데이터 검사 중 (${step + 1}/${scopeIdxs.length}) · ${a[0]}`
                const bytes = await readImage(a[1])
                if (!bytes) continue
                const u8 = new Uint8Array(bytes)
                const rep = await inspectImageMetadataDeep(u8)
                if (!rep.supported || !rep.hasMetadata || rep.format === 'unknown') continue
                if (rep.animated) { skippedAnimated++; continue }
                targets.push({
                    index: i,
                    name: a[0],
                    oldPath: a[1],
                    format: rep.format,
                    bytes: u8,
                    hasAlpha: rep.hasAlpha,
                    stealthRgb: rep.stealthRgb,
                })
            }
            if (opTargetChanged(op)) return
            busyText = ''
            if (targets.length === 0) {
                showToast(
                    skippedAnimated > 0
                        ? `${scopeLabel} 중 프롬프트 메타데이터 없음 (움짤 ${skippedAnimated}개 건너뜀)`
                        : `${scopeLabel} 중 메타데이터가 남은 그림이 없어요!`
                )
                return
            }
            const ok = await alertConfirm(
                `${scopeLabel} 중 그림 ${targets.length}개에 프롬프트/EXIF/Stealth 메타데이터가 남아 있어요.\n이름·폴더는 그대로 두고 깨끗하게 다시 저장할까요? (webp·jpg 화질 95%)`
            )
            if (!ok || opTargetChanged(op)) return

            const replacements: Array<{ index: number; oldPath: string; newKey: string }> = []
            for (let i = 0; i < targets.length; i++) {
                if (opTargetChanged(op)) return
                const t = targets[i]
                busyText = `메타데이터 지우는 중 (${i + 1}/${targets.length}) · ${t.name}`
                const cleanBytes = await reencodeCleanImageBytes(t.bytes, t.format, {
                    hasAlpha: t.hasAlpha,
                    stealthRgb: t.stealthRgb,
                })
                if (!cleanBytes) continue
                const newKey = await saveAsset(cleanBytes)
                replacements.push({ index: t.index, oldPath: t.oldPath, newKey })
            }
            if (opTargetChanged(op) || replacements.length === 0) return

            pushUndoSnapshot(`그림 메타데이터 ${replacements.length}개 정리`)
            const nextAssets = rawAssets.map((a): AssetEntry => [a[0], a[1], a[2]])
            let cleaned = 0
            for (const r of replacements) {
                if (nextAssets[r.index] && nextAssets[r.index][1] === r.oldPath) {
                    nextAssets[r.index][1] = r.newKey
                    cleaned++
                }
            }
            if (cleaned > 0) {
                commitAssets(nextAssets)
            }
            showToast(`${cleaned}개 그림의 메타데이터를 깨끗이 지웠어요`)
        } catch (err) {
            alertError(`메타데이터 정리 실패: ${err}`)
        } finally {
            endOp()
        }
    }

    // ------------------------------------------------------------------ Bot <-> Module Convert Sheet (Selection-aware P0-1)

    let showConvertSheet = $state(false)
    let convertName = $state('')
    let convertOnlyScoped = $state(true)
    let convertIncludeRegex = $state(true)
    let convertIncludeLore = $state(true)
    let convertIncludeBg = $state(false)

    let isFilteredSubset = $derived(filteredItems.length < partitioned.bot.length)

    function openConvertSheet() {
        const baseName = (activeMode === 'module' ? targetModule?.name : targetChar?.name) || ''
        const hasSel = selectedIndices.size > 0
        const hasScope = hasSel || isFilteredSubset
        convertOnlyScoped = true
        convertName = hasScope ? `${baseName} (분리)` : baseName
        convertIncludeRegex = !hasScope
        convertIncludeLore = !hasScope
        convertIncludeBg = false
        showConvertSheet = true
    }

    function executeConvert() {
        const scopedIndices = convertOnlyScoped ? activeTargetIndices() : undefined
        const onlyIndices = scopedIndices

        if ((activeMode === 'bot' || activeMode === 'emotion') && targetChar) {
            if (activeMode === 'emotion') {
                // Build module directly from emotion images
                const picked = (onlyIndices !== undefined ? onlyIndices.map((i) => rawAssets[i]).filter(Boolean) : rawAssets).map(
                    (a): [string, string, string] => [a[0], a[1], inferAssetExtension(a)]
                )
                const newMod: RisuModule & { extensions?: any } = {
                    name: (convertName || `${targetChar.name} 감정 모듈`).trim(),
                    description: `${targetChar.name} 감정 이미지에서 분리된 모듈 (${picked.length}개)`,
                    id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`,
                    assets: picked,
                    regex: convertIncludeRegex ? clonePlainData($state.snapshot(targetChar.customscript ?? [])) : [],
                    lorebook: convertIncludeLore ? clonePlainData($state.snapshot(targetChar.globalLore ?? [])) : [],
                    backgroundEmbedding: convertIncludeBg ? (targetChar.backgroundHTML ?? '') : '',
                }
                const pruned = pruneFolderMapForAssets(folderState, picked)
                if (Object.keys(pruned.map).length > 0 || pruned.folders.length > 0) {
                    writeAssetFoldersToOwner(newMod as AssetOwner, pruned, false)
                }
                DBState.db.modules.push(newMod)
                moduleUpdate()
                showConvertSheet = false
                showToast(`"${newMod.name}" 모듈을 만들었어요 (감정 에셋 ${picked.length}개)`)
                return
            }
            const newMod = buildModuleFromCharacter(targetChar, {
                name: convertName,
                includeRegex: convertIncludeRegex,
                includeLorebook: convertIncludeLore,
                includeBackgroundHTML: convertIncludeBg,
                onlyIndices,
            })
            DBState.db.modules.push(newMod)
            moduleUpdate()
            showConvertSheet = false
            showToast(`"${newMod.name}" 모듈을 만들었어요 (에셋 ${newMod.assets?.length ?? 0}개)`)
        } else if (activeMode === 'module' && targetModule) {
            const newChar = buildCharacterFromModule(targetModule, createBlankChar(), {
                name: convertName,
                includeRegex: convertIncludeRegex,
                includeLorebook: convertIncludeLore,
                includeBackgroundHTML: convertIncludeBg,
                onlyIndices,
            })
            DBState.db.characters.push(newChar)
            checkCharOrder()
            markCharacterDirty(newChar.chaId)
            showConvertSheet = false
            showToast(`"${newChar.name}" 캐릭터를 만들었어요 (에셋 ${newChar.additionalAssets?.length ?? 0}개)`)
        }
    }

    function handleClose() {
        if (onClose) onClose()
        else minirisuPanels.assetGod = false
    }
</script>

<!-- Stepwise Android BackLayer registration (innermost open layer handles Back first!) -->
{#if selectMode}
    <BackLayer onback={clearSelection} />
{/if}
{#if searchOpen}
    <BackLayer onback={() => { searchOpen = false; searchQuery = '' }} />
{/if}
{#if folderMenuOpen}
    <BackLayer onback={() => { folderMenuOpen = false }} />
{/if}

<div class="ag-root" class:ag-fullscreen={fullscreen}>
    {#if fullscreen}
        <header class="ag-header">
            <div class="ag-header-left">
                <span class="ag-header-title">에셋의 신</span>
                <div class="ag-scope-switch">
                    <button type="button" class:active={activeMode === 'bot'} disabled={opBusy} onclick={() => { if (!opBusy) activeMode = 'bot' }}>봇 에셋</button>
                    <button type="button" class:active={activeMode === 'emotion'} disabled={opBusy} onclick={() => { if (!opBusy) activeMode = 'emotion' }}>감정</button>
                    <button type="button" class:active={activeMode === 'module'} disabled={opBusy} onclick={() => { if (!opBusy) activeMode = 'module' }}>모듈</button>
                </div>
                {#if activeMode === 'bot' || activeMode === 'emotion'}
                    <select class="ag-target-select" bind:value={pickedCharIdx} disabled={opBusy}>
                        {#each DBState.db.characters as c, idx ((c.chaId || 'c') + ':' + idx)}
                            {#if c.type === 'character'}
                                <option value={idx}>
                                    {c.name} ({activeMode === 'emotion' ? ((c as character).emotionImages?.length ?? 0) : (c.additionalAssets?.length ?? 0)})
                                </option>
                            {/if}
                        {/each}
                    </select>
                {:else}
                    <select class="ag-target-select" bind:value={pickedModuleId} disabled={opBusy}>
                        {#each DBState.db.modules as m, mIdx ((m.id || 'm') + ':' + mIdx)}
                            <option value={m.id}>{m.name} ({m.assets?.length ?? 0})</option>
                        {/each}
                    </select>
                {/if}
            </div>
            <div class="ag-header-right">
                {#if undoCount > 0}
                    <button type="button" class="ag-hit-btn" title={`되돌리기: ${undoTopLabel}`} disabled={opBusy} onclick={performUndo}>
                        되돌리기({undoCount})
                    </button>
                {/if}
                <button type="button" class="ag-icon-hit" aria-label="닫기" disabled={opBusy} onclick={handleClose}>✕</button>
            </div>
        </header>
    {/if}

    <!-- PERSISTENT MULTI-ROW WRAPPING TOP BAR (Never hides [도구]/[검색]/[폴더/정렬] in selectMode! Zero horizontal scroll on 216px sidebar!) -->
    <div class="ag-topbar">
        <div class="ag-topbar-row">
            <button
                type="button"
                class="ag-scope-trigger"
                onclick={() => { folderMenuOpen = !folderMenuOpen }}
                title="폴더 · 보기 전환"
            >
                <span class="truncate">{currentScopeTitle}</span>
                <span class="ag-caret">{folderMenuOpen ? '▴' : '▾'}</span>
            </button>

            <div class="ag-top-icons">
                <button
                    type="button"
                    class="ag-sort-chip"
                    class:active={sortOrder !== 'default'}
                    title="목록 정렬 순서 바꾸기"
                    onclick={cycleSortOrder}
                >
                    <ArrowUpDownIcon size={12} />
                    <span>{SORT_LABELS[sortOrder]}</span>
                </button>
                {#if !fullscreen && undoCount > 0}
                    <button type="button" class="ag-icon-hit" title={`되돌리기 (${undoCount}): ${undoTopLabel}`} disabled={opBusy} onclick={performUndo}>
                        <Undo2Icon size={15} />
                    </button>
                {/if}
                <button
                    type="button"
                    class="ag-icon-hit"
                    class:active={searchOpen || Boolean(searchQuery)}
                    title="에셋 이름 검색"
                    onclick={() => { searchOpen = !searchOpen; if (!searchOpen) searchQuery = '' }}
                >
                    <SearchIcon size={15} />
                </button>
                {#if !fullscreen}
                    <button
                        type="button"
                        class="ag-icon-hit"
                        title="현재 작업 상태 그대로 전체 화면 열기"
                        onclick={openFullscreenWithContext}
                    >
                        <Maximize2Icon size={15} />
                    </button>
                {/if}
            </div>
        </div>

        <div class="ag-topbar-actions">
            <button type="button" class="ag-pill-btn ag-pill-accent" disabled={opBusy} onclick={handleAddAssets}>
                +추가
            </button>
            <button
                type="button"
                class="ag-pill-btn"
                class:active={selectMode}
                onclick={() => { if (selectMode) clearSelection(); else selectMode = true }}
            >
                {selectMode ? `선택중(${selectedIndices.size})` : '선택'}
            </button>
            <button
                type="button"
                class="ag-pill-btn"
                onclick={() => { showRecentSheet = true }}
                title="최근 추가한 에셋 빠르게 고르기"
            >
                최근
            </button>
            <button
                type="button"
                class="ag-pill-btn"
                class:ag-pill-has-sel={selectedIndices.size > 0}
                onclick={() => { showToolsSheet = true }}
            >
                도구{selectedIndices.size > 0 ? `(${selectedIndices.size})` : ''}
            </button>
        </div>
    </div>

    <!-- DEDICATED WRAPPING SELECTION BAR (Zero horizontal scroll, distinct 전체 선택 / 선택 해제 / 반전 / 범위 / 최근 선택!) -->
    {#if selectMode}
        <div class="ag-select-strip">
            <div class="ag-select-btns">
                <button
                    type="button"
                    class="ag-sel-chip"
                    onclick={selectAllFilteredOnly}
                    disabled={allFilteredSelected || filteredItems.length === 0}
                >
                    전체 선택
                </button>
                <button
                    type="button"
                    class="ag-sel-chip"
                    onclick={deselectAllOnly}
                    disabled={selectedIndices.size === 0}
                >
                    선택 해제
                </button>
                <button
                    type="button"
                    class="ag-sel-chip"
                    onclick={invertFilteredSelection}
                    disabled={filteredItems.length === 0}
                >
                    반전
                </button>
                <button
                    type="button"
                    class="ag-sel-chip"
                    onclick={selectRangeBetweenEndpoints}
                    disabled={selectedIndices.size < 2}
                    title="체크된 첫 에셋과 마지막 에셋 사이를 한 번에 선택"
                >
                    범위
                </button>
                <button
                    type="button"
                    class="ag-sel-chip ag-sel-chip-recent"
                    onclick={() => { showRecentSheet = true }}
                >
                    <ClockIcon size={12} />
                    <span>최근 선택</span>
                </button>
            </div>
            <div class="ag-select-status">
                <span class="ag-sel-count">{selectedIndices.size}개 선택됨</span>
                <button type="button" class="ag-sel-close" onclick={clearSelection}>종료</button>
            </div>
        </div>
    {/if}

    <!-- Expandable Underline Search Row -->
    {#if searchOpen}
        <div class="ag-search-row">
            <input type="text" placeholder="에셋 이름 검색..." bind:value={searchQuery} />
            {#if searchQuery}
                <button type="button" class="ag-hit-btn" onclick={() => { searchQuery = '' }}>지우기</button>
            {/if}
        </div>
    {/if}

    <!-- Contextual Post-Import Strip (Right after adding files — uses scoped path-matched last batch!) -->
    {#if justImportedCount > 0 && !selectMode}
        <div class="ag-import-strip">
            <span>방금 <b>{justImportedCount}개</b> 추가됨</span>
            <div class="ag-import-actions">
                <button type="button" class="ag-link-accent" onclick={() => {
                    selectLastUploadedBatch()
                    justImportedCount = 0
                    showRenameSheet = true
                }}>이름 정리</button>
                <button type="button" class="ag-hit-btn" onclick={() => {
                    selectLastUploadedBatch()
                    justImportedCount = 0
                    showFolderSheet = true
                }}>폴더 이동</button>
                <button type="button" class="ag-icon-hit" onclick={() => { justImportedCount = 0 }}>✕</button>
            </div>
        </div>
    {/if}

    <!-- Unified Folder, Sort & View Dropdown -->
    {#if folderMenuOpen}
        <div class="ag-dropdown">
            <div class="ag-dropdown-sec">
                <button
                    type="button"
                    class="ag-dd-row"
                    class:active={assetSection === 'bot' && activeFolder === '__all__'}
                    onclick={() => { assetSection = 'bot'; activeFolder = '__all__'; folderMenuOpen = false }}
                >
                    <span>전체 {activeMode === 'emotion' ? '감정' : '에셋'} ({partitioned.bot.length})</span>
                    {#if assetSection === 'bot' && activeFolder === '__all__'}<span>✓</span>{/if}
                </button>
                <button
                    type="button"
                    class="ag-dd-row"
                    class:active={assetSection === 'bot' && activeFolder === '__unfiled__'}
                    onclick={() => { assetSection = 'bot'; activeFolder = '__unfiled__'; folderMenuOpen = false }}
                >
                    <span>미분류 ({partitioned.bot.filter(({ entry }) => !folderOfAsset(folderState, entry)).length})</span>
                    {#if assetSection === 'bot' && activeFolder === '__unfiled__'}<span>✓</span>{/if}
                </button>
                {#each folderState.folders as f, fIdx (f + ':' + fIdx)}
                    {@const fCount = partitioned.bot.filter(({ entry }) => folderOfAsset(folderState, entry) === f).length}
                    <button
                        type="button"
                        class="ag-dd-row"
                        class:active={assetSection === 'bot' && activeFolder === f}
                        onclick={() => { assetSection = 'bot'; activeFolder = f; folderMenuOpen = false }}
                    >
                        <span class="flex items-center gap-2 min-w-0">
                            <span class="ag-dot" style="background: {folderColor(f)};"></span>
                            <span class="truncate">{f} ({fCount})</span>
                        </span>
                        {#if assetSection === 'bot' && activeFolder === f}<span>✓</span>{/if}
                    </button>
                {/each}
            </div>
            {#if activeMode === 'bot' && partitioned.am.length > 0}
                <div class="ag-dropdown-sec">
                    <button
                        type="button"
                        class="ag-dd-row"
                        class:active={assetSection === 'am'}
                        onclick={() => { assetSection = 'am'; folderMenuOpen = false }}
                    >
                        <span class="text-[#e9d5ff]">에셋메이드 삽화 분리함 ({partitioned.am.length})</span>
                        {#if assetSection === 'am'}<span>✓</span>{/if}
                    </button>
                </div>
            {/if}
            <div class="ag-dropdown-sec ag-dd-sort-sec">
                <span class="ag-dd-label">목록 정렬</span>
                <div class="ag-dd-sort-chips">
                    <button type="button" class:active={sortOrder === 'default'} onclick={() => { sortOrder = 'default' }}>기본 순서</button>
                    <button type="button" class:active={sortOrder === 'recent'} onclick={() => { sortOrder = 'recent' }}>최근 추가순</button>
                    <button type="button" class:active={sortOrder === 'nameAsc'} onclick={() => { sortOrder = 'nameAsc' }}>이름 A→Z</button>
                    <button type="button" class:active={sortOrder === 'nameDesc'} onclick={() => { sortOrder = 'nameDesc' }}>이름 Z→A</button>
                </div>
            </div>
            <div class="ag-dropdown-foot">
                <button type="button" class="ag-link-accent" onclick={() => { folderMenuOpen = false; showFolderSheet = true }}>
                    + 폴더 추가 · 관리
                </button>
                <button type="button" class="ag-hit-btn" onclick={() => { viewMode = viewMode === 'grid' ? 'list' : 'grid'; folderMenuOpen = false }}>
                    {viewMode === 'grid' ? '목록형 보기' : '격자형 보기'}
                </button>
            </div>
        </div>
    {/if}

    {#if busyText}
        <div class="ag-banner">{busyText}</div>
    {/if}
    {#if toastText}
        <div class="ag-toast">{toastText}</div>
    {/if}

    <!-- RESPONSIVE 2-COLUMN (SIDEBAR) / MULTI-COLUMN (FULLSCREEN) GALLERY & SLIM LIST -->
    <div class="ag-content" class:has-dock={selectMode}>
        {#if displayedItems.length === 0}
            <div class="ag-empty">
                <ImageOffIcon size={26} />
                <span>{searchQuery ? '검색 결과가 없어요' : '등록된 에셋이 없어요'}</span>
            </div>
        {:else if viewMode === 'grid'}
            <div class="ag-photo-grid" class:ag-grid-fullscreen={fullscreen}>
                {#each displayedItems as item (item.index + ':' + item.entry[1])}
                    {@const ext = inferAssetExtension(item.entry)}
                    {@const isImg = isImageExtension(ext)}
                    {@const isSel = selectedIndices.has(item.index)}
                    {@const folder = folderOfAsset(folderState, item.entry)}
                    <button
                        type="button"
                        class="ag-photo-cell"
                        class:selected={isSel}
                        use:lazyPreview={item.entry[1]}
                        oncontextmenu={(e) => e.preventDefault()}
                        onpointerdown={(e) => onAssetPointerDown(e, item.index)}
                        onpointermove={onAssetPointerMove}
                        onpointerup={onAssetPointerUp}
                        onpointercancel={onAssetPointerCancel}
                        onclick={() => handleAssetTap(item)}
                    >
                        {#if isImg && previewUrls[item.entry[1]]}
                            <img
                                src={previewUrls[item.entry[1]]}
                                alt={item.entry[0]}
                                loading="lazy"
                                decoding="async"
                                draggable="false"
                                oncontextmenu={(e) => e.preventDefault()}
                            />
                        {:else if isVideoExtension(ext)}
                            <span class="ag-media-tag">VIDEO</span>
                        {:else if isAudioExtension(ext)}
                            <span class="ag-media-tag">AUDIO</span>
                        {:else}
                            <ImageIcon size={20} class="opacity-35" />
                        {/if}

                        {#if folder}
                            <span class="ag-folder-chip" style="color: {folderColor(folder)};">{folder}</span>
                        {/if}

                        {#if selectMode}
                            <span class="ag-check" class:checked={isSel}>{isSel ? '✓' : ''}</span>
                        {/if}

                        <div class="ag-photo-scrim">
                            <span class="ag-photo-name">{item.entry[0]}</span>
                        </div>
                    </button>
                {/each}
            </div>
        {:else}
            <div class="ag-list">
                {#each displayedItems as item (item.index + ':' + item.entry[1])}
                    {@const ext = inferAssetExtension(item.entry)}
                    {@const isImg = isImageExtension(ext)}
                    {@const isSel = selectedIndices.has(item.index)}
                    {@const folder = folderOfAsset(folderState, item.entry)}
                    <button
                        type="button"
                        class="ag-row"
                        class:selected={isSel}
                        use:lazyPreview={item.entry[1]}
                        oncontextmenu={(e) => e.preventDefault()}
                        onpointerdown={(e) => onAssetPointerDown(e, item.index)}
                        onpointermove={onAssetPointerMove}
                        onpointerup={onAssetPointerUp}
                        onpointercancel={onAssetPointerCancel}
                        onclick={() => handleAssetTap(item)}
                    >
                        {#if selectMode}
                            <span class="ag-check-inline" class:checked={isSel}>{isSel ? '✓' : ''}</span>
                        {/if}
                        <div class="ag-row-thumb">
                            {#if isImg && previewUrls[item.entry[1]]}
                                <img
                                    src={previewUrls[item.entry[1]]}
                                    alt={item.entry[0]}
                                    loading="lazy"
                                    decoding="async"
                                    draggable="false"
                                    oncontextmenu={(e) => e.preventDefault()}
                                />
                            {:else}
                                <span class="ag-media-tag">{ext.toUpperCase()}</span>
                            {/if}
                        </div>
                        <div class="ag-row-info">
                            <span class="ag-row-name">{item.entry[0]}</span>
                            <span class="ag-row-sub">
                                {ext.toUpperCase()}
                                {#if folder}
                                    · <span style="color: {folderColor(folder)};">{folder}</span>
                                {/if}
                            </span>
                        </div>
                    </button>
                {/each}
            </div>
        {/if}

        {#if filteredItems.length > visibleLimit}
            <button
                type="button"
                class="ag-load-more"
                use:autoLoadMore={{
                    hasMore: filteredItems.length > visibleLimit,
                    onLoadMore: () => { visibleLimit += 80 },
                }}
                onclick={() => { visibleLimit += 80 }}
            >
                스크롤 시 자동 로딩 ({displayedItems.length} / {filteredItems.length})
            </button>
        {/if}
    </div>

    <!-- THUMB ACTION DOCK (Zero <input> keyboard popups! Direct access to 이름 / 폴더 / 보내기 / ZIP / 도구 / 삭제!) -->
    {#if selectMode}
        <div class="ag-thumb-dock" class:ag-dock-fixed={fullscreen}>
            <div class="ag-dock-grid">
                <button type="button" onclick={() => { showRenameSheet = true }} disabled={selectedIndices.size === 0}>이름</button>
                <button type="button" onclick={() => { showFolderSheet = true }} disabled={selectedIndices.size === 0}>폴더</button>
                <button type="button" onclick={openTransferSheet} disabled={selectedIndices.size === 0}>보내기</button>
                <button type="button" onclick={() => void handleExportZip()} disabled={selectedIndices.size === 0}>ZIP</button>
                <button type="button" onclick={handleCopySelected} disabled={selectedIndices.size === 0}>복사</button>
                <button type="button" onclick={() => { showToolsSheet = true }}>도구</button>
                <button type="button" onclick={() => { showRecentSheet = true }}>최근</button>
                <button type="button" class="ag-danger" onclick={handleDeleteSelected} disabled={selectedIndices.size === 0}>삭제</button>
            </div>
        </div>
    {/if}

    <!-- DEDICATED RECENT UPLOAD SELECTION SHEET (P1-1) -->
    {#if showRecentSheet}
        <BackLayer onback={() => { showRecentSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { showRecentSheet = false }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <h3>최근 추가 에셋 선택</h3>
                    <button type="button" class="ag-icon-hit" onclick={() => { showRecentSheet = false }}>✕</button>
                </div>
                <p class="ag-help">
                    현재 대상(<b>{activeMode === 'module' ? (targetModule?.name || '모듈') : `${targetChar?.name || '캐릭터'}${activeMode === 'emotion' ? ' · 감정' : ''}`}</b>)의 고유 파일 경로로 정확히 찾아요. 다른 봇 기록이나 에셋메이드 삽화와 절대 섞이지 않아요.
                </p>

                <div class="ag-recent-presets">
                    <button
                        type="button"
                        class="ag-tool-row ag-tool-highlight"
                        disabled={lastBatchStats.total === 0}
                        onclick={selectLastUploadedBatch}
                    >
                        <span>마지막 업로드 묶음 ({lastBatchStats.inView || lastBatchStats.total}개)</span>
                        <small>현재 폴더 {lastBatchStats.inView} / 전체 {lastBatchStats.total}개</small>
                    </button>

                    {#each RECENT_MINUTE_PRESETS as mins (mins)}
                        {@const st = getMinutePresetStats(mins)}
                        <button
                            type="button"
                            class="ag-tool-row"
                            disabled={st.total === 0}
                            onclick={() => selectRecentByMinutes(mins)}
                        >
                            <span>최근 {mins}분 이내 추가</span>
                            <small>{st.inView} / 전체 {st.total}개</small>
                        </button>
                    {/each}
                </div>

                <div class="ag-recent-tail-box">
                    <div class="ag-sub-title">
                        현재 목록 끝에서 직접 N개 선택
                        <small>({assetSection === 'am' ? '에셋메이드 탭' : activeFolder === '__all__' ? '현재 섹션 전체' : activeFolder === '__unfiled__' ? '미분류' : `${activeFolder} 폴더`} 총 {folderScopedItems.length}개 기준)</small>
                    </div>
                    <div class="ag-quick-n-chips">
                        {#each [5, 10, 20, 50] as presetN (presetN)}
                            <button
                                type="button"
                                class="ag-sel-chip"
                                disabled={folderScopedItems.length === 0}
                                onclick={() => { recentDirectCountInput = presetN; selectRecentFromCurrentTail(presetN) }}
                            >
                                끝 {Math.min(presetN, folderScopedItems.length)}개
                            </button>
                        {/each}
                    </div>
                    <div class="ag-input-row mt-1">
                        <input
                            class="ag-line-input"
                            type="number"
                            inputmode="numeric"
                            min="1"
                            max={Math.max(1, folderScopedItems.length)}
                            bind:value={recentDirectCountInput}
                            onkeydown={(e) => { if (e.key === 'Enter') selectRecentFromCurrentTail() }}
                        />
                        <button
                            type="button"
                            class="ag-pill-btn ag-pill-accent shrink-0"
                            disabled={folderScopedItems.length === 0}
                            onclick={() => selectRecentFromCurrentTail()}
                        >
                            {Math.min(Math.max(1, Number(recentDirectCountInput) || 1), folderScopedItems.length)}개 선택
                        </button>
                    </div>
                </div>
            </div>
        </div>
    {/if}

    <!-- SINGLE-TAP DETAIL & INLINE EDIT GLASS SHEET (P1-5: File Replace + Unsaved Edit Guard) -->
    {#if detailTarget}
        {@const curEntry = rawAssets[detailTarget.index]}
        {@const curFolder = curEntry ? folderOfAsset(folderState, curEntry) : ''}
        <BackLayer onback={() => void requestCloseDetailSheet()} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => void requestCloseDetailSheet()}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <div class="flex items-center gap-2">
                        <button type="button" class="ag-hit-btn" onclick={() => void stepDetailAsset(-1)}>‹ 이전</button>
                        <button type="button" class="ag-hit-btn" onclick={() => void stepDetailAsset(1)}>다음 ›</button>
                    </div>
                    <button type="button" class="ag-icon-hit" onclick={() => void requestCloseDetailSheet()}>✕</button>
                </div>

                {#if isVideoExtension(detailTarget.ext) && detailTarget.url}
                    <!-- svelte-ignore a11y_media_has_caption -->
                    <video src={detailTarget.url} controls playsinline class="w-full max-h-[40dvh] bg-black"></video>
                {:else if isAudioExtension(detailTarget.ext) && detailTarget.url}
                    <audio src={detailTarget.url} controls class="w-full my-2"></audio>
                {/if}

                <div class="ag-detail-top">
                    {#if !isVideoExtension(detailTarget.ext) && !isAudioExtension(detailTarget.ext)}
                        <button
                            type="button"
                            class="ag-detail-thumb"
                            onclick={() => { if (detailTarget?.url && isImageExtension(detailTarget.ext)) openImageQuickZoom(detailTarget.url) }}
                            title="탭하여 크게 보기"
                        >
                            {#if detailTarget.url && isImageExtension(detailTarget.ext)}
                                <img src={detailTarget.url} alt={detailTarget.oldName} oncontextmenu={(e) => e.preventDefault()} />
                            {:else}
                                <span class="ag-media-tag">{detailTarget.ext.toUpperCase()}</span>
                            {/if}
                        </button>
                    {/if}
                    <div class="ag-detail-meta">
                        <span class="ag-help">
                            {detailTarget.ext.toUpperCase()}{detailTarget.refCount > 0 ? ` · 본문 참조 ${detailTarget.refCount}곳` : ''}
                        </span>
                        {#if detailTarget.isProtected}
                            <div class="ag-detail-readonly">{detailTarget.oldName}</div>
                            <span class="ag-help">에셋메이드 삽화는 이름 변경이 잠겨 있어요</span>
                        {:else}
                            <label class="ag-line-field">
                                <span>{activeMode === 'emotion' ? '감정 이름' : '에셋 이름'}</span>
                                <input
                                    class="ag-line-input"
                                    type="text"
                                    bind:value={detailTarget.newName}
                                    onkeydown={(e) => { if (e.key === 'Enter') applyDetailRename() }}
                                />
                            </label>
                            {#if detailRenameCollision}
                                <div class="ag-error-box">{detailRenameCollision}</div>
                            {/if}
                            <label class="ag-check-row">
                                <input type="checkbox" bind:checked={detailTarget.allowDuplicateName} />
                                <span>동명(중복 이름 · 랜덤 세트) 허용</span>
                            </label>
                            {#if detailTarget.refCount > 0 && activeMode !== 'emotion'}
                                <label class="ag-check-row">
                                    <input type="checkbox" bind:checked={detailTarget.updateRefs} />
                                    <span>로어·정규식·첫 메시지 참조({detailTarget.refCount}곳) 함께 변경</span>
                                </label>
                            {/if}
                        {/if}
                    </div>
                </div>

                <!-- File-only Replacement Action (Preserves name, folder, and references!) -->
                <div class="ag-detail-actions-bar">
                    <button
                        type="button"
                        class="ag-pill-btn"
                        onclick={() => void handleReplaceSingleAssetFile(detailTarget!.index)}
                    >
                        그림(파일)만 교체
                    </button>
                    {#if detailTarget.url && isImageExtension(detailTarget.ext)}
                        <button type="button" class="ag-pill-btn" onclick={() => openImageQuickZoom(detailTarget!.url)}>
                            크게 보기
                        </button>
                    {/if}
                </div>

                {#if !detailTarget.isProtected && folderState.folders.length > 0}
                    <div class="ag-detail-folders">
                        <span class="ag-help shrink-0">폴더:</span>
                        <button
                            type="button"
                            class="ag-folder-inline"
                            class:active={!curFolder}
                            onclick={() => moveSingleAssetToFolder(detailTarget!.index, null)}
                        >미분류</button>
                        {#each folderState.folders as f, fIdx (f + ':' + fIdx)}
                            <button
                                type="button"
                                class="ag-folder-inline"
                                class:active={curFolder === f}
                                onclick={() => moveSingleAssetToFolder(detailTarget!.index, f)}
                            >{f}</button>
                        {/each}
                    </div>
                {/if}

                <div class="ag-detail-foot">
                    <button type="button" class="ag-hit-btn ag-danger font-semibold" onclick={() => handleDeleteSingleAsset(detailTarget!.index)}>
                        이 에셋 삭제
                    </button>
                    {#if !detailTarget.isProtected}
                        <button
                            type="button"
                            class="ag-pill-btn ag-pill-accent"
                            onclick={applyDetailRename}
                            disabled={Boolean(detailRenameCollision)}
                        >
                            {isDetailDirty ? '이름 저장' : '닫기'}
                        </button>
                    {/if}
                </div>
            </div>
        </div>
    {/if}

    <!-- ZIP Duplicate Policy Sheet (A3) -->
    {#if pendingZipImport}
        <BackLayer onback={() => { pendingZipImport = null }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { pendingZipImport = null }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <h3>ZIP 중복 에셋 처리 ({pendingZipImport.duplicateCount}개 겹침)</h3>
                    <button type="button" class="ag-icon-hit" onclick={() => { pendingZipImport = null }}>✕</button>
                </div>
                <p class="ag-help">
                    총 {pendingZipImport.files.length}개 파일{pendingZipImport.hasManifest ? ' (manifest 이름·폴더 복원됨)' : ''} 중 {pendingZipImport.duplicateCount}개가 기존 이름과 같아요.
                </p>
                <div class="ag-sheet-list">
                    <label class="ag-check-row"><input type="radio" bind:group={pendingZipImport.policy} value="skip" /><span>같은 이름은 건너뛰기 (안전)</span></label>
                    <label class="ag-check-row"><input type="radio" bind:group={pendingZipImport.policy} value="rename" /><span>뒤에 번호 붙여 모두 가져오기 (`_2`)</span></label>
                    <label class="ag-check-row"><input type="radio" bind:group={pendingZipImport.policy} value="overwrite" /><span>기존 에셋을 새 그림으로 덮어쓰기</span></label>
                </div>
                <button type="button" class="ag-primary-full" onclick={() => {
                    if (!pendingZipImport) return
                    applyZipImportFiles(pendingZipImport.files, pendingZipImport.folders, pendingZipImport.failed, pendingZipImport.policy, pendingZipImport.pinnedKey)
                }}>
                    ZIP 적용하기
                </button>
            </div>
        </div>
    {/if}

    <!-- Tools Sheet (Every tool clearly displays (선택 N개) or (현재 M개) and respects selection/folder!) -->
    {#if showToolsSheet}
        <BackLayer onback={() => { showToolsSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { showToolsSheet = false }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <h3>에셋 도구 <span class="ag-scope-pill">({targetScopeBadgeText})</span></h3>
                    <button type="button" class="ag-icon-hit" onclick={() => { showToolsSheet = false }}>✕</button>
                </div>
                <div class="ag-tool-list">
                    {#if clipboardCount > 0}
                        <button type="button" class="ag-tool-row ag-tool-highlight" onclick={() => { showToolsSheet = false; handlePasteClipboard() }}>
                            <span>복사한 에셋 여기에 붙여넣기 ({clipboardCount}개)</span>
                            <small>폴더 구조 유지</small>
                        </button>
                    {/if}
                    <button type="button" class="ag-tool-row" onclick={() => { showToolsSheet = false; showRecentSheet = true }}>
                        <span>최근 추가 에셋 선택</span>
                        <small>묶음 · 3~30분 · 끝 N개</small>
                    </button>
                    <button type="button" class="ag-tool-row" onclick={() => { showToolsSheet = false; showRenameSheet = true }}>
                        <span>이름 일괄 정리 ({targetScopeBadgeText})</span>
                        <small>치환·공통앞뒤·번호·동명세트·정돈</small>
                    </button>
                    <button type="button" class="ag-tool-row" onclick={openTransferSheet}>
                        <span>다른 봇 · 모듈로 직접 보내기 ({targetScopeBadgeText})</span>
                        <small>복사 · 잘라내기(이동) · 접두사</small>
                    </button>
                    <button type="button" class="ag-tool-row" onclick={() => runDuplicateScan(true)}>
                        <span>중복 파일 정밀 정리 ({targetScopeBadgeText})</span>
                        <small>SHA-256 내용 해시 비교</small>
                    </button>
                    {#if activeMode !== 'emotion'}
                        <button type="button" class="ag-tool-row" onclick={selectUnusedAssets}>
                            <span>안 쓰는 에셋 골라내기 ({targetScopeBadgeText})</span>
                            <small>로어·정규식·첫메시지 대조</small>
                        </button>
                    {/if}
                    <button type="button" class="ag-tool-row" onclick={runMetadataCleaner}>
                        <span>그림 프롬프트·EXIF 지우기 ({targetScopeBadgeText})</span>
                        <small>Stealth 포함 화질 유지 청소</small>
                    </button>
                    <button type="button" class="ag-tool-row" onclick={selectSlimmingCandidates}>
                        <span>감정별 중복 변형 줄이기 ({targetScopeBadgeText})</span>
                        <small>비슷한 표정 후보 선택</small>
                    </button>
                    {#if activeMode === 'bot'}
                        <button type="button" class="ag-tool-row" onclick={selectAllAssetMaid}>
                            <span>에셋메이드 그림 모두 선택</span>
                            <small>전체 {partitioned.am.length}개</small>
                        </button>
                    {/if}
                    <button type="button" class="ag-tool-row" onclick={() => { showToolsSheet = false; void handleExportZip() }}>
                        <span>ZIP 백업 내보내기 ({targetScopeBadgeText})</span>
                        <small>폴더 매니페스트 포함</small>
                    </button>
                    <button type="button" class="ag-tool-row" onclick={() => { showToolsSheet = false; triggerZipImport() }}>
                        <span>ZIP 파일 불러오기</span>
                        <small>중앙 디렉터리 · ZIP64</small>
                    </button>
                    <button type="button" class="ag-tool-row" onclick={() => { showToolsSheet = false; openConvertSheet() }}>
                        <span>{activeMode === 'module' ? '모듈 → 새 캐릭터 분리/변환' : '캐릭터 → 새 모듈 분리/변환'} ({targetScopeBadgeText})</span>
                        <small>{selectedIndices.size > 0 ? `선택 ${selectedIndices.size}개만 분리 가능` : '로어·정규식 포함 선택'}</small>
                    </button>
                </div>
            </div>
        </div>
    {/if}

    <!-- DIRECT BOT <-> MODULE SEND (COPY / MOVE) SHEET (P1-4) -->
    {#if showTransferSheet}
        <BackLayer onback={() => { showTransferSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { showTransferSheet = false }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <h3 class="flex items-center gap-1.5">
                        <SendIcon size={14} />
                        <span>봇 ↔ 모듈 직접 보내기 ({activeTargetIndices().length}개)</span>
                    </h3>
                    <button type="button" class="ag-icon-hit" onclick={() => { showTransferSheet = false }}>✕</button>
                </div>

                <div class="ag-underline-tabs">
                    <button type="button" class:active={transferDestType === 'bot'} onclick={() => { transferDestType = 'bot' }}>대상: 봇 에셋</button>
                    <button type="button" class:active={transferDestType === 'emotion'} onclick={() => { transferDestType = 'emotion' }}>대상: 봇 감정</button>
                    <button type="button" class:active={transferDestType === 'module'} onclick={() => { transferDestType = 'module' }}>대상: 모듈</button>
                </div>

                <input
                    class="ag-line-input"
                    type="text"
                    placeholder={transferDestType === 'module' ? '대상 모듈 이름 검색...' : '대상 캐릭터 이름 검색...'}
                    bind:value={transferSearchQuery}
                />

                <div class="ag-transfer-target-list">
                    {#if transferDestType === 'module'}
                        {#if transferCandidateModules.length === 0}
                            <div class="ag-help py-3 text-center">선택할 모듈이 없어요</div>
                        {:else}
                            {#each transferCandidateModules as mod (mod.id)}
                                <button
                                    type="button"
                                    class="ag-transfer-item"
                                    class:active={transferDestModuleId === mod.id && !mod.isSameScope}
                                    disabled={mod.isSameScope}
                                    onclick={() => { transferDestModuleId = mod.id }}
                                >
                                    <span class="truncate">{mod.name} {mod.isSameScope ? '(현재 모듈)' : ''}</span>
                                    <small>{mod.count}개</small>
                                </button>
                            {/each}
                        {/if}
                    {:else}
                        {#if transferCandidateBots.length === 0}
                            <div class="ag-help py-3 text-center">선택할 캐릭터가 없어요</div>
                        {:else}
                            {#each transferCandidateBots as bot (bot.idx)}
                                <button
                                    type="button"
                                    class="ag-transfer-item"
                                    class:active={transferDestCharIdx === bot.idx && !bot.isSameScope}
                                    disabled={bot.isSameScope}
                                    onclick={() => { transferDestCharIdx = bot.idx }}
                                >
                                    <span class="truncate">{bot.name} {bot.isSameScope ? '(현재 대상)' : ''}</span>
                                    <small>{bot.count}개</small>
                                </button>
                            {/each}
                        {/if}
                    {/if}
                </div>

                <div class="ag-seg-pair">
                    <button type="button" class:active={transferActionMode === 'copy'} onclick={() => { transferActionMode = 'copy' }}>
                        복사 (원본 유지)
                    </button>
                    <button type="button" class:active={transferActionMode === 'move'} onclick={() => { transferActionMode = 'move' }}>
                        잘라내기 (원본에서 이동)
                    </button>
                </div>

                <div class="ag-sheet-list">
                    <label class="ag-check-row">
                        <input type="checkbox" bind:checked={transferUsePrefix} />
                        <span>이름 앞에 접두사 붙이기</span>
                    </label>
                    {#if transferUsePrefix}
                        <input class="ag-line-input" type="text" placeholder="예: kazuki_" bind:value={transferPrefix} />
                    {/if}
                    <label class="ag-check-row">
                        <input type="checkbox" bind:checked={transferIncludeFolders} />
                        <span>폴더 분류 함께 보내기</span>
                    </label>
                    <label class="ag-check-row">
                        <input type="checkbox" bind:checked={transferSkipSameFile} />
                        <span>이미 완전히 같은 파일 경로가 있으면 건너뛰기</span>
                    </label>
                </div>

                <div class="ag-sub-section">
                    <span class="ag-sub-title">중복 이름 처리</span>
                    <div class="ag-radio-chips">
                        <label class:active={transferDuplicatePolicy === 'skip'}>
                            <input type="radio" bind:group={transferDuplicatePolicy} value="skip" />
                            <span>건너뛰기</span>
                        </label>
                        <label class:active={transferDuplicatePolicy === 'rename'}>
                            <input type="radio" bind:group={transferDuplicatePolicy} value="rename" />
                            <span>_2 번호 붙이기</span>
                        </label>
                        <label class:active={transferDuplicatePolicy === 'overwrite'}>
                            <input type="radio" bind:group={transferDuplicatePolicy} value="overwrite" />
                            <span>덮어쓰기</span>
                        </label>
                    </div>
                </div>

                <button type="button" class="ag-primary-full" onclick={() => void executeDirectTransfer()}>
                    {activeTargetIndices().length}개 {transferActionMode === 'move' ? '이동하기' : '복사해 보내기'}
                </button>
            </div>
        </div>
    {/if}

    <!-- Duplicate & Name Collision Sheet (A4) -->
    {#if showDuplicateSheet && duplicateReport}
        <BackLayer onback={() => { showDuplicateSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { showDuplicateSheet = false }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <h3>중복 파일 · 이름 겹침 결과 ({duplicateReport.scannedCount}개 검사)</h3>
                    <button type="button" class="ag-icon-hit" onclick={() => { showDuplicateSheet = false }}>✕</button>
                </div>
                <div class="ag-help">
                    완전히 같은 파일: <b>{duplicateReport.duplicateIndices.length}개</b> (경로 {duplicateReport.byPathCount} · 내용 해시 {duplicateReport.byHashCount})
                </div>
                {#if duplicateReport.duplicateIndices.length > 0}
                    <button type="button" class="ag-primary-full" onclick={applyRemoveDuplicates}>
                        같은 파일 {duplicateReport.duplicateIndices.length}개만 안전하게 지우기
                    </button>
                {/if}
                {#if duplicateReport.sameNameCollisions.length > 0}
                    <div class="ag-warn-box">
                        <b>이름만 같은 다른 그림 {duplicateReport.sameNameCollisions.length}묶음</b> (랜덤 세트일 수 있어 자동 삭제하지 않아요)
                        <div class="ag-preview-box mt-2">
                            {#each duplicateReport.sameNameCollisions.slice(0, 12) as grp}
                                <div class="ag-preview-row">
                                    <span class="truncate">{grp.displayName} ({grp.indices.length}장)</span>
                                    <button type="button" class="ag-link-accent shrink-0" onclick={() => {
                                        selectedIndices = new Set(grp.indices)
                                        selectMode = true
                                        showDuplicateSheet = false
                                        showRenameSheet = true
                                        renameMode = 'randomSet'
                                        renameRandomDir = 'toNumbered'
                                    }}>번호 매기기</button>
                                </div>
                            {/each}
                        </div>
                    </div>
                {/if}
            </div>
        </div>
    {/if}

    <!-- COMPLETE BATCH RENAME SHEET (P1-3: Replace / Affix+Common / Sequential 5-sep / RandomSet / SmartClean / StripExt) -->
    {#if showRenameSheet}
        <BackLayer onback={() => { showRenameSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { showRenameSheet = false }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <h3>이름 일괄 정리 ({activeTargetIndices().length}개 대상)</h3>
                    <button type="button" class="ag-icon-hit" onclick={() => { showRenameSheet = false }}>✕</button>
                </div>
                <div class="ag-underline-tabs ag-tabs-wrap">
                    <button type="button" class:active={renameMode === 'replace'} onclick={() => { renameMode = 'replace' }}>찾아 바꾸기</button>
                    <button type="button" class:active={renameMode === 'prefixSuffix'} onclick={() => { renameMode = 'prefixSuffix' }}>앞/뒤·공통</button>
                    <button type="button" class:active={renameMode === 'sequential'} onclick={() => { renameMode = 'sequential' }}>번호</button>
                    <button type="button" class:active={renameMode === 'randomSet'} onclick={() => { renameMode = 'randomSet' }}>동명 랜덤</button>
                    <button type="button" class:active={renameMode === 'smartClean'} onclick={() => { renameMode = 'smartClean' }}>스마트 정돈</button>
                    <button type="button" class:active={renameMode === 'stripExt'} onclick={() => { renameMode = 'stripExt' }}>확장자 제거</button>
                </div>

                {#if renameMode === 'replace'}
                    <input class="ag-line-input" type="text" placeholder={renameUseRegex ? '정규식 패턴 (예: ^old_(\\d+))' : '찾을 글자'} bind:value={renameFind} />
                    <input class="ag-line-input" type="text" placeholder={renameUseRegex ? '바꿀 글자 ($1 등 사용 가능)' : '바꿀 글자 (비우면 삭제)'} bind:value={renameReplace} />
                    {#if renameRegexError}
                        <div class="ag-error-box">{renameRegexError}</div>
                    {/if}
                    <div class="ag-toggle-grid">
                        <label class="ag-check-row"><input type="checkbox" bind:checked={renameCaseSensitive} /><span>대소문자 구분</span></label>
                        <label class="ag-check-row"><input type="checkbox" bind:checked={renameUseRegex} /><span>정규식 사용</span></label>
                        <label class="ag-check-row"><input type="checkbox" bind:checked={renameKeepExt} /><span>확장자 유지</span></label>
                        <label class="ag-check-row"><input type="checkbox" bind:checked={renameAllowDuplicates} /><span>동명 에셋 허용</span></label>
                    </div>
                {:else if renameMode === 'prefixSuffix'}
                    {#if detectedAffixes.commonPrefix || detectedAffixes.commonSuffix}
                        <div class="ag-detected-affix-box">
                            <span class="ag-help">감지된 공통 부분 (탭하여 바로 떼기/바꾸기):</span>
                            <div class="flex flex-wrap gap-1.5 mt-1">
                                {#if detectedAffixes.commonPrefix}
                                    <button
                                        type="button"
                                        class="ag-sel-chip"
                                        class:active={renameRemovePrefix === detectedAffixes.commonPrefix}
                                        onclick={() => {
                                            renameRemovePrefix = renameRemovePrefix === detectedAffixes.commonPrefix ? '' : detectedAffixes.commonPrefix
                                        }}
                                    >
                                        공통 앞 "{detectedAffixes.commonPrefix}" 제거
                                    </button>
                                {/if}
                                {#if detectedAffixes.commonSuffix}
                                    <button
                                        type="button"
                                        class="ag-sel-chip"
                                        class:active={renameRemoveSuffix === detectedAffixes.commonSuffix}
                                        onclick={() => {
                                            renameRemoveSuffix = renameRemoveSuffix === detectedAffixes.commonSuffix ? '' : detectedAffixes.commonSuffix
                                        }}
                                    >
                                        공통 뒤 "{detectedAffixes.commonSuffix}" 제거
                                    </button>
                                {/if}
                            </div>
                        </div>
                    {/if}
                    <div class="ag-input-row">
                        <input class="ag-line-input" type="text" placeholder="제거할 앞 글자" bind:value={renameRemovePrefix} />
                        <input class="ag-line-input" type="text" placeholder="새로 붙일 앞 글자" bind:value={renamePrefix} />
                    </div>
                    <div class="ag-input-row">
                        <input class="ag-line-input" type="text" placeholder="제거할 뒤 글자" bind:value={renameRemoveSuffix} />
                        <input class="ag-line-input" type="text" placeholder="새로 붙일 뒤 글자" bind:value={renameSuffix} />
                    </div>
                    <div class="ag-toggle-grid">
                        <label class="ag-check-row"><input type="checkbox" bind:checked={renameKeepExt} /><span>확장자 유지</span></label>
                        <label class="ag-check-row"><input type="checkbox" bind:checked={renameAllowDuplicates} /><span>동명 에셋 허용</span></label>
                    </div>
                {:else if renameMode === 'sequential'}
                    <input class="ag-line-input" type="text" placeholder="기본 이름 (비우면 각 에셋 원래 이름 유지)" bind:value={renameSeqBase} />
                    <div class="ag-sub-section">
                        <span class="ag-sub-title">구분자 (5종)</span>
                        <div class="ag-sep-chips">
                            {#each [
                                { val: '_' as SequentialSeparator, label: '_ (밑줄)' },
                                { val: '-' as SequentialSeparator, label: '- (하이픈)' },
                                { val: '.' as SequentialSeparator, label: '. (점)' },
                                { val: ' ' as SequentialSeparator, label: '공백' },
                                { val: '' as SequentialSeparator, label: '없음' },
                            ] as sp (sp.label)}
                                <button
                                    type="button"
                                    class="ag-sel-chip"
                                    class:active={renameSeqSep === sp.val}
                                    onclick={() => { renameSeqSep = sp.val }}
                                >
                                    {sp.label}
                                </button>
                            {/each}
                        </div>
                    </div>
                    <div class="ag-input-row">
                        <label class="ag-line-field flex-1">
                            <span>시작 번호</span>
                            <input class="ag-line-input" type="number" min="0" bind:value={renameSeqStart} />
                        </label>
                        <label class="ag-line-field flex-1">
                            <span>자릿수 (1~6)</span>
                            <input class="ag-line-input" type="number" min="1" max="6" bind:value={renameSeqPad} />
                        </label>
                    </div>
                    <div class="ag-toggle-grid">
                        <label class="ag-check-row"><input type="checkbox" bind:checked={renameStripOldNumber} /><span>기존 끝 번호 자동 제거 후 재부여</span></label>
                        <label class="ag-check-row"><input type="checkbox" bind:checked={renameKeepExt} /><span>확장자 유지</span></label>
                    </div>
                {:else if renameMode === 'randomSet'}
                    <p class="ag-help">
                        리스 랜덤 이미지 출력을 위해 `smile_1`, `smile_2`를 같은 이름(`smile`)으로 통일하거나, 같은 이름 에셋들에 다시 번호를 붙여요.
                    </p>
                    <div class="ag-seg-pair">
                        <button type="button" class:active={renameRandomDir === 'toSame'} onclick={() => { renameRandomDir = 'toSame' }}>
                            번호 떼고 동명 통일
                        </button>
                        <button type="button" class:active={renameRandomDir === 'toNumbered'} onclick={() => { renameRandomDir = 'toNumbered' }}>
                            동명 → 번호 다시 부여
                        </button>
                    </div>
                    {#if renameRandomDir === 'toNumbered'}
                        <div class="ag-sep-chips">
                            {#each [
                                { val: '.' as SequentialSeparator, label: '.1 (점)' },
                                { val: '_' as SequentialSeparator, label: '_1 (밑줄)' },
                                { val: '-' as SequentialSeparator, label: '-1' },
                                { val: ' ' as SequentialSeparator, label: '공백 1' },
                                { val: '' as SequentialSeparator, label: '없음 1' },
                            ] as sp (sp.label)}
                                <button
                                    type="button"
                                    class="ag-sel-chip"
                                    class:active={renameRandomSep === sp.val}
                                    onclick={() => { renameRandomSep = sp.val }}
                                >
                                    {sp.label}
                                </button>
                            {/each}
                        </div>
                    {/if}
                    <label class="ag-check-row"><input type="checkbox" bind:checked={renameKeepExt} /><span>확장자 유지</span></label>
                {:else if renameMode === 'smartClean'}
                    <p class="ag-help">앞뒤 공백, 중복 구분자(`__`), 이중 확장자(`.png.webp`), 복사본 꼬리표(` (1)`)를 한 번에 깔끔하게 정돈해요.</p>
                    <div class="ag-toggle-grid">
                        <label class="ag-check-row"><input type="checkbox" bind:checked={cleanDoubleExt} /><span>이중 확장자 정리 (`.png.webp` → `.webp`)</span></label>
                        <label class="ag-check-row"><input type="checkbox" bind:checked={cleanCopyTag} /><span>복사본 꼬리표 제거 (` (1)`, `- 복사본`)</span></label>
                        <label class="ag-check-row"><input type="checkbox" bind:checked={cleanDupSeps} /><span>중복·앞뒤 구분자 정리 (`__` → `_`)</span></label>
                        <label class="ag-check-row">
                            <input
                                type="checkbox"
                                bind:checked={cleanSpacesToUnder}
                                onchange={() => { if (cleanSpacesToUnder) cleanUnderToSpace = false }}
                            />
                            <span>공백 → 밑줄(`_`) 변환</span>
                        </label>
                        <label class="ag-check-row">
                            <input
                                type="checkbox"
                                bind:checked={cleanUnderToSpace}
                                onchange={() => { if (cleanUnderToSpace) cleanSpacesToUnder = false }}
                            />
                            <span>밑줄(`_`) → 공백 변환</span>
                        </label>
                        <label class="ag-check-row"><input type="checkbox" bind:checked={cleanLower} /><span>영문 소문자로 통일</span></label>
                        <label class="ag-check-row"><input type="checkbox" bind:checked={renameAllowDuplicates} /><span>동명 에셋 허용</span></label>
                    </div>
                {:else}
                    <p class="ag-help">이름 끝의 `.png`, `.webp`, `.jpg` 같은 미디어 확장자만 깔끔하게 뗍니다.</p>
                    <label class="ag-check-row"><input type="checkbox" bind:checked={renameAllowDuplicates} /><span>동명 에셋(랜덤 세트) 허용</span></label>
                {/if}

                {#if activeMode !== 'emotion' && !effectiveAllowDuplicateNames}
                    <label class="ag-check-row">
                        <input type="checkbox" bind:checked={renameAlsoUpdateRefs} />
                        <span>로어·정규식·첫 메시지의 참조 이름도 함께 바꾸기</span>
                    </label>
                {/if}

                {#if renameCollisionReport.hasCollisions}
                    <div class="ag-error-box">
                        이름이 겹치는 항목이 {renameCollisionReport.collisions.size}개 있어요. 랜덤 세트로 같은 이름을 의도했다면 <b>동명 에셋 허용</b>을 켜 주세요.
                    </div>
                {/if}

                <div class="ag-preview-box">
                    {#if renamePlan.length === 0}
                        <span class="ag-help">바뀔 항목이 없어요</span>
                    {:else}
                        {#each renamePlan.slice(0, 14) as p (p.index)}
                            {@const colMsg = renameCollisionReport.collisions.get(p.index)}
                            <div class="ag-preview-row" class:ag-preview-err={Boolean(colMsg)} title={colMsg || ''}>
                                <span class="truncate">{p.oldName}</span>
                                <span class="shrink-0">→</span>
                                <span class="truncate font-semibold text-[#9bb8ff]">{p.newName}</span>
                            </div>
                        {/each}
                        {#if renamePlan.length > 14}
                            <div class="ag-help">외 {renamePlan.length - 14}개...</div>
                        {/if}
                    {/if}
                </div>

                <button
                    type="button"
                    class="ag-primary-full"
                    onclick={applyRenameSheet}
                    disabled={renamePlan.length === 0 || renameCollisionReport.hasCollisions || Boolean(renameRegexError)}
                >
                    {renamePlan.length}개 이름 적용
                </button>
            </div>
        </div>
    {/if}

    <!-- Folder Sheet -->
    {#if showFolderSheet}
        <BackLayer onback={() => { showFolderSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { showFolderSheet = false }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <h3>폴더 관리 {selectedIndices.size > 0 ? `(${selectedIndices.size}개 이동)` : ''}</h3>
                    <button type="button" class="ag-icon-hit" onclick={() => { showFolderSheet = false }}>✕</button>
                </div>
                <div class="ag-input-row">
                    <input class="ag-line-input" type="text" placeholder="새 폴더 이름 입력..." bind:value={newFolderName} onkeydown={(e) => { if (e.key === 'Enter') handleCreateFolder() }} />
                    <button type="button" class="ag-pill-btn ag-pill-accent shrink-0" onclick={handleCreateFolder}>추가</button>
                </div>

                {#if selectedIndices.size > 0}
                    <button type="button" class="ag-tool-row" onclick={() => handleMoveSelectedToFolder(null)}>
                        <span>미분류로 빼기</span>
                        <small>{selectedIndices.size}개</small>
                    </button>
                {/if}

                <div class="ag-tool-list">
                    {#each folderState.folders as f, fIdx (f + ':' + fIdx)}
                        <div class="ag-folder-item">
                            {#if renamingFolder === f}
                                <input class="ag-line-input" type="text" bind:value={renameFolderInput} onkeydown={(e) => { if (e.key === 'Enter') handleConfirmRenameFolder() }} />
                                <button type="button" class="ag-hit-btn ag-link-accent shrink-0" onclick={handleConfirmRenameFolder}>저장</button>
                                <button type="button" class="ag-hit-btn shrink-0" onclick={() => { renamingFolder = null; renameFolderInput = '' }}>취소</button>
                            {:else}
                                <button type="button" class="ag-folder-name-btn" onclick={() => {
                                    if (selectedIndices.size > 0) handleMoveSelectedToFolder(f)
                                    else { activeFolder = f; showFolderSheet = false }
                                }}>
                                    <span class="ag-dot" style="background: {folderColor(f)};"></span>
                                    <span>{f}</span>
                                </button>
                                <button type="button" class="ag-hit-btn" onclick={() => { renamingFolder = f; renameFolderInput = f }}>이름</button>
                                <button type="button" class="ag-hit-btn ag-danger" onclick={() => handleDeleteFolder(f)}>삭제</button>
                            {/if}
                        </div>
                    {/each}
                </div>
            </div>
        </div>
    {/if}

    <!-- Bot <-> Module Convert Sheet (Selection-aware P0-1) -->
    {#if showConvertSheet}
        <BackLayer onback={() => { showConvertSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { showConvertSheet = false }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <h3>{activeMode === 'module' ? '모듈 → 새 캐릭터 변환' : '캐릭터 → 새 모듈 변환'}</h3>
                    <button type="button" class="ag-icon-hit" onclick={() => { showConvertSheet = false }}>✕</button>
                </div>
                <input class="ag-line-input" type="text" placeholder="새 이름" bind:value={convertName} />
                {#if selectedIndices.size > 0}
                    <label class="ag-check-row ag-highlight-check">
                        <input type="checkbox" bind:checked={convertOnlyScoped} />
                        <span>선택한 에셋 <b>{selectedIndices.size}개</b>만 새 {activeMode === 'module' ? '캐릭터' : '모듈'}로 분리</span>
                    </label>
                {:else if isFilteredSubset}
                    <label class="ag-check-row ag-highlight-check">
                        <input type="checkbox" bind:checked={convertOnlyScoped} />
                        <span>현재 필터/폴더 에셋 <b>{filteredItems.length}개</b>만 새 {activeMode === 'module' ? '캐릭터' : '모듈'}로 분리 (해제 시 전체 {partitioned.bot.length}개)</span>
                    </label>
                {/if}
                <label class="ag-check-row"><input type="checkbox" bind:checked={convertIncludeLore} /><span>로어북 함께 복사</span></label>
                <label class="ag-check-row"><input type="checkbox" bind:checked={convertIncludeRegex} /><span>정규식 함께 복사</span></label>
                <label class="ag-check-row"><input type="checkbox" bind:checked={convertIncludeBg} /><span>배경 HTML 함께 복사</span></label>
                <button type="button" class="ag-primary-full" onclick={executeConvert}>
                    {convertOnlyScoped && (selectedIndices.size > 0 || isFilteredSubset)
                        ? `${targetScopeBadgeText}로 새로 만들기`
                        : `전체(${partitioned.bot.length}개) 변환해서 새로 만들기`}
                </button>
            </div>
        </div>
    {/if}
</div>

<style>
    .ag-root {
        display: flex;
        flex-direction: column;
        color: var(--risu-theme-textcolor, #e8ebf2);
        width: 100%;
        position: relative;
        background: transparent;
        user-select: none;
        -webkit-user-select: none;
        -webkit-touch-callout: none;
    }
    .ag-root input,
    .ag-root select {
        user-select: text;
        -webkit-user-select: text;
    }
    .ag-fullscreen {
        position: fixed;
        inset: 0;
        z-index: 65;
        background: var(--risu-theme-bgcolor, #14161c);
        padding-bottom: env(safe-area-inset-bottom, 0px);
        overflow: hidden;
    }
    .ag-header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 6px 10px;
        padding: 8px 12px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        background: rgba(0, 0, 0, 0.18);
    }
    .ag-header-left {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        min-width: 0;
        flex: 1;
    }
    .ag-header-title {
        font-weight: 800;
        font-size: 14px;
        flex-shrink: 0;
    }
    .ag-header-right {
        display: flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
    }
    .ag-scope-switch {
        display: flex;
        gap: 4px;
        font-size: 12px;
        flex-shrink: 0;
    }
    .ag-scope-switch button {
        min-height: 34px;
        color: var(--risu-theme-textcolor2, #7c8496);
        padding: 4px 7px;
        border-bottom: 2px solid transparent;
    }
    .ag-scope-switch button.active {
        color: #9bb8ff;
        font-weight: 700;
        border-bottom-color: #9bb8ff;
    }
    .ag-target-select {
        flex: 1;
        min-width: 110px;
        max-width: 220px;
        min-height: 34px;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: var(--risu-theme-textcolor, #eef1f7);
        font-size: 12px;
        padding: 4px 8px;
        outline: none;
    }
    .ag-target-select option { background: #161922; color: #eef1f7; }

    /* Multi-Row Wrapping Mobile-Safe Top Bar (216~268px sidebar comfortable!) */
    .ag-topbar {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 6px 4px 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .ag-fullscreen .ag-topbar {
        flex-direction: row;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        padding: 8px 12px;
    }
    .ag-topbar-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 4px;
        min-width: 0;
        flex: 1;
    }
    .ag-scope-trigger {
        display: flex;
        align-items: center;
        gap: 5px;
        min-height: 36px;
        padding: 4px 6px 4px 2px;
        font-size: 13px;
        font-weight: 700;
        color: var(--risu-theme-textcolor, #eef1f7);
        min-width: 0;
        flex: 1;
        text-align: left;
    }
    .ag-caret { font-size: 10px; color: var(--risu-theme-textcolor2, #8d96a8); flex-shrink: 0; }
    .ag-top-icons {
        display: flex;
        align-items: center;
        gap: 2px;
        flex-shrink: 0;
    }
    .ag-sort-chip {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        min-height: 36px;
        padding: 0 7px;
        font-size: 11px;
        color: var(--risu-theme-textcolor2, #aeb6c7);
        background: rgba(255, 255, 255, 0.04);
        white-space: nowrap;
    }
    .ag-sort-chip.active {
        color: #9bb8ff;
        font-weight: 700;
        background: rgba(155, 184, 255, 0.12);
    }
    .ag-icon-hit {
        min-width: 36px;
        min-height: 36px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--risu-theme-textcolor2, #aeb6c7);
        padding: 0 6px;
        flex-shrink: 0;
    }
    .ag-icon-hit:hover,
    .ag-icon-hit.active {
        color: #ffffff;
        background: rgba(255, 255, 255, 0.07);
    }
    .ag-hit-btn {
        min-height: 36px;
        padding: 0 8px;
        font-size: 12px;
        color: var(--risu-theme-textcolor2, #aeb6c7);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        white-space: nowrap;
    }
    .ag-hit-btn:hover { color: #ffffff; }

    .ag-topbar-actions {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 4px;
    }
    .ag-fullscreen .ag-topbar-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
    }
    .ag-pill-btn {
        min-height: 36px;
        padding: 0 8px;
        font-size: 12px;
        font-weight: 600;
        color: #dce2ef;
        background: rgba(255, 255, 255, 0.055);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        white-space: nowrap;
    }
    .ag-pill-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.11); }
    .ag-pill-btn.active {
        background: rgba(155, 184, 255, 0.2);
        color: #b8ceff;
        box-shadow: inset 0 0 0 1px rgba(155, 184, 255, 0.45);
    }
    .ag-pill-accent {
        background: rgba(155, 184, 255, 0.18);
        color: #c5d7ff;
        font-weight: 700;
        box-shadow: inset 0 0 0 1px rgba(155, 184, 255, 0.4);
    }
    .ag-pill-has-sel {
        color: #9bb8ff;
        font-weight: 700;
        box-shadow: inset 0 0 0 1px rgba(155, 184, 255, 0.35);
    }
    .ag-pill-btn:disabled { opacity: 0.38; }

    /* Dedicated Wrapping Selection Bar (No Horizontal Scroll!) */
    .ag-select-strip {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 6px 6px;
        background: rgba(155, 184, 255, 0.08);
        border-bottom: 1px solid rgba(155, 184, 255, 0.28);
    }
    .ag-fullscreen .ag-select-strip { padding: 6px 12px; }
    .ag-select-btns {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        flex: 1;
        min-width: 0;
    }
    .ag-sel-chip {
        min-height: 34px;
        padding: 0 8px;
        font-size: 11.5px;
        font-weight: 600;
        color: #d9e1f2;
        background: rgba(255, 255, 255, 0.07);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        white-space: nowrap;
    }
    .ag-sel-chip:hover:not(:disabled),
    .ag-sel-chip.active {
        background: rgba(155, 184, 255, 0.22);
        color: #ffffff;
    }
    .ag-sel-chip:disabled { opacity: 0.35; }
    .ag-sel-chip-recent {
        color: #b8ceff;
        background: rgba(155, 184, 255, 0.13);
    }
    .ag-select-status {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        width: 100%;
        padding-top: 2px;
    }
    .ag-fullscreen .ag-select-status { width: auto; padding-top: 0; }
    .ag-sel-count {
        font-size: 12px;
        font-weight: 700;
        color: #9bb8ff;
        white-space: nowrap;
    }
    .ag-sel-close {
        min-height: 32px;
        padding: 0 8px;
        font-size: 12px;
        font-weight: 700;
        color: #eef1f7;
    }

    .ag-link-accent {
        min-height: 36px;
        display: inline-flex;
        align-items: center;
        font-size: 12px;
        font-weight: 700;
        color: #9bb8ff;
    }
    .ag-danger { color: #f87171 !important; }

    .ag-search-row {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        background: rgba(255, 255, 255, 0.025);
    }
    .ag-search-row input {
        flex: 1;
        min-width: 0;
        min-height: 36px;
        background: transparent;
        border: 0;
        outline: none;
        color: var(--risu-theme-textcolor, #eef1f7);
        font-size: 13px;
    }

    .ag-import-strip {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 6px 8px;
        border-bottom: 1px solid rgba(155, 184, 255, 0.25);
        background: rgba(107, 147, 232, 0.11);
        font-size: 12px;
        color: #c8daff;
    }
    .ag-import-actions {
        display: flex;
        align-items: center;
        gap: 6px;
    }

    /* Transparent Frosted Dropdown */
    .ag-dropdown {
        background: rgba(18, 21, 29, 0.97);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        border-bottom: 1px solid rgba(255, 255, 255, 0.14);
        font-size: 12.5px;
    }
    .ag-dropdown-sec {
        border-bottom: 1px solid rgba(255, 255, 255, 0.07);
        padding: 4px 0;
    }
    .ag-dd-row {
        width: 100%;
        min-height: 38px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 6px 12px;
        text-align: left;
        color: #d5dbe7;
    }
    .ag-dd-row:hover { background: rgba(255, 255, 255, 0.04); }
    .ag-dd-row.active { color: #9bb8ff; font-weight: 700; }
    .ag-dd-sort-sec { padding: 8px 12px; display: flex; flex-direction: column; gap: 6px; }
    .ag-dd-label { font-size: 11px; color: #8d96a8; font-weight: 600; }
    .ag-dd-sort-chips { display: flex; flex-wrap: wrap; gap: 5px; }
    .ag-dd-sort-chips button {
        min-height: 32px;
        padding: 0 8px;
        font-size: 11.5px;
        background: rgba(255, 255, 255, 0.06);
        color: #cbd5e1;
    }
    .ag-dd-sort-chips button.active {
        background: rgba(155, 184, 255, 0.22);
        color: #9bb8ff;
        font-weight: 700;
    }
    .ag-dropdown-foot {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 6px 12px;
    }
    .ag-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        flex-shrink: 0;
    }

    .ag-banner, .ag-toast {
        padding: 7px 12px;
        font-size: 12px;
        background: rgba(122, 162, 247, 0.15);
        border-bottom: 1px solid rgba(122, 162, 247, 0.25);
        color: #e6e9f0;
    }

    .ag-content {
        flex: 1;
        overflow-y: auto;
        min-height: 160px;
    }
    .ag-content.has-dock { padding-bottom: 98px; }
    .ag-empty {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 8px;
        padding: 40px 12px;
        color: var(--risu-theme-textcolor2, #8d96a8);
        font-size: 12.5px;
    }

    /* Responsive 2-Column Sidebar (`minmax(105px, 1fr)`) & Multi-Column Fullscreen Photo Grid! */
    .ag-photo-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(105px, 1fr));
        gap: 2px;
        padding: 2px 0;
    }
    .ag-photo-grid.ag-grid-fullscreen {
        grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
    }
    @media (min-width: 640px) {
        .ag-photo-grid.ag-grid-fullscreen {
            grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
        }
    }
    .ag-photo-cell {
        position: relative;
        aspect-ratio: 3 / 3.45;
        background: rgba(0, 0, 0, 0.28);
        overflow: hidden;
        padding: 0;
        border: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        text-align: left;
        user-select: none;
        -webkit-user-select: none;
        -webkit-touch-callout: none;
    }
    .ag-photo-cell img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center 22%;
        pointer-events: none;
        user-select: none;
        -webkit-user-select: none;
        -webkit-touch-callout: none;
    }
    .ag-photo-cell.selected::after {
        content: "";
        position: absolute;
        inset: 0;
        border: 2px solid #9bb8ff;
        background: rgba(122, 162, 247, 0.16);
        pointer-events: none;
    }
    .ag-folder-chip {
        position: absolute;
        top: 5px;
        left: 5px;
        max-width: calc(100% - 34px);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 10.5px;
        font-weight: 700;
        padding: 1px 5px;
        background: rgba(10, 12, 18, 0.76);
        pointer-events: none;
    }
    .ag-check {
        position: absolute;
        top: 5px;
        right: 5px;
        width: 22px;
        height: 22px;
        border: 1.5px solid rgba(255, 255, 255, 0.8);
        background: rgba(0, 0, 0, 0.52);
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 12px;
        font-weight: 800;
        color: #fff;
        z-index: 2;
        pointer-events: none;
    }
    .ag-check.checked {
        background: #9bb8ff;
        border-color: #9bb8ff;
        color: #10131a;
    }
    .ag-photo-scrim {
        position: absolute;
        inset: auto 0 0 0;
        padding: 20px 6px 5px;
        background: linear-gradient(to top, rgba(8, 10, 14, 0.9) 0%, rgba(8, 10, 14, 0.36) 62%, transparent 100%);
        pointer-events: none;
    }
    .ag-photo-name {
        display: block;
        font-size: 11.5px;
        line-height: 1.25;
        color: rgba(244, 246, 251, 0.96);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .ag-media-tag {
        font-size: 10px;
        font-weight: 700;
        padding: 2px 6px;
        background: rgba(255, 255, 255, 0.1);
        color: #cbd5e1;
    }

    /* Hairline List View */
    .ag-list { display: flex; flex-direction: column; }
    .ag-row {
        width: 100%;
        min-height: 48px;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 7px 6px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.065);
        text-align: left;
        user-select: none;
        -webkit-user-select: none;
        -webkit-touch-callout: none;
    }
    .ag-row.selected { background: rgba(122, 162, 247, 0.12); }
    .ag-check-inline {
        width: 22px;
        height: 22px;
        border: 1.5px solid rgba(255, 255, 255, 0.42);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 12px;
        font-weight: 800;
        flex-shrink: 0;
    }
    .ag-check-inline.checked { background: #9bb8ff; border-color: #9bb8ff; color: #10131a; }
    .ag-row-thumb {
        width: 40px;
        height: 40px;
        overflow: hidden;
        background: rgba(0, 0, 0, 0.25);
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
    }
    .ag-row-thumb img { width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
    .ag-row-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
    .ag-row-name { font-size: 12.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ag-row-sub { font-size: 11px; color: var(--risu-theme-textcolor2, #8d96a8); }

    .ag-load-more {
        width: 100%;
        min-height: 42px;
        padding: 10px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        font-size: 12.5px;
        color: #9bb8ff;
        font-weight: 600;
    }

    /* Bottom Floating Thumb Dock (2x4 Grid on Narrow Sidebar, 1x8 on Wide Screen — Zero Overflow, Zero Keyboard Popup!) */
    .ag-thumb-dock {
        position: sticky;
        bottom: 0;
        left: 0;
        right: 0;
        z-index: 25;
        background: rgba(16, 19, 27, 0.96);
        backdrop-filter: blur(18px);
        -webkit-backdrop-filter: blur(18px);
        border-top: 1px solid rgba(155, 184, 255, 0.32);
        padding: 7px 8px calc(9px + env(safe-area-inset-bottom, 0px));
    }
    .ag-dock-fixed { position: fixed; }
    .ag-dock-grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 4px;
    }
    @media (min-width: 560px) {
        .ag-dock-fixed .ag-dock-grid {
            grid-template-columns: repeat(8, minmax(0, 1fr));
        }
    }
    .ag-dock-grid button {
        min-height: 36px;
        padding: 4px 2px;
        font-size: 12px;
        font-weight: 700;
        text-align: center;
        white-space: nowrap;
        background: rgba(255, 255, 255, 0.06);
        color: #eef1f7;
    }
    .ag-dock-grid button:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.13);
    }
    .ag-dock-grid button:disabled { opacity: 0.35; }

    /* Frosted Glass Bottom Sheets (`max-height: 85dvh` keyboard-safe!) */
    .ag-sheet-backdrop {
        position: fixed;
        inset: 0;
        z-index: 80;
        background: rgba(6, 8, 12, 0.65);
        backdrop-filter: blur(5px);
        display: flex;
        align-items: flex-end;
        justify-content: center;
    }
    .ag-sheet {
        width: 100%;
        max-width: 540px;
        max-height: 85vh;
        max-height: 85dvh;
        overflow-y: auto;
        background: rgba(20, 23, 31, 0.97);
        backdrop-filter: blur(22px);
        -webkit-backdrop-filter: blur(22px);
        border-top: 1px solid rgba(255, 255, 255, 0.16);
        padding: 12px 14px calc(18px + env(safe-area-inset-bottom, 0px));
        display: flex;
        flex-direction: column;
        gap: 11px;
        color: #eef1f7;
    }
    .ag-sheet-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding-bottom: 6px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .ag-sheet-head h3 { font-size: 14px; font-weight: 700; margin: 0; }
    .ag-scope-pill { font-size: 12px; color: #9bb8ff; font-weight: 700; }
    .ag-sheet-list { display: flex; flex-direction: column; gap: 8px; }

    .ag-detail-top { display: flex; align-items: flex-start; gap: 12px; }
    .ag-detail-thumb {
        width: 92px;
        height: 112px;
        flex-shrink: 0;
        background: rgba(0, 0, 0, 0.35);
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        padding: 0;
        border: 1px solid rgba(255, 255, 255, 0.1);
    }
    .ag-detail-thumb img { width: 100%; height: 100%; object-fit: contain; }
    .ag-detail-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
    .ag-detail-readonly { font-size: 13px; font-weight: 700; word-break: break-all; }
    .ag-detail-actions-bar {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
    }
    .ag-detail-folders {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        padding: 6px 0;
        border-top: 1px solid rgba(255, 255, 255, 0.07);
        font-size: 12px;
    }
    .ag-folder-inline {
        min-height: 32px;
        white-space: nowrap;
        padding: 2px 6px;
        color: #9aa2b2;
        border-bottom: 1.5px solid transparent;
    }
    .ag-folder-inline.active { color: #9bb8ff; font-weight: 700; border-bottom-color: #9bb8ff; }
    .ag-detail-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding-top: 8px;
        border-top: 1px solid rgba(255, 255, 255, 0.1);
        font-size: 12.5px;
    }

    .ag-line-field { display: flex; flex-direction: column; gap: 2px; }
    .ag-line-field span { font-size: 11px; color: #8d96a8; }
    .ag-line-input {
        width: 100%;
        min-height: 38px;
        background: rgba(255, 255, 255, 0.03);
        border: 0;
        border-bottom: 1px solid rgba(255, 255, 255, 0.2);
        padding: 6px 6px;
        font-size: 13px;
        color: #eef1f7;
        outline: none;
    }
    .ag-line-input:focus { border-bottom-color: #9bb8ff; }
    .ag-input-row { display: flex; gap: 8px; align-items: center; }

    .ag-underline-tabs {
        display: flex;
        gap: 10px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        font-size: 12px;
    }
    .ag-tabs-wrap { flex-wrap: wrap; gap: 4px 10px; }
    .ag-underline-tabs button {
        min-height: 36px;
        padding: 4px 2px;
        color: #8d96a8;
        border-bottom: 2px solid transparent;
        white-space: nowrap;
    }
    .ag-underline-tabs button.active {
        color: #ffffff;
        font-weight: 700;
        border-bottom-color: #9bb8ff;
    }

    .ag-toggle-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
        gap: 6px 10px;
    }
    .ag-detected-affix-box {
        padding: 8px 10px;
        background: rgba(155, 184, 255, 0.08);
        border: 1px solid rgba(155, 184, 255, 0.22);
    }
    .ag-sub-section { display: flex; flex-direction: column; gap: 5px; }
    .ag-sub-title { font-size: 11.5px; font-weight: 600; color: #aeb6c7; }
    .ag-sub-title small { font-weight: 400; color: #7c8496; }
    .ag-sep-chips,
    .ag-quick-n-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
    }

    .ag-seg-pair {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 4px;
        background: rgba(255, 255, 255, 0.04);
        padding: 3px;
    }
    .ag-seg-pair button {
        min-height: 36px;
        font-size: 12px;
        font-weight: 600;
        color: #9aa2b2;
        padding: 4px 6px;
    }
    .ag-seg-pair button.active {
        background: rgba(155, 184, 255, 0.22);
        color: #eef1f7;
        font-weight: 700;
    }

    .ag-transfer-target-list {
        max-height: 170px;
        overflow-y: auto;
        border: 1px solid rgba(255, 255, 255, 0.09);
        background: rgba(0, 0, 0, 0.2);
        display: flex;
        flex-direction: column;
    }
    .ag-transfer-item {
        width: 100%;
        min-height: 38px;
        padding: 6px 10px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 12.5px;
        text-align: left;
        border-bottom: 1px solid rgba(255, 255, 255, 0.05);
        color: #d5dbe7;
    }
    .ag-transfer-item.active {
        background: rgba(155, 184, 255, 0.2);
        color: #9bb8ff;
        font-weight: 700;
    }
    .ag-transfer-item:disabled { opacity: 0.38; }
    .ag-transfer-item small { font-size: 11px; color: #8d96a8; flex-shrink: 0; }

    .ag-radio-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
    }
    .ag-radio-chips label {
        min-height: 34px;
        padding: 0 10px;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 12px;
        background: rgba(255, 255, 255, 0.05);
        color: #cbd5e1;
        cursor: pointer;
    }
    .ag-radio-chips label.active {
        background: rgba(155, 184, 255, 0.2);
        color: #ffffff;
        font-weight: 700;
    }

    .ag-recent-presets { display: flex; flex-direction: column; }
    .ag-recent-tail-box {
        padding-top: 8px;
        border-top: 1px solid rgba(255, 255, 255, 0.1);
        display: flex;
        flex-direction: column;
        gap: 8px;
    }

    .ag-tool-list {
        display: flex;
        flex-direction: column;
    }
    .ag-tool-row {
        width: 100%;
        min-height: 42px;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 4px 8px;
        padding: 9px 4px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.065);
        font-size: 13px;
        text-align: left;
        color: #eef1f7;
    }
    .ag-tool-row:disabled { opacity: 0.36; }
    .ag-tool-row small { font-size: 11px; color: #7c8496; }
    .ag-tool-highlight span { color: #9bb8ff; font-weight: 700; }

    .ag-folder-item {
        display: flex;
        align-items: center;
        gap: 4px;
        min-height: 42px;
        padding: 4px 2px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.065);
    }
    .ag-folder-name-btn {
        flex: 1;
        min-height: 36px;
        display: flex;
        align-items: center;
        gap: 8px;
        text-align: left;
        font-size: 13px;
    }

    .ag-help { font-size: 11.5px; color: #8d96a8; margin: 0; line-height: 1.45; }
    .ag-error-box { padding: 7px 10px; font-size: 12px; border-left: 2px solid #f87171; background: rgba(239, 68, 68, 0.12); color: #fca5a5; }
    .ag-warn-box { padding: 8px 10px; font-size: 12px; border-left: 2px solid #fbbf24; background: rgba(245, 158, 11, 0.1); color: #eef1f7; }
    .ag-preview-box { max-height: 170px; overflow-y: auto; padding: 8px 0; border-top: 1px solid rgba(255, 255, 255, 0.08); border-bottom: 1px solid rgba(255, 255, 255, 0.08); display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
    .ag-preview-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .ag-preview-err { color: #f87171; }
    .ag-check-row { min-height: 32px; display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: #cbd5e1; cursor: pointer; }
    .ag-highlight-check {
        padding: 6px 8px;
        background: rgba(155, 184, 255, 0.11);
        border: 1px solid rgba(155, 184, 255, 0.28);
        color: #eef1f7;
    }
    .ag-primary-full {
        width: 100%;
        min-height: 42px;
        padding: 10px;
        background: rgba(142, 178, 255, 0.22);
        border: 1px solid rgba(142, 178, 255, 0.55);
        color: #eef1f7;
        font-size: 13px;
        font-weight: 700;
    }
    .ag-primary-full:disabled { opacity: 0.4; }
</style>
