<script lang="ts">
    // MINIRisu Built-in AssetGod (에셋의 신)
    // Used directly inside:
    //  1) Bot edit screen -> Assets tab (CharConfig.svelte)
    //  2) Module edit screen -> Assets tab (ModuleMenu.svelte)
    //  3) Fullscreen tool from Settings -> MINIRisu -> Tools (minirisuPanels.assetGod)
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
        PlusIcon,
        RepeatIcon,
        SearchIcon,
        SparklesIcon,
        Trash2Icon,
        Wand2Icon,
        XIcon,
    } from "@lucide/svelte";
    import { zipSync, unzipSync } from "fflate";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import { saveImage as saveAsset, type character, type RisuModule } from "src/ts/storage/database.svelte";
    import { checkCharOrder, downloadFile, getFileSrc, readImage } from "src/ts/globalApi.svelte";
    import { selectMultipleFile, selectSingleFile } from "src/ts/util";
    import { alertConfirm, alertError } from "src/ts/alert";
    import { isAssetMaidChatIllustration } from "src/ts/assetMaidAssets";
    import { openImageQuickZoom } from "src/ts/gui/imageQuickZoom.svelte";
    import { markCharacterDirty, markCharacterDirtyByIndex } from "src/ts/storage/saveTracker";
    import { moduleUpdate } from "src/ts/process/modules";
    import { createBlankChar } from "src/ts/characters";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import {
        applyBatchRenamePlan,
        assetKeyOf,
        assignAssetsToFolder,
        buildBatchRenamePlan,
        buildCharacterFromModule,
        buildModuleFromCharacter,
        copyAssetsToClipboard,
        createAssetFolder,
        deleteAssetFolder,
        findDuplicateAssets,
        getClipboardAssetCount,
        inferAssetExtension,
        isAudioExtension,
        isImageExtension,
        isVideoExtension,
        loadAssetFolders,
        pasteClipboardAssets,
        removeAssetIndices,
        renameAssetFolder,
        saveAssetFolders,
        type AssetEntry,
        type AssetFolderState,
        type BatchRenameMode,
    } from "src/ts/assetGod/assetGodCore";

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

    // In fullscreen mode the user can switch freely between any bot and any module.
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
    let assetSection: 'bot' | 'am' = $state('bot')
    let viewMode: 'grid' | 'list' = $state('grid')
    let searchQuery = $state('')
    let activeFolder: string = $state('__all__')
    let selectMode = $state(false)
    let selectedIndices = $state<Set<number>>(new Set())
    let visibleLimit = $state(48)
    let folderState = $state<AssetFolderState>({ folders: [], map: {}, collapsed: {} })
    let clipboardCount = $state(getClipboardAssetCount())
    let toast = $state('')
    let toastTimer: ReturnType<typeof setTimeout> | undefined

    // Sub-sheets (clean bottom sheets instead of cramped inline forms)
    let activeSheet: null | 'rename' | 'folders' | 'moveFolder' | 'convert' = $state(null)

    // Batch Rename state
    let renameMode: BatchRenameMode = $state('replace')
    let renameFind = $state('')
    let renameReplaceWith = $state('')
    let renamePrefix = $state('')
    let renameSuffix = $state('')
    let renameSeqBase = $state('')
    let renameSeqStart = $state(1)
    let renameSeqPad = $state(2)

    // Folder creation state
    let newFolderName = $state('')

    // Convert state
    let convertName = $state('')
    let convertIncludeRegex = $state(true)
    let convertIncludeLorebook = $state(true)
    let convertIncludeBg = $state(false)

    // Lazy preview URL cache keyed by asset path (never loads all 500 at once!)
    let previewUrls = $state<Record<string, string>>({})
    const loadingPaths = new Set<string>()

    function say(msg: string) {
        toast = msg
        clearTimeout(toastTimer)
        toastTimer = setTimeout(() => { toast = '' }, 2000)
    }

    $effect(() => {
        folderState = loadAssetFolders(scopeKey)
        selectedIndices = new Set()
        activeFolder = '__all__'
        visibleLimit = 48
    })

    function persistFolders(next: AssetFolderState) {
        folderState = next
        saveAssetFolders(scopeKey, next)
    }

    function commitAssets(next: AssetEntry[]) {
        if (activeMode === 'bot' && targetChar) {
            targetChar.additionalAssets = next as [string, string, string][]
            targetChar.reloadKeys = (targetChar.reloadKeys ?? 0) + 1
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'module' && targetModule) {
            targetModule.assets = next as [string, string, string][]
            moduleUpdate()
        }
    }

    function markMutated() {
        if (activeMode === 'bot' && targetChar) {
            targetChar.additionalAssets = [...(targetChar.additionalAssets ?? [])]
            targetChar.reloadKeys = (targetChar.reloadKeys ?? 0) + 1
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'module' && targetModule) {
            targetModule.assets = [...(targetModule.assets ?? [])]
            moduleUpdate()
        }
    }

    let amCount = $derived(
        activeMode === 'bot'
            ? rawAssets.filter((a) => isAssetMaidChatIllustration(a[0])).length
            : 0
    )
    let botAssetCount = $derived(rawAssets.length - amCount)

    let filteredItems = $derived.by(() => {
        const q = searchQuery.trim().toLowerCase()
        const out: { index: number; entry: AssetEntry; ext: string; folder: string }[] = []
        for (let i = 0; i < rawAssets.length; i++) {
            const entry = rawAssets[i]
            if (!entry) continue
            if (activeMode === 'bot') {
                const isAm = isAssetMaidChatIllustration(entry[0])
                if (assetSection === 'am' && !isAm) continue
                if (assetSection === 'bot' && isAm) continue
            }
            const folder = folderState.map[assetKeyOf(entry)] ?? ''
            if (assetSection === 'bot' && activeFolder !== '__all__') {
                if (activeFolder === '__unassigned__' && folder !== '') continue
                if (activeFolder !== '__unassigned__' && folder !== activeFolder) continue
            }
            if (q && !(entry[0] ?? '').toLowerCase().includes(q)) continue
            out.push({ index: i, entry, ext: inferAssetExtension(entry), folder })
        }
        return out
    })

    let visibleItems = $derived(filteredItems.slice(0, visibleLimit))

    // Lazy-load previews ONLY for currently visible items
    $effect(() => {
        for (const item of visibleItems) {
            const path = item.entry[1]
            if (!path || previewUrls[path] || loadingPaths.has(path)) continue
            loadingPaths.add(path)
            getFileSrc(path)
                .then((url) => {
                    if (url) previewUrls = { ...previewUrls, [path]: url }
                })
                .catch(() => {})
                .finally(() => { loadingPaths.delete(path) })
        }
    })

    let renameTargetIndices = $derived(
        selectedIndices.size > 0
            ? Array.from(selectedIndices).sort((a, b) => a - b)
            : filteredItems.map((it) => it.index)
    )

    let renamePreviewPlan = $derived(
        activeSheet === 'rename'
            ? buildBatchRenamePlan(rawAssets, renameTargetIndices, {
                mode: renameMode,
                find: renameFind,
                replaceWith: renameReplaceWith,
                prefix: renamePrefix,
                suffix: renameSuffix,
                seqBase: renameSeqBase,
                seqStart: renameSeqStart,
                seqPad: renameSeqPad,
            })
            : []
    )

    function toggleSelect(idx: number) {
        const next = new Set(selectedIndices)
        if (next.has(idx)) next.delete(idx)
        else next.add(idx)
        selectedIndices = next
    }

    function selectAllVisible() {
        selectedIndices = new Set(filteredItems.map((it) => it.index))
        selectMode = true
    }

    function clearSelection() {
        selectedIndices = new Set()
        selectMode = false
    }

    async function handleAddFiles() {
        const files = await selectMultipleFile([
            'png', 'webp', 'jpeg', 'jpg', 'gif', 'avif', 'svg',
            'mp4', 'webm', 'mp3', 'ogg', 'wav', 'ttf', 'otf', 'woff', 'woff2', 'css', 'zip',
        ])
        if (!files || files.length === 0) return

        const next = [...rawAssets]
        let added = 0
        const addedIndices: number[] = []

        for (const f of files) {
            const ext = (f.name.split('.').pop() || '').toLowerCase()
            if (ext === 'zip') {
                try {
                    const unzipped = unzipSync(f.data)
                    for (const [zipPath, bytes] of Object.entries(unzipped)) {
                        if (zipPath.endsWith('/') || zipPath.startsWith('__MACOSX')) continue
                        const base = zipPath.split('/').pop() || zipPath
                        const zExt = (base.split('.').pop() || 'png').toLowerCase()
                        if (!['png', 'webp', 'jpeg', 'jpg', 'gif', 'avif', 'svg', 'mp4', 'webm', 'mp3', 'ogg', 'wav', 'ttf', 'otf', 'woff', 'woff2', 'css'].includes(zExt)) continue
                        const cleanName = base.replace(/\.[^.]+$/, '')
                        const saved = await saveAsset(bytes, '', zExt)
                        addedIndices.push(next.length)
                        next.push([cleanName, saved, zExt])
                        added++
                    }
                } catch (err) {
                    alertError('ZIP 파일을 풀지 못했어요: ' + String(err))
                }
                continue
            }
            const cleanName = f.name.replace(/\.[^.]+$/, '') || f.name
            const saved = await saveAsset(f.data, '', ext)
            addedIndices.push(next.length)
            next.push([cleanName, saved, ext])
            added++
        }

        if (added > 0) {
            commitAssets(next)
            if (activeFolder !== '__all__' && activeFolder !== '__unassigned__') {
                persistFolders(assignAssetsToFolder(folderState, next, addedIndices, activeFolder))
            }
            say(`에셋 ${added}개를 추가했어요`)
        }
    }

    async function handleDeleteSingle(idx: number) {
        const name = rawAssets[idx]?.[0] ?? ''
        if (!(await alertConfirm(`"${name}" 에셋을 삭제할까요?`))) return
        if (activeMode === 'bot' && targetChar?.chats?.[targetChar.chatPage]) {
            targetChar.chats[targetChar.chatPage].fmIndex = -1
        }
        commitAssets(removeAssetIndices(rawAssets, [idx]))
        selectedIndices.delete(idx)
        selectedIndices = new Set(selectedIndices)
        say('에셋을 삭제했어요')
    }

    async function handleBatchDelete() {
        const count = selectedIndices.size
        if (count === 0) return
        if (!(await alertConfirm(`선택한 에셋 ${count}개를 삭제할까요?`))) return
        commitAssets(removeAssetIndices(rawAssets, Array.from(selectedIndices)))
        clearSelection()
        say(`에셋 ${count}개를 삭제했어요`)
    }

    async function handleCleanDuplicates() {
        const res = findDuplicateAssets(rawAssets, true)
        if (res.duplicateIndices.length === 0) {
            say('중복된 에셋이 없어요!')
            return
        }
        const ok = await alertConfirm(
            `중복 에셋 ${res.duplicateIndices.length}개를 찾았어요.\n(같은 파일 ${res.byPathCount}개 · 같은 이름 ${res.byNameCount}개)\n첫 번째만 남기고 중복을 정리할까요?`
        )
        if (!ok) return
        commitAssets(removeAssetIndices(rawAssets, res.duplicateIndices))
        clearSelection()
        say(`중복 에셋 ${res.duplicateIndices.length}개를 정리했어요`)
    }

    function handleCopySelected() {
        const indices = selectedIndices.size > 0 ? Array.from(selectedIndices) : filteredItems.map((it) => it.index)
        if (indices.length === 0) return
        const n = copyAssetsToClipboard(rawAssets, indices)
        clipboardCount = n
        say(`에셋 ${n}개를 복사했어요 (다른 봇/모듈에서 붙여넣기 가능)`)
    }

    function handlePaste() {
        if (getClipboardAssetCount() === 0) return
        const next = [...rawAssets]
        const r = pasteClipboardAssets(next, 'rename')
        commitAssets(next)
        say(`에셋 ${r.added}개를 붙여넣었어요`)
    }

    async function handleExportZip() {
        const indices = selectedIndices.size > 0 ? Array.from(selectedIndices) : filteredItems.map((it) => it.index)
        if (indices.length === 0) {
            say('내보낼 에셋이 없어요')
            return
        }
        say(`ZIP 묶는 중… (${indices.length}개)`)
        const files: Record<string, Uint8Array> = {}
        const usedNames = new Set<string>()
        let exported = 0
        for (const idx of indices) {
            const entry = rawAssets[idx]
            if (!entry?.[1]) continue
            try {
                const bytes = await readImage(entry[1])
                if (!bytes) continue
                const ext = inferAssetExtension(entry)
                const safeBase = (entry[0] || `asset_${idx}`).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 80)
                let fileName = safeBase.toLowerCase().endsWith('.' + ext) ? safeBase : `${safeBase}.${ext}`
                for (let n = 2; usedNames.has(fileName); n++) {
                    fileName = `${safeBase}_${n}.${ext}`
                }
                usedNames.add(fileName)
                files[fileName] = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
                exported++
            } catch {}
        }
        if (exported === 0) {
            alertError('내보낼 수 있는 에셋 파일을 찾지 못했어요.')
            return
        }
        const title = (activeMode === 'bot' ? targetChar?.name : targetModule?.name) || 'assets'
        const safeTitle = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 40)
        await downloadFile(`${safeTitle}_assets_${exported}.zip`, zipSync(files, { level: 0 }))
        say(`에셋 ${exported}개를 ZIP으로 저장했어요`)
    }

    function handleApplyRename() {
        if (renamePreviewPlan.length === 0) return
        const next: AssetEntry[] = rawAssets.map((a) => [...a] as AssetEntry)
        const count = applyBatchRenamePlan(next, renamePreviewPlan)
        commitAssets(next)
        activeSheet = null
        say(`에셋 ${count}개 이름을 바꿨어요`)
    }

    function handleCreateFolder() {
        const name = newFolderName.trim()
        if (!name) return
        persistFolders(createAssetFolder(folderState, name))
        newFolderName = ''
        say(`"${name}" 폴더를 만들었어요`)
    }

    function handleMoveSelectedToFolder(folder: string | null) {
        const indices = Array.from(selectedIndices)
        if (indices.length === 0) return
        persistFolders(assignAssetsToFolder(folderState, rawAssets, indices, folder))
        activeSheet = null
        clearSelection()
        say(folder ? `"${folder}" 폴더로 옮겼어요` : '폴더에서 꺼냈어요')
    }

    function openConvertSheet() {
        convertName = activeMode === 'bot'
            ? `${targetChar?.name || '새 모듈'} 에셋`
            : (targetModule?.name || '새 캐릭터')
        convertIncludeRegex = true
        convertIncludeLorebook = true
        convertIncludeBg = false
        activeSheet = 'convert'
    }

    function handleExecuteConvert() {
        if (activeMode === 'bot' && targetChar) {
            const mod = buildModuleFromCharacter(targetChar, {
                name: convertName,
                includeRegex: convertIncludeRegex,
                includeLorebook: convertIncludeLorebook,
                includeBackgroundHTML: convertIncludeBg,
            })
            DBState.db.modules ??= []
            DBState.db.modules.push(mod)
            moduleUpdate()
            activeSheet = null
            say(`"${mod.name}" 모듈을 만들었어요! (에셋 ${mod.assets?.length ?? 0}개)`)
        } else if (activeMode === 'module' && targetModule) {
            const newChar = buildCharacterFromModule(targetModule, createBlankChar(), {
                name: convertName,
                includeRegex: convertIncludeRegex,
                includeLorebook: convertIncludeLorebook,
                includeBackgroundHTML: convertIncludeBg,
            })
            DBState.db.characters.push(newChar)
            checkCharOrder()
            markCharacterDirty(newChar.chaId)
            activeSheet = null
            say(`"${newChar.name}" 캐릭터를 만들었어요! (에셋 ${newChar.additionalAssets?.length ?? 0}개)`)
        }
    }

    function togglePrebuiltExclude(path: string) {
        if (activeMode !== 'bot' || !targetChar) return
        targetChar.prebuiltAssetExclude ??= []
        if (targetChar.prebuiltAssetExclude.includes(path)) {
            targetChar.prebuiltAssetExclude = targetChar.prebuiltAssetExclude.filter((e) => e !== path)
        } else {
            targetChar.prebuiltAssetExclude = [...targetChar.prebuiltAssetExclude, path]
        }
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
    }

    async function copyTag(name: string) {
        const tag = `{{img::${name}}}`
        try {
            await navigator.clipboard.writeText(tag)
            say(`복사됨: ${tag}`)
        } catch {
            say('클립보드 복사에 실패했어요')
        }
    }
</script>

<div class="ag-root" class:ag-fullscreen={fullscreen}>
    {#if fullscreen}
        <div class="flex items-center gap-2 px-3 py-2 border-b border-darkborderc shrink-0">
            <SparklesIcon size={18} class="text-sky-400" />
            <span class="grow font-semibold">에셋 관리 (에셋의 신)</span>
            <button
                type="button"
                class="p-2 rounded-md hover:bg-selected"
                aria-label="닫기"
                onclick={() => { onClose ? onClose() : (minirisuPanels.assetGod = false) }}
            ><XIcon size={20} /></button>
        </div>

        <div class="flex flex-wrap items-center gap-2 px-3 pt-2 shrink-0">
            <div class="flex gap-1 p-1 rounded-lg bg-darkbg border border-darkborderc text-xs">
                <button
                    type="button"
                    class="px-3 py-1 rounded-md"
                    class:bg-selected={activeMode === 'bot'}
                    onclick={() => { activeMode = 'bot'; assetSection = 'bot' }}
                >캐릭터</button>
                <button
                    type="button"
                    class="px-3 py-1 rounded-md"
                    class:bg-selected={activeMode === 'module'}
                    onclick={() => { activeMode = 'module'; assetSection = 'bot' }}
                >모듈</button>
            </div>
            {#if activeMode === 'bot'}
                <select
                    class="grow min-w-0 px-2.5 py-1.5 rounded-lg bg-darkbg border border-darkborderc text-sm text-textcolor"
                    bind:value={pickedCharIdx}
                >
                    {#each DBState.db.characters ?? [] as c, i}
                        {#if c?.type === 'character'}
                            <option value={i}>{c.name || '이름 없음'} ({c.additionalAssets?.length ?? 0})</option>
                        {/if}
                    {/each}
                </select>
            {:else}
                <select
                    class="grow min-w-0 px-2.5 py-1.5 rounded-lg bg-darkbg border border-darkborderc text-sm text-textcolor"
                    bind:value={pickedModuleId}
                >
                    {#each DBState.db.modules ?? [] as m}
                        <option value={m.id}>{m.name || '이름 없는 모듈'} ({m.assets?.length ?? 0})</option>
                    {/each}
                </select>
            {/if}
        </div>
    {/if}

    <div class="ag-body" class:ag-body-scroll={fullscreen}>
        <!-- Section pills (Bot assets vs Asset Maid illustrations) -->
        {#if activeMode === 'bot' && amCount > 0}
            <div class="flex gap-1.5 mb-2 text-xs">
                <button
                    type="button"
                    class="ag-pill"
                    class:ag-pill-on={assetSection === 'bot'}
                    onclick={() => { assetSection = 'bot'; clearSelection() }}
                >봇 에셋 {botAssetCount}</button>
                <button
                    type="button"
                    class="ag-pill"
                    class:ag-pill-on={assetSection === 'am'}
                    onclick={() => { assetSection = 'am'; clearSelection() }}
                >에셋메이드 삽화 {amCount}</button>
            </div>
        {/if}

        <!-- Search + View Toggle + Add -->
        <div class="flex items-center gap-1.5 mb-2">
            <div class="relative grow min-w-0">
                <SearchIcon size={14} class="absolute left-2.5 top-1/2 -translate-y-1/2 text-textcolor2 pointer-events-none" />
                <input
                    type="text"
                    bind:value={searchQuery}
                    placeholder="에셋 이름 검색…"
                    class="w-full pl-8 pr-7 py-1.5 rounded-lg bg-darkbg border border-darkborderc text-sm text-textcolor"
                />
                {#if searchQuery}
                    <button
                        type="button"
                        class="absolute right-2 top-1/2 -translate-y-1/2 text-textcolor2"
                        onclick={() => { searchQuery = '' }}
                    ><XIcon size={14} /></button>
                {/if}
            </div>
            <button
                type="button"
                class="ag-icon-btn"
                title={viewMode === 'grid' ? '목록 보기' : '그리드 보기'}
                onclick={() => { viewMode = viewMode === 'grid' ? 'list' : 'grid' }}
            >
                {#if viewMode === 'grid'}<ListIcon size={16} />{:else}<Grid2x2Icon size={16} />{/if}
            </button>
            {#if assetSection === 'bot'}
                <button
                    type="button"
                    class="ag-primary-btn"
                    onclick={handleAddFiles}
                >
                    <PlusIcon size={15} /><span>추가</span>
                </button>
            {/if}
        </div>

        <!-- Horizontal scrollable action chips (clean mobile touch targets) -->
        <div class="flex items-center gap-1.5 overflow-x-auto pb-1.5 mb-2 text-xs no-scrollbar">
            <button
                type="button"
                class="ag-chip"
                class:ag-chip-on={selectMode}
                onclick={() => { selectMode ? clearSelection() : (selectMode = true) }}
            ><CheckSquareIcon size={13} />{selectMode ? '선택 종료' : '선택'}</button>

            {#if assetSection === 'bot'}
                <button type="button" class="ag-chip" onclick={() => { activeSheet = 'folders' }}>
                    <FolderPlusIcon size={13} />폴더 ({folderState.folders.length})
                </button>
                <button type="button" class="ag-chip" onclick={() => { activeSheet = 'rename' }}>
                    <Wand2Icon size={13} />이름 정리
                </button>
                <button type="button" class="ag-chip" onclick={handleCleanDuplicates}>
                    <SparklesIcon size={13} />중복 정리
                </button>
            {/if}

            {#if clipboardCount > 0 && assetSection === 'bot'}
                <button type="button" class="ag-chip ag-chip-accent" onclick={handlePaste}>
                    <ClipboardPasteIcon size={13} />붙여넣기 ({clipboardCount})
                </button>
            {/if}

            <button type="button" class="ag-chip" onclick={handleExportZip}>
                <PackageIcon size={13} />ZIP 내보내기
            </button>

            <button type="button" class="ag-chip" onclick={openConvertSheet}>
                <RepeatIcon size={13} />{activeMode === 'bot' ? '봇→모듈' : '모듈→봇'}
            </button>
        </div>

        <!-- Folder filter strip -->
        {#if assetSection === 'bot' && folderState.folders.length > 0}
            <div class="flex items-center gap-1 overflow-x-auto pb-1.5 mb-2 text-xs">
                <button
                    type="button"
                    class="ag-pill"
                    class:ag-pill-on={activeFolder === '__all__'}
                    onclick={() => { activeFolder = '__all__' }}
                >전체</button>
                <button
                    type="button"
                    class="ag-pill"
                    class:ag-pill-on={activeFolder === '__unassigned__'}
                    onclick={() => { activeFolder = '__unassigned__' }}
                >미분류</button>
                {#each folderState.folders as f}
                    <button
                        type="button"
                        class="ag-pill"
                        class:ag-pill-on={activeFolder === f}
                        onclick={() => { activeFolder = f }}
                    ><FolderIcon size={11} class="inline mr-1" />{f}</button>
                {/each}
            </div>
        {/if}

        <!-- Selection Action Bar -->
        {#if selectMode}
            <div class="flex flex-wrap items-center gap-1.5 p-2 mb-2 rounded-lg bg-selected/30 border border-borderc text-xs">
                <span class="font-semibold mr-1">{selectedIndices.size}개 선택</span>
                <button type="button" class="ag-chip" onclick={selectAllVisible}>전체 선택</button>
                {#if selectedIndices.size > 0}
                    <button type="button" class="ag-chip" onclick={handleCopySelected}><ClipboardCopyIcon size={12} />복사</button>
                    {#if assetSection === 'bot'}
                        <button type="button" class="ag-chip" onclick={() => { activeSheet = 'moveFolder' }}><FolderIcon size={12} />폴더 이동</button>
                        <button type="button" class="ag-chip" onclick={() => { activeSheet = 'rename' }}><Wand2Icon size={12} />이름 변경</button>
                    {/if}
                    <button type="button" class="ag-chip text-red-400" onclick={handleBatchDelete}><Trash2Icon size={12} />삭제</button>
                {/if}
                <button type="button" class="ag-chip ml-auto" onclick={clearSelection}>취소</button>
            </div>
        {/if}

        <!-- Empty State -->
        {#if filteredItems.length === 0}
            <div class="text-center text-textcolor2 text-sm py-10 border border-dashed border-darkborderc rounded-xl">
                {searchQuery ? '검색 결과가 없어요' : '에셋이 아직 없어요. 위 "+ 추가"로 이미지나 ZIP을 넣어 보세요!'}
            </div>
        {:else if viewMode === 'grid'}
            <!-- Mobile-friendly 3-column thumbnail grid -->
            <div class="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {#each visibleItems as item (item.index + ':' + item.entry[1])}
                    {@const isSel = selectedIndices.has(item.index)}
                    {@const url = previewUrls[item.entry[1]]}
                    <div
                        class="ag-card"
                        class:ag-card-sel={isSel}
                    >
                        <button
                            type="button"
                            class="ag-thumb-btn"
                            onclick={() => {
                                if (selectMode) {
                                    toggleSelect(item.index)
                                } else if (url && isImageExtension(item.ext)) {
                                    openImageQuickZoom(url, `${item.entry[0]}.${item.ext}`)
                                } else {
                                    copyTag(item.entry[0])
                                }
                            }}
                        >
                            {#if url && isImageExtension(item.ext)}
                                <img src={url} alt={item.entry[0]} class="w-full h-full object-cover" loading="lazy" />
                            {:else if url && isVideoExtension(item.ext)}
                                <video src={url} class="w-full h-full object-cover" muted></video>
                            {:else}
                                <span class="text-[11px] text-textcolor2 uppercase font-mono">{item.ext}</span>
                            {/if}
                            {#if selectMode}
                                <span class="ag-check-dot" class:ag-check-dot-on={isSel}>{isSel ? '✓' : ''}</span>
                            {/if}
                            {#if item.folder}
                                <span class="ag-folder-tag">{item.folder}</span>
                            {/if}
                        </button>
                        <div class="p-1.5 flex flex-col gap-1">
                            <input
                                type="text"
                                class="w-full bg-transparent text-xs text-textcolor border-b border-transparent focus:border-borderc outline-none truncate"
                                value={item.entry[0]}
                                onchange={(e) => {
                                    const v = (e.currentTarget as HTMLInputElement).value.trim()
                                    if (v && rawAssets[item.index]) {
                                        rawAssets[item.index][0] = v
                                        markMutated()
                                    }
                                }}
                            />
                            <div class="flex items-center justify-between text-textcolor2">
                                <button type="button" class="p-1 hover:text-textcolor" title="태그 복사" onclick={() => copyTag(item.entry[0])}>
                                    <CopyIcon size={12} />
                                </button>
                                {#if activeMode === 'bot' && targetChar}
                                    {@const excluded = targetChar.prebuiltAssetExclude?.includes?.(item.entry[1])}
                                    <button
                                        type="button"
                                        class="p-1 hover:text-textcolor"
                                        class:text-amber-400={excluded}
                                        title={excluded ? '프롬프트 제외됨 (탭하여 포함)' : '프롬프트 포함됨 (탭하여 제외)'}
                                        onclick={() => togglePrebuiltExclude(item.entry[1])}
                                    >
                                        {#if excluded}<ImageOffIcon size={12} />{:else}<ImageIcon size={12} />{/if}
                                    </button>
                                {/if}
                                <button type="button" class="p-1 hover:text-red-400" title="삭제" onclick={() => handleDeleteSingle(item.index)}>
                                    <Trash2Icon size={12} />
                                </button>
                            </div>
                        </div>
                    </div>
                {/each}
            </div>
        {:else}
            <!-- Compact List View -->
            <div class="flex flex-col gap-1.5">
                {#each visibleItems as item (item.index + ':' + item.entry[1])}
                    {@const isSel = selectedIndices.has(item.index)}
                    {@const url = previewUrls[item.entry[1]]}
                    <div class="flex items-center gap-2 p-2 rounded-lg bg-darkbg border border-darkborderc" class:border-sky-400={isSel}>
                        {#if selectMode}
                            <input type="checkbox" checked={isSel} onchange={() => toggleSelect(item.index)} />
                        {/if}
                        <button
                            type="button"
                            class="w-11 h-11 rounded-md overflow-hidden bg-bgcolor border border-darkborderc shrink-0 flex items-center justify-center"
                            onclick={() => {
                                if (selectMode) toggleSelect(item.index)
                                else if (url && isImageExtension(item.ext)) openImageQuickZoom(url, `${item.entry[0]}.${item.ext}`)
                            }}
                        >
                            {#if url && isImageExtension(item.ext)}
                                <img src={url} alt={item.entry[0]} class="w-full h-full object-cover" loading="lazy" />
                            {:else if url && isAudioExtension(item.ext)}
                                <span class="text-[10px] text-sky-400">AUDIO</span>
                            {:else}
                                <span class="text-[10px] text-textcolor2 uppercase">{item.ext}</span>
                            {/if}
                        </button>
                        <div class="grow min-w-0">
                            <input
                                type="text"
                                class="w-full bg-transparent text-sm text-textcolor border-b border-transparent focus:border-borderc outline-none"
                                value={item.entry[0]}
                                onchange={(e) => {
                                    const v = (e.currentTarget as HTMLInputElement).value.trim()
                                    if (v && rawAssets[item.index]) {
                                        rawAssets[item.index][0] = v
                                        markMutated()
                                    }
                                }}
                            />
                            {#if item.folder}
                                <span class="text-[11px] text-textcolor2">📁 {item.folder}</span>
                            {/if}
                        </div>
                        <button type="button" class="p-1.5 text-textcolor2 hover:text-textcolor" title="태그 복사" onclick={() => copyTag(item.entry[0])}>
                            <CopyIcon size={15} />
                        </button>
                        <button type="button" class="p-1.5 text-textcolor2 hover:text-red-400" title="삭제" onclick={() => handleDeleteSingle(item.index)}>
                            <Trash2Icon size={15} />
                        </button>
                    </div>
                {/each}
            </div>
        {/if}

        {#if filteredItems.length > visibleLimit}
            <button
                type="button"
                class="w-full mt-3 py-2 rounded-lg border border-darkborderc bg-darkbg text-sm text-textcolor2 hover:text-textcolor"
                onclick={() => { visibleLimit += 48 }}
            >
                더 보기 ({visibleLimit} / {filteredItems.length})
            </button>
        {/if}
    </div>

    <!-- Bottom Sheets -->
    {#if activeSheet}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="ag-sheet-backdrop" onclick={() => { activeSheet = null }}>
            <div class="ag-sheet" onclick={(e) => e.stopPropagation()}>
                {#if activeSheet === 'rename'}
                    <div class="flex items-center justify-between mb-3">
                        <b class="text-base">에셋 이름 일괄 정리 ({renameTargetIndices.length}개 대상)</b>
                        <button type="button" onclick={() => { activeSheet = null }}><XIcon size={18} /></button>
                    </div>
                    <div class="grid grid-cols-2 gap-1.5 mb-3 text-xs">
                        {#each [['replace', '찾아 바꾸기'], ['prefixSuffix', '앞/뒤 글자 붙이기'], ['sequential', '순번 붙이기'], ['stripExt', '확장자(.png 등) 제거']] as [m, label]}
                            <button
                                type="button"
                                class="py-2 px-2 rounded-lg border border-darkborderc"
                                class:bg-selected={renameMode === m}
                                onclick={() => { renameMode = m as BatchRenameMode }}
                            >{label}</button>
                        {/each}
                    </div>

                    {#if renameMode === 'replace'}
                        <div class="flex flex-col gap-2 mb-3">
                            <input type="text" bind:value={renameFind} placeholder="찾을 글자" class="ag-input" />
                            <input type="text" bind:value={renameReplaceWith} placeholder="바꿀 글자 (비우면 삭제)" class="ag-input" />
                        </div>
                    {:else if renameMode === 'prefixSuffix'}
                        <div class="flex flex-col gap-2 mb-3">
                            <input type="text" bind:value={renamePrefix} placeholder="앞에 붙일 글자 (접두사)" class="ag-input" />
                            <input type="text" bind:value={renameSuffix} placeholder="뒤에 붙일 글자 (접미사)" class="ag-input" />
                        </div>
                    {:else if renameMode === 'sequential'}
                        <div class="flex flex-col gap-2 mb-3">
                            <input type="text" bind:value={renameSeqBase} placeholder="기본 이름 (예: smile → smile_01)" class="ag-input" />
                            <div class="flex gap-2">
                                <input type="number" bind:value={renameSeqStart} placeholder="시작 번호" class="ag-input w-1/2" />
                                <input type="number" bind:value={renameSeqPad} min="1" max="6" placeholder="자릿수 (2)" class="ag-input w-1/2" />
                            </div>
                        </div>
                    {:else}
                        <p class="text-xs text-textcolor2 mb-3">이름 끝의 `.png`, `.webp`, `.jpg` 같은 확장자를 한 번에 깔끔하게 지워요.</p>
                    {/if}

                    <div class="max-h-36 overflow-y-auto rounded-lg bg-bgcolor border border-darkborderc p-2 mb-3 text-xs">
                        {#if renamePreviewPlan.length === 0}
                            <div class="text-textcolor2">바뀌는 항목이 없어요</div>
                        {:else}
                            {#each renamePreviewPlan.slice(0, 12) as p}
                                <div class="truncate py-0.5"><span class="text-textcolor2">{p.oldName}</span> → <b>{p.newName}</b></div>
                            {/each}
                            {#if renamePreviewPlan.length > 12}
                                <div class="text-textcolor2 mt-1">… 외 {renamePreviewPlan.length - 12}개</div>
                            {/if}
                        {/if}
                    </div>
                    <button
                        type="button"
                        class="w-full py-2.5 rounded-lg bg-selected font-semibold text-sm disabled:opacity-40"
                        disabled={renamePreviewPlan.length === 0}
                        onclick={handleApplyRename}
                    >{renamePreviewPlan.length}개 이름 바꾸기 적용</button>

                {:else if activeSheet === 'folders'}
                    <div class="flex items-center justify-between mb-3">
                        <b class="text-base">에셋 폴더 관리</b>
                        <button type="button" onclick={() => { activeSheet = null }}><XIcon size={18} /></button>
                    </div>
                    <div class="flex gap-2 mb-3">
                        <input
                            type="text"
                            bind:value={newFolderName}
                            placeholder="새 폴더 이름 (예: 표정, 배경, 의상)"
                            class="ag-input grow"
                            onkeydown={(e) => { if (e.key === 'Enter') handleCreateFolder() }}
                        />
                        <button type="button" class="px-3 py-1.5 rounded-lg bg-selected text-sm shrink-0" onclick={handleCreateFolder}>추가</button>
                    </div>
                    {#if folderState.folders.length === 0}
                        <p class="text-xs text-textcolor2 py-4 text-center">아직 만든 폴더가 없어요</p>
                    {:else}
                        <div class="flex flex-col gap-1.5 max-h-56 overflow-y-auto">
                            {#each folderState.folders as fname}
                                <div class="flex items-center gap-2 p-2 rounded-lg bg-bgcolor border border-darkborderc">
                                    <FolderIcon size={15} class="text-textcolor2 shrink-0" />
                                    <input
                                        type="text"
                                        class="grow bg-transparent text-sm outline-none"
                                        value={fname}
                                        onchange={(e) => {
                                            const nv = (e.currentTarget as HTMLInputElement).value.trim()
                                            if (nv && nv !== fname) {
                                                persistFolders(renameAssetFolder(folderState, fname, nv))
                                                if (activeFolder === fname) activeFolder = nv
                                            }
                                        }}
                                    />
                                    <button
                                        type="button"
                                        class="p-1 text-textcolor2 hover:text-red-400"
                                        onclick={() => {
                                            persistFolders(deleteAssetFolder(folderState, fname))
                                            if (activeFolder === fname) activeFolder = '__all__'
                                        }}
                                    ><Trash2Icon size={14} /></button>
                                </div>
                            {/each}
                        </div>
                    {/if}

                {:else if activeSheet === 'moveFolder'}
                    <div class="flex items-center justify-between mb-3">
                        <b class="text-base">선택한 {selectedIndices.size}개 폴더로 옮기기</b>
                        <button type="button" onclick={() => { activeSheet = null }}><XIcon size={18} /></button>
                    </div>
                    <div class="flex flex-col gap-1.5 max-h-60 overflow-y-auto">
                        <button type="button" class="ag-sheet-row" onclick={() => handleMoveSelectedToFolder(null)}>미분류 (폴더 해제)</button>
                        {#each folderState.folders as fname}
                            <button type="button" class="ag-sheet-row" onclick={() => handleMoveSelectedToFolder(fname)}>📁 {fname}</button>
                        {/each}
                    </div>

                {:else if activeSheet === 'convert'}
                    <div class="flex items-center justify-between mb-3">
                        <b class="text-base">{activeMode === 'bot' ? '이 캐릭터 → 새 모듈로 만들기' : '이 모듈 → 새 캐릭터로 만들기'}</b>
                        <button type="button" onclick={() => { activeSheet = null }}><XIcon size={18} /></button>
                    </div>
                    <div class="flex flex-col gap-2.5 mb-4 text-sm">
                        <input type="text" bind:value={convertName} placeholder="새 이름" class="ag-input" />
                        <label class="flex items-center gap-2"><input type="checkbox" bind:checked={convertIncludeLorebook} />로어북 함께 복사</label>
                        <label class="flex items-center gap-2"><input type="checkbox" bind:checked={convertIncludeRegex} />정규식 함께 복사</label>
                        <label class="flex items-center gap-2"><input type="checkbox" bind:checked={convertIncludeBg} />배경 HTML 함께 복사</label>
                    </div>
                    <button
                        type="button"
                        class="w-full py-2.5 rounded-lg bg-selected font-semibold text-sm"
                        onclick={handleExecuteConvert}
                    >{activeMode === 'bot' ? '새 모듈 생성하기' : '새 캐릭터 생성하기'}</button>
                {/if}
            </div>
        </div>
    {/if}

    {#if toast}
        <div class="fixed left-1/2 bottom-20 -translate-x-1/2 z-[10010] px-4 py-2 rounded-full bg-darkbg border border-borderc text-sm shadow-lg pointer-events-none">{toast}</div>
    {/if}
</div>

<style>
    .ag-root {
        display: flex;
        flex-direction: column;
        width: 100%;
        color: var(--risu-theme-textcolor);
    }
    .ag-fullscreen {
        position: fixed;
        inset: 0;
        z-index: 9990;
        background: var(--risu-theme-bgcolor);
    }
    .ag-body {
        padding: 6px 0;
    }
    .ag-body-scroll {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        padding: 10px 12px 24px;
    }
    .ag-pill {
        padding: 4px 10px;
        border-radius: 999px;
        border: 1px solid var(--risu-theme-darkborderc);
        background: var(--risu-theme-darkbg);
        color: var(--risu-theme-textcolor2);
        white-space: nowrap;
    }
    .ag-pill-on {
        background: var(--risu-theme-selected);
        color: var(--risu-theme-textcolor);
        border-color: var(--risu-theme-borderc);
    }
    .ag-chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 5px 9px;
        border-radius: 8px;
        border: 1px solid var(--risu-theme-darkborderc);
        background: var(--risu-theme-darkbg);
        color: var(--risu-theme-textcolor);
        white-space: nowrap;
        flex-shrink: 0;
    }
    .ag-chip-on {
        background: var(--risu-theme-selected);
        border-color: var(--risu-theme-borderc);
    }
    .ag-chip-accent {
        border-color: #38bdf8;
        color: #7dd3fc;
    }
    .ag-icon-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 7px 9px;
        border-radius: 8px;
        border: 1px solid var(--risu-theme-darkborderc);
        background: var(--risu-theme-darkbg);
        color: var(--risu-theme-textcolor);
        flex-shrink: 0;
    }
    .ag-primary-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 6px 11px;
        border-radius: 8px;
        background: var(--risu-theme-selected);
        color: var(--risu-theme-textcolor);
        font-size: 13px;
        font-weight: 600;
        flex-shrink: 0;
    }
    .ag-card {
        display: flex;
        flex-direction: column;
        border-radius: 10px;
        overflow: hidden;
        background: var(--risu-theme-darkbg);
        border: 1px solid var(--risu-theme-darkborderc);
    }
    .ag-card-sel {
        border-color: #38bdf8;
        box-shadow: 0 0 0 1px #38bdf8;
    }
    .ag-thumb-btn {
        position: relative;
        width: 100%;
        aspect-ratio: 1 / 1;
        background: var(--risu-theme-bgcolor);
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
    }
    .ag-check-dot {
        position: absolute;
        top: 6px;
        left: 6px;
        width: 20px;
        height: 20px;
        border-radius: 999px;
        border: 2px solid #fff;
        background: rgba(0, 0, 0, 0.45);
        color: #fff;
        font-size: 12px;
        display: flex;
        align-items: center;
        justify-content: center;
    }
    .ag-check-dot-on {
        background: #0284c7;
        border-color: #38bdf8;
    }
    .ag-folder-tag {
        position: absolute;
        bottom: 4px;
        left: 4px;
        max-width: calc(100% - 8px);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 10px;
        padding: 1px 6px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.78);
        color: #e2e8f0;
    }
    .ag-sheet-backdrop {
        position: fixed;
        inset: 0;
        z-index: 10000;
        background: rgba(0, 0, 0, 0.55);
        display: flex;
        align-items: flex-end;
        justify-content: center;
    }
    .ag-sheet {
        width: 100%;
        max-width: 480px;
        background: var(--risu-theme-darkbg);
        border-top-left-radius: 16px;
        border-top-right-radius: 16px;
        border-top: 1px solid var(--risu-theme-borderc);
        padding: 16px;
        padding-bottom: max(18px, env(safe-area-inset-bottom));
    }
    .ag-input {
        width: 100%;
        padding: 8px 10px;
        border-radius: 8px;
        background: var(--risu-theme-bgcolor);
        border: 1px solid var(--risu-theme-darkborderc);
        color: var(--risu-theme-textcolor);
        font-size: 13px;
    }
    .ag-sheet-row {
        text-align: left;
        padding: 10px 12px;
        border-radius: 8px;
        background: var(--risu-theme-bgcolor);
        border: 1px solid var(--risu-theme-darkborderc);
        font-size: 13px;
    }
    .no-scrollbar::-webkit-scrollbar {
        display: none;
    }
</style>
