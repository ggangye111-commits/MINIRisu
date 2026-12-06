<script lang="ts">
    // MINIRisu Built-in OrganizeGod (r011 lossless port + upgraded module tools)
    // Fixes O1~O7 completely:
    // - O1: Hydrates lazy chat via single-chat `hydrateChat` before showing/editing chat lore (never hydrateAllLazyChats)
    // - O2: Full Risu loreBook editing fields (secondkey, selective, useRegex, activationPercent, risu_case_sensitive,
    //       mode, lorePlus badge, folder rename/delete/toggle-all) + immediate dirty tracking on input
    // - O3: Risu `{ type: 'regex', data }` import/export + validation + dangling folder cleanup
    // - O4: Fullscreen tabs include `봇 정규식` (`charRegex`), `모듈 정규식`, `채팅 관리`, `Hypa 요약`, and Module Conflict Inspector
    // - O5: Real `processScriptFull` step-hook trace tester (dryRun) + pick real message from active chat
    // - O6: Visible-list-aware ↑/↓ movement + jump-to-position
    // - O7: Folder-preserving copy/paste/import with fresh folder keys
    import { untrack } from "svelte";
    import {
        AlertTriangleIcon,
        ArrowDownIcon,
        ArrowUpIcon,
        BookOpenIcon,
        CheckSquareIcon,
        ChevronDownIcon,
        ChevronRightIcon,
        ClipboardCopyIcon,
        ClipboardPasteIcon,
        CodeIcon,
        DownloadIcon,
        FolderIcon,
        FolderPlusIcon,
        GlobeIcon,
        MessageSquareIcon,
        PencilIcon,
        PlayIcon,
        PlusIcon,
        SearchIcon,
        SparklesIcon,
        Trash2Icon,
        Undo2Icon,
        UploadIcon,
        XIcon,
    } from "@lucide/svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import type { character, customscript, loreBook } from "src/ts/storage/database.svelte";
    import { moduleUpdate, type RisuModule } from "src/ts/process/modules";
    import { markCharacterDirtyByIndex } from "src/ts/storage/saveTracker";
    import { hydrateChat } from "src/ts/storage/lazyChats.svelte";
    import { processScriptFull, type ScriptMode } from "src/ts/process/scripts";
    import { downloadFile } from "src/ts/globalApi.svelte";
    import { alertConfirm, alertError } from "src/ts/alert";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { UndoStack } from "src/ts/util/undoHistory";
    import {
        appendLoreEntriesPreservingFolders,
        applyBulkLorePatch,
        copyLoreEntries,
        copyRegexScripts,
        createNewLoreEntry,
        createNewLoreFolder,
        createNewRegexScript,
        detectModuleConflicts,
        findDuplicateLoreIndices,
        getLoreClipboardCount,
        getRegexClipboardCount,
        isLoreFolder,
        moveItemInVisibleOrder,
        moveItemToPosition,
        parseRegexImport,
        pasteLoreEntries,
        pasteRegexScripts,
        REGEX_TYPE_LABELS,
        searchGlobalLore,
        searchGlobalRegex,
        serializeRegexExport,
        validateAndSanitizeLoreImport,
        type RegexTraceStep,
    } from "src/ts/organizeGod/organizeGodCore";

    type PanelMode = 'charLore' | 'chatLore' | 'moduleLore' | 'charRegex' | 'moduleRegex' | 'chatManager' | 'hypa'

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

    let isRegexMode = $derived(activeMode === 'charRegex' || activeMode === 'moduleRegex')
    let isLoreMode = $derived(activeMode === 'charLore' || activeMode === 'chatLore' || activeMode === 'moduleLore')

    let targetChar = $derived.by((): character | null => {
        const c = DBState.db.characters?.[pickedCharIdx]
        return c && c.type === 'character' ? (c as character) : null
    })

    let targetModule = $derived.by((): RisuModule | null => {
        return (DBState.db.modules ?? []).find((m) => m.id === pickedModuleId) ?? null
    })

    // O1: Single-chat hydrateChat before viewing/editing chatLore / chatManager / hypa
    let hydratingChat = $state(false)
    let hydratedChatKey = $state('')

    $effect(() => {
        if (activeMode !== 'chatLore' && activeMode !== 'hypa') {
            hydratingChat = false
            return
        }
        const ci = pickedCharIdx
        const c = DBState.db.characters?.[ci]
        if (!c || c.type !== 'character') return
        const chatIdx = c.chatPage ?? 0
        const key = `${c.chaId}:${chatIdx}`
        if (untrack(() => hydratedChatKey) === key) return
        hydratingChat = true
        void hydrateChat(c.chats?.[chatIdx])
            .catch(() => {})
            .finally(() => {
                hydratedChatKey = key
                hydratingChat = false
            })
    })

    let loreList = $derived.by((): loreBook[] => {
        if (activeMode === 'charLore') return targetChar?.globalLore ?? []
        if (activeMode === 'chatLore') {
            if (hydratingChat) return []
            const chat = targetChar?.chats?.[targetChar.chatPage ?? 0]
            return chat?.localLore ?? []
        }
        if (activeMode === 'moduleLore') return targetModule?.lorebook ?? []
        return []
    })

    let regexList = $derived.by((): customscript[] => {
        if (activeMode === 'charRegex') return targetChar?.customscript ?? []
        if (activeMode === 'moduleRegex') return targetModule?.regex ?? []
        return []
    })

    let enabledModuleIds = $derived.by((): Set<string> => {
        const ids = new Set<string>(DBState.db.enabledModules ?? [])
        const activeChar = DBState.db.characters?.[$selectedCharID]
        const chat = activeChar?.chats?.[activeChar.chatPage ?? 0]
        for (const m of chat?.modules ?? []) ids.add(m)
        return ids
    })

    // Undo stack (5 steps)
    const loreUndo = new UndoStack<loreBook[]>(5)
    const regexUndo = new UndoStack<customscript[]>(5)
    let undoCount = $state(0)

    function refreshUndoCount() {
        undoCount = isRegexMode ? regexUndo.size : loreUndo.size
    }

    function pushUndo(label: string) {
        if (isRegexMode) regexUndo.push(label, regexList)
        else if (isLoreMode) loreUndo.push(label, loreList)
        refreshUndoCount()
    }

    function performUndo() {
        if (isRegexMode) {
            const prev = regexUndo.pop()
            if (!prev) return
            commitRegex(prev.snapshot)
            refreshUndoCount()
            showToast(`되돌렸어요: ${prev.label}`)
        } else if (isLoreMode) {
            const prev = loreUndo.pop()
            if (!prev) return
            commitLore(prev.snapshot)
            refreshUndoCount()
            showToast(`되돌렸어요: ${prev.label}`)
        }
    }

    // UI State
    let searchQuery = $state('')
    let debouncedGlobalQuery = $state('')
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    $effect(() => {
        const q = searchQuery
        if (debounceTimer) clearTimeout(debounceTimer)
        debounceTimer = setTimeout(() => { debouncedGlobalQuery = q }, 280)
        return () => { if (debounceTimer) clearTimeout(debounceTimer) }
    })

    let globalSearchMode = $state(false)
    let activeFolderKey = $state('__all__')
    let regexTypeFilter = $state('all')
    let selectMode = $state(false)
    let selectedIndices = $state<Set<number>>(new Set())
    let expandedIndex = $state<number | null>(null)
    let loreClipCount = $state(getLoreClipboardCount())
    let regexClipCount = $state(getRegexClipboardCount())
    let toastText = $state('')
    let toastTimer: ReturnType<typeof setTimeout> | null = null

    $effect(() => {
        activeMode
        pickedCharIdx
        pickedModuleId
        selectedIndices = new Set()
        selectMode = false
        expandedIndex = null
        activeFolderKey = '__all__'
        refreshUndoCount()
    })

    function showToast(msg: string) {
        toastText = msg
        if (toastTimer) clearTimeout(toastTimer)
        toastTimer = setTimeout(() => { toastText = '' }, 2600)
    }

    function markCurrentDirty() {
        if (activeMode === 'charLore' || activeMode === 'chatLore' || activeMode === 'charRegex' || activeMode === 'chatManager' || activeMode === 'hypa') {
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else {
            moduleUpdate()
        }
    }

    function commitLore(next: loreBook[]) {
        if (hydratingChat) return
        if (activeMode === 'charLore' && targetChar) {
            targetChar.globalLore = next
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'chatLore' && targetChar) {
            const chat = targetChar.chats?.[targetChar.chatPage ?? 0]
            if (chat) {
                chat.localLore = next
                markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
            }
        } else if (activeMode === 'moduleLore' && targetModule) {
            targetModule.lorebook = next
            moduleUpdate()
        }
    }

    function commitRegex(next: customscript[]) {
        if (activeMode === 'charRegex' && targetChar) {
            targetChar.customscript = next
            markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        } else if (activeMode === 'moduleRegex' && targetModule) {
            targetModule.regex = next
            moduleUpdate()
        }
    }

    // Folders in current lore list
    let loreFolders = $derived.by(() => {
        const res: Array<{ index: number; key: string; name: string; alwaysActive: boolean }> = []
        loreList.forEach((item, index) => {
            if (isLoreFolder(item)) {
                res.push({
                    index,
                    key: item.key,
                    name: item.comment || '이름 없는 폴더',
                    alwaysActive: Boolean(item.alwaysActive),
                })
            }
        })
        return res
    })

    let filteredLore = $derived.by(() => {
        const q = searchQuery.trim().toLowerCase()
        const out: Array<{ index: number; item: loreBook }> = []
        loreList.forEach((item, index) => {
            if (!item || isLoreFolder(item)) return
            if (activeFolderKey === '__unfiled__' && item.folder) return
            if (activeFolderKey !== '__all__' && activeFolderKey !== '__unfiled__' && item.folder !== activeFolderKey) return
            if (q) {
                const hay = `${item.comment ?? ''} ${item.key ?? ''} ${item.secondkey ?? ''} ${item.content ?? ''}`.toLowerCase()
                if (!hay.includes(q)) return
            }
            out.push({ index, item })
        })
        return out
    })

    let filteredRegex = $derived.by(() => {
        const q = searchQuery.trim().toLowerCase()
        const out: Array<{ index: number; item: customscript }> = []
        regexList.forEach((item, index) => {
            if (!item) return
            if (regexTypeFilter !== 'all' && item.type !== regexTypeFilter) return
            if (q) {
                const hay = `${item.comment ?? ''} ${item.in ?? ''} ${item.out ?? ''}`.toLowerCase()
                if (!hay.includes(q)) return
            }
            out.push({ index, item })
        })
        return out
    })

    let globalLoreHits = $derived.by(() => {
        if (!globalSearchMode || isRegexMode || !debouncedGlobalQuery.trim()) return []
        return searchGlobalLore(debouncedGlobalQuery, DBState.db.characters as any, DBState.db.modules ?? [], enabledModuleIds, pickedCharIdx, 100)
    })

    let globalRegexHits = $derived.by(() => {
        if (!globalSearchMode || !isRegexMode || !debouncedGlobalQuery.trim()) return []
        return searchGlobalRegex(debouncedGlobalQuery, DBState.db.characters as any, DBState.db.modules ?? [], enabledModuleIds, pickedCharIdx, 100)
    })

    // Selection helpers
    function toggleSelect(idx: number) {
        const next = new Set(selectedIndices)
        if (next.has(idx)) next.delete(idx)
        else next.add(idx)
        selectedIndices = next
    }

    function selectAllVisible() {
        const visible = isRegexMode ? filteredRegex.map((x) => x.index) : filteredLore.map((x) => x.index)
        const next = new Set(selectedIndices)
        const all = visible.length > 0 && visible.every((i) => next.has(i))
        if (all) visible.forEach((i) => next.delete(i))
        else visible.forEach((i) => next.add(i))
        selectedIndices = next
        if (next.size > 0) selectMode = true
    }

    // ------------------------------------------------------------------ Lore Actions (O2, O6, O7)

    function handleAddLore() {
        if (hydratingChat) return
        pushUndo('로어 추가')
        const folderId = activeFolderKey !== '__all__' && activeFolderKey !== '__unfiled__' ? activeFolderKey : undefined
        const next = [...loreList, createNewLoreEntry(folderId)]
        commitLore(next)
        expandedIndex = next.length - 1
    }

    function handleAddFolder() {
        if (hydratingChat) return
        const name = prompt('새 로어북 폴더 이름을 입력하세요', '새 폴더')?.trim()
        if (!name) return
        pushUndo(`폴더 추가: ${name}`)
        const folder = createNewLoreFolder(name)
        commitLore([...loreList, folder])
        activeFolderKey = folder.key
        showToast(`폴더 "${name}"를 만들었어요`)
    }

    // O2: Folder rename, delete, toggle-all
    let showFolderManageSheet = $state(false)

    function handleRenameLoreFolder(folderIdx: number) {
        const f = loreList[folderIdx]
        if (!f || !isLoreFolder(f)) return
        const nextName = prompt('폴더 이름 바꾸기', f.comment || '')?.trim()
        if (!nextName) return
        pushUndo(`폴더 이름 변경: ${nextName}`)
        const next = [...loreList]
        next[folderIdx] = { ...f, comment: nextName }
        commitLore(next)
    }

    function handleToggleLoreFolderAlwaysActive(folderIdx: number) {
        const f = loreList[folderIdx]
        if (!f || !isLoreFolder(f)) return
        pushUndo('폴더 일괄 활성 전환')
        const targetState = !f.alwaysActive
        const next = loreList.map((item, idx) => {
            if (idx === folderIdx) return { ...item, alwaysActive: targetState }
            if (!isLoreFolder(item) && item.folder === f.key) return { ...item, alwaysActive: targetState }
            return item
        })
        commitLore(next)
        showToast(targetState ? '폴더 안 항목을 모두 항상 활성으로 켰어요' : '폴더 안 항목을 모두 키워드 활성으로 바꿨어요')
    }

    async function handleDeleteLoreFolder(folderIdx: number) {
        const f = loreList[folderIdx]
        if (!f || !isLoreFolder(f)) return
        const ok = await alertConfirm(`"${f.comment || '폴더'}"를 삭제할까요? (안의 로어는 지워지지 않고 미분류로 남아요)`)
        if (!ok) return
        pushUndo(`폴더 삭제: ${f.comment}`)
        const next = loreList
            .filter((_, idx) => idx !== folderIdx)
            .map((item) => {
                if (item.folder === f.key) {
                    const copy = { ...item }
                    delete copy.folder
                    return copy
                }
                return item
            })
        if (activeFolderKey === f.key) activeFolderKey = '__all__'
        commitLore(next)
    }

    async function handleDeleteSelectedLore() {
        const ids = selectedIndices
        if (ids.size === 0) return
        const ok = await alertConfirm(`선택한 로어 ${ids.size}개를 삭제할까요? (되돌리기 가능)`)
        if (!ok) return
        pushUndo(`로어 ${ids.size}개 삭제`)
        commitLore(loreList.filter((_, idx) => !ids.has(idx)))
        selectedIndices = new Set()
        expandedIndex = null
        showToast(`${ids.size}개를 삭제했어요`)
    }

    function handleBulkToggleAlwaysActive(value: boolean) {
        const ids = Array.from(selectedIndices)
        if (ids.length === 0) return
        pushUndo(value ? '일괄 항상 활성' : '일괄 키워드 활성')
        const next = [...loreList]
        const n = applyBulkLorePatch(next, ids, { alwaysActive: value })
        commitLore(next)
        showToast(`${n}개를 ${value ? '항상 활성' : '키워드 활성'}으로 바꿨어요`)
    }

    async function handleDedupeLore() {
        const dupes = findDuplicateLoreIndices(loreList)
        if (dupes.length === 0) {
            showToast('중복 로어가 없어요!')
            return
        }
        const ok = await alertConfirm(`완전히 중복된 로어 ${dupes.length}개를 정리할까요? (되돌리기 가능)`)
        if (!ok) return
        pushUndo(`중복 로어 ${dupes.length}개 정리`)
        const drop = new Set(dupes)
        commitLore(loreList.filter((_, idx) => !drop.has(idx)))
        showToast(`중복 로어 ${dupes.length}개를 정리했어요`)
    }

    // O6: Visible-list-aware ↑/↓ movement + jump-to-position
    function handleMoveLore(idx: number, dir: -1 | 1) {
        const visibleIndices = filteredLore.map((x) => x.index)
        const next = [...loreList]
        if (!moveItemInVisibleOrder(next, visibleIndices, idx, dir)) return
        const swappedVisPos = visibleIndices.indexOf(idx) + dir
        const nextIdx = visibleIndices[swappedVisPos]
        commitLore(next)
        if (expandedIndex === idx) expandedIndex = nextIdx
    }

    function handleJumpLorePosition(idx: number) {
        const raw = prompt(`몇 번째 위치로 옮길까요? (1 ~ ${loreList.length})`, String(idx + 1))
        if (!raw) return
        const pos = parseInt(raw, 10)
        if (!Number.isFinite(pos)) return
        pushUndo('로어 위치 이동')
        const next = [...loreList]
        if (moveItemToPosition(next, idx, pos - 1)) {
            commitLore(next)
            expandedIndex = Math.max(0, Math.min(next.length - 1, pos - 1))
        }
    }

    // ------------------------------------------------------------------ Regex Actions (O6)

    function handleAddRegex() {
        pushUndo('정규식 추가')
        const t = regexTypeFilter !== 'all' ? regexTypeFilter : 'editdisplay'
        const next = [...regexList, createNewRegexScript(t)]
        commitRegex(next)
        expandedIndex = next.length - 1
    }

    async function handleDeleteSelectedRegex() {
        const ids = selectedIndices
        if (ids.size === 0) return
        const ok = await alertConfirm(`선택한 정규식 ${ids.size}개를 삭제할까요? (되돌리기 가능)`)
        if (!ok) return
        pushUndo(`정규식 ${ids.size}개 삭제`)
        commitRegex(regexList.filter((_, idx) => !ids.has(idx)))
        selectedIndices = new Set()
        expandedIndex = null
        showToast(`${ids.size}개를 삭제했어요`)
    }

    function handleMoveRegex(idx: number, dir: -1 | 1) {
        const visibleIndices = filteredRegex.map((x) => x.index)
        const next = [...regexList]
        if (!moveItemInVisibleOrder(next, visibleIndices, idx, dir)) return
        const swappedVisPos = visibleIndices.indexOf(idx) + dir
        const nextIdx = visibleIndices[swappedVisPos]
        commitRegex(next)
        if (expandedIndex === idx) expandedIndex = nextIdx
    }

    // ------------------------------------------------------------------ Copy / Paste / Cross-Target Import (O3, O7)

    function handleCopySelected() {
        const ids = selectedIndices.size > 0
            ? Array.from(selectedIndices)
            : (isRegexMode ? filteredRegex.map((x) => x.index) : filteredLore.map((x) => x.index))
        if (ids.length === 0) return
        if (isRegexMode) {
            const n = copyRegexScripts(regexList, ids)
            regexClipCount = getRegexClipboardCount()
            showToast(`정규식 ${n}개를 복사했어요`)
        } else {
            // Also include current active folder if copying inside a specific folder
            const folderIdx = loreFolders.find((f) => f.key === activeFolderKey)?.index
            const withFolder = folderIdx !== undefined && !ids.includes(folderIdx) ? [folderIdx, ...ids] : ids
            const n = copyLoreEntries(loreList, withFolder)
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

    let showImportFromSheet = $state(false)

    function handleImportFromOther(sourceType: 'char' | 'module', idOrIdx: string | number) {
        if (isRegexMode) {
            const src = sourceType === 'char'
                ? ((DBState.db.characters?.[Number(idOrIdx)] as character | undefined)?.customscript ?? [])
                : ((DBState.db.modules ?? []).find((m) => m.id === idOrIdx)?.regex ?? [])
            if (src.length === 0) { showToast('가져올 정규식이 없어요'); return }
            pushUndo(`정규식 ${src.length}개 가져오기`)
            commitRegex([...regexList, ...structuredClone(src)])
            showImportFromSheet = false
            showToast(`정규식 ${src.length}개를 가져왔어요`)
        } else {
            const src = sourceType === 'char'
                ? ((DBState.db.characters?.[Number(idOrIdx)] as character | undefined)?.globalLore ?? [])
                : ((DBState.db.modules ?? []).find((m) => m.id === idOrIdx)?.lorebook ?? [])
            if (src.length === 0) { showToast('가져올 로어가 없어요'); return }
            pushUndo(`로어 ${src.length}개 가져오기`)
            const next = [...loreList]
            const n = appendLoreEntriesPreservingFolders(next, src)
            commitLore(next)
            showImportFromSheet = false
            showToast(`로어 ${n}개(폴더 포함)를 가져왔어요`)
        }
    }

    // O3: Risu-compatible JSON export / import
    async function handleExportJson() {
        const label = (activeMode === 'moduleLore' || activeMode === 'moduleRegex' ? targetModule?.name : targetChar?.name) || 'export'
        const payload = isRegexMode ? serializeRegexExport(regexList) : loreList
        const bytes = new TextEncoder().encode(JSON.stringify(payload, null, 2))
        await downloadFile(`${label.replace(/[\\/:*?"<>|]/g, '_')}_${isRegexMode ? 'regex' : 'lorebook'}.json`, bytes)
        showToast('리스 호환 JSON으로 저장했어요')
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
                    showToast(`정규식 ${scripts.length}개를 가져왔어요`)
                } else {
                    const items = validateAndSanitizeLoreImport(parsed)
                    if (!items || items.length === 0) {
                        alertError('로어북 항목을 찾을 수 없어요')
                        return
                    }
                    pushUndo(`JSON 로어 ${items.length}개 가져오기`)
                    const next = [...loreList]
                    const n = appendLoreEntriesPreservingFolders(next, items)
                    commitLore(next)
                    showToast(`로어 ${n}개를 가져왔어요`)
                }
            } catch (err) {
                alertError(`JSON 불러오기 실패: ${err}`)
            }
        }
        input.click()
    }

    // ------------------------------------------------------------------ O5: Real processScriptFull Regex Trace Tester

    let showTraceSheet = $state(false)
    let traceInput = $state('')
    let traceType = $state<ScriptMode>('editdisplay')
    let traceScope = $state<'current' | 'full'>('current')
    let traceSteps = $state<RegexTraceStep[]>([])
    let traceFinal = $state('')
    let traceRunning = $state(false)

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
        const c = targetChar ?? (DBState.db.characters?.[$selectedCharID] as character | undefined)
        const chat = c?.chats?.[c.chatPage ?? 0]
        const msg = chat?.message?.[msgIdx]
        if (msg?.data) {
            traceInput = msg.data
            void runRealTrace()
        }
    }

    // ------------------------------------------------------------------ O4: Module Conflict Inspector Sheet

    let showConflictSheet = $state(false)
    let moduleConflicts = $derived.by(() => {
        if (!showConflictSheet) return []
        return detectModuleConflicts(DBState.db.modules ?? [], enabledModuleIds)
    })

    // ------------------------------------------------------------------ Chat Manager & Hypa Tab Helpers

    function handleBindPersonaToChat(chatIdx: number, personaId: string) {
        if (!targetChar?.chats?.[chatIdx]) return
        targetChar.chats[chatIdx].bindedPersona = personaId
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        showToast('채팅 페르소나를 바꿨어요')
    }

    async function handleDeleteChat(chatIdx: number) {
        if (!targetChar || targetChar.chats.length <= 1) {
            showToast('마지막 남은 채팅은 지울 수 없어요')
            return
        }
        const chat = targetChar.chats[chatIdx]
        const ok = await alertConfirm(`"${chat?.name || `채팅 #${chatIdx + 1}`}"을 삭제할까요?`)
        if (!ok) return
        targetChar.chats.splice(chatIdx, 1)
        if (targetChar.chatPage >= targetChar.chats.length) {
            targetChar.chatPage = targetChar.chats.length - 1
        }
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        showToast('채팅을 삭제했어요')
    }

    function handleClose() {
        if (onClose) onClose()
        else minirisuPanels.organizeGod = false
    }
</script>

<div class="og-root" class:og-fullscreen={fullscreen}>
    {#if fullscreen}
        <header class="og-header">
            <div class="og-title">
                <BookOpenIcon size={18} />
                <span>정리의 신</span>
            </div>
            <div class="flex items-center gap-1.5">
                {#if undoCount > 0}
                    <button type="button" class="og-chip" onclick={performUndo}>
                        <Undo2Icon size={13} /> 되돌리기({undoCount})
                    </button>
                {/if}
                <button type="button" class="og-chip" onclick={() => { showConflictSheet = true }}>
                    <AlertTriangleIcon size={13} /> 모듈 충돌 점검
                </button>
                <button type="button" class="og-icon-btn" aria-label="닫기" onclick={handleClose}>
                    <XIcon size={20} />
                </button>
            </div>
        </header>

        <div class="og-mode-tabs">
            <button type="button" class:active={activeMode === 'charLore'} onclick={() => { activeMode = 'charLore' }}>봇 로어</button>
            <button type="button" class:active={activeMode === 'chatLore'} onclick={() => { activeMode = 'chatLore' }}>채팅 로어</button>
            <button type="button" class:active={activeMode === 'moduleLore'} onclick={() => { activeMode = 'moduleLore' }}>모듈 로어</button>
            <button type="button" class:active={activeMode === 'charRegex'} onclick={() => { activeMode = 'charRegex' }}>봇 정규식</button>
            <button type="button" class:active={activeMode === 'moduleRegex'} onclick={() => { activeMode = 'moduleRegex' }}>모듈 정규식</button>
            <button type="button" class:active={activeMode === 'chatManager'} onclick={() => { activeMode = 'chatManager' }}>채팅 관리</button>
            <button type="button" class:active={activeMode === 'hypa'} onclick={() => { activeMode = 'hypa' }}>Hypa 요약</button>
        </div>

        <div class="og-target-row">
            {#if activeMode === 'moduleLore' || activeMode === 'moduleRegex'}
                <select class="og-select" bind:value={pickedModuleId}>
                    {#each DBState.db.modules as m, mIdx ((m.id || 'm') + ':' + mIdx)}
                        <option value={m.id}>
                            {enabledModuleIds.has(m.id) ? '● ' : '○ '}{m.name} ({activeMode === 'moduleRegex' ? (m.regex?.length ?? 0) : (m.lorebook?.length ?? 0)})
                        </option>
                    {/each}
                </select>
            {:else}
                <select class="og-select" bind:value={pickedCharIdx}>
                    {#each DBState.db.characters as c, idx ((c.chaId || 'c') + ':' + idx)}
                        {#if c.type === 'character'}
                            <option value={idx}>{c.name}</option>
                        {/if}
                    {/each}
                </select>
            {/if}
        </div>
    {/if}

    {#if activeMode === 'chatManager'}
        <div class="og-list">
            {#if targetChar}
                {#each targetChar.chats as chat, cIdx ((chat.id || 'chat') + ':' + cIdx)}
                    <div class="og-card p-2.5 flex flex-col gap-2">
                        <div class="flex items-center justify-between gap-2">
                            <div class="flex items-center gap-2 min-w-0">
                                <MessageSquareIcon size={15} class="opacity-60 shrink-0" />
                                <input
                                    class="og-input"
                                    type="text"
                                    value={chat.name || `채팅 #${cIdx + 1}`}
                                    oninput={(e) => {
                                        chat.name = e.currentTarget.value
                                        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
                                    }}
                                />
                            </div>
                            <button type="button" class="og-chip og-chip-danger" onclick={() => handleDeleteChat(cIdx)}>
                                <Trash2Icon size={13} />
                            </button>
                        </div>
                        <div class="flex items-center gap-2 text-xs">
                            <span class="opacity-70 shrink-0">페르소나:</span>
                            <select
                                class="og-select"
                                value={chat.bindedPersona ?? ''}
                                onchange={(e) => handleBindPersonaToChat(cIdx, e.currentTarget.value)}
                            >
                                <option value="">(기본 페르소나 따르기)</option>
                                {#each DBState.db.personas ?? [] as p, pIdx ((p.id || p.name || 'p') + ':' + pIdx)}
                                    <option value={p.id}>{p.name}</option>
                                {/each}
                            </select>
                        </div>
                    </div>
                {/each}
            {/if}
        </div>
    {:else if activeMode === 'hypa'}
        {#if hydratingChat}
            <div class="og-empty">채팅 데이터를 안전하게 불러오는 중이에요...</div>
        {:else if targetChar}
            {@const curChat = targetChar.chats?.[targetChar.chatPage ?? 0]}
            {@const summaries = curChat?.hypaV3Data?.summaries ?? []}
            <div class="og-list">
                {#if summaries.length === 0}
                    <div class="og-empty">이 채팅에 저장된 HypaV3 요약이 없어요</div>
                {:else}
                    {#each summaries as sum, sIdx (sIdx)}
                        <div class="og-card p-2.5 flex flex-col gap-1.5">
                            <div class="flex items-center justify-between text-xs opacity-75">
                                <span>요약 #{sIdx + 1}</span>
                                <span>{sum.isImportant ? '★ 중요' : ''}</span>
                            </div>
                            <textarea
                                class="og-textarea"
                                rows="3"
                                value={sum.text ?? ''}
                                oninput={(e) => {
                                    sum.text = e.currentTarget.value
                                    markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
                                }}
                            ></textarea>
                        </div>
                    {/each}
                {/if}
            </div>
        {/if}
    {:else}
        <!-- Lore / Regex Toolbar -->
        <div class="og-toolbar">
            <div class="og-search">
                <SearchIcon size={15} />
                <input
                    type="text"
                    placeholder={globalSearchMode ? '모든 봇·모듈 전체 검색' : (isRegexMode ? '정규식 이름·패턴 검색' : '로어북 이름·키·내용 검색')}
                    bind:value={searchQuery}
                />
                {#if searchQuery}
                    <button type="button" class="og-clear" onclick={() => { searchQuery = '' }}><XIcon size={14} /></button>
                {/if}
            </div>
            <button
                type="button"
                class="og-btn"
                class:og-btn-primary={globalSearchMode}
                title="모든 봇·모듈 전체 검색"
                onclick={() => { globalSearchMode = !globalSearchMode }}
            >
                <GlobeIcon size={15} />
                <span>{globalSearchMode ? '전체' : '현재'}</span>
            </button>
            <button type="button" class="og-btn og-btn-primary" onclick={isRegexMode ? handleAddRegex : handleAddLore} disabled={hydratingChat}>
                <PlusIcon size={15} /><span>추가</span>
            </button>
        </div>

        <div class="og-actions-row">
            {#if !fullscreen && undoCount > 0}
                <button type="button" class="og-chip" onclick={performUndo}>
                    <Undo2Icon size={13} /> 되돌리기
                </button>
            {/if}
            <button type="button" class="og-chip" class:active={selectMode} onclick={() => {
                selectMode = !selectMode
                if (!selectMode) selectedIndices = new Set()
            }}>
                <CheckSquareIcon size={13} /> 선택
            </button>
            {#if !isRegexMode}
                <button type="button" class="og-chip" onclick={handleAddFolder}>
                    <FolderPlusIcon size={13} /> 폴더 추가
                </button>
                {#if loreFolders.length > 0}
                    <button type="button" class="og-chip" onclick={() => { showFolderManageSheet = true }}>
                        <PencilIcon size={13} /> 폴더 관리
                    </button>
                {/if}
                <button type="button" class="og-chip" onclick={handleDedupeLore}>
                    <SparklesIcon size={13} /> 중복 정리
                </button>
            {:else}
                <button type="button" class="og-chip og-chip-accent" onclick={() => { showTraceSheet = true; void runRealTrace() }}>
                    <PlayIcon size={13} /> 실제 추적 테스트
                </button>
            {/if}
            <button type="button" class="og-chip" onclick={handleCopySelected}>
                <ClipboardCopyIcon size={13} /> 복사
            </button>
            {#if (isRegexMode ? regexClipCount : loreClipCount) > 0}
                <button type="button" class="og-chip og-chip-accent" onclick={handlePaste}>
                    <ClipboardPasteIcon size={13} /> 붙여넣기({isRegexMode ? regexClipCount : loreClipCount})
                </button>
            {/if}
            <button type="button" class="og-chip" onclick={() => { showImportFromSheet = true }}>
                <UploadIcon size={13} /> 다른 봇/모듈에서
            </button>
            <button type="button" class="og-chip" onclick={handleExportJson}>
                <DownloadIcon size={13} /> JSON 저장
            </button>
            <button type="button" class="og-chip" onclick={handleImportJson}>
                <UploadIcon size={13} /> JSON 불러오기
            </button>
        </div>

        {#if !globalSearchMode}
            {#if isRegexMode}
                <div class="og-filter-bar">
                    <button type="button" class="og-pill" class:active={regexTypeFilter === 'all'} onclick={() => { regexTypeFilter = 'all' }}>
                        전체 ({regexList.length})
                    </button>
                    {#each Object.entries(REGEX_TYPE_LABELS) as [key, label] (key)}
                        <button type="button" class="og-pill" class:active={regexTypeFilter === key} onclick={() => { regexTypeFilter = key }}>
                            {label}
                        </button>
                    {/each}
                </div>
            {:else if loreFolders.length > 0}
                <div class="og-filter-bar">
                    <button type="button" class="og-pill" class:active={activeFolderKey === '__all__'} onclick={() => { activeFolderKey = '__all__' }}>
                        전체
                    </button>
                    <button type="button" class="og-pill" class:active={activeFolderKey === '__unfiled__'} onclick={() => { activeFolderKey = '__unfiled__' }}>
                        미분류
                    </button>
                    {#each loreFolders as f, fIdx ((f.key || 'f') + ':' + fIdx)}
                        <button type="button" class="og-pill" class:active={activeFolderKey === f.key} onclick={() => { activeFolderKey = f.key }}>
                            <FolderIcon size={12} /> {f.name}
                        </button>
                    {/each}
                </div>
            {/if}
        {/if}

        {#if toastText}
            <div class="og-toast">{toastText}</div>
        {/if}

        <div class="og-list">
            {#if hydratingChat}
                <div class="og-empty">내려 둔 채팅의 로어북을 안전하게 불러오는 중이에요...</div>
            {:else if globalSearchMode}
                {#if !debouncedGlobalQuery.trim()}
                    <div class="og-empty">검색어를 입력하면 모든 캐릭터와 모듈(활성 모듈 우선)에서 찾아드려요.</div>
                {:else if isRegexMode}
                    {#if globalRegexHits.length === 0}
                        <div class="og-empty">일치하는 정규식이 없어요</div>
                    {:else}
                        {#each globalRegexHits as hit (hit.scope + ':' + hit.targetId + ':' + hit.index)}
                            <div class="og-hit">
                                <div class="og-hit-head">
                                    <span class="og-hit-scope">{hit.moduleEnabled ? '● ' : ''}{hit.targetName}</span>
                                    <span class="og-hit-badge">{REGEX_TYPE_LABELS[hit.script.type] ?? hit.script.type}</span>
                                </div>
                                <div class="og-hit-title">{hit.script.comment || '이름 없는 정규식'}</div>
                                <div class="og-hit-sub">{hit.script.in}</div>
                            </div>
                        {/each}
                    {/if}
                {:else if globalLoreHits.length === 0}
                    <div class="og-empty">일치하는 로어북이 없어요</div>
                {:else}
                    {#each globalLoreHits as hit (hit.scope + ':' + hit.targetId + ':' + hit.index)}
                        <div class="og-hit">
                            <div class="og-hit-head">
                                <span class="og-hit-scope">{hit.moduleEnabled ? '● ' : ''}{hit.targetName}</span>
                                <span class="og-hit-badge">{hit.entry.alwaysActive ? '항상' : '키워드'}</span>
                            </div>
                            <div class="og-hit-title">{hit.entry.comment || hit.entry.key || '이름 없는 로어'}</div>
                            <div class="og-hit-sub">{hit.entry.content?.slice(0, 120)}</div>
                        </div>
                    {/each}
                {/if}
            {:else if isRegexMode}
                {#if filteredRegex.length === 0}
                    <div class="og-empty">정규식이 없어요</div>
                {:else}
                    {#each filteredRegex as { index, item } (index)}
                        {@const isOpen = expandedIndex === index}
                        {@const isSel = selectedIndices.has(index)}
                        <div class="og-card" class:selected={isSel}>
                            <div class="og-card-head">
                                <div class="og-card-top">
                                    {#if selectMode}
                                        <button type="button" class="og-check" class:checked={isSel} onclick={() => toggleSelect(index)}>{isSel ? '✓' : ''}</button>
                                    {/if}
                                    <button type="button" class="og-card-toggle" onclick={() => { expandedIndex = isOpen ? null : index }}>
                                        {#if isOpen}<ChevronDownIcon size={15} class="shrink-0" />{:else}<ChevronRightIcon size={15} class="shrink-0" />{/if}
                                        <span class="og-card-title">{item.comment || item.in || `정규식 #${index + 1}`}</span>
                                    </button>
                                </div>
                                <div class="og-card-meta">
                                    <span class="og-type-badge" class:disabled={item.type === 'disabled'}>{REGEX_TYPE_LABELS[item.type] ?? item.type}</span>
                                    <div class="og-card-arrows">
                                        <button type="button" class="og-mini-btn" aria-label="위로" onclick={() => handleMoveRegex(index, -1)}><ArrowUpIcon size={13} /></button>
                                        <button type="button" class="og-mini-btn" aria-label="아래로" onclick={() => handleMoveRegex(index, 1)}><ArrowDownIcon size={13} /></button>
                                    </div>
                                </div>
                            </div>
                            {#if isOpen}
                                <div class="og-editor">
                                    <label class="og-field">
                                        <span>이름</span>
                                        <input class="og-input" type="text" value={item.comment} oninput={(e) => { item.comment = e.currentTarget.value; markCurrentDirty() }} />
                                    </label>
                                    <div class="og-field-row">
                                        <label class="og-field flex-1">
                                            <span>실행 단계</span>
                                            <select class="og-select" value={item.type} onchange={(e) => { item.type = e.currentTarget.value; markCurrentDirty() }}>
                                                {#each Object.entries(REGEX_TYPE_LABELS) as [k, l] (k)}
                                                    <option value={k}>{l}</option>
                                                {/each}
                                            </select>
                                        </label>
                                        <label class="og-field w-24">
                                            <span>플래그</span>
                                            <input class="og-input" type="text" value={item.flag ?? 'g'} oninput={(e) => { item.flag = e.currentTarget.value; item.ableFlag = true; markCurrentDirty() }} />
                                        </label>
                                    </div>
                                    <label class="og-field">
                                        <span>IN (찾을 정규식)</span>
                                        <textarea class="og-textarea" rows="2" value={item.in} oninput={(e) => { item.in = e.currentTarget.value; markCurrentDirty() }}></textarea>
                                    </label>
                                    <label class="og-field">
                                        <span>OUT (바꿀 내용)</span>
                                        <textarea class="og-textarea" rows="3" value={item.out} oninput={(e) => { item.out = e.currentTarget.value; markCurrentDirty() }}></textarea>
                                    </label>
                                </div>
                            {/if}
                        </div>
                    {/each}
                {/if}
            {:else if filteredLore.length === 0}
                <div class="og-empty">로어북 항목이 없어요</div>
            {:else}
                {#each filteredLore as { index, item } (index)}
                    {@const isOpen = expandedIndex === index}
                    {@const isSel = selectedIndices.has(index)}
                    <div class="og-card" class:selected={isSel}>
                        <div class="og-card-head">
                            <div class="og-card-top">
                                {#if selectMode}
                                    <button type="button" class="og-check" class:checked={isSel} onclick={() => toggleSelect(index)}>{isSel ? '✓' : ''}</button>
                                {/if}
                                <button type="button" class="og-card-toggle" onclick={() => { expandedIndex = isOpen ? null : index }}>
                                    {#if isOpen}<ChevronDownIcon size={15} class="shrink-0" />{:else}<ChevronRightIcon size={15} class="shrink-0" />{/if}
                                    <span class="og-card-title">{item.comment || item.key || `로어 #${index + 1}`}</span>
                                </button>
                            </div>
                            <div class="og-card-meta">
                                {#if item.mode && item.mode !== 'normal'}
                                    <span class="og-type-badge">{item.mode}</span>
                                {/if}
                                <button
                                    type="button"
                                    class="og-active-pill"
                                    class:always={item.alwaysActive}
                                    onclick={() => { item.alwaysActive = !item.alwaysActive; markCurrentDirty() }}
                                >
                                    {item.alwaysActive ? '항상' : '키워드'}
                                </button>
                                <button type="button" class="og-order" title="순서 위치 이동" onclick={() => handleJumpLorePosition(index)}>#{item.insertorder}</button>
                                <div class="og-card-arrows">
                                    <button type="button" class="og-mini-btn" aria-label="위로" onclick={() => handleMoveLore(index, -1)}><ArrowUpIcon size={13} /></button>
                                    <button type="button" class="og-mini-btn" aria-label="아래로" onclick={() => handleMoveLore(index, 1)}><ArrowDownIcon size={13} /></button>
                                </div>
                            </div>
                        </div>
                        {#if isOpen}
                            <!-- O2: Complete Risu LoreBookData fields + instant dirty tracking -->
                            <div class="og-editor">
                                <label class="og-field">
                                    <span>이름 (Comment)</span>
                                    <input class="og-input" type="text" value={item.comment} oninput={(e) => { item.comment = e.currentTarget.value; markCurrentDirty() }} />
                                </label>
                                <div class="og-field-row">
                                    <label class="og-field flex-1">
                                        <span>모드 (Mode)</span>
                                        <select class="og-select" value={item.mode ?? 'normal'} onchange={(e) => { item.mode = e.currentTarget.value as loreBook['mode']; markCurrentDirty() }}>
                                            <option value="normal">일반 (normal)</option>
                                            <option value="constant">상시 (constant)</option>
                                            <option value="multiple">다중 (multiple)</option>
                                            <option value="child">자식 (child)</option>
                                        </select>
                                    </label>
                                    <label class="og-field w-24">
                                        <span>삽입 순서</span>
                                        <input class="og-input" type="number" value={item.insertorder} oninput={(e) => { item.insertorder = Number(e.currentTarget.value) || 0; markCurrentDirty() }} />
                                    </label>
                                    <label class="og-field w-24">
                                        <span>활성 확률(%)</span>
                                        <input class="og-input" type="number" min="0" max="100" placeholder="100" value={item.activationPercent ?? ''} oninput={(e) => {
                                            const v = e.currentTarget.value.trim()
                                            item.activationPercent = v === '' ? undefined : Math.max(0, Math.min(100, Number(v) || 0))
                                            markCurrentDirty()
                                        }} />
                                    </label>
                                </div>

                                {#if !item.alwaysActive}
                                    <label class="og-field">
                                        <span>활성 키 (쉼표로 구분)</span>
                                        <input class="og-input" type="text" value={item.key} oninput={(e) => { item.key = e.currentTarget.value; markCurrentDirty() }} />
                                    </label>
                                    <div class="og-check-grid">
                                        <label class="og-check-label">
                                            <input type="checkbox" checked={Boolean(item.selective)} onchange={(e) => { item.selective = e.currentTarget.checked; markCurrentDirty() }} />
                                            <span>선택 모드 (보조 키 필요)</span>
                                        </label>
                                        <label class="og-check-label">
                                            <input type="checkbox" checked={Boolean(item.useRegex)} onchange={(e) => { item.useRegex = e.currentTarget.checked; markCurrentDirty() }} />
                                            <span>정규식 키 (useRegex)</span>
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
                                            <input class="og-input" type="text" value={item.secondkey ?? ''} oninput={(e) => { item.secondkey = e.currentTarget.value; markCurrentDirty() }} />
                                        </label>
                                    {/if}
                                {/if}

                                {#if loreFolders.length > 0}
                                    <label class="og-field">
                                        <span>폴더</span>
                                        <select class="og-select" value={item.folder ?? ''} onchange={(e) => {
                                            const v = e.currentTarget.value
                                            if (v) item.folder = v
                                            else delete item.folder
                                            markCurrentDirty()
                                        }}>
                                            <option value="">미분류</option>
                                            {#each loreFolders as f, fIdx ((f.key || 'f') + ':' + fIdx)}
                                                <option value={f.key}>{f.name}</option>
                                            {/each}
                                        </select>
                                    </label>
                                {/if}

                                <label class="og-field">
                                    <span>내용 (Prompt)</span>
                                    <textarea class="og-textarea" rows="5" value={item.content} oninput={(e) => { item.content = e.currentTarget.value; markCurrentDirty() }}></textarea>
                                </label>
                            </div>
                        {/if}
                    </div>
                {/each}
            {/if}
        </div>

        {#if selectMode}
            <div class="og-sel-bar">
                <span class="text-xs font-bold">{selectedIndices.size}개 선택</span>
                <div class="flex gap-1.5 flex-wrap">
                    <button type="button" class="og-chip" onclick={selectAllVisible}>전체</button>
                    {#if !isRegexMode}
                        <button type="button" class="og-chip" onclick={() => handleBulkToggleAlwaysActive(true)} disabled={selectedIndices.size === 0}>항상 ON</button>
                        <button type="button" class="og-chip" onclick={() => handleBulkToggleAlwaysActive(false)} disabled={selectedIndices.size === 0}>키워드</button>
                    {/if}
                    <button type="button" class="og-chip" onclick={handleCopySelected} disabled={selectedIndices.size === 0}>복사</button>
                    <button type="button" class="og-chip og-chip-danger" onclick={isRegexMode ? handleDeleteSelectedRegex : handleDeleteSelectedLore} disabled={selectedIndices.size === 0}>삭제</button>
                </div>
            </div>
        {/if}
    {/if}

    <!-- Folder Management Sheet (O2) -->
    {#if showFolderManageSheet}
        <BackLayer onback={() => { showFolderManageSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showFolderManageSheet = false }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>로어북 폴더 관리</h3>
                    <button type="button" class="og-icon-btn" onclick={() => { showFolderManageSheet = false }}><XIcon size={18} /></button>
                </div>
                <div class="og-import-list">
                    {#each loreFolders as f, fIdx ((f.key || 'f') + ':' + fIdx)}
                        <div class="flex items-center gap-1.5 p-2 rounded-lg border border-darkborderc bg-darkbg">
                            <FolderIcon size={14} class="shrink-0" />
                            <span class="flex-1 text-xs truncate">{f.name}</span>
                            <button type="button" class="og-chip" onclick={() => handleToggleLoreFolderAlwaysActive(f.index)}>
                                {f.alwaysActive ? '항상' : '키워드'}
                            </button>
                            <button type="button" class="og-chip" onclick={() => handleRenameLoreFolder(f.index)}>이름</button>
                            <button type="button" class="og-chip og-chip-danger" onclick={() => handleDeleteLoreFolder(f.index)}>삭제</button>
                        </div>
                    {/each}
                </div>
            </div>
        </div>
    {/if}

    <!-- Cross-Target Import Sheet (O7) -->
    {#if showImportFromSheet}
        <BackLayer onback={() => { showImportFromSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showImportFromSheet = false }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>다른 캐릭터 / 모듈에서 {isRegexMode ? '정규식' : '로어북'} 가져오기</h3>
                    <button type="button" class="og-icon-btn" onclick={() => { showImportFromSheet = false }}><XIcon size={18} /></button>
                </div>
                <div class="og-import-list">
                    <div class="og-import-label">모듈</div>
                    {#each DBState.db.modules ?? [] as m, mIdx ((m.id || 'm') + ':' + mIdx)}
                        <button type="button" class="og-import-item" onclick={() => handleImportFromOther('module', m.id)}>
                            <span>{m.name}</span>
                            <span class="text-xs opacity-70">{isRegexMode ? (m.regex?.length ?? 0) : (m.lorebook?.length ?? 0)}개</span>
                        </button>
                    {/each}
                    <div class="og-import-label">캐릭터</div>
                    {#each DBState.db.characters ?? [] as c, ci ((c.chaId || 'c') + ':' + ci)}
                        {#if c.type === 'character'}
                            <button type="button" class="og-import-item" onclick={() => handleImportFromOther('char', ci)}>
                                <span>{c.name}</span>
                                <span class="text-xs opacity-70">{isRegexMode ? (c.customscript?.length ?? 0) : (c.globalLore?.length ?? 0)}개</span>
                            </button>
                        {/if}
                    {/each}
                </div>
            </div>
        </div>
    {/if}

    <!-- Real processScriptFull Regex Trace Tester Sheet (O5) -->
    {#if showTraceSheet}
        <BackLayer onback={() => { showTraceSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showTraceSheet = false }}>
            <div class="og-sheet og-sheet-tall" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3 class="flex items-center gap-1.5"><CodeIcon size={16} /> 실제 정규식 단계별 추적기</h3>
                    <button type="button" class="og-icon-btn" onclick={() => { showTraceSheet = false }}><XIcon size={18} /></button>
                </div>
                <div class="og-field-row">
                    <select class="og-select" bind:value={traceType} onchange={() => void runRealTrace()}>
                        <option value="editdisplay">화면 표시 (editdisplay)</option>
                        <option value="editoutput">출력문 (editoutput)</option>
                        <option value="editinput">입력문 (editinput)</option>
                        <option value="editprocess">요청문 (editprocess)</option>
                        <option value="edittrans">번역문 (edittrans)</option>
                    </select>
                    <select class="og-select" bind:value={traceScope} onchange={() => void runRealTrace()}>
                        <option value="current">현재 목록만</option>
                        <option value="full">실제 전체 순서(프리셋+봇+모듈)</option>
                    </select>
                </div>
                {#if (targetChar ?? DBState.db.characters?.[$selectedCharID])?.chats?.[0]?.message?.length}
                    {@const c = targetChar ?? DBState.db.characters?.[$selectedCharID]}
                    {@const msgs = c?.chats?.[c.chatPage ?? 0]?.message ?? []}
                    <div class="flex items-center gap-1.5 overflow-x-auto">
                        <span class="text-[11px] opacity-70 shrink-0">실제 채팅 불러오기:</span>
                        {#each msgs.slice(-4) as m, offset}
                            {@const realIdx = msgs.length - Math.min(4, msgs.length) + offset}
                            <button type="button" class="og-chip" onclick={() => loadRecentMessageIntoTracer(realIdx)}>
                                #{realIdx + 1} {m.role === 'user' ? '나' : '봇'}
                            </button>
                        {/each}
                    </div>
                {/if}
                <textarea class="og-textarea" rows="3" placeholder="테스트할 문장을 넣거나 위에서 최근 채팅을 고르세요" bind:value={traceInput}></textarea>
                <button type="button" class="og-btn og-btn-primary" onclick={() => void runRealTrace()} disabled={traceRunning}>
                    {traceRunning ? '실행 중...' : '실제 처리기로 추적 실행'}
                </button>
                <div class="og-trace-final">
                    <div class="text-xs font-bold opacity-75 mb-1">최종 결과 ({traceSteps.filter((s) => s.matched).length}개 변경됨 / 총 {traceSteps.length}개 검사)</div>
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
            </div>
        </div>
    {/if}

    <!-- Module Conflict Inspector Sheet (O4) -->
    {#if showConflictSheet}
        <BackLayer onback={() => { showConflictSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showConflictSheet = false }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>켜진 모듈 간 충돌 점검</h3>
                    <button type="button" class="og-icon-btn" onclick={() => { showConflictSheet = false }}><XIcon size={18} /></button>
                </div>
                {#if moduleConflicts.length === 0}
                    <div class="og-empty">켜진 모듈들 사이에 겹치는 로어 키나 중복 정규식이 없어요!</div>
                {:else}
                    <div class="og-import-list">
                        {#each moduleConflicts.slice(0, 40) as c, cIdx (c.kind + ':' + c.signature + ':' + cIdx)}
                            <div class="p-2.5 rounded-lg border border-darkborderc bg-darkbg text-xs flex flex-col gap-1">
                                <div class="font-bold">
                                    {c.kind === 'loreKeyOverlap' ? '로어 키워드 겹침' : '동일 정규식 패턴'}: {c.signature}
                                </div>
                                <div class="opacity-80">
                                    {c.sources.map((s) => `${s.moduleName}(${s.entryName})`).join(' · ')}
                                </div>
                            </div>
                        {/each}
                    </div>
                {/if}
            </div>
        </div>
    {/if}
</div>

<style>
    .og-root { display: flex; flex-direction: column; gap: 8px; color: var(--risu-theme-textcolor); width: 100%; }
    .og-fullscreen { position: fixed; inset: 0; z-index: 65; background: var(--risu-theme-bgcolor); padding: 10px 12px env(safe-area-inset-bottom, 12px); overflow: hidden; }
    .og-header { display: flex; align-items: center; justify-content: space-between; padding-bottom: 6px; border-bottom: 1px solid var(--risu-theme-darkborderc); }
    .og-title { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 16px; }
    .og-mode-tabs { display: flex; gap: 4px; overflow-x: auto; scrollbar-width: none; }
    .og-mode-tabs::-webkit-scrollbar { display: none; }
    .og-mode-tabs button { padding: 7px 11px; border-radius: 8px; font-size: 12px; white-space: nowrap; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor2); }
    .og-mode-tabs button.active { background: var(--risu-theme-selected); color: var(--risu-theme-textcolor); font-weight: 600; }
    .og-target-row { display: flex; }
    .og-select { width: 100%; padding: 7px 10px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor); font-size: 13px; }
    .og-toolbar { display: flex; gap: 6px; align-items: center; }
    .og-search { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; padding: 0 10px; height: 38px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); }
    .og-search input { flex: 1; min-width: 0; background: transparent; border: 0; outline: none; color: var(--risu-theme-textcolor); font-size: 13px; }
    .og-clear { color: var(--risu-theme-textcolor2); }
    .og-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; height: 38px; padding: 0 11px; border-radius: 8px; font-size: 13px; font-weight: 600; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor); flex-shrink: 0; }
    .og-btn-primary { background: var(--risu-theme-selected); border-color: var(--risu-theme-selected); }
    .og-btn:disabled { opacity: 0.45; }
    .og-icon-btn { width: 36px; height: 36px; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor2); }
    .og-actions-row { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; scrollbar-width: none; }
    .og-actions-row::-webkit-scrollbar { display: none; }
    .og-chip { display: inline-flex; align-items: center; gap: 4px; padding: 5px 10px; border-radius: 999px; font-size: 12px; white-space: nowrap; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor); }
    .og-chip.active { background: var(--risu-theme-selected); border-color: var(--risu-theme-selected); }
    .og-chip-accent { border-color: #60a5fa; color: #93c5fd; }
    .og-chip-danger { color: #f87171; }
    .og-chip:disabled { opacity: 0.4; }
    .og-filter-bar { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; }
    .og-pill { display: inline-flex; align-items: center; gap: 4px; padding: 4px 10px; border-radius: 999px; font-size: 12px; white-space: nowrap; background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor2); }
    .og-pill.active { background: var(--risu-theme-selected); color: var(--risu-theme-textcolor); font-weight: 600; }
    .og-toast { padding: 7px 11px; border-radius: 8px; font-size: 12px; background: rgba(96, 165, 250, 0.16); }
    .og-list { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; min-height: 140px; }
    .og-empty { padding: 28px 12px; text-align: center; font-size: 13px; color: var(--risu-theme-textcolor2); }
    .og-card { border-radius: 9px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); overflow: hidden; }
    .og-card.selected { border-color: #60a5fa; }
    .og-card-head { display: flex; flex-direction: column; gap: 4px; padding: 8px 9px 6px; }
    .og-card-top { display: flex; align-items: flex-start; gap: 6px; min-width: 0; }
    .og-card-meta { display: flex; align-items: center; gap: 6px; padding-left: 20px; }
    .og-card-arrows { margin-left: auto; display: inline-flex; align-items: center; gap: 2px; }
    .og-card-row { display: flex; align-items: center; gap: 6px; padding: 8px 9px; }
    .og-check { width: 20px; height: 20px; border-radius: 5px; border: 1.5px solid var(--risu-theme-darkborderc); display: inline-flex; align-items: center; justify-content: center; font-size: 12px; flex-shrink: 0; }
    .og-check.checked { background: #3b82f6; border-color: #3b82f6; color: #fff; }
    .og-card-toggle { flex: 1; min-width: 0; display: flex; align-items: flex-start; gap: 5px; text-align: left; }
    .og-card-title { font-size: 13px; font-weight: 600; line-height: 1.35; word-break: keep-all; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .og-active-pill { font-size: 11px; padding: 2px 7px; border-radius: 999px; border: 1px solid var(--risu-theme-darkborderc); color: var(--risu-theme-textcolor2); flex-shrink: 0; }
    .og-active-pill.always { background: rgba(34, 197, 94, 0.18); border-color: rgba(34, 197, 94, 0.45); color: #86efac; }
    .og-type-badge { font-size: 10px; padding: 2px 6px; border-radius: 6px; background: rgba(96, 165, 250, 0.15); color: #93c5fd; flex-shrink: 0; }
    .og-type-badge.disabled { background: rgba(255,255,255,0.08); color: var(--risu-theme-textcolor2); }
    .og-order { font-size: 11px; color: var(--risu-theme-textcolor2); flex-shrink: 0; padding: 2px 4px; border-radius: 4px; }
    .og-mini-btn { width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; border-radius: 5px; color: var(--risu-theme-textcolor2); flex-shrink: 0; }
    .og-editor { padding: 8px 10px 10px; border-top: 1px solid var(--risu-theme-darkborderc); display: flex; flex-direction: column; gap: 8px; background: var(--risu-theme-bgcolor); }
    .og-field { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: var(--risu-theme-textcolor2); }
    .og-field-row { display: flex; gap: 8px; }
    .og-check-grid { display: flex; flex-wrap: wrap; gap: 10px; }
    .og-check-label { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--risu-theme-textcolor); }
    .og-input, .og-textarea { width: 100%; padding: 7px 9px; border-radius: 7px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor); font-size: 13px; }
    .og-textarea { font-family: inherit; resize: vertical; }
    .og-sel-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-radius: 10px; background: var(--risu-theme-darkbg); border: 1px solid var(--risu-theme-selected); }
    .og-hit { padding: 9px 10px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); display: flex; flex-direction: column; gap: 3px; }
    .og-hit-head { display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: var(--risu-theme-textcolor2); }
    .og-hit-badge { padding: 1px 6px; border-radius: 999px; background: rgba(96, 165, 250, 0.14); color: #93c5fd; }
    .og-hit-title { font-size: 13px; font-weight: 600; }
    .og-hit-sub { font-size: 11px; color: var(--risu-theme-textcolor2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .og-sheet-backdrop { position: fixed; inset: 0; z-index: 80; background: rgba(0,0,0,0.6); display: flex; align-items: flex-end; justify-content: center; }
    .og-sheet { width: 100%; max-width: 560px; max-height: 80vh; overflow-y: auto; background: var(--risu-theme-bgcolor); border-top-left-radius: 16px; border-top-right-radius: 16px; padding: 14px 16px calc(16px + env(safe-area-inset-bottom, 0px)); display: flex; flex-direction: column; gap: 10px; border-top: 1px solid var(--risu-theme-darkborderc); }
    .og-sheet-tall { max-height: 88vh; }
    .og-sheet-head { display: flex; align-items: center; justify-content: space-between; }
    .og-sheet-head h3 { font-size: 15px; font-weight: 700; margin: 0; }
    .og-import-list { display: flex; flex-direction: column; gap: 6px; }
    .og-import-label { font-size: 11px; font-weight: 700; color: var(--risu-theme-textcolor2); margin-top: 4px; }
    .og-import-item { display: flex; align-items: center; justify-content: space-between; padding: 9px 11px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); font-size: 13px; }
    .og-trace-final { padding: 8px 10px; border-radius: 8px; background: var(--risu-theme-darkbg); border: 1px solid var(--risu-theme-darkborderc); }
    .og-trace-steps { display: flex; flex-direction: column; gap: 6px; }
    .og-step { padding: 7px 9px; border-radius: 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); }
    .og-step.matched { border-color: rgba(34, 197, 94, 0.5); }
    .og-step.err { border-color: rgba(248, 113, 113, 0.6); }
    .og-step-head { display: flex; justify-content: space-between; font-size: 12px; font-weight: 600; }
    .og-pre { margin: 4px 0 0; font-size: 11px; white-space: pre-wrap; word-break: break-word; font-family: monospace; max-height: 120px; overflow-y: auto; }
</style>
