<script lang="ts">
    // MINIRisu Built-in AssetGod (r017 lossless port)
    // Used directly inside:
    //  1) Bot edit screen -> Assets tab (CharConfig.svelte)
    //  2) Module edit screen -> Assets tab (ModuleMenu.svelte)
    //  3) Fullscreen tool from Settings -> MINIRisu -> Tools (minirisuPanels.assetGod)
    import { untrack } from "svelte";
    import {
        CheckSquareIcon,
        ClipboardCopyIcon,
        ClipboardPasteIcon,
        CopyIcon,
        FolderIcon,
        FolderPlusIcon,
        Grid2x2Icon,
        ImageIcon,
        ImageOffIcon,
        ListIcon,
        Maximize2Icon,
        PackageIcon,
        PencilIcon,
        PlusIcon,
        RepeatIcon,
        SearchIcon,
        SparklesIcon,
        Trash2Icon,
        Undo2Icon,
        Wand2Icon,
        WrenchIcon,
        XIcon,
    } from "@lucide/svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import { saveImage as saveAsset, type character } from "src/ts/storage/database.svelte";
    import type { RisuModule } from "src/ts/process/modules";
    import { checkCharOrder, downloadFile, getFileSrc, readImage } from "src/ts/globalApi.svelte";
    import { selectMultipleFile } from "src/ts/util";
    import { alertConfirm, alertError } from "src/ts/alert";
    import { openImageQuickZoom } from "src/ts/gui/imageQuickZoom.svelte";
    import { markCharacterDirty, markCharacterDirtyByIndex } from "src/ts/storage/saveTracker";
    import { moduleUpdate } from "src/ts/process/modules";
    import { createBlankChar } from "src/ts/characters";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { autoLoadMore } from "src/ts/gui/infiniteScrollAction";
    import { UndoStack } from "src/ts/util/undoHistory";
    import {
        analyzeAssetSlimming,
        applyBatchRenamePlan,
        assignAssetsToFolder,
        buildBatchRenamePlan,
        buildCharacterFromModule,
        buildModuleFromCharacter,
        copyAssetsToClipboard,
        createAssetFolder,
        deleteAssetFolder,
        detectRenameCollisions,
        findDuplicateAssets,
        findDuplicateAssetsByContent,
        findUnusedAssetIndices,
        folderOfAsset,
        getClipboardAssetCount,
        getUniqueAssetName,
        inferAssetExtension,
        inspectImageMetadata,
        isAssetMaidProtectedAsset,
        isAudioExtension,
        isImageExtension,
        isVideoExtension,
        loadAssetFoldersFromOwner,
        pasteClipboardAssets,
        pruneFolderMapForAssets,
        reencodeCleanImageBytes,
        removeAssetIndices,
        renameAssetFolder,
        replaceAssetReferences,
        scanAssetReferences,
        syncFolderMapOnRename,
        writeAssetFoldersToOwner,
        type AssetEntry,
        type AssetFolderState,
        type AssetOwner,
        type BatchRenameMode,
        type DuplicateAnalysis,
    } from "src/ts/assetGod/assetGodCore";
    import {
        buildAssetZipBlob,
        forEachZipEntry,
        parseZipManifest,
        ZIP_MANIFEST_NAME,
        ZIP_META_FILE_NAMES,
    } from "src/ts/assetGod/assetGodZip";

    let {
        mode = 'bot',
        charIndex = undefined,
        moduleId = undefined,
        fullscreen = false,
        onClose = undefined,
    }: {
        mode?: 'bot' | 'module'
        charIndex?: number
        moduleId?: string
        fullscreen?: boolean
        onClose?: () => void
    } = $props()

    let activeMode: 'bot' | 'module' = $state(untrack(() => mode))
    let pickedCharIdx = $state(untrack(() => charIndex ?? $selectedCharID ?? 0))
    let pickedModuleId = $state(untrack(() => moduleId ?? DBState.db.modules?.[0]?.id ?? ''))

    $effect(() => {
        if (!fullscreen) {
            activeMode = mode
            if (mode === 'bot' && Number.isInteger(charIndex)) pickedCharIdx = charIndex!
            if (mode === 'module' && moduleId) pickedModuleId = moduleId
        }
    })

    let targetChar = $derived.by((): character | null => {
        if (activeMode !== 'bot') return null
        const c = DBState.db.characters?.[pickedCharIdx]
        return c && c.type === 'character' ? (c as character) : null
    })

    let targetModule = $derived.by((): RisuModule | null => {
        if (activeMode !== 'module') return null
        return (DBState.db.modules ?? []).find((m) => m.id === pickedModuleId) ?? null
    })

    let targetOwner = $derived<AssetOwner | null>(
        (activeMode === 'bot' ? targetChar : targetModule) as AssetOwner | null
    )

    let rawAssets = $derived.by((): AssetEntry[] => {
        if (activeMode === 'bot') return (targetChar?.additionalAssets ?? []) as AssetEntry[]
        return (targetModule?.assets ?? []) as AssetEntry[]
    })

    let scopeKey = $derived(
        activeMode === 'bot'
            ? (targetChar?.chaId ? `char:${targetChar.chaId}` : '')
            : (targetModule?.id ? `mod:${targetModule.id}` : '')
    )

    // UI State
    let assetSection = $state<'bot' | 'am'>('bot')
    let viewMode: 'grid' | 'list' = $state('grid')
    let searchOpen = $state(false)
    let folderMenuOpen = $state(false)
    let searchQuery = $state('')
    let activeFolder: string = $state('__all__')
    let selectMode = $state(false)
    let selectedIndices = $state<Set<number>>(new Set())
    let visibleLimit = $state(60)
    let clipboardCount = $state(getClipboardAssetCount())
    let justImportedCount = $state(0)
    let busyText = $state('')
    let toastText = $state('')
    let toastTimer: ReturnType<typeof setTimeout> | null = null

    const FOLDER_ACCENTS = ['#f4a8b8', '#93c5fd', '#6ee7b7', '#fcd34d', '#c4b5fd', '#7dd3fc']
    function folderColor(name: string): string {
        if (!name) return '#8d96a8'
        const idx = folderState.folders.indexOf(name)
        return FOLDER_ACCENTS[(idx >= 0 ? idx : name.length) % FOLDER_ACCENTS.length]
    }

    let currentScopeTitle = $derived.by(() => {
        if (assetSection === 'am' && activeMode === 'bot') {
            return `에셋메이드 삽화 ${partitioned.am.length}`
        }
        if (activeFolder === '__all__') return `전체 에셋 ${partitioned.bot.length}`
        if (activeFolder === '__unfiled__') {
            const c = partitioned.bot.filter(({ entry }) => !folderOfAsset(folderState, entry)).length
            return `미분류 ${c}`
        }
        const c = partitioned.bot.filter(({ entry }) => folderOfAsset(folderState, entry) === activeFolder).length
        return `${activeFolder} ${c}`
    })

    function countRecentByMinutes(minutes: number): number {
        const cutoff = Date.now() - minutes * 60 * 1000
        const names = new Set(recentImportLog.filter((r) => r.at >= cutoff).map((r) => r.name))
        if (names.size === 0) return 0
        let count = 0
        for (const a of rawAssets) {
            if (a && names.has(a[0])) count++
        }
        return count
    }

    // Long-press to enter select mode (350ms, cancelled immediately if finger scrolls > 8px)
    let lpTimer: ReturnType<typeof setTimeout> | null = null
    let lpStart = { x: 0, y: 0 }
    let lpTriggered = false

    function onAssetPointerDown(e: PointerEvent, idx: number) {
        if (selectMode || e.button > 0) return
        lpTriggered = false
        lpStart = { x: e.clientX, y: e.clientY }
        if (lpTimer) clearTimeout(lpTimer)
        lpTimer = setTimeout(() => {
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
    }

    // Undo stack (5 steps per target)
    interface UndoSnapshot {
        assets: AssetEntry[]
        folders: AssetFolderState
    }
    const undoStack = new UndoStack<UndoSnapshot>(5)
    let undoCount = $state(0)
    let undoTopLabel = $state('')

    function refreshUndoBadge() {
        undoCount = undoStack.size
        undoTopLabel = undoStack.peek()?.label ?? ''
    }

    function pushUndoSnapshot(label: string) {
        undoStack.push(label, {
            assets: rawAssets.map((a) => [a[0], a[1], a[2]]),
            folders: structuredClone(folderState),
        })
        refreshUndoBadge()
    }

    function performUndo() {
        const entry = undoStack.pop()
        if (!entry) return
        commitAssets(entry.snapshot.assets, entry.snapshot.folders)
        refreshUndoBadge()
        selectedIndices = new Set()
        showToast(`되돌렸어요: ${entry.label}`)
    }

    // Recent import log (timestamp + asset names for 최근 N분 / N개 selection)
    let recentImportLog = $state<Array<{ name: string; at: number }>>([])

    // Extensions-backed folder state (A1, X1)
    let folderState = $state<AssetFolderState>({ folders: [], map: {}, collapsed: {} })

    // Lazy preview URL cache — cleared & revoked whenever target scope changes (A6)
    let previewUrls = $state<Record<string, string>>({})
    const loadingPreviews = new Set<string>()

    function revokePreviewCache() {
        const urls = untrack(() => Object.values(previewUrls))
        for (const url of urls) {
            if (url.startsWith('blob:')) {
                try { URL.revokeObjectURL(url) } catch {}
            }
        }
        previewUrls = {}
        loadingPreviews.clear()
    }

    $effect(() => {
        const key = scopeKey
        untrack(() => {
            const owner = targetOwner
            const entries = rawAssets
            revokePreviewCache()
            undoStack.clear()
            refreshUndoBadge()
            folderState = loadAssetFoldersFromOwner(owner, entries, key)
            activeFolder = '__all__'
            selectedIndices = new Set()
            selectMode = false
            visibleLimit = 60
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
        const cleanedFolders = pruneFolderMapForAssets(nextFolders ?? folderState, nextAssets)
        folderState = cleanedFolders
        if (activeMode === 'bot' && targetChar) {
            targetChar.additionalAssets = nextAssets as [string, string, string][]
            writeAssetFoldersToOwner(targetChar as AssetOwner, cleanedFolders)
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'module' && targetModule) {
            targetModule.assets = nextAssets as [string, string, string][]
            writeAssetFoldersToOwner(targetModule as AssetOwner, cleanedFolders)
            moduleUpdate()
        }
    }

    function persistFoldersOnly(nextFolders: AssetFolderState) {
        folderState = nextFolders
        if (activeMode === 'bot' && targetChar) {
            writeAssetFoldersToOwner(targetChar as AssetOwner, nextFolders)
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'module' && targetModule) {
            writeAssetFoldersToOwner(targetModule as AssetOwner, nextFolders)
            moduleUpdate()
        }
    }

    // Separate bot assets vs Asset Maid assets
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

    let filteredItems = $derived.by(() => {
        const q = searchQuery.trim().toLowerCase()
        return sectionItems.filter(({ entry }) => {
            if (assetSection === 'bot') {
                const folder = folderOfAsset(folderState, entry)
                if (activeFolder === '__unfiled__' && folder) return false
                if (activeFolder !== '__all__' && activeFolder !== '__unfiled__' && folder !== activeFolder) return false
            }
            if (q && !(entry[0] ?? '').toLowerCase().includes(q)) return false
            return true
        })
    })

    let displayedItems = $derived(filteredItems.slice(0, visibleLimit))

    async function ensurePreview(path: string) {
        if (!path || previewUrls[path] || loadingPreviews.has(path)) return
        loadingPreviews.add(path)
        try {
            const src = await getFileSrc(path)
            if (src) {
                previewUrls = { ...previewUrls, [path]: src }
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
        const obs = new IntersectionObserver((entries) => {
            for (const e of entries) {
                if (e.isIntersecting) {
                    void ensurePreview(currentPath)
                    obs.disconnect()
                    break
                }
            }
        }, { rootMargin: '140px' })
        obs.observe(node)
        return {
            update(nextPath: string) {
                if (nextPath !== currentPath) {
                    currentPath = nextPath
                    obs.observe(node)
                }
            },
            destroy() { obs.disconnect() },
        }
    }

    // Selection helpers
    function toggleSelectIndex(idx: number) {
        const next = new Set(selectedIndices)
        if (next.has(idx)) next.delete(idx)
        else next.add(idx)
        selectedIndices = next
    }

    let allFilteredSelected = $derived(
        filteredItems.length > 0 && filteredItems.every((it) => selectedIndices.has(it.index))
    )

    function selectAllFiltered() {
        const next = new Set(selectedIndices)
        if (allFilteredSelected) {
            for (const it of filteredItems) next.delete(it.index)
        } else {
            for (const it of filteredItems) next.add(it.index)
        }
        selectedIndices = next
        selectMode = true
    }

    function deselectAllOnly() {
        selectedIndices = new Set()
    }

    function clearSelection() {
        selectedIndices = new Set()
        selectMode = false
    }

    function activeTargetIndices(): number[] {
        if (selectedIndices.size > 0) return Array.from(selectedIndices).sort((a, b) => a - b)
        return filteredItems.map((it) => it.index)
    }

    // ------------------------------------------------------------------ Single-Tap Detail & Inline Edit Sheet (A6)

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
    } | null>(null)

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
        const isProtected = isAssetMaidProtectedAsset(item.entry[0])
        const refs = !isProtected && targetOwner ? scanAssetReferences(targetOwner, item.entry[0]) : { count: 0, locations: [] }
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
        }
    }

    function stepDetailAsset(delta: number) {
        if (!detailTarget) return
        const pos = filteredItems.findIndex((it) => it.index === detailTarget!.index)
        if (pos < 0) return
        const nextItem = filteredItems[pos + delta]
        if (nextItem) void openDetailSheet(nextItem)
    }

    let detailRenameCollision = $derived.by(() => {
        if (!detailTarget || detailTarget.isProtected) return ''
        const clean = detailTarget.newName.trim()
        if (!clean || clean === detailTarget.oldName) return ''
        const rep = detectRenameCollisions(rawAssets, [
            { index: detailTarget.index, oldName: detailTarget.oldName, newName: clean },
        ])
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
        pushUndoSnapshot(`이름 변경: ${detailTarget.oldName}`)
        const nextAssets = rawAssets.map((a): AssetEntry => [a[0], a[1], a[2]])
        const plan = [{ index: detailTarget.index, oldName: detailTarget.oldName, newName: clean }]
        applyBatchRenamePlan(nextAssets, plan)
        const nextFolders = syncFolderMapOnRename(folderState, plan)
        let refUpdated = 0
        if (detailTarget.updateRefs && targetOwner) {
            refUpdated = replaceAssetReferences(targetOwner, detailTarget.oldName, clean)
        }
        commitAssets(nextAssets, nextFolders)
        detailTarget = null
        showToast(refUpdated > 0 ? `이름을 바꾸고 참조 ${refUpdated}곳도 함께 고쳤어요` : '이름을 바꿨어요')
    }

    function moveSingleAssetToFolder(idx: number, folderName: string | null) {
        pushUndoSnapshot(folderName ? `폴더 이동: ${folderName}` : '폴더 해제')
        persistFoldersOnly(assignAssetsToFolder(folderState, rawAssets, [idx], folderName))
        showToast(folderName ? `"${folderName}" 폴더로 옮겼어요` : '미분류로 옮겼어요')
    }

    async function handleDeleteSingleAsset(idx: number) {
        const entry = rawAssets[idx]
        if (!entry) return
        if (isAssetMaidProtectedAsset(entry[0])) {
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

    // ------------------------------------------------------------------ Add / Delete Assets (A5)

    async function handleAddAssets() {
        const files = await selectMultipleFile([
            'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg',
            'mp4', 'webm', 'mp3', 'ogg', 'wav',
            'ttf', 'otf', 'woff', 'woff2', 'css',
        ])
        if (!files || files.length === 0) return
        busyText = `에셋 ${files.length}개 추가 중...`
        try {
            pushUndoSnapshot(`에셋 ${files.length}개 추가`)
            const nextAssets = rawAssets.map((a): AssetEntry => [a[0], a[1], a[2]])
            let nextFolders = folderState
            const now = Date.now()
            const newRecent: Array<{ name: string; at: number }> = []
            for (const f of files) {
                const savedPath = await saveAsset(f.data)
                const ext = f.name.split('.').pop()?.toLowerCase() || 'png'
                const idx = nextAssets.length
                nextAssets.push([f.name, savedPath, ext])
                newRecent.push({ name: f.name, at: now })
                if (activeFolder !== '__all__' && activeFolder !== '__unfiled__') {
                    nextFolders = assignAssetsToFolder(nextFolders, nextAssets, [idx], activeFolder)
                }
            }
            recentImportLog = [...recentImportLog, ...newRecent].slice(-500)
            justImportedCount = files.length
            commitAssets(nextAssets, nextFolders)
            showToast(`에셋 ${files.length}개를 추가했어요`)
        } catch (err) {
            alertError(`에셋 추가 실패: ${err}`)
        } finally {
            busyText = ''
        }
    }

    async function handleDeleteSelected() {
        const indices = Array.from(selectedIndices)
        if (indices.length === 0) return
        const amCount = indices.filter((i) => rawAssets[i] && isAssetMaidProtectedAsset(rawAssets[i][0])).length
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
        busyText = `ZIP 백업 준비 중 (0/${indices.length})...`
        try {
            const label = (activeMode === 'bot' ? targetChar?.name : targetModule?.name) || 'assets'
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
                folders: folderState.folders,
                sourceLabel: label,
                onProgress: (done, total, cur) => {
                    busyText = `ZIP 묶는 중 (${done}/${total}) ${cur}`
                },
            })
            if (count === 0) {
                showToast('읽을 수 있는 에셋 파일이 없어요')
                return
            }
            const outBytes = new Uint8Array(await blob.arrayBuffer())
            await downloadFile(`${label.replace(/[\\/:*?"<>|]/g, '_')}_assets_${count}.zip`, outBytes)
            showToast(failed.length > 0 ? `${count}개 백업 완료 (${failed.length}개 건너뜀)` : `에셋 ${count}개를 ZIP(manifest 포함)으로 저장했어요`)
        } catch (err) {
            alertError(`ZIP 내보내기 실패: ${err}`)
        } finally {
            busyText = ''
        }
    }

    function triggerZipImport() {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.zip,application/zip'
        input.onchange = async () => {
            const file = input.files?.[0]
            if (!file) return
            await handleImportZipBlob(file)
        }
        input.click()
    }

    async function handleImportZipBlob(blob: Blob) {
        busyText = 'ZIP 목차(중앙 디렉터리) 읽는 중...'
        try {
            let manifestBytes: Uint8Array | null = null
            const stored: Array<{ path: string; filename: string; key: string; ext: string }> = []
            const failed: string[] = []
            let count = 0

            const { skipped } = await forEachZipEntry(
                blob,
                async (path, bytes) => {
                    const filename = path.split('/').pop() || ''
                    if (!filename) return
                    if (path === ZIP_MANIFEST_NAME) {
                        manifestBytes = bytes
                        return
                    }
                    if (ZIP_META_FILE_NAMES.has(filename)) return
                    try {
                        const key = await saveAsset(bytes)
                        const ext = filename.split('.').pop()?.toLowerCase() || 'png'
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
            failed.push(...skipped)

            const manifest = parseZipManifest(manifestBytes)
            const files = stored.map((item) => {
                const m = manifest?.byPath.get(item.path)
                return {
                    name: m ? m.name : item.filename,
                    key: item.key,
                    ext: item.ext,
                    folder: m?.folder || '',
                }
            })

            const existingNames = new Set(rawAssets.map((a) => a[0]))
            const duplicateCount = files.filter((f) => existingNames.has(f.name)).length

            if (duplicateCount > 0) {
                pendingZipImport = {
                    files,
                    folders: manifest?.folders ?? [],
                    failed,
                    hasManifest: Boolean(manifest),
                    duplicateCount,
                    policy: 'skip',
                }
            } else {
                applyZipImportFiles(files, manifest?.folders ?? [], failed, 'rename')
            }
        } catch (err) {
            alertError(`ZIP 불러오기 실패: ${err}`)
        } finally {
            busyText = ''
        }
    }

    function applyZipImportFiles(
        files: Array<{ name: string; key: string; ext: string; folder: string }>,
        manifestFolders: string[],
        failed: string[],
        policy: 'skip' | 'rename' | 'overwrite'
    ) {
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
        const now = Date.now()
        const newRecent: Array<{ name: string; at: number }> = []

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
                    nextAssets.push([finalName, f.key, f.ext])
                    added++
                }
            } else {
                existingNames.add(f.name)
                nameToIdx.set(f.name, nextAssets.length)
                nextAssets.push([f.name, f.key, f.ext])
                added++
            }
            newRecent.push({ name: finalName, at: now })
            const targetFolder = f.folder || (activeFolder !== '__all__' && activeFolder !== '__unfiled__' ? activeFolder : '')
            if (targetFolder) {
                if (!nextFolders.folders.includes(targetFolder)) {
                    nextFolders.folders = [...nextFolders.folders, targetFolder].sort((a, b) => a.localeCompare(b))
                }
                nextFolders.map[finalName] = targetFolder
            }
        }

        recentImportLog = [...recentImportLog, ...newRecent].slice(-500)
        commitAssets(nextAssets, nextFolders)
        pendingZipImport = null
        showToast(
            `ZIP 완료 · 추가 ${added}${overwritten ? `, 덮어씀 ${overwritten}` : ''}${skippedCount ? `, 건너뜀 ${skippedCount}` : ''}${failed.length ? `, 실패 ${failed.length}` : ''}`
        )
    }

    // ------------------------------------------------------------------ Copy / Paste

    function handleCopySelected() {
        const indices = activeTargetIndices()
        if (indices.length === 0) return
        const n = copyAssetsToClipboard(rawAssets, indices, folderState)
        clipboardCount = getClipboardAssetCount()
        showToast(`에셋 ${n}개(폴더 포함)를 복사했어요`)
    }

    function handlePasteClipboard() {
        if (clipboardCount === 0) {
            showToast('복사해 둔 에셋이 없어요')
            return
        }
        pushUndoSnapshot('에셋 붙여넣기')
        const nextAssets = rawAssets.map((a): AssetEntry => [a[0], a[1], a[2]])
        const res = pasteClipboardAssets(nextAssets, 'rename', folderState)
        commitAssets(nextAssets, res.nextFolderState ?? folderState)
        showToast(`붙여넣기 완료 (추가 ${res.added}개)`)
    }

    // ------------------------------------------------------------------ Batch Rename Sheet (A6 collision check)

    let showRenameSheet = $state(false)
    let renameMode: BatchRenameMode = $state('replace')
    let renameFind = $state('')
    let renameReplace = $state('')
    let renamePrefix = $state('')
    let renameSuffix = $state('')
    let renameSeqBase = $state('')
    let renameSeqStart = $state(1)
    let renameSeqPad = $state(2)
    let renameAlsoUpdateRefs = $state(true)

    let renamePlan = $derived.by(() => {
        if (!showRenameSheet) return []
        return buildBatchRenamePlan(rawAssets, activeTargetIndices(), {
            mode: renameMode,
            find: renameFind,
            replaceWith: renameReplace,
            prefix: renamePrefix,
            suffix: renameSuffix,
            seqBase: renameSeqBase,
            seqStart: renameSeqStart,
            seqPad: renameSeqPad,
        })
    })

    let renameCollisionReport = $derived.by(() => detectRenameCollisions(rawAssets, renamePlan))

    function applyRenameSheet() {
        if (renamePlan.length === 0) {
            showToast('바뀔 이름이 없어요')
            return
        }
        if (renameCollisionReport.hasCollisions) {
            showToast('이름이 겹치는 항목이 있어 적용할 수 없어요')
            return
        }
        pushUndoSnapshot(`일괄 이름 변경 (${renamePlan.length}개)`)
        const nextAssets = rawAssets.map((a): AssetEntry => [a[0], a[1], a[2]])
        const changed = applyBatchRenamePlan(nextAssets, renamePlan)
        const nextFolders = syncFolderMapOnRename(folderState, renamePlan)
        let refUpdated = 0
        if (renameAlsoUpdateRefs && targetOwner) {
            for (const item of renamePlan) {
                refUpdated += replaceAssetReferences(targetOwner, item.oldName, item.newName)
            }
        }
        commitAssets(nextAssets, nextFolders)
        showRenameSheet = false
        showToast(refUpdated > 0 ? `${changed}개 이름 변경 · 참조 ${refUpdated}곳 함께 수정` : `${changed}개 이름을 바꿨어요`)
    }

    // ------------------------------------------------------------------ Folder Sheet

    let showFolderSheet = $state(false)
    let newFolderName = $state('')
    let renamingFolder: string | null = $state(null)
    let renameFolderInput = $state('')

    function handleCreateFolder() {
        const clean = newFolderName.trim()
        if (!clean) return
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
        if (!clean) return
        const prev = renamingFolder
        persistFoldersOnly(renameAssetFolder(folderState, prev, clean))
        if (activeFolder === prev) activeFolder = clean
        renamingFolder = null
        renameFolderInput = ''
    }

    async function handleDeleteFolder(name: string) {
        const ok = await alertConfirm(`"${name}" 폴더를 삭제할까요? (안의 에셋은 지워지지 않고 미분류로 남아요)`)
        if (!ok) return
        persistFoldersOnly(deleteAssetFolder(folderState, name))
        if (activeFolder === name) activeFolder = '__all__'
    }

    // ------------------------------------------------------------------ Tools Sheet (A4, A6, r007, r017)

    let showToolsSheet = $state(false)
    let duplicateReport = $state<DuplicateAnalysis | null>(null)
    let showDuplicateSheet = $state(false)
    let recentCountInput = $state(10)

    async function runDuplicateScan(deepHash: boolean) {
        showToolsSheet = false
        if (!deepHash) {
            duplicateReport = findDuplicateAssets(rawAssets, true)
            showDuplicateSheet = true
            return
        }
        busyText = '같은 파일(SHA-256 해시) 검사 중...'
        try {
            duplicateReport = await findDuplicateAssetsByContent(
                rawAssets,
                async (p) => {
                    const data = await readImage(p)
                    return data ? new Uint8Array(data) : null
                },
                true,
                (done, total) => { busyText = `파일 해시 검사 중 (${done}/${total})...` }
            )
            showDuplicateSheet = true
        } finally {
            busyText = ''
        }
    }

    function applyRemoveDuplicates() {
        if (!duplicateReport || duplicateReport.duplicateIndices.length === 0) return
        pushUndoSnapshot(`중복 파일 ${duplicateReport.duplicateIndices.length}개 정리`)
        const nextAssets = removeAssetIndices(rawAssets, duplicateReport.duplicateIndices)
        commitAssets(nextAssets)
        showDuplicateSheet = false
        showToast(`같은 파일 ${duplicateReport.duplicateIndices.length}개를 정리했어요`)
    }

    function selectUnusedAssets() {
        showToolsSheet = false
        if (!targetOwner) return
        const unused = findUnusedAssetIndices(targetOwner, rawAssets)
        if (unused.length === 0) {
            showToast('어디에서도 안 쓰는 에셋이 없어요!')
            return
        }
        selectedIndices = new Set(unused)
        selectMode = true
        showToast(`안 쓰는 에셋 ${unused.length}개를 선택했어요 (확인 후 지우거나 옮기세요)`)
    }

    function selectSlimmingCandidates() {
        showToolsSheet = false
        const res = analyzeAssetSlimming(rawAssets)
        if (res.recommendedDropIndices.length === 0) {
            showToast('감정별로 줄일 중복 변형이 없어요')
            return
        }
        selectedIndices = new Set(res.recommendedDropIndices)
        selectMode = true
        showToast(`감정별 줄이기 후보 ${res.recommendedDropIndices.length}개(${res.groups.length}개 감정)를 선택했어요`)
    }

    function selectRecentByMinutes(minutes: number) {
        showToolsSheet = false
        const cutoff = Date.now() - minutes * 60 * 1000
        const names = new Set(recentImportLog.filter((r) => r.at >= cutoff).map((r) => r.name))
        const indices: number[] = []
        rawAssets.forEach((a, i) => {
            if (names.has(a[0])) indices.push(i)
        })
        if (indices.length === 0) {
            showToast(`최근 ${minutes}분 안에 추가한 에셋이 없어요`)
            return
        }
        selectedIndices = new Set(indices)
        selectMode = true
        showToast(`최근 ${minutes}분 추가 ${indices.length}개를 선택했어요`)
    }

    function selectRecentByCount() {
        showToolsSheet = false
        const n = Math.max(1, Math.min(rawAssets.length, Number(recentCountInput) || 10))
        const start = Math.max(0, rawAssets.length - n)
        const indices: number[] = []
        for (let i = start; i < rawAssets.length; i++) indices.push(i)
        selectedIndices = new Set(indices)
        selectMode = true
        showToast(`뒤에서 최근 ${indices.length}개를 선택했어요`)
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
        busyText = '그림 메타데이터(프롬프트) 검사 중...'
        try {
            const targets: Array<{ index: number; name: string; format: 'png' | 'jpeg' | 'webp'; bytes: Uint8Array }> = []
            let skippedAnimated = 0
            for (let i = 0; i < rawAssets.length; i++) {
                const a = rawAssets[i]
                if (!a || !a[1] || isAssetMaidProtectedAsset(a[0])) continue
                const ext = inferAssetExtension(a)
                if (!['png', 'jpg', 'jpeg', 'webp'].includes(ext)) continue
                busyText = `메타데이터 검사 중 (${i + 1}/${rawAssets.length})...`
                const bytes = await readImage(a[1])
                if (!bytes) continue
                const u8 = new Uint8Array(bytes)
                const rep = inspectImageMetadata(u8)
                if (!rep.supported || !rep.hasMetadata || rep.format === 'unknown') continue
                if (rep.animated) { skippedAnimated++; continue }
                targets.push({ index: i, name: a[0], format: rep.format, bytes: u8 })
            }
            busyText = ''
            if (targets.length === 0) {
                showToast(skippedAnimated > 0 ? `프롬프트 메타데이터 없음 (움짤 ${skippedAnimated}개 건너뜀)` : '메타데이터가 남은 그림이 없어요!')
                return
            }
            const ok = await alertConfirm(
                `그림 ${targets.length}개에 프롬프트/EXIF 메타데이터가 남아 있어요.\n이름·폴더는 그대로 두고 깨끗하게 다시 저장할까요? (webp·jpg 화질 95%)`
            )
            if (!ok) return

            pushUndoSnapshot(`그림 메타데이터 ${targets.length}개 정리`)
            const nextAssets = rawAssets.map((a): AssetEntry => [a[0], a[1], a[2]])
            let cleaned = 0
            for (let i = 0; i < targets.length; i++) {
                const t = targets[i]
                busyText = `메타데이터 지우는 중 (${i + 1}/${targets.length}) · ${t.name}`
                const cleanBytes = await reencodeCleanImageBytes(t.bytes, t.format)
                if (!cleanBytes) continue
                const newKey = await saveAsset(cleanBytes)
                nextAssets[t.index][1] = newKey
                cleaned++
            }
            commitAssets(nextAssets)
            showToast(`${cleaned}개 그림의 메타데이터를 깨끗이 지웠어요`)
        } catch (err) {
            alertError(`메타데이터 정리 실패: ${err}`)
        } finally {
            busyText = ''
        }
    }

    // ------------------------------------------------------------------ Bot <-> Module Convert Sheet

    let showConvertSheet = $state(false)
    let convertName = $state('')
    let convertIncludeRegex = $state(true)
    let convertIncludeLore = $state(true)
    let convertIncludeBg = $state(false)

    function openConvertSheet() {
        convertName = (activeMode === 'bot' ? targetChar?.name : targetModule?.name) || ''
        showConvertSheet = true
    }

    function executeConvert() {
        if (activeMode === 'bot' && targetChar) {
            const newMod = buildModuleFromCharacter(targetChar, {
                name: convertName,
                includeRegex: convertIncludeRegex,
                includeLorebook: convertIncludeLore,
                includeBackgroundHTML: convertIncludeBg,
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

<div class="ag-root" class:ag-fullscreen={fullscreen}>
    {#if fullscreen}
        <header class="ag-header">
            <div class="ag-header-left">
                <span class="ag-header-title">에셋의 신</span>
                <div class="ag-scope-switch">
                    <button type="button" class:active={activeMode === 'bot'} onclick={() => { activeMode = 'bot' }}>봇</button>
                    <button type="button" class:active={activeMode === 'module'} onclick={() => { activeMode = 'module' }}>모듈</button>
                </div>
                {#if activeMode === 'bot'}
                    <select class="ag-target-select" bind:value={pickedCharIdx}>
                        {#each DBState.db.characters as c, idx ((c.chaId || 'c') + ':' + idx)}
                            {#if c.type === 'character'}
                                <option value={idx}>{c.name} ({c.additionalAssets?.length ?? 0})</option>
                            {/if}
                        {/each}
                    </select>
                {:else}
                    <select class="ag-target-select" bind:value={pickedModuleId}>
                        {#each DBState.db.modules as m, mIdx ((m.id || 'm') + ':' + mIdx)}
                            <option value={m.id}>{m.name} ({m.assets?.length ?? 0})</option>
                        {/each}
                    </select>
                {/if}
            </div>
            <div class="ag-header-right">
                {#if undoCount > 0}
                    <button type="button" class="ag-ghost-btn" title={`되돌리기: ${undoTopLabel}`} onclick={performUndo}>
                        되돌리기({undoCount})
                    </button>
                {/if}
                <button type="button" class="ag-ghost-btn" aria-label="닫기" onclick={handleClose}>✕</button>
            </div>
        </header>
    {/if}

    <!-- SINGLE ULTRA-CLEAN TOP BAR (Selection-aware & narrow-sidebar safe!) -->
    {#if selectMode}
        <div class="ag-topbar ag-topbar-select">
            <div class="flex items-center gap-2 min-w-0">
                <button type="button" class="ag-accent-btn whitespace-nowrap" onclick={selectAllFiltered}>
                    {allFilteredSelected ? '전체 해제' : '전체 선택'}
                </button>
                {#if selectedIndices.size > 0 && !allFilteredSelected}
                    <button type="button" class="ag-ghost-btn whitespace-nowrap" onclick={deselectAllOnly}>
                        비우기
                    </button>
                {/if}
                <span class="text-xs font-bold text-[#9bb8ff] whitespace-nowrap">{selectedIndices.size}개</span>
            </div>
            <button type="button" class="ag-ghost-btn font-bold text-textcolor whitespace-nowrap" onclick={clearSelection}>
                취소
            </button>
        </div>
    {:else}
        <div class="ag-topbar">
            <button
                type="button"
                class="ag-scope-trigger"
                onclick={() => { folderMenuOpen = !folderMenuOpen }}
            >
                <span class="truncate">{currentScopeTitle}</span>
                <span class="ag-caret">{folderMenuOpen ? '▴' : '▾'}</span>
            </button>

            <div class="ag-top-actions">
                {#if !fullscreen && undoCount > 0}
                    <button type="button" class="ag-ghost-btn" title={`되돌리기: ${undoTopLabel}`} onclick={performUndo}>
                        <Undo2Icon size={13} />
                    </button>
                {/if}
                <button type="button" class="ag-ghost-btn" class:active={searchOpen} title="에셋 검색" onclick={() => { searchOpen = !searchOpen; if (!searchOpen) searchQuery = '' }}>
                    <SearchIcon size={13} />
                </button>
                <button type="button" class="ag-accent-btn whitespace-nowrap" onclick={handleAddAssets}>
                    +추가
                </button>
                <button
                    type="button"
                    class="ag-ghost-btn whitespace-nowrap"
                    onclick={() => { selectMode = true }}
                >
                    선택
                </button>
                <button type="button" class="ag-ghost-btn whitespace-nowrap" onclick={() => { showToolsSheet = true }}>
                    도구
                </button>
                {#if !fullscreen}
                    <button
                        type="button"
                        class="ag-ghost-btn"
                        title="전체 화면으로 에셋의 신 열기"
                        onclick={() => { minirisuPanels.assetGod = true }}
                    >
                        <Maximize2Icon size={13} />
                    </button>
                {/if}
            </div>
        </div>
    {/if}

    <!-- Expandable Underline Search Row -->
    {#if searchOpen}
        <div class="ag-search-row">
            <input type="text" placeholder="에셋 이름 검색..." bind:value={searchQuery} />
            {#if searchQuery}
                <button type="button" class="ag-ghost-btn" onclick={() => { searchQuery = '' }}>지우기</button>
            {/if}
        </div>
    {/if}

    <!-- Contextual Post-Import Strip (Only right after adding files) -->
    {#if justImportedCount > 0 && !selectMode}
        <div class="ag-import-strip">
            <span>방금 <b>{justImportedCount}개</b> 추가됨</span>
            <div class="ag-import-actions">
                <button type="button" class="ag-link-accent" onclick={() => {
                    recentCountInput = justImportedCount
                    selectRecentByCount()
                    justImportedCount = 0
                    showRenameSheet = true
                }}>바로 이름 정리</button>
                <button type="button" class="ag-ghost-btn" onclick={() => {
                    recentCountInput = justImportedCount
                    selectRecentByCount()
                    justImportedCount = 0
                    showFolderSheet = true
                }}>폴더 이동</button>
                <button type="button" class="ag-ghost-btn" onclick={() => { justImportedCount = 0 }}>✕</button>
            </div>
        </div>
    {/if}

    <!-- Unified Transparent Folder & View Dropdown -->
    {#if folderMenuOpen}
        <div class="ag-dropdown">
            <div class="ag-dropdown-sec">
                <button
                    type="button"
                    class="ag-dd-row"
                    class:active={assetSection === 'bot' && activeFolder === '__all__'}
                    onclick={() => { assetSection = 'bot'; activeFolder = '__all__'; folderMenuOpen = false; clearSelection() }}
                >
                    <span>전체 봇 에셋 ({partitioned.bot.length})</span>
                    {#if assetSection === 'bot' && activeFolder === '__all__'}<span>✓</span>{/if}
                </button>
                <button
                    type="button"
                    class="ag-dd-row"
                    class:active={assetSection === 'bot' && activeFolder === '__unfiled__'}
                    onclick={() => { assetSection = 'bot'; activeFolder = '__unfiled__'; folderMenuOpen = false; clearSelection() }}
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
                        onclick={() => { assetSection = 'bot'; activeFolder = f; folderMenuOpen = false; clearSelection() }}
                    >
                        <span class="flex items-center gap-2">
                            <span class="ag-dot" style="background: {folderColor(f)};"></span>
                            <span>{f} ({fCount})</span>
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
                        onclick={() => { assetSection = 'am'; folderMenuOpen = false; clearSelection() }}
                    >
                        <span class="text-[#e9d5ff]">에셋메이드 삽화 분리함 ({partitioned.am.length})</span>
                        {#if assetSection === 'am'}<span>✓</span>{/if}
                    </button>
                </div>
            {/if}
            <div class="ag-dropdown-foot">
                <button type="button" class="ag-link-accent" onclick={() => { folderMenuOpen = false; showFolderSheet = true }}>
                    + 폴더 추가 · 관리
                </button>
                <button type="button" class="ag-ghost-btn" onclick={() => { viewMode = viewMode === 'grid' ? 'list' : 'grid'; folderMenuOpen = false }}>
                    {viewMode === 'grid' ? '목록형으로 보기' : '격자형으로 보기'}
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

    <!-- FRAMELESS GALLERY / SLIM LIST -->
    <div class="ag-content" class:has-dock={selectMode}>
        {#if displayedItems.length === 0}
            <div class="ag-empty">
                <ImageOffIcon size={26} />
                <span>{searchQuery ? '검색 결과가 없어요' : '등록된 에셋이 없어요'}</span>
            </div>
        {:else if viewMode === 'grid'}
            <div class="ag-photo-grid">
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
                        onpointerdown={(e) => onAssetPointerDown(e, item.index)}
                        onpointermove={onAssetPointerMove}
                        onpointerup={onAssetPointerUp}
                        onpointercancel={onAssetPointerUp}
                        onclick={() => handleAssetTap(item)}
                    >
                        {#if isImg && previewUrls[item.entry[1]]}
                            <img src={previewUrls[item.entry[1]]} alt={item.entry[0]} loading="lazy" decoding="async" />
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
                        onpointerdown={(e) => onAssetPointerDown(e, item.index)}
                        onpointermove={onAssetPointerMove}
                        onpointerup={onAssetPointerUp}
                        onpointercancel={onAssetPointerUp}
                        onclick={() => handleAssetTap(item)}
                    >
                        {#if selectMode}
                            <span class="ag-check-inline" class:checked={isSel}>{isSel ? '✓' : ''}</span>
                        {/if}
                        <div class="ag-row-thumb">
                            {#if isImg && previewUrls[item.entry[1]]}
                                <img src={previewUrls[item.entry[1]]} alt={item.entry[0]} loading="lazy" decoding="async" />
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

    <!-- CONTEXTUAL BOTTOM THUMB DOCK (270px Narrow-Sidebar Safe, Zero Text Break!) -->
    {#if selectMode}
        {@const c10 = countRecentByMinutes(10)}
        <div class="ag-thumb-dock" class:ag-dock-fixed={fullscreen}>
            <div class="ag-dock-quick">
                <div class="ag-dock-recent">
                    <button type="button" class="ag-dock-link whitespace-nowrap" onclick={() => selectRecentByMinutes(10)}>
                        최근10분({c10})
                    </button>
                    <span class="opacity-35">·</span>
                    <span class="ag-dock-n whitespace-nowrap">
                        뒤
                        <input type="number" min="1" bind:value={recentCountInput} />
                        <button type="button" class="ag-link-accent whitespace-nowrap" onclick={selectRecentByCount}>개 선택</button>
                    </span>
                </div>
                <button type="button" class="ag-ghost-btn whitespace-nowrap shrink-0" onclick={clearSelection}>취소</button>
            </div>
            <div class="ag-dock-grid">
                <button type="button" onclick={() => { showRenameSheet = true }} disabled={selectedIndices.size === 0}>이름</button>
                <button type="button" onclick={() => { showFolderSheet = true }} disabled={selectedIndices.size === 0}>폴더</button>
                <button type="button" onclick={handleCopySelected} disabled={selectedIndices.size === 0}>복사</button>
                <button type="button" class="ag-danger" onclick={handleDeleteSelected} disabled={selectedIndices.size === 0}>삭제</button>
            </div>
        </div>
    {/if}

    <!-- SINGLE-TAP DETAIL & INLINE EDIT GLASS SHEET -->
    {#if detailTarget}
        {@const curEntry = rawAssets[detailTarget.index]}
        {@const curFolder = curEntry ? folderOfAsset(folderState, curEntry) : ''}
        <BackLayer onback={() => { detailTarget = null }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { detailTarget = null }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <div class="flex items-center gap-3">
                        <button type="button" class="ag-ghost-btn" onclick={() => stepDetailAsset(-1)}>‹ 이전</button>
                        <button type="button" class="ag-ghost-btn" onclick={() => stepDetailAsset(1)}>다음 ›</button>
                    </div>
                    <button type="button" class="ag-ghost-btn" onclick={() => { detailTarget = null }}>✕</button>
                </div>

                {#if isVideoExtension(detailTarget.ext) && detailTarget.url}
                    <!-- svelte-ignore a11y_media_has_caption -->
                    <video src={detailTarget.url} controls playsinline class="w-full max-h-[45vh] bg-black"></video>
                {:else if isAudioExtension(detailTarget.ext) && detailTarget.url}
                    <audio src={detailTarget.url} controls class="w-full my-2"></audio>
                {:else}
                    <div class="ag-detail-top">
                        <button
                            type="button"
                            class="ag-detail-thumb"
                            onclick={() => { if (detailTarget?.url && isImageExtension(detailTarget.ext)) openImageQuickZoom(detailTarget.url) }}
                            title="탭하여 크게 보기"
                        >
                            {#if detailTarget.url && isImageExtension(detailTarget.ext)}
                                <img src={detailTarget.url} alt={detailTarget.oldName} />
                            {:else}
                                <span class="ag-media-tag">{detailTarget.ext.toUpperCase()}</span>
                            {/if}
                        </button>
                        <div class="ag-detail-meta">
                            <span class="ag-help">{detailTarget.ext.toUpperCase()}{detailTarget.refCount > 0 ? ` · 본문 참조 ${detailTarget.refCount}곳` : ''}</span>
                            {#if detailTarget.isProtected}
                                <div class="ag-detail-readonly">{detailTarget.oldName}</div>
                                <span class="ag-help">에셋메이드 삽화는 이름 변경이 잠겨 있어요</span>
                            {:else}
                                <label class="ag-line-field">
                                    <span>에셋 이름</span>
                                    <input class="ag-line-input" type="text" bind:value={detailTarget.newName} />
                                </label>
                                {#if detailRenameCollision}
                                    <div class="ag-error-box">{detailRenameCollision}</div>
                                {/if}
                                {#if detailTarget.refCount > 0}
                                    <label class="ag-check-row">
                                        <input type="checkbox" bind:checked={detailTarget.updateRefs} />
                                        <span>로어·정규식·첫 메시지 참조({detailTarget.refCount}곳) 함께 변경</span>
                                    </label>
                                {/if}
                            {/if}
                        </div>
                    </div>
                {/if}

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
                    <button type="button" class="ag-danger font-semibold" onclick={() => handleDeleteSingleAsset(detailTarget!.index)}>
                        이 에셋 삭제
                    </button>
                    <div class="flex items-center gap-4">
                        {#if detailTarget.url && isImageExtension(detailTarget.ext)}
                            <button type="button" class="ag-ghost-btn" onclick={() => openImageQuickZoom(detailTarget!.url)}>크게 보기</button>
                        {/if}
                        {#if !detailTarget.isProtected}
                            <button type="button" class="ag-link-accent" onclick={applyDetailRename} disabled={Boolean(detailRenameCollision)}>
                                저장 완료
                            </button>
                        {/if}
                    </div>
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
                    <button type="button" class="ag-ghost-btn" onclick={() => { pendingZipImport = null }}>✕</button>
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
                    applyZipImportFiles(pendingZipImport.files, pendingZipImport.folders, pendingZipImport.failed, pendingZipImport.policy)
                }}>
                    ZIP 적용하기
                </button>
            </div>
        </div>
    {/if}

    <!-- Tools Sheet (Secondary actions cleanly tucked here!) -->
    {#if showToolsSheet}
        <BackLayer onback={() => { showToolsSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { showToolsSheet = false }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <h3>에셋 정리 도구</h3>
                    <button type="button" class="ag-ghost-btn" onclick={() => { showToolsSheet = false }}>✕</button>
                </div>
                <div class="ag-tool-list">
                    {#if clipboardCount > 0}
                        <button type="button" class="ag-tool-row ag-tool-highlight" onclick={() => { showToolsSheet = false; handlePasteClipboard() }}>
                            <span>복사한 에셋 붙여넣기 ({clipboardCount}개)</span>
                            <small>폴더 구조 유지</small>
                        </button>
                    {/if}
                    <button type="button" class="ag-tool-row" onclick={() => { showToolsSheet = false; showRenameSheet = true }}>
                        <span>이름 일괄 정리</span>
                        <small>치환 · 앞/뒤 · 번호 · 확장자</small>
                    </button>
                    <button type="button" class="ag-tool-row" onclick={() => runDuplicateScan(true)}>
                        <span>중복 파일 정밀 정리</span>
                        <small>내용 해시 비교</small>
                    </button>
                    <button type="button" class="ag-tool-row" onclick={selectUnusedAssets}>
                        <span>안 쓰는 에셋 골라내기</span>
                        <small>로어·정규식 대조</small>
                    </button>
                    <button type="button" class="ag-tool-row" onclick={runMetadataCleaner}>
                        <span>그림 프롬프트(EXIF) 지우기</span>
                        <small>화질 유지 청소</small>
                    </button>
                    <button type="button" class="ag-tool-row" onclick={selectSlimmingCandidates}>
                        <span>감정별 중복 변형 줄이기</span>
                        <small>비슷한 표정 후보 선택</small>
                    </button>
                    {#if activeMode === 'bot'}
                        <button type="button" class="ag-tool-row" onclick={selectAllAssetMaid}>
                            <span>에셋메이드 그림 모두 선택</span>
                            <small>{partitioned.am.length}개</small>
                        </button>
                    {/if}
                    <button type="button" class="ag-tool-row" onclick={() => { showToolsSheet = false; void handleExportZip() }}>
                        <span>ZIP 파일로 통째 저장</span>
                        <small>폴더 매니페스트 포함</small>
                    </button>
                    <button type="button" class="ag-tool-row" onclick={() => { showToolsSheet = false; triggerZipImport() }}>
                        <span>ZIP 파일 불러오기</span>
                        <small>ZIP64 지원</small>
                    </button>
                    <button type="button" class="ag-tool-row" onclick={() => { showToolsSheet = false; openConvertSheet() }}>
                        <span>{activeMode === 'bot' ? '캐릭터 → 새 모듈 변환' : '모듈 → 새 캐릭터 변환'}</span>
                        <small>로어·정규식 선택 포함</small>
                    </button>
                </div>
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
                    <h3>중복 파일 · 이름 겹침 결과</h3>
                    <button type="button" class="ag-ghost-btn" onclick={() => { showDuplicateSheet = false }}>✕</button>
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
                        <b>이름만 같은 다른 그림 {duplicateReport.sameNameCollisions.length}묶음</b> (자동 삭제하지 않아요)
                        <div class="ag-preview-box mt-2">
                            {#each duplicateReport.sameNameCollisions.slice(0, 12) as grp}
                                <div class="ag-preview-row">
                                    <span>{grp.displayName} ({grp.indices.length}장)</span>
                                    <button type="button" class="ag-link-accent" onclick={() => {
                                        selectedIndices = new Set(grp.indices)
                                        selectMode = true
                                        showDuplicateSheet = false
                                        showRenameSheet = true
                                        renameMode = 'sequential'
                                        renameSeqBase = grp.displayName
                                    }}>이름 정리</button>
                                </div>
                            {/each}
                        </div>
                    </div>
                {/if}
            </div>
        </div>
    {/if}

    <!-- Batch Rename Sheet (A6 collision check) -->
    {#if showRenameSheet}
        <BackLayer onback={() => { showRenameSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { showRenameSheet = false }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <h3>이름 일괄 정리 ({activeTargetIndices().length}개 대상)</h3>
                    <button type="button" class="ag-ghost-btn" onclick={() => { showRenameSheet = false }}>✕</button>
                </div>
                <div class="ag-underline-tabs">
                    <button type="button" class:active={renameMode === 'replace'} onclick={() => { renameMode = 'replace' }}>치환</button>
                    <button type="button" class:active={renameMode === 'prefixSuffix'} onclick={() => { renameMode = 'prefixSuffix' }}>앞/뒤</button>
                    <button type="button" class:active={renameMode === 'sequential'} onclick={() => { renameMode = 'sequential' }}>번호</button>
                    <button type="button" class:active={renameMode === 'stripExt'} onclick={() => { renameMode = 'stripExt' }}>확장자 제거</button>
                </div>

                {#if renameMode === 'replace'}
                    <input class="ag-line-input" type="text" placeholder="찾을 글자" bind:value={renameFind} />
                    <input class="ag-line-input" type="text" placeholder="바꿀 글자 (비우면 삭제)" bind:value={renameReplace} />
                {:else if renameMode === 'prefixSuffix'}
                    <input class="ag-line-input" type="text" placeholder="앞에 붙일 글자" bind:value={renamePrefix} />
                    <input class="ag-line-input" type="text" placeholder="뒤에 붙일 글자" bind:value={renameSuffix} />
                {:else if renameMode === 'sequential'}
                    <input class="ag-line-input" type="text" placeholder="기본 이름 (예: kazuki)" bind:value={renameSeqBase} />
                    <div class="ag-input-row">
                        <input class="ag-line-input" type="number" min="0" bind:value={renameSeqStart} placeholder="시작 번호" />
                        <input class="ag-line-input" type="number" min="1" max="6" bind:value={renameSeqPad} placeholder="자릿수" />
                    </div>
                {:else}
                    <p class="ag-help">이름 끝의 `.png`, `.webp`, `.jpg` 같은 확장자만 깔끔하게 뗍니다.</p>
                {/if}

                <label class="ag-check-row">
                    <input type="checkbox" bind:checked={renameAlsoUpdateRefs} />
                    <span>로어·정규식·첫 메시지의 참조 이름도 함께 바꾸기</span>
                </label>

                {#if renameCollisionReport.hasCollisions}
                    <div class="ag-error-box">이름이 겹치는 항목이 {renameCollisionReport.collisions.size}개 있어요. 겹침을 풀어야 적용할 수 있어요.</div>
                {/if}

                <div class="ag-preview-box">
                    {#if renamePlan.length === 0}
                        <span class="ag-help">바뀔 항목이 없어요</span>
                    {:else}
                        {#each renamePlan.slice(0, 12) as p (p.index)}
                            {@const colMsg = renameCollisionReport.collisions.get(p.index)}
                            <div class="ag-preview-row" class:ag-preview-err={Boolean(colMsg)}>
                                <span class="truncate">{p.oldName}</span>
                                <span>→</span>
                                <span class="truncate font-semibold text-[#9bb8ff]">{p.newName}</span>
                            </div>
                        {/each}
                        {#if renamePlan.length > 12}
                            <div class="ag-help">외 {renamePlan.length - 12}개...</div>
                        {/if}
                    {/if}
                </div>

                <button
                    type="button"
                    class="ag-primary-full"
                    onclick={applyRenameSheet}
                    disabled={renamePlan.length === 0 || renameCollisionReport.hasCollisions}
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
                    <button type="button" class="ag-ghost-btn" onclick={() => { showFolderSheet = false }}>✕</button>
                </div>
                <div class="ag-input-row">
                    <input class="ag-line-input" type="text" placeholder="새 폴더 이름 입력..." bind:value={newFolderName} onkeydown={(e) => { if (e.key === 'Enter') handleCreateFolder() }} />
                    <button type="button" class="ag-accent-btn shrink-0" onclick={handleCreateFolder}>추가</button>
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
                                <button type="button" class="ag-link-accent shrink-0" onclick={handleConfirmRenameFolder}>저장</button>
                            {:else}
                                <button type="button" class="ag-folder-name-btn" onclick={() => {
                                    if (selectedIndices.size > 0) handleMoveSelectedToFolder(f)
                                    else { activeFolder = f; showFolderSheet = false }
                                }}>
                                    <span class="ag-dot" style="background: {folderColor(f)};"></span>
                                    <span>{f}</span>
                                </button>
                                <button type="button" class="ag-ghost-btn" onclick={() => { renamingFolder = f; renameFolderInput = f }}>이름</button>
                                <button type="button" class="ag-danger text-xs px-1" onclick={() => handleDeleteFolder(f)}>삭제</button>
                            {/if}
                        </div>
                    {/each}
                </div>
            </div>
        </div>
    {/if}

    <!-- Bot <-> Module Convert Sheet -->
    {#if showConvertSheet}
        <BackLayer onback={() => { showConvertSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { showConvertSheet = false }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <h3>{activeMode === 'bot' ? '캐릭터 → 모듈 변환' : '모듈 → 캐릭터 변환'}</h3>
                    <button type="button" class="ag-ghost-btn" onclick={() => { showConvertSheet = false }}>✕</button>
                </div>
                <input class="ag-line-input" type="text" placeholder="새 이름" bind:value={convertName} />
                <label class="ag-check-row"><input type="checkbox" bind:checked={convertIncludeLore} /><span>로어북 함께 복사</span></label>
                <label class="ag-check-row"><input type="checkbox" bind:checked={convertIncludeRegex} /><span>정규식 함께 복사</span></label>
                <label class="ag-check-row"><input type="checkbox" bind:checked={convertIncludeBg} /><span>배경 HTML 함께 복사</span></label>
                <button type="button" class="ag-primary-full" onclick={executeConvert}>
                    변환해서 새로 만들기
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
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 10px 14px 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        background: rgba(0, 0, 0, 0.16);
    }
    .ag-header-left {
        display: flex;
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
        gap: 8px;
        flex-shrink: 0;
    }
    .ag-scope-switch {
        display: flex;
        gap: 6px;
        font-size: 11.5px;
        flex-shrink: 0;
    }
    .ag-scope-switch button {
        color: var(--risu-theme-textcolor2, #7c8496);
        padding: 2px 3px;
        border-bottom: 1.5px solid transparent;
    }
    .ag-scope-switch button.active {
        color: #9bb8ff;
        font-weight: 700;
        border-bottom-color: #9bb8ff;
    }
    .ag-target-select {
        flex: 1;
        min-width: 0;
        max-width: 170px;
        background: transparent;
        border: 0;
        border-bottom: 1px solid rgba(255, 255, 255, 0.15);
        color: var(--risu-theme-textcolor, #eef1f7);
        font-size: 12px;
        padding: 2px 4px;
        outline: none;
    }
    .ag-target-select option { background: #161922; color: #eef1f7; }

    /* Single Ultra-Clean Top Bar */
    .ag-topbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 9px 4px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .ag-fullscreen .ag-topbar { padding: 9px 14px; }
    .ag-scope-trigger {
        display: flex;
        align-items: center;
        gap: 5px;
        font-size: 13px;
        font-weight: 700;
        color: var(--risu-theme-textcolor, #eef1f7);
        min-width: 0;
    }
    .ag-caret { font-size: 10px; color: var(--risu-theme-textcolor2, #8d96a8); }
    .ag-top-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
    }
    .ag-ghost-btn {
        font-size: 12px;
        color: var(--risu-theme-textcolor2, #aeb6c7);
        padding: 3px 4px;
    }
    .ag-ghost-btn:hover, .ag-ghost-btn.active {
        color: #ffffff;
        font-weight: 700;
    }
    .ag-accent-btn {
        font-size: 12px;
        font-weight: 700;
        color: #b8ceff;
        padding: 3px 6px;
        border-bottom: 1.5px solid rgba(184, 206, 255, 0.55);
    }
    .ag-link-accent {
        font-size: 12px;
        font-weight: 700;
        color: #9bb8ff;
    }
    .ag-danger { color: #f87171; }

    .ag-search-row {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 7px 10px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        background: rgba(255, 255, 255, 0.02);
    }
    .ag-search-row input {
        flex: 1;
        min-width: 0;
        background: transparent;
        border: 0;
        outline: none;
        color: var(--risu-theme-textcolor, #eef1f7);
        font-size: 12.5px;
    }

    .ag-import-strip {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 7px 10px;
        border-bottom: 1px solid rgba(155, 184, 255, 0.25);
        background: rgba(107, 147, 232, 0.1);
        font-size: 12px;
        color: #c8daff;
    }
    .ag-import-actions {
        display: flex;
        align-items: center;
        gap: 10px;
    }

    /* Transparent Frosted Dropdown */
    .ag-dropdown {
        background: rgba(18, 21, 29, 0.96);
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
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 8px 14px;
        text-align: left;
        color: #d5dbe7;
    }
    .ag-dd-row:hover { background: rgba(255, 255, 255, 0.04); }
    .ag-dd-row.active { color: #9bb8ff; font-weight: 700; }
    .ag-dropdown-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 8px 14px;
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
    .ag-content.has-dock { padding-bottom: 92px; }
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

    /* Frameless 2px Contact-Sheet Photo Grid */
    .ag-photo-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 2px;
        padding: 2px 0;
    }
    @media (min-width: 540px) {
        .ag-photo-grid {
            grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
        }
    }
    .ag-photo-cell {
        position: relative;
        aspect-ratio: 3 / 3.5;
        background: rgba(0, 0, 0, 0.28);
        overflow: hidden;
        padding: 0;
        border: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        text-align: left;
    }
    .ag-photo-cell img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center 22%;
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
        max-width: calc(100% - 30px);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 10px;
        font-weight: 700;
        padding: 1px 5px;
        background: rgba(10, 12, 18, 0.72);
    }
    .ag-check {
        position: absolute;
        top: 5px;
        right: 5px;
        width: 20px;
        height: 20px;
        border: 1.5px solid rgba(255, 255, 255, 0.7);
        background: rgba(0, 0, 0, 0.45);
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 11px;
        font-weight: 800;
        color: #fff;
        z-index: 2;
    }
    .ag-check.checked {
        background: #9bb8ff;
        border-color: #9bb8ff;
        color: #10131a;
    }
    .ag-photo-scrim {
        position: absolute;
        inset: auto 0 0 0;
        padding: 18px 6px 5px;
        background: linear-gradient(to top, rgba(8, 10, 14, 0.88) 0%, rgba(8, 10, 14, 0.34) 60%, transparent 100%);
    }
    .ag-photo-name {
        display: block;
        font-size: 11px;
        line-height: 1.2;
        color: rgba(244, 246, 251, 0.95);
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
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 7px 6px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.065);
        text-align: left;
    }
    .ag-row.selected { background: rgba(122, 162, 247, 0.1); }
    .ag-check-inline {
        width: 18px;
        height: 18px;
        border: 1.5px solid rgba(255, 255, 255, 0.35);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 11px;
        font-weight: 800;
        flex-shrink: 0;
    }
    .ag-check-inline.checked { background: #9bb8ff; border-color: #9bb8ff; color: #10131a; }
    .ag-row-thumb {
        width: 38px;
        height: 38px;
        overflow: hidden;
        background: rgba(0, 0, 0, 0.25);
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
    }
    .ag-row-thumb img { width: 100%; height: 100%; object-fit: cover; }
    .ag-row-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
    .ag-row-name { font-size: 12.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ag-row-sub { font-size: 11px; color: var(--risu-theme-textcolor2, #8d96a8); }

    .ag-load-more {
        width: 100%;
        padding: 11px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        font-size: 12.5px;
        color: #9bb8ff;
        font-weight: 600;
    }

    /* Bottom Floating Thumb Dock */
    .ag-thumb-dock {
        position: sticky;
        bottom: 0;
        left: 0;
        right: 0;
        z-index: 25;
        background: rgba(16, 19, 27, 0.94);
        backdrop-filter: blur(18px);
        -webkit-backdrop-filter: blur(18px);
        border-top: 1px solid rgba(155, 184, 255, 0.3);
        padding: 8px 12px calc(10px + env(safe-area-inset-bottom, 0px));
        display: flex;
        flex-direction: column;
        gap: 8px;
        font-size: 12px;
    }
    .ag-dock-fixed { position: fixed; }
    .ag-dock-quick {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding-bottom: 6px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        font-size: 11px;
        color: #aeb6c7;
        white-space: nowrap;
    }
    .ag-dock-recent { display: flex; align-items: center; gap: 5px; min-width: 0; overflow-x: auto; }
    .ag-dock-link { text-decoration: underline; text-decoration-color: rgba(255, 255, 255, 0.25); text-underline-offset: 3px; white-space: nowrap; }
    .ag-dock-n { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
    .ag-dock-n input {
        width: 34px;
        background: rgba(255, 255, 255, 0.1);
        color: #fff;
        text-align: center;
        padding: 1px 2px;
        border: 0;
        outline: none;
    }
    .ag-dock-grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 4px;
    }
    .ag-dock-grid button {
        padding: 5px 2px;
        font-size: 12px;
        font-weight: 700;
        text-align: center;
        white-space: nowrap;
        background: rgba(255, 255, 255, 0.05);
    }
    .ag-dock-grid button:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.1);
    }
    .ag-dock-grid button:disabled { opacity: 0.35; }
    .ag-topbar-select {
        background: rgba(155, 184, 255, 0.08);
        border-bottom-color: rgba(155, 184, 255, 0.3);
    }

    /* Frosted Glass Sheets */
    .ag-sheet-backdrop {
        position: fixed;
        inset: 0;
        z-index: 80;
        background: rgba(6, 8, 12, 0.62);
        backdrop-filter: blur(5px);
        display: flex;
        align-items: flex-end;
        justify-content: center;
    }
    .ag-sheet {
        width: 100%;
        max-width: 520px;
        max-height: 84vh;
        overflow-y: auto;
        background: rgba(20, 23, 31, 0.95);
        backdrop-filter: blur(22px);
        -webkit-backdrop-filter: blur(22px);
        border-top: 1px solid rgba(255, 255, 255, 0.15);
        padding: 14px 16px calc(18px + env(safe-area-inset-bottom, 0px));
        display: flex;
        flex-direction: column;
        gap: 12px;
        color: #eef1f7;
    }
    .ag-sheet-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding-bottom: 6px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .ag-sheet-head h3 { font-size: 14px; font-weight: 700; margin: 0; }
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
    .ag-detail-folders {
        display: flex;
        align-items: center;
        gap: 8px;
        overflow-x: auto;
        padding: 6px 0;
        border-top: 1px solid rgba(255, 255, 255, 0.07);
        font-size: 12px;
    }
    .ag-folder-inline {
        white-space: nowrap;
        padding: 2px 4px;
        color: #9aa2b2;
        border-bottom: 1.5px solid transparent;
    }
    .ag-folder-inline.active { color: #9bb8ff; font-weight: 700; border-bottom-color: #9bb8ff; }
    .ag-detail-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding-top: 10px;
        border-top: 1px solid rgba(255, 255, 255, 0.1);
        font-size: 12.5px;
    }

    .ag-line-field { display: flex; flex-direction: column; gap: 2px; }
    .ag-line-field span { font-size: 11px; color: #8d96a8; }
    .ag-line-input {
        width: 100%;
        background: transparent;
        border: 0;
        border-bottom: 1px solid rgba(255, 255, 255, 0.18);
        padding: 6px 2px;
        font-size: 13px;
        color: #eef1f7;
        outline: none;
    }
    .ag-line-input:focus { border-bottom-color: #9bb8ff; }
    .ag-input-row { display: flex; gap: 10px; align-items: center; }

    .ag-underline-tabs {
        display: flex;
        gap: 14px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        font-size: 12px;
    }
    .ag-underline-tabs button {
        padding: 6px 0;
        color: #8d96a8;
        border-bottom: 2px solid transparent;
    }
    .ag-underline-tabs button.active {
        color: #ffffff;
        font-weight: 700;
        border-bottom-color: #9bb8ff;
    }

    .ag-tool-list {
        display: flex;
        flex-direction: column;
    }
    .ag-tool-row {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 11px 2px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.065);
        font-size: 13px;
        text-align: left;
        color: #eef1f7;
    }
    .ag-tool-row small { font-size: 11px; color: #7c8496; }
    .ag-tool-highlight span { color: #9bb8ff; font-weight: 700; }

    .ag-folder-item {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 9px 2px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.065);
    }
    .ag-folder-name-btn {
        flex: 1;
        display: flex;
        align-items: center;
        gap: 8px;
        text-align: left;
        font-size: 13px;
    }

    .ag-help { font-size: 11.5px; color: #8d96a8; margin: 0; }
    .ag-error-box { padding: 7px 10px; font-size: 12px; border-left: 2px solid #f87171; background: rgba(239, 68, 68, 0.12); color: #fca5a5; }
    .ag-warn-box { padding: 8px 10px; font-size: 12px; border-left: 2px solid #fbbf24; background: rgba(245, 158, 11, 0.1); color: #eef1f7; }
    .ag-preview-box { max-height: 170px; overflow-y: auto; padding: 8px 0; border-top: 1px solid rgba(255, 255, 255, 0.08); border-bottom: 1px solid rgba(255, 255, 255, 0.08); display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
    .ag-preview-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .ag-preview-err { color: #f87171; }
    .ag-check-row { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: #cbd5e1; }
    .ag-primary-full {
        width: 100%;
        padding: 11px;
        background: rgba(142, 178, 255, 0.2);
        border: 1px solid rgba(142, 178, 255, 0.55);
        color: #eef1f7;
        font-size: 13px;
        font-weight: 700;
    }
    .ag-primary-full:disabled { opacity: 0.4; }
</style>
