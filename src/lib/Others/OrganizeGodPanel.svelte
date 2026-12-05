<script lang="ts">
    // MINIRisu Built-in OrganizeGod (정리의 신)
    // Used directly inside:
    //  1) Bot edit screen -> Lorebook tab (LoreBookSetting.svelte)
    //  2) Module edit screen -> Lorebook & Regex tabs (ModuleMenu.svelte)
    //  3) Fullscreen tool from Settings -> MINIRisu -> Tools (minirisuPanels.organizeGod)
    import {
        ArrowDownIcon,
        ArrowUpIcon,
        BookOpenIcon,
        CheckSquareIcon,
        ClipboardCopyIcon,
        ClipboardPasteIcon,
        CopyIcon,
        DownloadIcon,
        FlaskConicalIcon,
        FolderIcon,
        FolderPlusIcon,
        GlobeIcon,
        HardDriveUploadIcon,
        PlusIcon,
        SearchIcon,
        SparklesIcon,
        Trash2Icon,
        XIcon,
    } from "@lucide/svelte";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import type { customscript, loreBook, RisuModule } from "src/ts/storage/database.svelte";
    import { downloadFile } from "src/ts/globalApi.svelte";
    import { selectSingleFile } from "src/ts/util";
    import { alertConfirm, alertError } from "src/ts/alert";
    import { markCharacterDirtyByIndex } from "src/ts/storage/saveTracker";
    import { moduleUpdate } from "src/ts/process/modules";
    import { moveListItemByDelta } from "src/ts/gui/executionOrder";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import {
        REGEX_TYPE_LABELS,
        applyBulkLorePatch,
        copyLoreEntries,
        copyRegexScripts,
        createNewLoreEntry,
        createNewLoreFolder,
        createNewRegexScript,
        findDuplicateLoreIndices,
        getLoreClipboardCount,
        getRegexClipboardCount,
        isLoreFolder,
        pasteLoreEntries,
        pasteRegexScripts,
        searchGlobalLore,
        searchGlobalRegex,
        traceRegexScripts,
    } from "src/ts/organizeGod/organizeGodCore";

    type PanelMode = 'charLore' | 'chatLore' | 'moduleLore' | 'charRegex' | 'moduleRegex'

    let {
        mode = 'charLore',
        charIndex = undefined,
        moduleId = undefined,
        fullscreen = false,
        onClose = undefined,
    }: {
        mode?: PanelMode
        charIndex?: number
        moduleId?: string
        fullscreen?: boolean
        onClose?: () => void
    } = $props()

    let activeMode: PanelMode = $state(mode)
    let pickedCharIdx = $state(charIndex ?? $selectedCharID ?? 0)
    let pickedModuleId = $state(moduleId ?? DBState.db.modules?.[0]?.id ?? '')

    $effect(() => {
        if (!fullscreen) {
            activeMode = mode
            if ((mode === 'charLore' || mode === 'chatLore' || mode === 'charRegex') && Number.isInteger(charIndex)) {
                pickedCharIdx = charIndex!
            }
            if ((mode === 'moduleLore' || mode === 'moduleRegex') && moduleId) {
                pickedModuleId = moduleId
            }
        }
    })

    let isLoreMode = $derived(activeMode === 'charLore' || activeMode === 'chatLore' || activeMode === 'moduleLore')
    let isModuleMode = $derived(activeMode === 'moduleLore' || activeMode === 'moduleRegex')

    let targetChar = $derived(DBState.db.characters?.[pickedCharIdx] ?? null)
    let targetModule = $derived((DBState.db.modules ?? []).find((m) => m.id === pickedModuleId) ?? null)

    let loreList = $derived.by((): loreBook[] => {
        if (activeMode === 'charLore') return targetChar?.globalLore ?? []
        if (activeMode === 'chatLore') return targetChar?.chats?.[targetChar.chatPage ?? 0]?.localLore ?? []
        if (activeMode === 'moduleLore') return targetModule?.lorebook ?? []
        return []
    })

    let regexList = $derived.by((): customscript[] => {
        if (activeMode === 'charRegex') return (targetChar as any)?.customscript ?? []
        if (activeMode === 'moduleRegex') return targetModule?.regex ?? []
        return []
    })

    // UI state
    let searchQuery = $state('')
    let globalSearch = $state(false)
    let activeFolderKey = $state('__all__')
    let loreStatusFilter: 'all' | 'always' | 'keyword' = $state('all')
    let regexTypeFilter = $state('all')
    let expandedIndex = $state<number | null>(null)
    let selectMode = $state(false)
    let selectedIndices = $state<Set<number>>(new Set())
    let showBgHtml = $state(false)
    let loreClipCount = $state(getLoreClipboardCount())
    let regexClipCount = $state(getRegexClipboardCount())
    let toast = $state('')
    let toastTimer: ReturnType<typeof setTimeout> | undefined

    // Bottom sheets
    let activeSheet: null | 'importOther' | 'bulkOrder' | 'moveFolder' | 'regexTrace' = $state(null)
    let bulkOrderValue = $state(100)
    let traceSample = $state('')
    let traceStage = $state('all')

    function say(msg: string) {
        toast = msg
        clearTimeout(toastTimer)
        toastTimer = setTimeout(() => { toast = '' }, 2000)
    }

    function commitLore(next: loreBook[]) {
        if (activeMode === 'charLore' && targetChar) {
            targetChar.globalLore = next
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'chatLore' && targetChar) {
            const chat = targetChar.chats?.[targetChar.chatPage ?? 0]
            if (chat) {
                chat.localLore = next
                markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx, targetChar.chatPage ?? 0)
            }
        } else if (activeMode === 'moduleLore' && targetModule) {
            targetModule.lorebook = next
            moduleUpdate()
        }
    }

    function commitRegex(next: customscript[]) {
        if (activeMode === 'charRegex' && targetChar && targetChar.type === 'character') {
            targetChar.customscript = next
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'moduleRegex' && targetModule) {
            targetModule.regex = next
            moduleUpdate()
        }
    }

    function touchCurrent() {
        if (isLoreMode) commitLore([...loreList])
        else commitRegex([...regexList])
    }

    let enabledModuleSet = $derived.by(() => {
        const set = new Set<string>(DBState.db.enabledModules ?? [])
        const chatMods = targetChar?.chats?.[targetChar.chatPage ?? 0]?.modules ?? []
        for (const id of chatMods) set.add(id)
        return set
    })

    let loreFolders = $derived(loreList.filter((e) => isLoreFolder(e)))

    let visibleLore = $derived.by(() => {
        const q = searchQuery.trim().toLowerCase()
        const out: { index: number; entry: loreBook }[] = []
        for (let i = 0; i < loreList.length; i++) {
            const entry = loreList[i]
            if (!entry || isLoreFolder(entry)) continue
            if (activeFolderKey === '__unassigned__' && entry.folder) continue
            if (activeFolderKey !== '__all__' && activeFolderKey !== '__unassigned__' && entry.folder !== activeFolderKey) continue
            if (loreStatusFilter === 'always' && !entry.alwaysActive) continue
            if (loreStatusFilter === 'keyword' && entry.alwaysActive) continue
            if (q) {
                const hit =
                    (entry.comment ?? '').toLowerCase().includes(q) ||
                    (entry.key ?? '').toLowerCase().includes(q) ||
                    (entry.secondkey ?? '').toLowerCase().includes(q) ||
                    (entry.content ?? '').toLowerCase().includes(q)
                if (!hit) continue
            }
            out.push({ index: i, entry })
        }
        return out
    })

    let visibleRegex = $derived.by(() => {
        const q = searchQuery.trim().toLowerCase()
        const out: { index: number; script: customscript }[] = []
        for (let i = 0; i < regexList.length; i++) {
            const script = regexList[i]
            if (!script) continue
            if (regexTypeFilter !== 'all' && script.type !== regexTypeFilter) continue
            if (q) {
                const hit =
                    (script.comment ?? '').toLowerCase().includes(q) ||
                    (script.in ?? '').toLowerCase().includes(q) ||
                    (script.out ?? '').toLowerCase().includes(q)
                if (!hit) continue
            }
            out.push({ index: i, script })
        }
        return out
    })

    let globalLoreHits = $derived(
        globalSearch && isLoreMode && searchQuery.trim()
            ? searchGlobalLore(searchQuery, DBState.db.characters ?? [], DBState.db.modules ?? [], enabledModuleSet, pickedCharIdx)
            : []
    )

    let globalRegexHits = $derived(
        globalSearch && !isLoreMode && searchQuery.trim()
            ? searchGlobalRegex(searchQuery, DBState.db.characters ?? [], DBState.db.modules ?? [], enabledModuleSet, pickedCharIdx)
            : []
    )

    let traceResult = $derived(
        activeSheet === 'regexTrace'
            ? traceRegexScripts(regexList, traceSample, traceStage)
            : { finalText: '', steps: [] }
    )

    function toggleSelect(idx: number) {
        const next = new Set(selectedIndices)
        if (next.has(idx)) next.delete(idx)
        else next.add(idx)
        selectedIndices = next
    }

    function clearSelection() {
        selectedIndices = new Set()
        selectMode = false
    }

    function handleAddLore() {
        const folderId = activeFolderKey !== '__all__' && activeFolderKey !== '__unassigned__' ? activeFolderKey : undefined
        const next = [...loreList, createNewLoreEntry(folderId)]
        commitLore(next)
        expandedIndex = next.length - 1
        say('새 로어북 항목을 추가했어요')
    }

    function handleAddFolder() {
        const folder = createNewLoreFolder(`폴더 ${loreFolders.length + 1}`)
        commitLore([...loreList, folder])
        activeFolderKey = folder.key
        say('새 폴더를 만들었어요')
    }

    function handleAddRegex() {
        const type = regexTypeFilter !== 'all' ? regexTypeFilter : 'editoutput'
        const next = [...regexList, createNewRegexScript(type)]
        commitRegex(next)
        expandedIndex = next.length - 1
        say('새 정규식을 추가했어요')
    }

    async function handleDeleteLore(idx: number) {
        const name = loreList[idx]?.comment || '이 항목'
        if (!(await alertConfirm(`"${name}" 로어북을 삭제할까요?`))) return
        commitLore(loreList.filter((_, i) => i !== idx))
        if (expandedIndex === idx) expandedIndex = null
        say('삭제했어요')
    }

    async function handleDeleteRegex(idx: number) {
        const name = regexList[idx]?.comment || '이 정규식'
        if (!(await alertConfirm(`"${name}" 정규식을 삭제할까요?`))) return
        commitRegex(regexList.filter((_, i) => i !== idx))
        if (expandedIndex === idx) expandedIndex = null
        say('삭제했어요')
    }

    async function handleBatchDelete() {
        if (selectedIndices.size === 0) return
        if (!(await alertConfirm(`선택한 ${selectedIndices.size}개를 삭제할까요?`))) return
        const drop = selectedIndices
        if (isLoreMode) commitLore(loreList.filter((_, i) => !drop.has(i)))
        else commitRegex(regexList.filter((_, i) => !drop.has(i)))
        clearSelection()
        expandedIndex = null
        say(`${drop.size}개를 삭제했어요`)
    }

    async function handleCleanDuplicateLore() {
        const dupes = findDuplicateLoreIndices(loreList)
        if (dupes.length === 0) {
            say('중복된 로어북이 없어요!')
            return
        }
        if (!(await alertConfirm(`중복 로어북 ${dupes.length}개를 정리할까요?`))) return
        const drop = new Set(dupes)
        commitLore(loreList.filter((_, i) => !drop.has(i)))
        say(`중복 ${dupes.length}개를 정리했어요`)
    }

    function handleCopySelected() {
        const indices = Array.from(selectedIndices)
        if (indices.length === 0) return
        if (isLoreMode) {
            loreClipCount = copyLoreEntries(loreList, indices)
            say(`로어북 ${loreClipCount}개를 복사했어요`)
        } else {
            regexClipCount = copyRegexScripts(regexList, indices)
            say(`정규식 ${regexClipCount}개를 복사했어요`)
        }
    }

    function handlePaste() {
        if (isLoreMode) {
            const folderId = activeFolderKey !== '__all__' && activeFolderKey !== '__unassigned__' ? activeFolderKey : undefined
            const next = [...loreList]
            const n = pasteLoreEntries(next, folderId)
            commitLore(next)
            say(`로어북 ${n}개를 붙여넣었어요`)
        } else {
            const next = [...regexList]
            const n = pasteRegexScripts(next)
            commitRegex(next)
            say(`정규식 ${n}개를 붙여넣었어요`)
        }
    }

    function handleBulkAlwaysActive(val: boolean) {
        const next = [...loreList]
        const n = applyBulkLorePatch(next, Array.from(selectedIndices), { alwaysActive: val })
        commitLore(next)
        say(`${n}개 항목을 ${val ? '항상 활성' : '조건 활성'}으로 바꿨어요`)
    }

    function handleApplyBulkOrder() {
        const next = [...loreList]
        const n = applyBulkLorePatch(next, Array.from(selectedIndices), { insertorder: Number(bulkOrderValue) || 100 })
        commitLore(next)
        activeSheet = null
        say(`${n}개 항목의 삽입 순서를 ${bulkOrderValue}로 바꿨어요`)
    }

    function handleMoveSelectedLoreFolder(folderKey: string | null) {
        const next = [...loreList]
        const n = applyBulkLorePatch(next, Array.from(selectedIndices), { folder: folderKey })
        commitLore(next)
        activeSheet = null
        clearSelection()
        say(`${n}개 항목을 이동했어요`)
    }

    function handleMoveRegex(idx: number, delta: -1 | 1) {
        commitRegex(moveListItemByDelta(regexList, idx, delta))
        if (expandedIndex === idx) expandedIndex = Math.max(0, Math.min(regexList.length - 1, idx + delta))
    }

    function handleMoveLore(idx: number, delta: -1 | 1) {
        commitLore(moveListItemByDelta(loreList, idx, delta))
        if (expandedIndex === idx) expandedIndex = Math.max(0, Math.min(loreList.length - 1, idx + delta))
    }

    function handleDuplicateItem(idx: number) {
        if (isLoreMode) {
            const copy = structuredClone($state.snapshot(loreList[idx]))
            copy.comment = `${copy.comment || '로어북'} (복사)`
            const next = [...loreList]
            next.splice(idx + 1, 0, copy)
            commitLore(next)
            say('항목을 복제했어요')
        } else {
            const copy = structuredClone($state.snapshot(regexList[idx]))
            copy.comment = `${copy.comment || '정규식'} (복사)`
            const next = [...regexList]
            next.splice(idx + 1, 0, copy)
            commitRegex(next)
            say('정규식을 복제했어요')
        }
    }

    function handleImportFromOther(entries: loreBook[]) {
        if (!entries.length) {
            say('가져올 항목이 없어요')
            return
        }
        const copies = entries.filter((e) => !isLoreFolder(e)).map((e) => {
            const c = structuredClone($state.snapshot(e))
            delete c.folder
            return c
        })
        commitLore([...loreList, ...copies])
        activeSheet = null
        say(`로어북 ${copies.length}개를 가져왔어요`)
    }

    async function handleExportJson() {
        const title = (isModuleMode ? targetModule?.name : targetChar?.name) || 'data'
        const safe = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 40)
        if (isLoreMode) {
            const data = JSON.stringify({ type: 'risu', ver: 1, data: $state.snapshot(loreList) }, null, 2)
            await downloadFile(`${safe}_lorebook.json`, data)
        } else {
            const data = JSON.stringify($state.snapshot(regexList), null, 2)
            await downloadFile(`${safe}_regex.json`, data)
        }
        say('JSON으로 내보냈어요')
    }

    async function handleImportJson() {
        const picked = await selectSingleFile(['json'])
        if (!picked) return
        try {
            const text = new TextDecoder().decode(picked.data)
            const parsed = JSON.parse(text)
            if (isLoreMode) {
                const arr: loreBook[] = Array.isArray(parsed)
                    ? parsed
                    : Array.isArray(parsed?.data)
                        ? parsed.data
                        : []
                if (!arr.length) throw new Error('로어북 배열을 찾을 수 없어요')
                commitLore([...loreList, ...arr])
                say(`로어북 ${arr.length}개를 불러왔어요`)
            } else {
                const arr: customscript[] = Array.isArray(parsed) ? parsed : []
                if (!arr.length) throw new Error('정규식 배열을 찾을 수 없어요')
                commitRegex([...regexList, ...arr])
                say(`정규식 ${arr.length}개를 불러왔어요`)
            }
        } catch (err) {
            alertError('JSON 불러오기 실패: ' + String(err))
        }
    }
</script>

<div class="og-root" class:og-fullscreen={fullscreen}>
    {#if fullscreen}
        <div class="flex items-center gap-2 px-3 py-2 border-b border-darkborderc shrink-0">
            <BookOpenIcon size={18} class="text-emerald-400" />
            <span class="grow font-semibold">로어 · 모듈 정리 (정리의 신)</span>
            <button
                type="button"
                class="p-2 rounded-md hover:bg-selected"
                aria-label="닫기"
                onclick={() => { onClose ? onClose() : (minirisuPanels.organizeGod = false) }}
            ><XIcon size={20} /></button>
        </div>

        <div class="flex flex-col gap-2 px-3 pt-2 shrink-0">
            <div class="grid grid-cols-4 gap-1 p-1 rounded-lg bg-darkbg border border-darkborderc text-xs">
                {#each [['charLore', '봇 로어'], ['chatLore', '채팅 로어'], ['moduleLore', '모듈 로어'], ['moduleRegex', '모듈 정규식']] as [m, label]}
                    <button
                        type="button"
                        class="py-1.5 rounded-md"
                        class:bg-selected={activeMode === m}
                        onclick={() => { activeMode = m as PanelMode; expandedIndex = null; clearSelection(); activeFolderKey = '__all__' }}
                    >{label}</button>
                {/each}
            </div>
            {#if isModuleMode}
                <select
                    class="w-full px-2.5 py-1.5 rounded-lg bg-darkbg border border-darkborderc text-sm text-textcolor"
                    bind:value={pickedModuleId}
                >
                    {#each DBState.db.modules ?? [] as m}
                        <option value={m.id}>
                            {enabledModuleSet.has(m.id) ? '● ' : '○ '}{m.name || '이름 없는 모듈'} (로어 {m.lorebook?.length ?? 0} · 정규식 {m.regex?.length ?? 0})
                        </option>
                    {/each}
                </select>
            {:else}
                <select
                    class="w-full px-2.5 py-1.5 rounded-lg bg-darkbg border border-darkborderc text-sm text-textcolor"
                    bind:value={pickedCharIdx}
                >
                    {#each DBState.db.characters ?? [] as c, i}
                        {#if c}
                            <option value={i}>{c.name || '이름 없음'} (로어 {c.globalLore?.length ?? 0})</option>
                        {/if}
                    {/each}
                </select>
            {/if}
        </div>
    {/if}

    <div class="og-body" class:og-body-scroll={fullscreen}>
        <!-- Module Background HTML quick drawer (in moduleRegex mode) -->
        {#if activeMode === 'moduleRegex' && targetModule}
            <div class="mb-2 rounded-lg border border-darkborderc bg-darkbg">
                <button
                    type="button"
                    class="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-textcolor2"
                    onclick={() => { showBgHtml = !showBgHtml }}
                >
                    <span>모듈 배경 HTML / CSS {targetModule.backgroundEmbedding ? `(${targetModule.backgroundEmbedding.length}자)` : '(비어 있음)'}</span>
                    <span>{showBgHtml ? '접기 ▲' : '펼치기 ▼'}</span>
                </button>
                {#if showBgHtml}
                    <div class="px-2.5 pb-2.5">
                        <textarea
                            rows="5"
                            class="og-textarea font-mono text-xs"
                            placeholder="모듈 배경 HTML / <style>…"
                            value={targetModule.backgroundEmbedding ?? ''}
                            oninput={(e) => {
                                targetModule.backgroundEmbedding = (e.currentTarget as HTMLTextAreaElement).value
                                moduleUpdate()
                            }}
                        ></textarea>
                    </div>
                {/if}
            </div>
        {/if}

        <!-- Search Bar + Global Search Toggle + Add -->
        <div class="flex items-center gap-1.5 mb-2">
            <div class="relative grow min-w-0">
                <SearchIcon size={14} class="absolute left-2.5 top-1/2 -translate-y-1/2 text-textcolor2 pointer-events-none" />
                <input
                    type="text"
                    bind:value={searchQuery}
                    placeholder={globalSearch ? '전체 봇·모듈 통합 검색…' : (isLoreMode ? '로어북 이름·키워드·내용 검색…' : '정규식 이름·패턴 검색…')}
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
                class="og-chip"
                class:og-chip-on={globalSearch}
                title="전체 봇·모듈에서 함께 검색"
                onclick={() => { globalSearch = !globalSearch }}
            ><GlobeIcon size={13} />{globalSearch ? '전체' : '현재'}</button>
            <button
                type="button"
                class="og-primary-btn"
                onclick={() => isLoreMode ? handleAddLore() : handleAddRegex()}
            ><PlusIcon size={15} />추가</button>
        </div>

        <!-- Action Chips -->
        <div class="flex items-center gap-1.5 overflow-x-auto pb-1.5 mb-2 text-xs no-scrollbar">
            <button
                type="button"
                class="og-chip"
                class:og-chip-on={selectMode}
                onclick={() => { selectMode ? clearSelection() : (selectMode = true) }}
            ><CheckSquareIcon size={13} />{selectMode ? '선택 종료' : '선택'}</button>

            {#if isLoreMode}
                <button type="button" class="og-chip" onclick={handleAddFolder}><FolderPlusIcon size={13} />폴더 추가</button>
                <button type="button" class="og-chip" onclick={handleCleanDuplicateLore}><SparklesIcon size={13} />중복 정리</button>
                <button type="button" class="og-chip" onclick={() => { activeSheet = 'importOther' }}><BookOpenIcon size={13} />다른 봇/모듈에서 가져오기</button>
                {#if loreClipCount > 0}
                    <button type="button" class="og-chip og-chip-accent" onclick={handlePaste}>
                        <ClipboardPasteIcon size={13} />붙여넣기 ({loreClipCount})
                    </button>
                {/if}
            {:else}
                <button type="button" class="og-chip og-chip-accent" onclick={() => { activeSheet = 'regexTrace' }}>
                    <FlaskConicalIcon size={13} />정규식 추적 테스트
                </button>
                {#if regexClipCount > 0}
                    <button type="button" class="og-chip og-chip-accent" onclick={handlePaste}>
                        <ClipboardPasteIcon size={13} />붙여넣기 ({regexClipCount})
                    </button>
                {/if}
            {/if}

            <button type="button" class="og-chip" onclick={handleExportJson}><DownloadIcon size={13} />내보내기</button>
            <button type="button" class="og-chip" onclick={handleImportJson}><HardDriveUploadIcon size={13} />가져오기</button>
        </div>

        <!-- Filter strips -->
        {#if isLoreMode && !globalSearch}
            <div class="flex items-center gap-1 overflow-x-auto pb-1.5 mb-2 text-xs no-scrollbar">
                <button type="button" class="og-pill" class:og-pill-on={activeFolderKey === '__all__'} onclick={() => { activeFolderKey = '__all__' }}>전체</button>
                <button type="button" class="og-pill" class:og-pill-on={activeFolderKey === '__unassigned__'} onclick={() => { activeFolderKey = '__unassigned__' }}>미분류</button>
                {#each loreFolders as f}
                    <button
                        type="button"
                        class="og-pill"
                        class:og-pill-on={activeFolderKey === f.key}
                        onclick={() => { activeFolderKey = f.key }}
                    ><FolderIcon size={11} class="inline mr-1" />{f.comment || '폴더'}</button>
                {/each}
                <span class="mx-1 text-darkborderc">|</span>
                {#each [['all', '모두'], ['always', '항상 활성'], ['keyword', '키워드']] as [st, lb]}
                    <button
                        type="button"
                        class="og-pill"
                        class:og-pill-on={loreStatusFilter === st}
                        onclick={() => { loreStatusFilter = st as typeof loreStatusFilter }}
                    >{lb}</button>
                {/each}
            </div>
        {:else if !isLoreMode && !globalSearch}
            <div class="flex items-center gap-1 overflow-x-auto pb-1.5 mb-2 text-xs no-scrollbar">
                <button type="button" class="og-pill" class:og-pill-on={regexTypeFilter === 'all'} onclick={() => { regexTypeFilter = 'all' }}>전체 ({regexList.length})</button>
                {#each Object.entries(REGEX_TYPE_LABELS) as [tKey, tLabel]}
                    <button
                        type="button"
                        class="og-pill"
                        class:og-pill-on={regexTypeFilter === tKey}
                        onclick={() => { regexTypeFilter = tKey }}
                    >{tLabel}</button>
                {/each}
            </div>
        {/if}

        <!-- Selection Bar -->
        {#if selectMode}
            <div class="flex flex-wrap items-center gap-1.5 p-2 mb-2 rounded-lg bg-selected/30 border border-borderc text-xs">
                <span class="font-semibold mr-1">{selectedIndices.size}개 선택</span>
                <button
                    type="button"
                    class="og-chip"
                    onclick={() => {
                        selectedIndices = new Set(isLoreMode ? visibleLore.map((v) => v.index) : visibleRegex.map((v) => v.index))
                    }}
                >전체 선택</button>
                {#if selectedIndices.size > 0}
                    <button type="button" class="og-chip" onclick={handleCopySelected}><ClipboardCopyIcon size={12} />복사</button>
                    {#if isLoreMode}
                        <button type="button" class="og-chip" onclick={() => handleBulkAlwaysActive(true)}>항상 ON</button>
                        <button type="button" class="og-chip" onclick={() => handleBulkAlwaysActive(false)}>항상 OFF</button>
                        <button type="button" class="og-chip" onclick={() => { activeSheet = 'bulkOrder' }}>순서 일괄</button>
                        {#if loreFolders.length > 0}
                            <button type="button" class="og-chip" onclick={() => { activeSheet = 'moveFolder' }}>폴더 이동</button>
                        {/if}
                    {/if}
                    <button type="button" class="og-chip text-red-400" onclick={handleBatchDelete}><Trash2Icon size={12} />삭제</button>
                {/if}
                <button type="button" class="og-chip ml-auto" onclick={clearSelection}>취소</button>
            </div>
        {/if}

        <!-- Global Search Results -->
        {#if globalSearch && searchQuery.trim()}
            {#if isLoreMode}
                <div class="text-xs text-textcolor2 mb-2">전체 로어북 검색 결과: <b>{globalLoreHits.length}</b>건</div>
                {#if globalLoreHits.length === 0}
                    <div class="text-center text-textcolor2 text-sm py-8">일치하는 로어북이 없어요</div>
                {:else}
                    <div class="flex flex-col gap-1.5">
                        {#each globalLoreHits.slice(0, 60) as hit}
                            <button
                                type="button"
                                class="w-full text-left p-2.5 rounded-lg bg-darkbg border border-darkborderc"
                                class:opacity-60={hit.scope === 'moduleLore' && !hit.moduleEnabled}
                                onclick={() => {
                                    if (fullscreen) {
                                        activeMode = hit.scope
                                        if (hit.scope === 'moduleLore') pickedModuleId = hit.targetId
                                        else pickedCharIdx = Number(hit.targetId)
                                        globalSearch = false
                                        expandedIndex = hit.index
                                    } else {
                                        say(`${hit.targetName}의 #${hit.index + 1} 항목`)
                                    }
                                }}
                            >
                                <div class="flex items-center gap-1.5 text-[11px] text-textcolor2 mb-0.5">
                                    <span class="px-1.5 py-0.5 rounded bg-bgcolor">{hit.targetName}</span>
                                    {#if hit.scope === 'moduleLore' && !hit.moduleEnabled}<span class="text-amber-400">⏸ 모듈 꺼짐</span>{/if}
                                    {#if hit.entry.alwaysActive}<span class="text-emerald-400">항상 활성</span>{/if}
                                </div>
                                <div class="text-sm font-medium truncate">{hit.entry.comment || '(제목 없음)'}</div>
                                {#if hit.entry.key}<div class="text-xs text-textcolor2 truncate">키: {hit.entry.key}</div>{/if}
                            </button>
                        {/each}
                    </div>
                {/if}
            {:else}
                <div class="text-xs text-textcolor2 mb-2">전체 정규식 검색 결과: <b>{globalRegexHits.length}</b>건</div>
                {#if globalRegexHits.length === 0}
                    <div class="text-center text-textcolor2 text-sm py-8">일치하는 정규식이 없어요</div>
                {:else}
                    <div class="flex flex-col gap-1.5">
                        {#each globalRegexHits.slice(0, 60) as hit}
                            <button
                                type="button"
                                class="w-full text-left p-2.5 rounded-lg bg-darkbg border border-darkborderc"
                                class:opacity-60={hit.scope === 'moduleRegex' && !hit.moduleEnabled}
                                onclick={() => {
                                    if (fullscreen) {
                                        activeMode = hit.scope
                                        if (hit.scope === 'moduleRegex') pickedModuleId = hit.targetId
                                        else pickedCharIdx = Number(hit.targetId)
                                        globalSearch = false
                                        expandedIndex = hit.index
                                    } else {
                                        say(`${hit.targetName}의 #${hit.index + 1} 정규식`)
                                    }
                                }}
                            >
                                <div class="flex items-center gap-1.5 text-[11px] text-textcolor2 mb-0.5">
                                    <span class="px-1.5 py-0.5 rounded bg-bgcolor">{hit.targetName}</span>
                                    <span>{REGEX_TYPE_LABELS[hit.script.type] ?? hit.script.type}</span>
                                    {#if hit.scope === 'moduleRegex' && !hit.moduleEnabled}<span class="text-amber-400">⏸ 모듈 꺼짐</span>{/if}
                                </div>
                                <div class="text-sm font-medium truncate">{hit.script.comment || '(제목 없음)'}</div>
                                <div class="text-xs font-mono text-textcolor2 truncate">{hit.script.in}</div>
                            </button>
                        {/each}
                    </div>
                {/if}
            {/if}

        <!-- Normal Lorebook List -->
        {:else if isLoreMode}
            {#if visibleLore.length === 0}
                <div class="text-center text-textcolor2 text-sm py-10 border border-dashed border-darkborderc rounded-xl">
                    {searchQuery ? '검색 결과가 없어요' : '로어북 항목이 없어요. 위 "+ 추가"를 눌러 시작해 보세요!'}
                </div>
            {:else}
                <div class="flex flex-col gap-1.5">
                    {#each visibleLore as item (item.index)}
                        {@const isOpen = expandedIndex === item.index}
                        {@const isSel = selectedIndices.has(item.index)}
                        <div class="rounded-lg bg-darkbg border border-darkborderc overflow-hidden" class:border-sky-400={isSel}>
                            <div class="flex items-center gap-2 px-2.5 py-2">
                                {#if selectMode}
                                    <input type="checkbox" checked={isSel} onchange={() => toggleSelect(item.index)} />
                                {/if}
                                <button
                                    type="button"
                                    class="grow min-w-0 text-left"
                                    onclick={() => { expandedIndex = isOpen ? null : item.index }}
                                >
                                    <div class="flex items-center gap-1.5">
                                        <span class="text-sm font-medium truncate">{item.entry.comment || '(제목 없음)'}</span>
                                        {#if item.entry.alwaysActive}
                                            <span class="px-1.5 py-0.2 rounded text-[10px] bg-emerald-500/20 text-emerald-300 shrink-0">항상</span>
                                        {/if}
                                        <span class="ml-auto text-[11px] font-mono text-textcolor2 shrink-0">#{item.entry.insertorder ?? 100}</span>
                                    </div>
                                    {#if item.entry.key && !item.entry.alwaysActive}
                                        <div class="text-[11px] text-textcolor2 truncate">{item.entry.key}</div>
                                    {/if}
                                </button>
                                <button type="button" class="p-1 text-textcolor2 hover:text-textcolor" onclick={() => handleMoveLore(item.index, -1)}><ArrowUpIcon size={14} /></button>
                                <button type="button" class="p-1 text-textcolor2 hover:text-textcolor" onclick={() => handleMoveLore(item.index, 1)}><ArrowDownIcon size={14} /></button>
                            </div>

                            {#if isOpen}
                                <div class="px-2.5 pb-3 pt-1 border-t border-darkborderc flex flex-col gap-2 text-xs">
                                    <input
                                        type="text"
                                        class="og-input"
                                        placeholder="항목 이름"
                                        bind:value={item.entry.comment}
                                        onchange={touchCurrent}
                                    />
                                    <div class="flex items-center gap-3">
                                        <label class="flex items-center gap-1.5">
                                            <input type="checkbox" bind:checked={item.entry.alwaysActive} onchange={touchCurrent} />
                                            항상 활성
                                        </label>
                                        <label class="flex items-center gap-1.5">
                                            <span>순서</span>
                                            <input
                                                type="number"
                                                class="w-20 px-2 py-1 rounded bg-bgcolor border border-darkborderc text-textcolor"
                                                bind:value={item.entry.insertorder}
                                                onchange={touchCurrent}
                                            />
                                        </label>
                                    </div>
                                    {#if !item.entry.alwaysActive}
                                        <input
                                            type="text"
                                            class="og-input"
                                            placeholder="활성화 키워드 (쉼표로 구분)"
                                            bind:value={item.entry.key}
                                            onchange={touchCurrent}
                                        />
                                    {/if}
                                    <textarea
                                        rows="5"
                                        class="og-textarea"
                                        placeholder="로어북 내용…"
                                        bind:value={item.entry.content}
                                        onchange={touchCurrent}
                                    ></textarea>
                                    <div class="flex items-center justify-end gap-1.5">
                                        <button type="button" class="og-chip" onclick={() => handleDuplicateItem(item.index)}><CopyIcon size={12} />복제</button>
                                        <button type="button" class="og-chip text-red-400" onclick={() => handleDeleteLore(item.index)}><Trash2Icon size={12} />삭제</button>
                                    </div>
                                </div>
                            {/if}
                        </div>
                    {/each}
                </div>
            {/if}

        <!-- Normal Regex List -->
        {:else}
            {#if visibleRegex.length === 0}
                <div class="text-center text-textcolor2 text-sm py-10 border border-dashed border-darkborderc rounded-xl">
                    {searchQuery ? '검색 결과가 없어요' : '정규식이 없어요. 위 "+ 추가"로 새 정규식을 만들어 보세요!'}
                </div>
            {:else}
                <div class="flex flex-col gap-1.5">
                    {#each visibleRegex as item (item.index)}
                        {@const isOpen = expandedIndex === item.index}
                        {@const isSel = selectedIndices.has(item.index)}
                        <div class="rounded-lg bg-darkbg border border-darkborderc overflow-hidden" class:border-sky-400={isSel} class:opacity-60={item.script.type === 'disabled'}>
                            <div class="flex items-center gap-2 px-2.5 py-2">
                                {#if selectMode}
                                    <input type="checkbox" checked={isSel} onchange={() => toggleSelect(item.index)} />
                                {/if}
                                <button
                                    type="button"
                                    class="grow min-w-0 text-left"
                                    onclick={() => { expandedIndex = isOpen ? null : item.index }}
                                >
                                    <div class="flex items-center gap-1.5">
                                        <span class="text-xs font-mono text-textcolor2">{item.index + 1}.</span>
                                        <span class="text-sm font-medium truncate">{item.script.comment || '(이름 없는 정규식)'}</span>
                                        <span class="ml-auto px-1.5 py-0.5 rounded text-[10px] bg-bgcolor text-textcolor2 shrink-0">
                                            {REGEX_TYPE_LABELS[item.script.type] ?? item.script.type}
                                        </span>
                                    </div>
                                    {#if item.script.in}
                                        <div class="text-[11px] font-mono text-textcolor2 truncate">{item.script.in}</div>
                                    {/if}
                                </button>
                                <button type="button" class="p-1 text-textcolor2 hover:text-textcolor" onclick={() => handleMoveRegex(item.index, -1)}><ArrowUpIcon size={14} /></button>
                                <button type="button" class="p-1 text-textcolor2 hover:text-textcolor" onclick={() => handleMoveRegex(item.index, 1)}><ArrowDownIcon size={14} /></button>
                            </div>

                            {#if isOpen}
                                <div class="px-2.5 pb-3 pt-1 border-t border-darkborderc flex flex-col gap-2 text-xs">
                                    <input type="text" class="og-input" placeholder="정규식 설명" bind:value={item.script.comment} onchange={touchCurrent} />
                                    <div class="flex gap-2">
                                        <select class="og-input grow" bind:value={item.script.type} onchange={touchCurrent}>
                                            {#each Object.entries(REGEX_TYPE_LABELS) as [k, lb]}
                                                <option value={k}>{lb}</option>
                                            {/each}
                                        </select>
                                        <input
                                            type="text"
                                            class="og-input w-20 font-mono"
                                            placeholder="플래그"
                                            value={item.script.flag ?? 'g'}
                                            oninput={(e) => {
                                                item.script.flag = (e.currentTarget as HTMLInputElement).value
                                                item.script.ableFlag = Boolean(item.script.flag)
                                                touchCurrent()
                                            }}
                                        />
                                    </div>
                                    <label class="text-[11px] text-textcolor2">IN (찾을 정규식 패턴)</label>
                                    <textarea rows="2" class="og-textarea font-mono" bind:value={item.script.in} onchange={touchCurrent}></textarea>
                                    <label class="text-[11px] text-textcolor2">OUT (바꿀 내용)</label>
                                    <textarea rows="3" class="og-textarea font-mono" bind:value={item.script.out} onchange={touchCurrent}></textarea>
                                    <div class="flex items-center justify-end gap-1.5">
                                        <button type="button" class="og-chip" onclick={() => handleDuplicateItem(item.index)}><CopyIcon size={12} />복제</button>
                                        <button type="button" class="og-chip text-red-400" onclick={() => handleDeleteRegex(item.index)}><Trash2Icon size={12} />삭제</button>
                                    </div>
                                </div>
                            {/if}
                        </div>
                    {/each}
                </div>
            {/if}
        {/if}
    </div>

    <!-- Bottom Sheets -->
    {#if activeSheet}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { activeSheet = null }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                {#if activeSheet === 'importOther'}
                    <div class="flex items-center justify-between mb-3">
                        <b class="text-base">다른 봇 · 모듈에서 로어북 가져오기</b>
                        <button type="button" onclick={() => { activeSheet = null }}><XIcon size={18} /></button>
                    </div>
                    <div class="max-h-72 overflow-y-auto flex flex-col gap-1.5 text-sm">
                        <div class="text-xs text-textcolor2 mt-1">모듈</div>
                        {#each DBState.db.modules ?? [] as m}
                            {#if (m.lorebook?.length ?? 0) > 0}
                                <button type="button" class="og-sheet-row" onclick={() => handleImportFromOther(m.lorebook ?? [])}>
                                    🧩 {m.name || '이름 없는 모듈'} <span class="text-textcolor2 text-xs">({m.lorebook?.length}개)</span>
                                </button>
                            {/if}
                        {/each}
                        <div class="text-xs text-textcolor2 mt-2">캐릭터</div>
                        {#each DBState.db.characters ?? [] as c}
                            {#if c && (c.globalLore?.length ?? 0) > 0}
                                <button type="button" class="og-sheet-row" onclick={() => handleImportFromOther(c.globalLore ?? [])}>
                                    👤 {c.name || '이름 없음'} <span class="text-textcolor2 text-xs">({c.globalLore?.length}개)</span>
                                </button>
                            {/if}
                        {/each}
                    </div>

                {:else if activeSheet === 'bulkOrder'}
                    <div class="flex items-center justify-between mb-3">
                        <b class="text-base">선택한 {selectedIndices.size}개 삽입 순서 일괄 변경</b>
                        <button type="button" onclick={() => { activeSheet = null }}><XIcon size={18} /></button>
                    </div>
                    <input type="number" bind:value={bulkOrderValue} class="og-input mb-3" />
                    <button type="button" class="w-full py-2.5 rounded-lg bg-selected font-semibold text-sm" onclick={handleApplyBulkOrder}>적용</button>

                {:else if activeSheet === 'moveFolder'}
                    <div class="flex items-center justify-between mb-3">
                        <b class="text-base">선택한 {selectedIndices.size}개 폴더로 옮기기</b>
                        <button type="button" onclick={() => { activeSheet = null }}><XIcon size={18} /></button>
                    </div>
                    <div class="flex flex-col gap-1.5 max-h-60 overflow-y-auto">
                        <button type="button" class="og-sheet-row" onclick={() => handleMoveSelectedLoreFolder(null)}>미분류 (폴더 해제)</button>
                        {#each loreFolders as f}
                            <button type="button" class="og-sheet-row" onclick={() => handleMoveSelectedLoreFolder(f.key)}>📁 {f.comment || '폴더'}</button>
                        {/each}
                    </div>

                {:else if activeSheet === 'regexTrace'}
                    <div class="flex items-center justify-between mb-2">
                        <b class="text-base">🔎 정규식 실시간 추적 테스트</b>
                        <button type="button" onclick={() => { activeSheet = null }}><XIcon size={18} /></button>
                    </div>
                    <select class="og-input mb-2 text-xs" bind:value={traceStage}>
                        <option value="all">모든 단계 정규식 시험</option>
                        {#each Object.entries(REGEX_TYPE_LABELS) as [k, lb]}
                            {#if k !== 'disabled'}
                                <option value={k}>{lb}만 시험</option>
                            {/if}
                        {/each}
                    </select>
                    <textarea
                        rows="3"
                        class="og-textarea mb-2 text-xs"
                        placeholder="시험할 문장을 넣어 보세요 (어느 정규식이 어떻게 바꾸는지 순서대로 보여줘요)…"
                        bind:value={traceSample}
                    ></textarea>
                    <div class="max-h-56 overflow-y-auto flex flex-col gap-1.5 text-xs">
                        {#if traceSample}
                            <div class="p-2 rounded-lg bg-bgcolor border border-borderc">
                                <div class="text-textcolor2 mb-0.5">최종 결과:</div>
                                <pre class="whitespace-pre-wrap break-all font-mono">{traceResult.finalText}</pre>
                            </div>
                            {#each traceResult.steps as st}
                                <div class="p-2 rounded-lg bg-bgcolor border border-darkborderc" class:border-emerald-500={st.matched} class:border-red-500={Boolean(st.error)}>
                                    <div class="flex items-center gap-1.5">
                                        <b>#{st.index + 1} {st.comment}</b>
                                        <span class="text-textcolor2">({REGEX_TYPE_LABELS[st.type] ?? st.type})</span>
                                        <span class="ml-auto" class:text-emerald-400={st.matched} class:text-red-400={Boolean(st.error)}>
                                            {st.error ? '오류' : st.matched ? '적용됨 ✓' : '변화 없음'}
                                        </span>
                                    </div>
                                    {#if st.error}
                                        <div class="text-red-400 mt-1">{st.error}</div>
                                    {:else if st.matched}
                                        <pre class="mt-1 whitespace-pre-wrap break-all font-mono text-emerald-200">{st.after}</pre>
                                    {/if}
                                </div>
                            {/each}
                        {:else}
                            <div class="text-center text-textcolor2 py-4">위 칸에 문장을 입력하면 정규식이 순서대로 적용되는 과정을 바로 보여줘요.</div>
                        {/if}
                    </div>
                {/if}
            </div>
        </div>
    {/if}

    {#if toast}
        <div class="fixed left-1/2 bottom-20 -translate-x-1/2 z-[10010] px-4 py-2 rounded-full bg-darkbg border border-borderc text-sm shadow-lg pointer-events-none">{toast}</div>
    {/if}
</div>

<style>
    .og-root {
        display: flex;
        flex-direction: column;
        width: 100%;
        color: var(--risu-theme-textcolor);
    }
    .og-fullscreen {
        position: fixed;
        inset: 0;
        z-index: 9990;
        background: var(--risu-theme-bgcolor);
    }
    .og-body {
        padding: 6px 0;
    }
    .og-body-scroll {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        padding: 10px 12px 24px;
    }
    .og-pill {
        padding: 4px 10px;
        border-radius: 999px;
        border: 1px solid var(--risu-theme-darkborderc);
        background: var(--risu-theme-darkbg);
        color: var(--risu-theme-textcolor2);
        white-space: nowrap;
        flex-shrink: 0;
    }
    .og-pill-on {
        background: var(--risu-theme-selected);
        color: var(--risu-theme-textcolor);
        border-color: var(--risu-theme-borderc);
    }
    .og-chip {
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
    .og-chip-on {
        background: var(--risu-theme-selected);
        border-color: var(--risu-theme-borderc);
    }
    .og-chip-accent {
        border-color: #34d399;
        color: #6ee7b7;
    }
    .og-primary-btn {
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
    .og-input, .og-textarea {
        width: 100%;
        padding: 7px 9px;
        border-radius: 8px;
        background: var(--risu-theme-bgcolor);
        border: 1px solid var(--risu-theme-darkborderc);
        color: var(--risu-theme-textcolor);
    }
    .og-sheet-backdrop {
        position: fixed;
        inset: 0;
        z-index: 10000;
        background: rgba(0, 0, 0, 0.55);
        display: flex;
        align-items: flex-end;
        justify-content: center;
    }
    .og-sheet {
        width: 100%;
        max-width: 480px;
        background: var(--risu-theme-darkbg);
        border-top-left-radius: 16px;
        border-top-right-radius: 16px;
        border-top: 1px solid var(--risu-theme-borderc);
        padding: 16px;
        padding-bottom: max(18px, env(safe-area-inset-bottom));
    }
    .og-sheet-row {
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
