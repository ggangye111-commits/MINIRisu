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

    let activeMode: 'bot' | 'module' = $state(mode)
    let pickedCharIdx = $state(charIndex ?? $selectedCharID ?? 0)
    let pickedModuleId = $state(moduleId ?? DBState.db.modules?.[0]?.id ?? '')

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
    let searchQuery = $state('')
    let activeFolder: string = $state('__all__')
    let selectMode = $state(false)
    let selectedIndices = $state<Set<number>>(new Set())
    let visibleLimit = $state(60)
    let clipboardCount = $state(getClipboardAssetCount())
    let busyText = $state('')
    let toastText = $state('')
    let toastTimer: ReturnType<typeof setTimeout> | null = null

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

    function selectAllFiltered() {
        const next = new Set(selectedIndices)
        const allSelected = filteredItems.length > 0 && filteredItems.every((it) => next.has(it.index))
        if (allSelected) {
            for (const it of filteredItems) next.delete(it.index)
        } else {
            for (const it of filteredItems) next.add(it.index)
        }
        selectedIndices = next
        if (next.size > 0) selectMode = true
    }

    function clearSelection() {
        selectedIndices = new Set()
        selectMode = false
    }

    function activeTargetIndices(): number[] {
        if (selectedIndices.size > 0) return Array.from(selectedIndices).sort((a, b) => a - b)
        return filteredItems.map((it) => it.index)
    }

    // ------------------------------------------------------------------ Media Preview & Inline Single Rename (A6)

    let mediaPreviewItem = $state<{ name: string; url: string; kind: 'video' | 'audio' } | null>(null)

    async function handleAssetTap(item: { index: number; entry: AssetEntry }) {
        if (selectMode) {
            toggleSelectIndex(item.index)
            return
        }
        const ext = inferAssetExtension(item.entry)
        const path = item.entry[1]
        if (!path) return
        const src = previewUrls[path] || (await getFileSrc(path))
        if (!src) return
        if (isImageExtension(ext)) {
            openImageQuickZoom(src)
        } else if (isVideoExtension(ext)) {
            mediaPreviewItem = { name: item.entry[0], url: src, kind: 'video' }
        } else if (isAudioExtension(ext)) {
            mediaPreviewItem = { name: item.entry[0], url: src, kind: 'audio' }
        }
    }

    let singleRenameTarget = $state<{ index: number; oldName: string; newName: string; refCount: number; refLocations: string[]; updateRefs: boolean } | null>(null)

    function openSingleRename(item: { index: number; entry: AssetEntry }) {
        if (isAssetMaidProtectedAsset(item.entry[0])) {
            showToast('에셋메이드 삽화는 채팅 그림이 깨지므로 이름을 바꿀 수 없어요')
            return
        }
        const refs = targetOwner ? scanAssetReferences(targetOwner, item.entry[0]) : { count: 0, locations: [] }
        singleRenameTarget = {
            index: item.index,
            oldName: item.entry[0],
            newName: item.entry[0],
            refCount: refs.count,
            refLocations: refs.locations,
            updateRefs: refs.count > 0,
        }
    }

    let singleRenameCollision = $derived.by(() => {
        if (!singleRenameTarget) return ''
        const clean = singleRenameTarget.newName.trim()
        if (!clean || clean === singleRenameTarget.oldName) return ''
        const rep = detectRenameCollisions(rawAssets, [
            { index: singleRenameTarget.index, oldName: singleRenameTarget.oldName, newName: clean },
        ])
        return rep.collisions.get(singleRenameTarget.index) ?? ''
    })

    function applySingleRename() {
        if (!singleRenameTarget) return
        const clean = singleRenameTarget.newName.trim()
        if (!clean || clean === singleRenameTarget.oldName) {
            singleRenameTarget = null
            return
        }
        if (singleRenameCollision) {
            showToast(singleRenameCollision)
            return
        }
        pushUndoSnapshot(`이름 변경: ${singleRenameTarget.oldName}`)
        const nextAssets = rawAssets.map((a): AssetEntry => [a[0], a[1], a[2]])
        const plan = [{ index: singleRenameTarget.index, oldName: singleRenameTarget.oldName, newName: clean }]
        applyBatchRenamePlan(nextAssets, plan)
        const nextFolders = syncFolderMapOnRename(folderState, plan)
        let refUpdated = 0
        if (singleRenameTarget.updateRefs && targetOwner) {
            refUpdated = replaceAssetReferences(targetOwner, singleRenameTarget.oldName, clean)
        }
        commitAssets(nextAssets, nextFolders)
        singleRenameTarget = null
        showToast(refUpdated > 0 ? `이름을 바꾸고 참조 ${refUpdated}곳도 함께 고쳤어요` : '이름을 바꿨어요')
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
            <div class="ag-header-title">
                <SparklesIcon size={18} />
                <span>에셋의 신</span>
                <span class="ag-count">{rawAssets.length}</span>
            </div>
            <div class="ag-header-actions">
                {#if undoCount > 0}
                    <button type="button" class="ag-chip" title={`되돌리기: ${undoTopLabel}`} onclick={performUndo}>
                        <Undo2Icon size={14} /> 되돌리기({undoCount})
                    </button>
                {/if}
                <button type="button" class="ag-icon-btn" aria-label="닫기" onclick={handleClose}>
                    <XIcon size={20} />
                </button>
            </div>
        </header>

        <div class="ag-target-bar">
            <div class="ag-seg">
                <button type="button" class:active={activeMode === 'bot'} onclick={() => { activeMode = 'bot' }}>캐릭터</button>
                <button type="button" class:active={activeMode === 'module'} onclick={() => { activeMode = 'module' }}>모듈</button>
            </div>
            {#if activeMode === 'bot'}
                <select class="ag-select" bind:value={pickedCharIdx}>
                    {#each DBState.db.characters as c, idx ((c.chaId || 'c') + ':' + idx)}
                        {#if c.type === 'character'}
                            <option value={idx}>{c.name} ({c.additionalAssets?.length ?? 0})</option>
                        {/if}
                    {/each}
                </select>
            {:else}
                <select class="ag-select" bind:value={pickedModuleId}>
                    {#each DBState.db.modules as m, mIdx ((m.id || 'm') + ':' + mIdx)}
                        <option value={m.id}>{m.name} ({m.assets?.length ?? 0})</option>
                    {/each}
                </select>
            {/if}
        </div>
    {/if}

    {#if activeMode === 'bot' && partitioned.am.length > 0}
        <div class="ag-section-tabs">
            <button type="button" class:active={assetSection === 'bot'} onclick={() => { assetSection = 'bot'; clearSelection() }}>
                봇 에셋 <span class="ag-badge">{partitioned.bot.length}</span>
            </button>
            <button type="button" class:active={assetSection === 'am'} onclick={() => { assetSection = 'am'; clearSelection() }}>
                에셋메이드 삽화 <span class="ag-badge">{partitioned.am.length}</span>
            </button>
        </div>
    {/if}

    <div class="ag-toolbar">
        <div class="ag-search">
            <SearchIcon size={15} />
            <input type="text" placeholder="에셋 이름 검색" bind:value={searchQuery} />
            {#if searchQuery}
                <button type="button" class="ag-clear" onclick={() => { searchQuery = '' }}><XIcon size={14} /></button>
            {/if}
        </div>
        <button type="button" class="ag-btn ag-btn-primary" onclick={handleAddAssets}>
            <PlusIcon size={15} /><span>추가</span>
        </button>
        <button type="button" class="ag-icon-btn" class:active={selectMode} title="선택 모드" onclick={() => {
            selectMode = !selectMode
            if (!selectMode) selectedIndices = new Set()
        }}>
            <CheckSquareIcon size={17} />
        </button>
        <button type="button" class="ag-icon-btn" title="보기 전환" onclick={() => { viewMode = viewMode === 'grid' ? 'list' : 'grid' }}>
            {#if viewMode === 'grid'}<ListIcon size={17} />{:else}<Grid2x2Icon size={17} />{/if}
        </button>
    </div>

    <div class="ag-actions-row">
        {#if !fullscreen && undoCount > 0}
            <button type="button" class="ag-chip" title={`되돌리기: ${undoTopLabel}`} onclick={performUndo}>
                <Undo2Icon size={14} /> 되돌리기
            </button>
        {/if}
        <button type="button" class="ag-chip" onclick={() => { showRenameSheet = true }}>
            <Wand2Icon size={14} /> 이름 정리
        </button>
        <button type="button" class="ag-chip" onclick={() => { showFolderSheet = true }}>
            <FolderPlusIcon size={14} /> 폴더
        </button>
        <button type="button" class="ag-chip" onclick={() => { showToolsSheet = true }}>
            <WrenchIcon size={14} /> 도구
        </button>
        <button type="button" class="ag-chip" onclick={handleExportZip}>
            <PackageIcon size={14} /> ZIP 저장
        </button>
        <button type="button" class="ag-chip" onclick={triggerZipImport}>
            <PackageIcon size={14} /> ZIP 불러오기
        </button>
        <button type="button" class="ag-chip" onclick={openConvertSheet}>
            <RepeatIcon size={14} /> {activeMode === 'bot' ? '모듈로' : '캐릭터로'}
        </button>
        {#if clipboardCount > 0}
            <button type="button" class="ag-chip ag-chip-accent" onclick={handlePasteClipboard}>
                <ClipboardPasteIcon size={14} /> 붙여넣기({clipboardCount})
            </button>
        {/if}
    </div>

    {#if assetSection === 'bot' && (folderState.folders.length > 0 || activeFolder !== '__all__')}
        <div class="ag-folder-bar">
            <button type="button" class="ag-folder-pill" class:active={activeFolder === '__all__'} onclick={() => { activeFolder = '__all__' }}>
                전체 ({partitioned.bot.length})
            </button>
            <button type="button" class="ag-folder-pill" class:active={activeFolder === '__unfiled__'} onclick={() => { activeFolder = '__unfiled__' }}>
                미분류
            </button>
            {#each folderState.folders as f, fIdx (f + ':' + fIdx)}
                <button type="button" class="ag-folder-pill" class:active={activeFolder === f} onclick={() => { activeFolder = f }}>
                    <FolderIcon size={12} /> {f}
                </button>
            {/each}
        </div>
    {/if}

    {#if busyText}
        <div class="ag-banner">{busyText}</div>
    {/if}
    {#if toastText}
        <div class="ag-toast">{toastText}</div>
    {/if}

    <div class="ag-content">
        {#if displayedItems.length === 0}
            <div class="ag-empty">
                <ImageOffIcon size={28} />
                <span>{searchQuery ? '검색 결과가 없어요' : '등록된 에셋이 없어요'}</span>
            </div>
        {:else if viewMode === 'grid'}
            <div class="ag-grid">
                {#each displayedItems as item (item.index + ':' + item.entry[1])}
                    {@const ext = inferAssetExtension(item.entry)}
                    {@const isImg = isImageExtension(ext)}
                    {@const isSel = selectedIndices.has(item.index)}
                    {@const folder = folderOfAsset(folderState, item.entry)}
                    <div class="ag-card" class:selected={isSel} use:lazyPreview={item.entry[1]}>
                        <button type="button" class="ag-card-hit" onclick={() => handleAssetTap(item)}>
                            <div class="ag-thumb">
                                {#if isImg && previewUrls[item.entry[1]]}
                                    <img src={previewUrls[item.entry[1]]} alt={item.entry[0]} loading="lazy" decoding="async" />
                                {:else if isVideoExtension(ext)}
                                    <span class="ag-media-tag">VIDEO</span>
                                {:else if isAudioExtension(ext)}
                                    <span class="ag-media-tag">AUDIO</span>
                                {:else}
                                    <ImageIcon size={22} class="opacity-40" />
                                {/if}
                                {#if selectMode}
                                    <span class="ag-check" class:checked={isSel}>{isSel ? '✓' : ''}</span>
                                {/if}
                                {#if folder}
                                    <span class="ag-folder-tag">{folder}</span>
                                {/if}
                            </div>
                        </button>
                        <div class="ag-card-foot">
                            <span class="ag-card-name" title={item.entry[0]}>{item.entry[0]}</span>
                            {#if !selectMode && !isAssetMaidProtectedAsset(item.entry[0])}
                                <button type="button" class="ag-mini-edit" aria-label="이름 바꾸기" onclick={() => openSingleRename(item)}>
                                    <PencilIcon size={12} />
                                </button>
                            {/if}
                        </div>
                    </div>
                {/each}
            </div>
        {:else}
            <div class="ag-list">
                {#each displayedItems as item (item.index + ':' + item.entry[1])}
                    {@const ext = inferAssetExtension(item.entry)}
                    {@const isImg = isImageExtension(ext)}
                    {@const isSel = selectedIndices.has(item.index)}
                    {@const folder = folderOfAsset(folderState, item.entry)}
                    <div class="ag-row" class:selected={isSel} use:lazyPreview={item.entry[1]}>
                        <button type="button" class="ag-row-main" onclick={() => handleAssetTap(item)}>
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
                                <span class="ag-row-sub">{ext.toUpperCase()}{folder ? ` · ${folder}` : ''}</span>
                            </div>
                        </button>
                        {#if !selectMode && !isAssetMaidProtectedAsset(item.entry[0])}
                            <button type="button" class="ag-icon-btn" aria-label="이름 바꾸기" onclick={() => openSingleRename(item)}>
                                <PencilIcon size={15} />
                            </button>
                        {/if}
                    </div>
                {/each}
            </div>
        {/if}

        {#if filteredItems.length > visibleLimit}
            <button type="button" class="ag-load-more" onclick={() => { visibleLimit += 80 }}>
                더 보기 ({displayedItems.length} / {filteredItems.length})
            </button>
        {/if}
    </div>

    {#if selectMode}
        <div class="ag-selection-bar">
            <span class="ag-sel-count">{selectedIndices.size}개 선택</span>
            <div class="ag-sel-btns">
                <button type="button" class="ag-sel-btn" onclick={selectAllFiltered}>전체</button>
                <button type="button" class="ag-sel-btn" onclick={() => { showFolderSheet = true }} disabled={selectedIndices.size === 0}>
                    <FolderIcon size={14} /> 폴더
                </button>
                <button type="button" class="ag-sel-btn" onclick={handleCopySelected} disabled={selectedIndices.size === 0}>
                    <ClipboardCopyIcon size={14} /> 복사
                </button>
                <button type="button" class="ag-sel-btn ag-sel-danger" onclick={handleDeleteSelected} disabled={selectedIndices.size === 0}>
                    <Trash2Icon size={14} /> 삭제
                </button>
            </div>
        </div>
    {/if}

    <!-- Video / Audio Preview Sheet -->
    {#if mediaPreviewItem}
        <BackLayer onback={() => { mediaPreviewItem = null }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { mediaPreviewItem = null }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <h3>{mediaPreviewItem.name}</h3>
                    <button type="button" class="ag-icon-btn" onclick={() => { mediaPreviewItem = null }}><XIcon size={18} /></button>
                </div>
                {#if mediaPreviewItem.kind === 'video'}
                    <!-- svelte-ignore a11y_media_has_caption -->
                    <video src={mediaPreviewItem.url} controls playsinline class="w-full max-h-[60vh] rounded bg-black"></video>
                {:else}
                    <audio src={mediaPreviewItem.url} controls class="w-full my-4"></audio>
                {/if}
            </div>
        </div>
    {/if}

    <!-- Single Asset Inline Rename Sheet (A6) -->
    {#if singleRenameTarget}
        <BackLayer onback={() => { singleRenameTarget = null }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { singleRenameTarget = null }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <h3>에셋 이름 바꾸기</h3>
                    <button type="button" class="ag-icon-btn" onclick={() => { singleRenameTarget = null }}><XIcon size={18} /></button>
                </div>
                <input class="ag-input" type="text" bind:value={singleRenameTarget.newName} />
                {#if singleRenameCollision}
                    <div class="ag-error-box">{singleRenameCollision}</div>
                {/if}
                {#if singleRenameTarget.refCount > 0}
                    <div class="ag-warn-box">
                        이 이름을 쓰는 곳 <b>{singleRenameTarget.refCount}군데</b> ({singleRenameTarget.refLocations.slice(0, 3).join(', ')})
                        <label class="ag-check-row mt-2">
                            <input type="checkbox" bind:checked={singleRenameTarget.updateRefs} />
                            <span>로어·정규식·첫 메시지의 참조 이름도 같이 바꾸기</span>
                        </label>
                    </div>
                {/if}
                <button type="button" class="ag-btn ag-btn-primary ag-btn-full" onclick={applySingleRename} disabled={Boolean(singleRenameCollision)}>
                    이름 저장
                </button>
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
                    <button type="button" class="ag-icon-btn" onclick={() => { pendingZipImport = null }}><XIcon size={18} /></button>
                </div>
                <p class="ag-help">
                    총 {pendingZipImport.files.length}개 파일{pendingZipImport.hasManifest ? ' (manifest 이름·폴더 복원됨)' : ''} 중 {pendingZipImport.duplicateCount}개가 기존 이름과 같아요.
                </p>
                <div class="ag-folder-list">
                    <label class="ag-check-row"><input type="radio" bind:group={pendingZipImport.policy} value="skip" /><span>같은 이름은 건너뛰기 (안전)</span></label>
                    <label class="ag-check-row"><input type="radio" bind:group={pendingZipImport.policy} value="rename" /><span>뒤에 번호 붙여 모두 가져오기 (`_2`)</span></label>
                    <label class="ag-check-row"><input type="radio" bind:group={pendingZipImport.policy} value="overwrite" /><span>기존 에셋을 새 그림으로 덮어쓰기</span></label>
                </div>
                <button type="button" class="ag-btn ag-btn-primary ag-btn-full" onclick={() => {
                    if (!pendingZipImport) return
                    applyZipImportFiles(pendingZipImport.files, pendingZipImport.folders, pendingZipImport.failed, pendingZipImport.policy)
                }}>
                    ZIP 적용하기
                </button>
            </div>
        </div>
    {/if}

    <!-- Tools Sheet (r017 full toolkit) -->
    {#if showToolsSheet}
        <BackLayer onback={() => { showToolsSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { showToolsSheet = false }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="ag-sheet-head">
                    <h3>에셋의 신 도구</h3>
                    <button type="button" class="ag-icon-btn" onclick={() => { showToolsSheet = false }}><XIcon size={18} /></button>
                </div>
                <div class="ag-tool-grid">
                    <button type="button" class="ag-tool-btn" onclick={() => runDuplicateScan(true)}>
                        <CopyIcon size={15} /><span>중복 파일 정리 (해시 정밀 검사)</span>
                    </button>
                    <button type="button" class="ag-tool-btn" onclick={selectUnusedAssets}>
                        <SearchIcon size={15} /><span>어디에서도 안 쓰는 에셋 찾기</span>
                    </button>
                    <button type="button" class="ag-tool-btn" onclick={runMetadataCleaner}>
                        <SparklesIcon size={15} /><span>그림 메타데이터(프롬프트) 지우기</span>
                    </button>
                    <button type="button" class="ag-tool-btn" onclick={selectSlimmingCandidates}>
                        <Wand2Icon size={15} /><span>감정별로 중복 변형 줄이기 선택</span>
                    </button>
                    {#if activeMode === 'bot'}
                        <button type="button" class="ag-tool-btn" onclick={selectAllAssetMaid}>
                            <CheckSquareIcon size={15} /><span>에셋메이드 그림 모두 고르기</span>
                        </button>
                    {/if}
                </div>
                <div class="ag-recent-box">
                    <span class="ag-help">최근 추가한 에셋 고르기</span>
                    <div class="ag-recent-row">
                        {#each [3, 5, 10, 30] as mins}
                            <button type="button" class="ag-chip" onclick={() => selectRecentByMinutes(mins)}>{mins}분</button>
                        {/each}
                    </div>
                    <div class="ag-input-row">
                        <input class="ag-input" type="number" min="1" bind:value={recentCountInput} placeholder="개수" />
                        <button type="button" class="ag-btn ag-btn-primary" onclick={selectRecentByCount}>최근 N개 선택</button>
                    </div>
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
                    <button type="button" class="ag-icon-btn" onclick={() => { showDuplicateSheet = false }}><XIcon size={18} /></button>
                </div>
                <div class="ag-help">
                    완전히 같은 파일: <b>{duplicateReport.duplicateIndices.length}개</b> (경로 {duplicateReport.byPathCount} · 내용 해시 {duplicateReport.byHashCount})
                </div>
                {#if duplicateReport.duplicateIndices.length > 0}
                    <button type="button" class="ag-btn ag-btn-primary ag-btn-full" onclick={applyRemoveDuplicates}>
                        같은 파일 {duplicateReport.duplicateIndices.length}개만 안전하게 지우기
                    </button>
                {/if}
                {#if duplicateReport.sameNameCollisions.length > 0}
                    <div class="ag-warn-box">
                        <b>이름만 같은 다른 그림 {duplicateReport.sameNameCollisions.length}묶음</b> (자동 삭제하지 않아요!)
                        <div class="ag-preview-box mt-2">
                            {#each duplicateReport.sameNameCollisions.slice(0, 12) as grp}
                                <div class="ag-preview-row">
                                    <span>{grp.displayName} ({grp.indices.length}장)</span>
                                    <button type="button" class="ag-chip" onclick={() => {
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
                    <button type="button" class="ag-icon-btn" onclick={() => { showRenameSheet = false }}><XIcon size={18} /></button>
                </div>
                <div class="ag-seg ag-seg-4">
                    <button type="button" class:active={renameMode === 'replace'} onclick={() => { renameMode = 'replace' }}>치환</button>
                    <button type="button" class:active={renameMode === 'prefixSuffix'} onclick={() => { renameMode = 'prefixSuffix' }}>앞/뒤</button>
                    <button type="button" class:active={renameMode === 'sequential'} onclick={() => { renameMode = 'sequential' }}>번호</button>
                    <button type="button" class:active={renameMode === 'stripExt'} onclick={() => { renameMode = 'stripExt' }}>확장자 제거</button>
                </div>

                {#if renameMode === 'replace'}
                    <input class="ag-input" type="text" placeholder="찾을 글자" bind:value={renameFind} />
                    <input class="ag-input" type="text" placeholder="바꿀 글자 (비우면 삭제)" bind:value={renameReplace} />
                {:else if renameMode === 'prefixSuffix'}
                    <input class="ag-input" type="text" placeholder="앞에 붙일 글자" bind:value={renamePrefix} />
                    <input class="ag-input" type="text" placeholder="뒤에 붙일 글자" bind:value={renameSuffix} />
                {:else if renameMode === 'sequential'}
                    <input class="ag-input" type="text" placeholder="기본 이름 (예: kazuki)" bind:value={renameSeqBase} />
                    <div class="ag-input-row">
                        <input class="ag-input" type="number" min="0" bind:value={renameSeqStart} placeholder="시작 번호" />
                        <input class="ag-input" type="number" min="1" max="6" bind:value={renameSeqPad} placeholder="자릿수" />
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
                                <span class="truncate font-semibold">{p.newName}</span>
                            </div>
                        {/each}
                        {#if renamePlan.length > 12}
                            <div class="ag-help">외 {renamePlan.length - 12}개...</div>
                        {/if}
                    {/if}
                </div>

                <button
                    type="button"
                    class="ag-btn ag-btn-primary ag-btn-full"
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
                    <button type="button" class="ag-icon-btn" onclick={() => { showFolderSheet = false }}><XIcon size={18} /></button>
                </div>
                <div class="ag-input-row">
                    <input class="ag-input" type="text" placeholder="새 폴더 이름" bind:value={newFolderName} onkeydown={(e) => { if (e.key === 'Enter') handleCreateFolder() }} />
                    <button type="button" class="ag-btn ag-btn-primary" onclick={handleCreateFolder}>추가</button>
                </div>

                {#if selectedIndices.size > 0}
                    <button type="button" class="ag-folder-action" onclick={() => handleMoveSelectedToFolder(null)}>
                        미분류로 빼기
                    </button>
                {/if}

                <div class="ag-folder-list">
                    {#each folderState.folders as f, fIdx (f + ':' + fIdx)}
                        <div class="ag-folder-item">
                            {#if renamingFolder === f}
                                <input class="ag-input" type="text" bind:value={renameFolderInput} onkeydown={(e) => { if (e.key === 'Enter') handleConfirmRenameFolder() }} />
                                <button type="button" class="ag-btn ag-btn-primary" onclick={handleConfirmRenameFolder}>저장</button>
                            {:else}
                                <button type="button" class="ag-folder-name-btn" onclick={() => {
                                    if (selectedIndices.size > 0) handleMoveSelectedToFolder(f)
                                    else { activeFolder = f; showFolderSheet = false }
                                }}>
                                    <FolderIcon size={15} />
                                    <span>{f}</span>
                                </button>
                                <button type="button" class="ag-chip" onclick={() => { renamingFolder = f; renameFolderInput = f }}>이름</button>
                                <button type="button" class="ag-chip ag-chip-danger" onclick={() => handleDeleteFolder(f)}>삭제</button>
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
                    <button type="button" class="ag-icon-btn" onclick={() => { showConvertSheet = false }}><XIcon size={18} /></button>
                </div>
                <input class="ag-input" type="text" placeholder="새 이름" bind:value={convertName} />
                <label class="ag-check-row"><input type="checkbox" bind:checked={convertIncludeLore} /><span>로어북 함께 복사</span></label>
                <label class="ag-check-row"><input type="checkbox" bind:checked={convertIncludeRegex} /><span>정규식 함께 복사</span></label>
                <label class="ag-check-row"><input type="checkbox" bind:checked={convertIncludeBg} /><span>배경 HTML 함께 복사</span></label>
                <button type="button" class="ag-btn ag-btn-primary ag-btn-full" onclick={executeConvert}>
                    변환해서 새로 만들기
                </button>
            </div>
        </div>
    {/if}
</div>

<style>
    .ag-root { display: flex; flex-direction: column; gap: 8px; color: var(--risu-theme-textcolor); width: 100%; }
    .ag-fullscreen { position: fixed; inset: 0; z-index: 65; background: var(--risu-theme-bgcolor); padding: 10px 12px env(safe-area-inset-bottom, 12px); overflow: hidden; }
    .ag-header { display: flex; align-items: center; justify-content: space-between; padding-bottom: 6px; border-bottom: 1px solid var(--risu-theme-darkborderc); }
    .ag-header-title { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 16px; }
    .ag-header-actions { display: flex; align-items: center; gap: 6px; }
    .ag-count { font-size: 12px; padding: 2px 7px; border-radius: 999px; background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor2); }
    .ag-target-bar { display: flex; gap: 8px; align-items: center; }
    .ag-seg { display: flex; border: 1px solid var(--risu-theme-darkborderc); border-radius: 8px; overflow: hidden; flex-shrink: 0; }
    .ag-seg button { padding: 6px 12px; font-size: 13px; background: transparent; color: var(--risu-theme-textcolor2); }
    .ag-seg button.active { background: var(--risu-theme-selected); color: var(--risu-theme-textcolor); font-weight: 600; }
    .ag-seg-4 { width: 100%; }
    .ag-seg-4 button { flex: 1; padding: 7px 4px; font-size: 12px; }
    .ag-select { flex: 1; min-width: 0; padding: 7px 10px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor); font-size: 13px; }
    .ag-section-tabs { display: flex; gap: 6px; }
    .ag-section-tabs button { flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 7px; border-radius: 8px; font-size: 13px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor2); }
    .ag-section-tabs button.active { background: var(--risu-theme-selected); color: var(--risu-theme-textcolor); font-weight: 600; }
    .ag-badge { font-size: 11px; opacity: 0.8; }
    .ag-toolbar { display: flex; gap: 6px; align-items: center; }
    .ag-search { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; padding: 0 10px; height: 38px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); }
    .ag-search input { flex: 1; min-width: 0; background: transparent; border: 0; outline: none; color: var(--risu-theme-textcolor); font-size: 13px; }
    .ag-clear { color: var(--risu-theme-textcolor2); }
    .ag-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; height: 38px; padding: 0 12px; border-radius: 8px; font-size: 13px; font-weight: 600; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor); flex-shrink: 0; }
    .ag-btn-primary { background: var(--risu-theme-selected); border-color: var(--risu-theme-selected); }
    .ag-btn-primary:disabled { opacity: 0.45; }
    .ag-btn-full { width: 100%; height: 42px; }
    .ag-icon-btn { width: 38px; height: 38px; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor2); flex-shrink: 0; }
    .ag-icon-btn.active { background: var(--risu-theme-selected); color: var(--risu-theme-textcolor); }
    .ag-actions-row { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; scrollbar-width: none; }
    .ag-actions-row::-webkit-scrollbar { display: none; }
    .ag-chip { display: inline-flex; align-items: center; gap: 4px; padding: 5px 10px; border-radius: 999px; font-size: 12px; white-space: nowrap; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor); }
    .ag-chip-accent { border-color: #60a5fa; color: #93c5fd; }
    .ag-chip-danger { color: #f87171; }
    .ag-folder-bar { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; scrollbar-width: none; }
    .ag-folder-pill { display: inline-flex; align-items: center; gap: 4px; padding: 4px 10px; border-radius: 999px; font-size: 12px; white-space: nowrap; background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor2); border: 1px solid transparent; }
    .ag-folder-pill.active { border-color: var(--risu-theme-selected); background: var(--risu-theme-selected); color: var(--risu-theme-textcolor); }
    .ag-banner, .ag-toast { padding: 8px 12px; border-radius: 8px; font-size: 12px; background: rgba(96, 165, 250, 0.16); color: var(--risu-theme-textcolor); }
    .ag-content { flex: 1; overflow-y: auto; min-height: 160px; }
    .ag-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 36px 12px; color: var(--risu-theme-textcolor2); font-size: 13px; }
    .ag-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 6px; }
    .ag-card { display: flex; flex-direction: column; padding: 0; border-radius: 8px; overflow: hidden; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); text-align: left; }
    .ag-card.selected { border-color: #60a5fa; box-shadow: 0 0 0 1px #60a5fa; }
    .ag-card-hit { width: 100%; padding: 0; border: 0; background: transparent; text-align: left; }
    .ag-thumb { position: relative; aspect-ratio: 1 / 1; width: 100%; background: rgba(0,0,0,0.2); display: flex; align-items: center; justify-content: center; overflow: hidden; }
    .ag-thumb img { width: 100%; height: 100%; object-fit: cover; }
    .ag-media-tag { font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; background: rgba(255,255,255,0.1); }
    .ag-check { position: absolute; top: 5px; left: 5px; width: 20px; height: 20px; border-radius: 5px; border: 1.5px solid #fff; background: rgba(0,0,0,0.45); display: flex; align-items: center; justify-content: center; font-size: 12px; color: #fff; }
    .ag-check.checked { background: #3b82f6; border-color: #3b82f6; }
    .ag-folder-tag { position: absolute; bottom: 4px; left: 4px; max-width: calc(100% - 8px); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10px; padding: 1px 5px; border-radius: 4px; background: rgba(0,0,0,0.65); color: #fff; }
    .ag-card-foot { display: flex; align-items: center; gap: 2px; padding: 4px 5px; }
    .ag-card-name { flex: 1; min-width: 0; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--risu-theme-textcolor); }
    .ag-mini-edit { padding: 3px; border-radius: 4px; color: var(--risu-theme-textcolor2); flex-shrink: 0; }
    .ag-list { display: flex; flex-direction: column; gap: 5px; }
    .ag-row { display: flex; align-items: center; gap: 6px; padding: 5px 6px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); }
    .ag-row.selected { border-color: #60a5fa; }
    .ag-row-main { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; background: transparent; border: 0; text-align: left; }
    .ag-check-inline { width: 20px; height: 20px; border-radius: 5px; border: 1.5px solid var(--risu-theme-darkborderc); display: inline-flex; align-items: center; justify-content: center; font-size: 12px; flex-shrink: 0; }
    .ag-check-inline.checked { background: #3b82f6; border-color: #3b82f6; color: #fff; }
    .ag-row-thumb { width: 42px; height: 42px; border-radius: 6px; overflow: hidden; background: rgba(0,0,0,0.2); display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .ag-row-thumb img { width: 100%; height: 100%; object-fit: cover; }
    .ag-row-info { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .ag-row-name { font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ag-row-sub { font-size: 11px; color: var(--risu-theme-textcolor2); }
    .ag-load-more { width: 100%; margin-top: 8px; padding: 9px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); font-size: 13px; color: var(--risu-theme-textcolor); }
    .ag-selection-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-radius: 10px; background: var(--risu-theme-darkbg); border: 1px solid var(--risu-theme-selected); }
    .ag-sel-count { font-size: 13px; font-weight: 700; }
    .ag-sel-btns { display: flex; gap: 6px; flex-wrap: wrap; }
    .ag-sel-btn { display: inline-flex; align-items: center; gap: 4px; padding: 6px 10px; border-radius: 7px; font-size: 12px; background: var(--risu-theme-bgcolor); border: 1px solid var(--risu-theme-darkborderc); color: var(--risu-theme-textcolor); }
    .ag-sel-btn:disabled { opacity: 0.4; }
    .ag-sel-danger { color: #f87171; border-color: rgba(248, 113, 113, 0.4); }
    .ag-sheet-backdrop { position: fixed; inset: 0; z-index: 80; background: rgba(0,0,0,0.6); display: flex; align-items: flex-end; justify-content: center; }
    .ag-sheet { width: 100%; max-width: 520px; max-height: 82vh; overflow-y: auto; background: var(--risu-theme-bgcolor); border-top-left-radius: 16px; border-top-right-radius: 16px; padding: 14px 16px calc(16px + env(safe-area-inset-bottom, 0px)); display: flex; flex-direction: column; gap: 10px; border-top: 1px solid var(--risu-theme-darkborderc); }
    .ag-sheet-head { display: flex; align-items: center; justify-content: space-between; }
    .ag-sheet-head h3 { font-size: 15px; font-weight: 700; margin: 0; }
    .ag-input { width: 100%; padding: 9px 11px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor); font-size: 13px; }
    .ag-input-row { display: flex; gap: 8px; }
    .ag-help { font-size: 12px; color: var(--risu-theme-textcolor2); margin: 0; }
    .ag-error-box { padding: 8px 10px; border-radius: 8px; font-size: 12px; background: rgba(239, 68, 68, 0.16); border: 1px solid rgba(239, 68, 68, 0.4); color: #fca5a5; }
    .ag-warn-box { padding: 8px 10px; border-radius: 8px; font-size: 12px; background: rgba(245, 158, 11, 0.14); border: 1px solid rgba(245, 158, 11, 0.35); color: var(--risu-theme-textcolor); }
    .ag-preview-box { max-height: 180px; overflow-y: auto; padding: 8px 10px; border-radius: 8px; background: var(--risu-theme-darkbg); display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
    .ag-preview-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .ag-preview-err { color: #f87171; }
    .ag-folder-list { display: flex; flex-direction: column; gap: 6px; }
    .ag-folder-item { display: flex; align-items: center; gap: 6px; }
    .ag-folder-name-btn { flex: 1; display: flex; align-items: center; gap: 8px; padding: 9px 10px; border-radius: 8px; background: var(--risu-theme-darkbg); border: 1px solid var(--risu-theme-darkborderc); text-align: left; font-size: 13px; }
    .ag-folder-action { width: 100%; padding: 9px; border-radius: 8px; border: 1px dashed var(--risu-theme-darkborderc); font-size: 13px; color: var(--risu-theme-textcolor2); }
    .ag-check-row { display: flex; align-items: center; gap: 8px; font-size: 13px; }
    .ag-tool-grid { display: flex; flex-direction: column; gap: 6px; }
    .ag-tool-btn { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); font-size: 13px; text-align: left; color: var(--risu-theme-textcolor); }
    .ag-recent-box { display: flex; flex-direction: column; gap: 8px; padding-top: 6px; border-top: 1px solid var(--risu-theme-darkborderc); }
    .ag-recent-row { display: flex; gap: 6px; flex-wrap: wrap; }
</style>
