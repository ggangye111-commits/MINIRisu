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
        FolderOpenIcon,
        FolderPlusIcon,
        GlobeIcon,
        Maximize2Icon,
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
    import CbsConditionPreview from "./CbsConditionPreview.svelte";
    import { evaluateCbsConditionPreview, hasCbsConditional } from "src/ts/organizeGod/cbsConditionPreview";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import type { character, customscript, loreBook } from "src/ts/storage/database.svelte";
    import { moduleUpdate, type RisuModule } from "src/ts/process/modules";
    import { markCharacterDirtyByIndex } from "src/ts/storage/saveTracker";
    import { hydrateChat } from "src/ts/storage/lazyChats.svelte";
    import { copyChatsToClipboard, pasteChatsInto, readChatClipboard } from "src/ts/organizeGod/chatClipboard";
    import { planChatNameTidy } from "src/ts/chatNames";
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
        setRegexScriptEnabled,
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

    let activeMode: PanelMode = $state(untrack(() => mode))
    let pickedCharIdx = $state(untrack(() => charIndex ?? $selectedCharID ?? 0))
    let pickedModuleId = $state(untrack(() => moduleId ?? DBState.db.modules?.[0]?.id ?? ''))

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

    let searchOpen = $state(false)
    let filterMenuOpen = $state(false)
    let showToolsSheet = $state(false)
    let globalSearchMode = $state(false)
    let activeFolderKey = $state('__all__')
    let regexTypeFilter = $state('all')
    let selectMode = $state(false)
    let selectedIndices = $state<Set<number>>(new Set())
    let expandedIndex = $state<number | null>(null)
    let openLoreFolders = $state<Record<string, boolean>>({})
    let loreClipCount = $state(getLoreClipboardCount())
    let regexClipCount = $state(getRegexClipboardCount())
    let toastText = $state('')
    let toastTimer: ReturnType<typeof setTimeout> | null = null

    // Swipe-to-reveal quick actions (Lorebook & Regex rows) with strict vertical-scroll lock
    const SWIPE_MAX_PX = 164
    const SWIPE_SNAP_PX = 56
    let swipedRowKey = $state<string | null>(null)
    let dragRowKey = $state<string | null>(null)
    let dragOffsetX = $state(0)
    let touchOrigin = { x: 0, y: 0, baseX: 0 }
    let touchLock: 'idle' | 'scroll' | 'swipe' = 'idle'
    let swipeJustEnded = false

    function onRowTouchStart(e: TouchEvent, key: string) {
        if (selectMode || e.touches.length !== 1) return
        const t = e.touches[0]
        touchOrigin = { x: t.clientX, y: t.clientY, baseX: swipedRowKey === key ? -SWIPE_MAX_PX : 0 }
        touchLock = 'idle'
        dragRowKey = key
        dragOffsetX = touchOrigin.baseX
    }

    function onRowTouchMove(e: TouchEvent, key: string) {
        if (dragRowKey !== key || e.touches.length !== 1) return
        const t = e.touches[0]
        const dx = t.clientX - touchOrigin.x
        const dy = t.clientY - touchOrigin.y
        if (touchLock === 'idle') {
            if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 6) {
                touchLock = 'scroll'
                dragRowKey = null
                return
            }
            if (Math.abs(dx) > Math.abs(dy) * 1.3 && Math.abs(dx) > 10) {
                touchLock = 'swipe'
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
        if (dragRowKey !== key) return
        if (touchLock === 'swipe') {
            swipedRowKey = dragOffsetX <= -SWIPE_SNAP_PX ? key : null
            swipeJustEnded = true
            setTimeout(() => { swipeJustEnded = false }, 220)
        }
        dragRowKey = null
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

    function splitKeywords(raw?: string): string[] {
        if (!raw) return []
        return raw.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 6)
    }

    function folderNameOf(folderKey?: string): string {
        if (!folderKey) return ''
        return loreFolders.find((f) => f.key === folderKey)?.name ?? ''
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

    let isModuleTarget = $derived(activeMode === 'moduleLore' || activeMode === 'moduleRegex')
    let topTabKind = $derived<'lore' | 'regex' | 'chats' | 'hypa'>(
        isRegexMode ? 'regex' : activeMode === 'chatManager' ? 'chats' : activeMode === 'hypa' ? 'hypa' : 'lore'
    )

    function switchTopTab(tab: 'lore' | 'regex' | 'chats' | 'hypa') {
        if (tab === 'lore') activeMode = isModuleTarget ? 'moduleLore' : 'charLore'
        else if (tab === 'regex') activeMode = isModuleTarget ? 'moduleRegex' : 'charRegex'
        else if (tab === 'chats') activeMode = 'chatManager'
        else activeMode = 'hypa'
    }

    function switchTargetKind(kind: 'bot' | 'module') {
        if (kind === 'module') {
            activeMode = isRegexMode ? 'moduleRegex' : 'moduleLore'
        } else {
            activeMode = isRegexMode ? 'charRegex' : 'charLore'
        }
    }

    let currentFilterTitle = $derived.by(() => {
        if (isRegexMode) {
            const label = regexTypeFilter === 'all' ? `전체 ${regexList.length}` : (REGEX_TYPE_LABELS[regexTypeFilter] ?? regexTypeFilter)
            return `정규식 · ${label}`
        }
        const scopeLabel = activeMode === 'chatLore' ? '채팅 로어' : activeMode === 'moduleLore' ? '모듈 로어' : '봇 로어'
        if (activeFolderKey === '__all__') return `${scopeLabel} · 전체 ${filteredLore.length}`
        if (activeFolderKey === '__unfiled__') return `${scopeLabel} · 미분류 ${filteredLore.length}`
        return `${scopeLabel} · ${folderNameOf(activeFolderKey) || '폴더'}`
    })

    // Single-row quick duplicate / delete / toggle helpers (used by swipe tray & inline drawer)
    function handleDuplicateSingleLore(index: number) {
        const src = loreList[index]
        if (!src) return
        pushUndo('로어 복제')
        const copy = structuredClone(src)
        copy.comment = copy.comment ? `${copy.comment} (복사)` : '복사된 로어'
        const next = [...loreList]
        next.splice(index + 1, 0, copy)
        commitLore(next)
        swipedRowKey = null
        showToast('로어를 복제했어요')
    }

    async function handleDeleteSingleLore(index: number) {
        const src = loreList[index]
        if (!src) return
        const ok = await alertConfirm(`"${src.comment || src.key || '이 로어'}"를 삭제할까요? (되돌리기 가능)`)
        if (!ok) return
        pushUndo('로어 삭제')
        const next = loreList.filter((_, i) => i !== index)
        commitLore(next)
        if (expandedIndex === index) expandedIndex = null
        swipedRowKey = null
        showToast('로어를 삭제했어요')
    }

    function handleDuplicateSingleRegex(index: number) {
        const src = regexList[index]
        if (!src) return
        pushUndo('정규식 복제')
        const copy = structuredClone(src)
        copy.comment = copy.comment ? `${copy.comment} (복사)` : '복사된 정규식'
        const next = [...regexList]
        next.splice(index + 1, 0, copy)
        commitRegex(next)
        swipedRowKey = null
        showToast('정규식을 복제했어요')
    }

    function handleToggleRegexDisabled(index: number) {
        const src = regexList[index]
        if (!src) return
        pushUndo(src.type === 'disabled' ? '정규식 켜기' : '정규식 끄기')
        setRegexScriptEnabled(src, src.type === 'disabled')
        markCurrentDirty()
        swipedRowKey = null
        showToast(src.type === 'disabled' ? '정규식을 껐어요' : '정규식을 켰어요')
    }

    async function handleDeleteSingleRegex(index: number) {
        const src = regexList[index]
        if (!src) return
        const ok = await alertConfirm(`"${src.comment || src.in || '이 정규식'}"을 삭제할까요? (되돌리기 가능)`)
        if (!ok) return
        pushUndo('정규식 삭제')
        const next = regexList.filter((_, i) => i !== index)
        commitRegex(next)
        if (expandedIndex === index) expandedIndex = null
        swipedRowKey = null
        showToast('정규식을 삭제했어요')
    }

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
        const validFolderKeys = new Set(loreFolders.map((f) => f.key))
        const out: Array<{ index: number; item: loreBook }> = []
        loreList.forEach((item, index) => {
            if (!item || isLoreFolder(item)) return
            const effectiveFolder = item.folder && validFolderKeys.has(item.folder) ? item.folder : ''
            if (activeFolderKey === '__unfiled__' && effectiveFolder) return
            if (activeFolderKey !== '__all__' && activeFolderKey !== '__unfiled__' && effectiveFolder !== activeFolderKey) return
            if (q) {
                const hay = `${item.comment ?? ''} ${item.key ?? ''} ${item.secondkey ?? ''} ${item.content ?? ''}`.toLowerCase()
                if (!hay.includes(q)) return
            }
            out.push({ index, item })
        })
        return out
    })

    // Grouped view for activeFolderKey === '__all__': gathers folders together cleanly & hides folder children until opened!
    let groupedLoreSections = $derived.by(() => {
        const byFolder = new Map<string, Array<{ index: number; item: loreBook }>>()
        for (const f of loreFolders) byFolder.set(f.key, [])
        const unfiled: Array<{ index: number; item: loreBook }> = []
        for (const entry of filteredLore) {
            const fk = entry.item.folder
            if (fk && byFolder.has(fk)) {
                byFolder.get(fk)!.push(entry)
            } else {
                unfiled.push(entry)
            }
        }
        const q = searchQuery.trim()
        const folders = loreFolders
            .map((f) => ({
                folder: f,
                items: byFolder.get(f.key) ?? [],
            }))
            .filter((g) => !q || g.items.length > 0)
        return { folders, unfiled }
    })

    function isLoreFolderExpanded(folderKey: string): boolean {
        if (searchQuery.trim()) return true
        return Boolean(openLoreFolders[folderKey])
    }

    function toggleLoreFolderExpanded(folderKey: string) {
        const cur = isLoreFolderExpanded(folderKey)
        openLoreFolders = { ...openLoreFolders, [folderKey]: !cur }
    }

    function toggleSelectFolderItems(items: Array<{ index: number }>) {
        if (items.length === 0) return
        const next = new Set(selectedIndices)
        const allIn = items.every((x) => next.has(x.index))
        if (allIn) items.forEach((x) => next.delete(x.index))
        else items.forEach((x) => next.add(x.index))
        selectedIndices = next
    }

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

    let allVisibleSelected = $derived.by(() => {
        const visible = isRegexMode ? filteredRegex.map((x) => x.index) : filteredLore.map((x) => x.index)
        return visible.length > 0 && visible.every((i) => selectedIndices.has(i))
    })

    function selectAllVisible() {
        const visible = isRegexMode ? filteredRegex.map((x) => x.index) : filteredLore.map((x) => x.index)
        const next = new Set(selectedIndices)
        const all = visible.length > 0 && visible.every((i) => next.has(i))
        if (all) visible.forEach((i) => next.delete(i))
        else visible.forEach((i) => next.add(i))
        selectedIndices = next
        selectMode = true
    }

    function cancelSelectMode() {
        selectedIndices = new Set()
        selectMode = false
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

    // Chat copy / paste and tidying names (the OrganizeGod plugin's chat tab, built in).
    let chatPicked = $state<number[]>([])
    let chatClipCount = $state(readChatClipboard().length)

    function toggleChatPicked(chatIdx: number) {
        chatPicked = chatPicked.includes(chatIdx) ? chatPicked.filter((i) => i !== chatIdx) : [...chatPicked, chatIdx]
    }

    function handleCopyChats() {
        if (!targetChar || chatPicked.length === 0) return
        const copied = copyChatsToClipboard(targetChar, chatPicked)
        markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        chatClipCount = copied.length
        chatPicked = []
        showToast(`채팅 ${copied.length}개를 복사했어요. 다른 봇의 채팅방 탭에서 붙여넣을 수 있어요`)
    }

    async function handlePasteChats() {
        if (!targetChar || chatClipCount === 0) return
        if (!(await alertConfirm(`복사한 채팅 ${chatClipCount}개를 "${targetChar.name}"에 붙여넣을까요?`))) return
        const { pasted, missing } = await pasteChatsInto(targetChar, DBState.db.characters)
        if (pasted > 0) markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
        showToast(missing > 0 ? `${pasted}개 붙여넣었어요 (원본이 지워진 ${missing}개는 건너뜀)` : `채팅 ${pasted}개를 붙여넣었어요`)
    }

    let chatNameTidy = $derived(targetChar ? planChatNameTidy(targetChar.chats.map((c) => c.name)) : [])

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
            <div class="og-header-left">
                <span class="og-title">정리의 신</span>
                <div class="og-scope-switch">
                    <button type="button" class:active={!isModuleTarget} onclick={() => switchTargetKind('bot')}>봇</button>
                    <button type="button" class:active={isModuleTarget} onclick={() => switchTargetKind('module')}>모듈</button>
                </div>
                {#if isModuleTarget}
                    <select class="og-target-select" bind:value={pickedModuleId}>
                        {#each DBState.db.modules as m, mIdx ((m.id || 'm') + ':' + mIdx)}
                            <option value={m.id}>
                                {enabledModuleIds.has(m.id) ? '● ' : '○ '}{m.name}
                            </option>
                        {/each}
                    </select>
                {:else}
                    <select class="og-target-select" bind:value={pickedCharIdx}>
                        {#each DBState.db.characters as c, idx ((c.chaId || 'c') + ':' + idx)}
                            {#if c.type === 'character'}
                                <option value={idx}>{c.name}</option>
                            {/if}
                        {/each}
                    </select>
                {/if}
            </div>
            <div class="og-header-right">
                {#if undoCount > 0}
                    <button type="button" class="og-ghost-btn" onclick={performUndo}>되돌리기({undoCount})</button>
                {/if}
                <button type="button" class="og-ghost-btn" aria-label="닫기" onclick={handleClose}>✕</button>
            </div>
        </header>

        <!-- Fixed 4 Underline Tabs (Never clipped by horizontal scroll!) -->
        <nav class="og-underline-nav">
            <button type="button" class:active={topTabKind === 'lore'} onclick={() => switchTopTab('lore')}>로어북</button>
            <button type="button" class:active={topTabKind === 'regex'} onclick={() => switchTopTab('regex')}>정규식</button>
            {#if !isModuleTarget}
                <button type="button" class:active={topTabKind === 'chats'} onclick={() => switchTopTab('chats')}>채팅방</button>
                <button type="button" class:active={topTabKind === 'hypa'} onclick={() => switchTopTab('hypa')}>요약</button>
            {/if}
        </nav>
    {/if}

    {#if activeMode === 'chatManager'}
        <div class="og-list">
            {#if targetChar}
                <div class="og-chat-tools">
                    <button type="button" class="og-chat-tool" disabled={chatPicked.length === 0} onclick={handleCopyChats}>
                        복사{chatPicked.length ? ` ${chatPicked.length}` : ''}
                    </button>
                    <button type="button" class="og-chat-tool" disabled={chatClipCount === 0} onclick={handlePasteChats}>
                        붙여넣기{chatClipCount ? ` ${chatClipCount}` : ''}
                    </button>
                    <button type="button" class="og-chat-tool" disabled={chatNameTidy.length === 0} onclick={handleTidyChatNames}>
                        이름 꼬리표 정리{chatNameTidy.length ? ` ${chatNameTidy.length}` : ''}
                    </button>
                </div>
                {#each targetChar.chats as chat, cIdx ((chat.id || 'chat') + ':' + cIdx)}
                    <div class="og-chat-row" class:og-chat-picked={chatPicked.includes(cIdx)}>
                        <div class="flex items-center justify-between gap-2">
                            <input
                                type="checkbox"
                                class="og-chat-check shrink-0"
                                checked={chatPicked.includes(cIdx)}
                                onchange={() => toggleChatPicked(cIdx)}
                                aria-label="복사할 채팅으로 고르기"
                            />
                            <input
                                class="og-line-input font-semibold"
                                type="text"
                                value={chat.name || `채팅 #${cIdx + 1}`}
                                oninput={(e) => {
                                    chat.name = e.currentTarget.value
                                    markCharacterDirtyByIndex(DBState.db.characters, pickedCharIdx)
                                }}
                            />
                            <button type="button" class="og-danger text-xs shrink-0" onclick={() => handleDeleteChat(cIdx)}>삭제</button>
                        </div>
                        <div class="flex items-center gap-2 text-xs mt-1.5">
                            <span class="og-muted shrink-0">페르소나 고정:</span>
                            <select
                                class="og-line-select flex-1"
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
                        <div class="og-chat-row">
                            <div class="flex items-center justify-between text-xs og-muted mb-1">
                                <span>요약 #{sIdx + 1}</span>
                                <span class="text-[#fcd34d]">{sum.isImportant ? '★ 중요' : ''}</span>
                            </div>
                            <textarea
                                class="og-area-input"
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
        <!-- SINGLE ULTRA-CLEAN 1-ROW HEADER BAR (Selection-aware & narrow-sidebar safe!) -->
        {#if selectMode}
            <div class="og-topbar og-topbar-select">
                <div class="flex items-center gap-2 min-w-0">
                    <button type="button" class="og-accent-btn whitespace-nowrap" onclick={selectAllVisible}>
                        {allVisibleSelected ? '전체 해제' : '전체 선택'}
                    </button>
                    {#if selectedIndices.size > 0 && !allVisibleSelected}
                        <button type="button" class="og-ghost-btn whitespace-nowrap" onclick={() => { selectedIndices = new Set() }}>
                            비우기
                        </button>
                    {/if}
                    <span class="text-xs font-bold text-[#9bb8ff] whitespace-nowrap">{selectedIndices.size}개</span>
                </div>
                <button type="button" class="og-ghost-btn font-bold text-textcolor whitespace-nowrap" onclick={cancelSelectMode}>
                    취소
                </button>
            </div>
        {:else}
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
                        <button type="button" class="og-ghost-btn" title="되돌리기" onclick={performUndo}>
                            <Undo2Icon size={13} />
                        </button>
                    {/if}
                    <button type="button" class="og-ghost-btn" class:active={searchOpen} title="검색" onclick={() => { searchOpen = !searchOpen; if (!searchOpen) { searchQuery = ''; globalSearchMode = false } }}>
                        <SearchIcon size={13} />
                    </button>
                    <button type="button" class="og-accent-btn whitespace-nowrap" onclick={isRegexMode ? handleAddRegex : handleAddLore} disabled={hydratingChat}>
                        +추가
                    </button>
                    <button
                        type="button"
                        class="og-ghost-btn whitespace-nowrap"
                        onclick={() => {
                            selectMode = true
                            swipedRowKey = null
                        }}
                    >
                        선택
                    </button>
                    <button type="button" class="og-ghost-btn whitespace-nowrap" onclick={() => { showToolsSheet = true }}>
                        도구
                    </button>
                    {#if !fullscreen}
                        <button
                            type="button"
                            class="og-ghost-btn"
                            title="전체 화면으로 정리의 신 열기"
                            onclick={() => { minirisuPanels.organizeGod = true }}
                        >
                            <Maximize2Icon size={13} />
                        </button>
                    {/if}
                </div>
            </div>
        {/if}

        <!-- Expandable Underline Search Row (with Current vs Global toggle) -->
        {#if searchOpen}
            <div class="og-search-row">
                <input
                    type="text"
                    placeholder={globalSearchMode ? '모든 봇·모듈 전체 검색...' : (isRegexMode ? '정규식 이름·패턴 검색...' : '로어 제목·키워드·내용 검색...')}
                    bind:value={searchQuery}
                />
                <button
                    type="button"
                    class="og-scope-badge"
                    class:active={globalSearchMode}
                    onclick={() => { globalSearchMode = !globalSearchMode }}
                >
                    {globalSearchMode ? '전체 봇·모듈' : '현재 목록'}
                </button>
                {#if searchQuery}
                    <button type="button" class="og-ghost-btn" onclick={() => { searchQuery = '' }}>✕</button>
                {/if}
            </div>
        {/if}

        <!-- Unified Scope & Folder/Stage Dropdown -->
        {#if filterMenuOpen}
            <div class="og-dropdown">
                {#if !isRegexMode && !isModuleTarget}
                    <div class="og-dd-scope-row">
                        <button type="button" class:active={activeMode === 'charLore'} onclick={() => { activeMode = 'charLore'; filterMenuOpen = false }}>
                            봇 전체 로어 ({targetChar?.globalLore?.filter((x) => x && !isLoreFolder(x)).length ?? 0})
                        </button>
                        <button type="button" class:active={activeMode === 'chatLore'} onclick={() => { activeMode = 'chatLore'; filterMenuOpen = false }}>
                            현재 채팅 로어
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
                {:else}
                    <div class="og-dd-sec">
                        <button type="button" class="og-dd-row" class:active={activeFolderKey === '__all__'} onclick={() => { activeFolderKey = '__all__'; filterMenuOpen = false }}>
                            <span>전체 폴더 보기</span>
                            {#if activeFolderKey === '__all__'}<span>✓</span>{/if}
                        </button>
                        <button type="button" class="og-dd-row" class:active={activeFolderKey === '__unfiled__'} onclick={() => { activeFolderKey = '__unfiled__'; filterMenuOpen = false }}>
                            <span>미분류</span>
                            {#if activeFolderKey === '__unfiled__'}<span>✓</span>{/if}
                        </button>
                        {#each loreFolders as f, fIdx ((f.key || 'f') + ':' + fIdx)}
                            <button type="button" class="og-dd-row" class:active={activeFolderKey === f.key} onclick={() => { activeFolderKey = f.key; filterMenuOpen = false }}>
                                <span>📁 {f.name}</span>
                                {#if activeFolderKey === f.key}<span>✓</span>{/if}
                            </button>
                        {/each}
                    </div>
                    <div class="og-dd-foot">
                        <button type="button" class="og-link-accent" onclick={() => { filterMenuOpen = false; handleAddFolder() }}>+ 새 폴더 추가</button>
                        {#if loreFolders.length > 0}
                            <button type="button" class="og-ghost-btn" onclick={() => { filterMenuOpen = false; showFolderManageSheet = true }}>폴더 관리</button>
                        {/if}
                    </div>
                {/if}
            </div>
        {/if}

        {#if toastText}
            <div class="og-toast">{toastText}</div>
        {/if}

        <!-- ZERO-CARD EDITORIAL INDEX LIST (Lore Keyword Chips vs Regex Stage Pipeline + Left Swipe!) -->
        <div class="og-list" class:has-dock={selectMode}>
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
                            <div class="og-hit" style="border-left: 3px solid {regexStageColor(hit.script.type)};">
                                <div class="og-hit-head">
                                    <span>{hit.moduleEnabled ? '● ' : ''}{hit.targetName}</span>
                                    <span style="color: {regexStageColor(hit.script.type)};">{REGEX_TYPE_LABELS[hit.script.type] ?? hit.script.type}</span>
                                </div>
                                <div class="og-hit-title">{hit.script.comment || '이름 없는 정규식'}</div>
                                <div class="og-code-in">{hit.script.in}</div>
                            </div>
                        {/each}
                    {/if}
                {:else if globalLoreHits.length === 0}
                    <div class="og-empty">일치하는 로어북이 없어요</div>
                {:else}
                    {#each globalLoreHits as hit (hit.scope + ':' + hit.targetId + ':' + hit.index)}
                        <div class="og-hit" style="border-left: 3px solid {hit.entry.alwaysActive ? '#6ee7b7' : '#64748b'};">
                            <div class="og-hit-head">
                                <span>{hit.moduleEnabled ? '● ' : ''}{hit.targetName}</span>
                                <span class={hit.entry.alwaysActive ? 'text-[#6ee7b7]' : 'og-muted'}>{hit.entry.alwaysActive ? '● 상시' : '키워드'}</span>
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
                        {@const rKey = `rx:${index}`}
                        {@const isOpen = expandedIndex === index}
                        {@const isSel = selectedIndices.has(index)}
                        {@const stageCol = regexStageColor(item.type)}
                        {@const tx = rowTranslateX(rKey)}
                        <div class="og-swipe-wrap" class:selected={isSel}>
                            <!-- Underlying Right Action Tray (Revealed on Left Swipe or ⋯) -->
                            <div class="og-swipe-tray">
                                <button type="button" class="og-tray-btn" onclick={() => handleDuplicateSingleRegex(index)}>복제</button>
                                <button type="button" class="og-tray-btn text-[#9bb8ff]" onclick={() => handleToggleRegexDisabled(index)}>
                                    {item.type === 'disabled' ? '켜기' : '끄기'}
                                </button>
                                <button type="button" class="og-tray-btn og-tray-danger" onclick={() => handleDeleteSingleRegex(index)}>삭제</button>
                            </div>

                            <!-- Foreground Sliding Row -->
                            <div
                                class="og-swipe-fg og-regex-row"
                                class:og-disabled-row={item.type === 'disabled'}
                                style="transform: translateX({tx}px); border-left: 3px solid {stageCol};"
                                ontouchstart={(e) => onRowTouchStart(e, rKey)}
                                ontouchmove={(e) => onRowTouchMove(e, rKey)}
                                ontouchend={() => onRowTouchEnd(rKey)}
                                ontouchcancel={() => onRowTouchEnd(rKey)}
                            >
                                {#if selectMode}
                                    <button type="button" class="og-check" class:checked={isSel} onclick={() => toggleSelect(index)}>{isSel ? '✓' : ''}</button>
                                {/if}
                                <button
                                    type="button"
                                    class="og-row-hit"
                                    onclick={() => {
                                        if (swipeJustEnded) return
                                        if (swipedRowKey === rKey) { swipedRowKey = null; return }
                                        if (selectMode) { toggleSelect(index); return }
                                        expandedIndex = isOpen ? null : index
                                    }}
                                >
                                    <div class="og-row-top">
                                        <span class="og-row-title" class:line-through={item.type === 'disabled'}>
                                            {item.comment || item.in || `정규식 #${index + 1}`}
                                        </span>
                                        <span class="og-stage-tag" style="color: {stageCol}; background: {stageCol}1c;">
                                            {REGEX_TYPE_LABELS[item.type] ?? item.type}
                                        </span>
                                    </div>
                                    <div class="og-code-stack">
                                        <div class="og-code-in"><span>IN</span>{item.in || '(비어 있음)'}</div>
                                        <div class="og-code-out"><span>OUT</span>{item.out ? item.out.replace(/\s+/g, ' ').slice(0, 90) : '(삭제)'}</div>
                                    </div>
                                </button>
                                {#if !selectMode}
                                    <button type="button" class="og-more-dots" aria-label="빠른 동작" onclick={() => toggleSwipeRow(rKey)}>⋯</button>
                                {/if}
                            </div>
                        </div>

                        {#if isOpen && !selectMode}
                            <div class="og-drawer">
                                <div class="og-drawer-bar">
                                    <div class="flex items-center gap-3">
                                        <button type="button" class="og-ghost-btn" onclick={() => handleMoveRegex(index, -1)}>위로 ↑</button>
                                        <button type="button" class="og-ghost-btn" onclick={() => handleMoveRegex(index, 1)}>아래로 ↓</button>
                                        <button type="button" class="og-link-accent" onclick={() => { showTraceSheet = true; void runRealTrace() }}>▶ 추적</button>
                                    </div>
                                    <div class="flex items-center gap-3">
                                        <button type="button" class="og-ghost-btn" onclick={() => handleDuplicateSingleRegex(index)}>복제</button>
                                        <button type="button" class="og-danger text-xs font-semibold" onclick={() => handleDeleteSingleRegex(index)}>삭제</button>
                                    </div>
                                </div>
                                <label class="og-field">
                                    <span>이름</span>
                                    <input class="og-line-input" type="text" value={item.comment} oninput={(e) => { item.comment = e.currentTarget.value; markCurrentDirty() }} />
                                </label>
                                <div class="og-field-row">
                                    <label class="og-field flex-1">
                                        <span>실행 단계</span>
                                        <select class="og-line-select" value={item.type} onchange={(e) => { item.type = e.currentTarget.value; markCurrentDirty() }}>
                                            {#each Object.entries(REGEX_TYPE_LABELS) as [k, l] (k)}
                                                <option value={k}>{l}</option>
                                            {/each}
                                        </select>
                                    </label>
                                    <label class="og-field w-24">
                                        <span>플래그</span>
                                        <input class="og-line-input" type="text" value={item.flag ?? 'g'} oninput={(e) => { item.flag = e.currentTarget.value; item.ableFlag = true; markCurrentDirty() }} />
                                    </label>
                                </div>
                                <label class="og-field">
                                    <span>IN (찾을 정규식)</span>
                                    <textarea class="og-area-input font-mono" rows="2" value={item.in} oninput={(e) => { item.in = e.currentTarget.value; markCurrentDirty() }}></textarea>
                                </label>
                                <label class="og-field">
                                    <span>OUT (바꿀 내용)</span>
                                    <textarea class="og-area-input font-mono" rows="3" value={item.out} oninput={(e) => { item.out = e.currentTarget.value; markCurrentDirty() }}></textarea>
                                </label>
                            </div>
                        {/if}
                    {/each}
                {/if}
            {:else if filteredLore.length === 0 && loreFolders.length === 0}
                <div class="og-empty">로어북 항목이 없어요</div>
            {:else}
                {#snippet loreEntryRow(index: number, item: loreBook)}
                    {@const lKey = `lr:${index}`}
                    {@const isOpen = expandedIndex === index}
                    {@const isSel = selectedIndices.has(index)}
                    {@const tx = rowTranslateX(lKey)}
                    <div class="og-swipe-wrap" class:selected={isSel}>
                        <div class="og-swipe-tray">
                            <button type="button" class="og-tray-btn" onclick={() => handleDuplicateSingleLore(index)}>복제</button>
                            <button type="button" class="og-tray-btn text-[#9bb8ff]" onclick={() => { swipedRowKey = null; handleJumpLorePosition(index) }}>순서</button>
                            <button type="button" class="og-tray-btn og-tray-danger" onclick={() => handleDeleteSingleLore(index)}>삭제</button>
                        </div>

                        <div
                            class="og-swipe-fg og-lore-row"
                            role="group"
                            style="transform: translateX({tx}px); border-left: 3px solid {item.alwaysActive ? '#6ee7b7' : '#64748b'};"
                            ontouchstart={(e) => onRowTouchStart(e, lKey)}
                            ontouchmove={(e) => onRowTouchMove(e, lKey)}
                            ontouchend={() => onRowTouchEnd(lKey)}
                            ontouchcancel={() => onRowTouchEnd(lKey)}
                        >
                            {#if selectMode}
                                <button type="button" class="og-check" class:checked={isSel} onclick={() => toggleSelect(index)}>{isSel ? '✓' : ''}</button>
                            {/if}
                            <button
                                type="button"
                                class="og-row-hit"
                                onclick={() => {
                                    if (swipeJustEnded) return
                                    if (swipedRowKey === lKey) { swipedRowKey = null; return }
                                    if (selectMode) { toggleSelect(index); return }
                                    expandedIndex = isOpen ? null : index
                                }}
                            >
                                <div class="og-row-top">
                                    <div class="flex items-center gap-1.5 min-w-0">
                                        <span class="og-order-mono">#{item.insertorder}</span>
                                        <span class="og-row-title">{item.comment || item.key || `로어 #${index + 1}`}</span>
                                        {#if hasCbsConditional(item.content)}
                                            {@const cbsStat = evaluateCbsConditionPreview(item.content, { chara: targetChar ?? (DBState.db.characters?.[$selectedCharID] ?? null) })}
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
                                    <span
                                        class="og-status-text"
                                        class:always={item.alwaysActive}
                                        role="button"
                                        tabindex="0"
                                        onclick={(e) => {
                                            e.stopPropagation()
                                            item.alwaysActive = !item.alwaysActive
                                            markCurrentDirty()
                                        }}
                                        onkeydown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault()
                                                e.stopPropagation()
                                                item.alwaysActive = !item.alwaysActive
                                                markCurrentDirty()
                                            }
                                        }}
                                    >
                                        {item.alwaysActive ? '● 상시' : '키워드'}
                                    </span>
                                </div>
                            </button>
                            {#if !selectMode}
                                <button type="button" class="og-more-dots" aria-label="빠른 동작" onclick={() => toggleSwipeRow(lKey)}>⋯</button>
                            {/if}
                        </div>
                    </div>

                    {#if isOpen && !selectMode}
                        <div class="og-drawer">
                            <div class="og-drawer-bar">
                                <div class="flex items-center gap-2.5 flex-wrap">
                                    <button type="button" class="og-link-accent whitespace-nowrap" onclick={() => { item.alwaysActive = !item.alwaysActive; markCurrentDirty() }}>
                                        {item.alwaysActive ? '● 상시 활성' : '○ 키워드 활성'}
                                    </button>
                                    <button type="button" class="og-ghost-btn whitespace-nowrap" onclick={() => handleJumpLorePosition(index)}>순서 #{item.insertorder}</button>
                                    <button type="button" class="og-ghost-btn" onclick={() => handleMoveLore(index, -1)}>↑</button>
                                    <button type="button" class="og-ghost-btn" onclick={() => handleMoveLore(index, 1)}>↓</button>
                                </div>
                                <div class="flex items-center gap-2.5 shrink-0">
                                    <button type="button" class="og-ghost-btn whitespace-nowrap" onclick={() => handleDuplicateSingleLore(index)}>복제</button>
                                    <button type="button" class="og-danger text-xs font-semibold whitespace-nowrap" onclick={() => handleDeleteSingleLore(index)}>삭제</button>
                                </div>
                            </div>

                            <label class="og-field">
                                <span>이름 (Comment)</span>
                                <input class="og-line-input" type="text" value={item.comment} oninput={(e) => { item.comment = e.currentTarget.value; markCurrentDirty() }} />
                            </label>
                            <div class="og-field-row">
                                <label class="og-field flex-1">
                                    <span>모드 (Mode)</span>
                                    <select class="og-line-select" value={item.mode ?? 'normal'} onchange={(e) => { item.mode = e.currentTarget.value as loreBook['mode']; markCurrentDirty() }}>
                                        <option value="normal">일반 (normal)</option>
                                        <option value="constant">상시 (constant)</option>
                                        <option value="multiple">다중 (multiple)</option>
                                        <option value="child">자식 (child)</option>
                                    </select>
                                </label>
                                <label class="og-field w-16">
                                    <span>순서</span>
                                    <input class="og-line-input" type="number" value={item.insertorder} oninput={(e) => { item.insertorder = Number(e.currentTarget.value) || 0; markCurrentDirty() }} />
                                </label>
                                <label class="og-field w-16">
                                    <span>확률(%)</span>
                                    <input class="og-line-input" type="number" min="0" max="100" placeholder="100" value={item.activationPercent ?? ''} oninput={(e) => {
                                        const v = e.currentTarget.value.trim()
                                        item.activationPercent = v === '' ? undefined : Math.max(0, Math.min(100, Number(v) || 0))
                                        markCurrentDirty()
                                    }} />
                                </label>
                            </div>

                            {#if !item.alwaysActive}
                                <label class="og-field">
                                    <span>활성 키 (쉼표로 구분)</span>
                                    <input class="og-line-input" type="text" value={item.key} oninput={(e) => { item.key = e.currentTarget.value; markCurrentDirty() }} />
                                </label>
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
                                    <span>폴더</span>
                                    <select class="og-line-select" value={item.folder ?? ''} onchange={(e) => {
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
                                <textarea class="og-area-input" rows="5" value={item.content} oninput={(e) => { item.content = e.currentTarget.value; markCurrentDirty() }}></textarea>
                            </label>
                            <CbsConditionPreview
                                content={item.content}
                                chara={targetChar ?? (DBState.db.characters?.[$selectedCharID] ?? null)}
                            />
                        </div>
                    {/if}
                {/snippet}

                {#if activeFolderKey === '__all__'}
                    {#if groupedLoreSections.folders.length === 0 && groupedLoreSections.unfiled.length === 0}
                        <div class="og-empty">일치하는 로어북 항목이 없어요</div>
                    {:else}
                        {#each groupedLoreSections.folders as grp, gIdx ((grp.folder.key || 'gf') + ':' + gIdx)}
                            {@const fOpen = isLoreFolderExpanded(grp.folder.key)}
                            {@const allFolderSel = grp.items.length > 0 && grp.items.every((x) => selectedIndices.has(x.index))}
                            <div class="og-folder-block">
                                <div class="og-folder-header">
                                    {#if selectMode}
                                        <button
                                            type="button"
                                            class="og-check"
                                            class:checked={allFolderSel}
                                            title="이 폴더 전체 선택/해제"
                                            onclick={() => toggleSelectFolderItems(grp.items)}
                                        >
                                            {allFolderSel ? '✓' : ''}
                                        </button>
                                    {/if}
                                    <button
                                        type="button"
                                        class="og-folder-trigger"
                                        onclick={() => toggleLoreFolderExpanded(grp.folder.key)}
                                    >
                                        <span class="text-[11px] text-[#fcd34d] shrink-0">{fOpen ? '▾' : '▸'}</span>
                                        {#if fOpen}
                                            <FolderOpenIcon size={14} class="text-[#fcd34d] shrink-0" />
                                        {:else}
                                            <FolderIcon size={14} class="text-[#fcd34d] shrink-0" />
                                        {/if}
                                        <span class="og-folder-title truncate">{grp.folder.name}</span>
                                        <span class="og-folder-count">{grp.items.length}</span>
                                    </button>
                                    {#if !selectMode}
                                        <button
                                            type="button"
                                            class="og-status-text"
                                            class:always={grp.folder.alwaysActive}
                                            title="폴더 전체 상시/키워드 전환"
                                            onclick={() => handleToggleLoreFolderAlwaysActive(grp.folder.index)}
                                        >
                                            {grp.folder.alwaysActive ? '● 상시' : '폴더'}
                                        </button>
                                    {/if}
                                </div>
                                {#if fOpen}
                                    <div class="og-folder-children">
                                        {#if grp.items.length === 0}
                                            <div class="py-3 px-4 text-xs og-muted">비어 있는 폴더예요</div>
                                        {:else}
                                            {#each grp.items as { index, item } (index)}
                                                {@render loreEntryRow(index, item)}
                                            {/each}
                                        {/if}
                                    </div>
                                {/if}
                            </div>
                        {/each}

                        {#each groupedLoreSections.unfiled as { index, item } (index)}
                            {@render loreEntryRow(index, item)}
                        {/each}
                    {/if}
                {:else}
                    {#if filteredLore.length === 0}
                        <div class="og-empty">이 폴더에 항목이 없어요</div>
                    {:else}
                        {#each filteredLore as { index, item } (index)}
                            {@render loreEntryRow(index, item)}
                        {/each}
                    {/if}
                {/if}
            {/if}
        </div>

        <!-- BOTTOM THUMB DOCK FOR MULTI-SELECT (270px Safe, Zero Text Wrap!) -->
        {#if selectMode}
            <div class="og-thumb-dock" class:og-dock-fixed={fullscreen}>
                <div class="og-dock-grid" class:cols-4={!isRegexMode} class:cols-2={isRegexMode}>
                    {#if !isRegexMode}
                        <button type="button" class="text-[#6ee7b7]" onclick={() => handleBulkToggleAlwaysActive(true)} disabled={selectedIndices.size === 0}>상시로</button>
                        <button type="button" onclick={() => handleBulkToggleAlwaysActive(false)} disabled={selectedIndices.size === 0}>키워드</button>
                    {/if}
                    <button type="button" onclick={handleCopySelected} disabled={selectedIndices.size === 0}>복사</button>
                    <button type="button" class="og-danger" onclick={isRegexMode ? handleDeleteSelectedRegex : handleDeleteSelectedLore} disabled={selectedIndices.size === 0}>삭제</button>
                </div>
            </div>
        {/if}
    {/if}

    <!-- Secondary Tools Sheet (Tucks all clutter cleanly away!) -->
    {#if showToolsSheet}
        <BackLayer onback={() => { showToolsSheet = false }} />
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="og-sheet-backdrop" onclick={() => { showToolsSheet = false }}>
            <div class="og-sheet" onclick={(e) => e.stopPropagation()}>
                <div class="og-sheet-head">
                    <h3>정리의 신 도구</h3>
                    <button type="button" class="og-ghost-btn" onclick={() => { showToolsSheet = false }}>✕</button>
                </div>
                <div class="og-tool-list">
                    {#if (isRegexMode ? regexClipCount : loreClipCount) > 0}
                        <button type="button" class="og-tool-row og-tool-hl" onclick={() => { showToolsSheet = false; handlePaste() }}>
                            <span>복사한 항목 붙여넣기 ({isRegexMode ? regexClipCount : loreClipCount}개)</span>
                            <small>폴더 구조 보존</small>
                        </button>
                    {/if}
                    {#if isRegexMode}
                        <button type="button" class="og-tool-row og-tool-hl" onclick={() => { showToolsSheet = false; showTraceSheet = true; void runRealTrace() }}>
                            <span>실제 채팅 문장으로 정규식 추적 테스트</span>
                            <small>단계별 검증</small>
                        </button>
                    {:else}
                        <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; handleDedupeLore() }}>
                            <span>중복 로어 항목 자동 정리</span>
                            <small>같은 키·내용 점검</small>
                        </button>
                        {#if loreFolders.length > 0}
                            <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; showFolderManageSheet = true }}>
                                <span>로어북 폴더 관리</span>
                                <small>{loreFolders.length}개 폴더</small>
                            </button>
                        {/if}
                    {/if}
                    <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; showConflictSheet = true }}>
                        <span>켜진 모듈 간 충돌 점검</span>
                        <small>겹치는 키워드·정규식</small>
                    </button>
                    <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; showImportFromSheet = true }}>
                        <span>다른 봇 · 모듈에서 가져오기</span>
                        <small>폴더 유지 복사</small>
                    </button>
                    <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; handleExportJson() }}>
                        <span>JSON 파일로 내보내기</span>
                        <small>Risu 표준 호환</small>
                    </button>
                    <button type="button" class="og-tool-row" onclick={() => { showToolsSheet = false; handleImportJson() }}>
                        <span>JSON 파일 불러오기</span>
                        <small>끊어진 폴더 정리</small>
                    </button>
                </div>
            </div>
        </div>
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
                    <button type="button" class="og-ghost-btn" onclick={() => { showFolderManageSheet = false }}>✕</button>
                </div>
                <div class="og-tool-list">
                    {#each loreFolders as f, fIdx ((f.key || 'f') + ':' + fIdx)}
                        <div class="og-folder-row">
                            <span class="flex-1 text-xs truncate">📁 {f.name}</span>
                            <button type="button" class="og-ghost-btn" onclick={() => handleToggleLoreFolderAlwaysActive(f.index)}>
                                {f.alwaysActive ? '● 상시' : '키워드'}
                            </button>
                            <button type="button" class="og-ghost-btn" onclick={() => handleRenameLoreFolder(f.index)}>이름</button>
                            <button type="button" class="og-danger text-xs px-1" onclick={() => handleDeleteLoreFolder(f.index)}>삭제</button>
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
                    <button type="button" class="og-ghost-btn" onclick={() => { showImportFromSheet = false }}>✕</button>
                </div>
                <div class="og-tool-list">
                    <div class="og-import-label">모듈</div>
                    {#each DBState.db.modules ?? [] as m, mIdx ((m.id || 'm') + ':' + mIdx)}
                        <button type="button" class="og-tool-row" onclick={() => handleImportFromOther('module', m.id)}>
                            <span>{m.name}</span>
                            <small>{isRegexMode ? (m.regex?.length ?? 0) : (m.lorebook?.length ?? 0)}개</small>
                        </button>
                    {/each}
                    <div class="og-import-label">캐릭터</div>
                    {#each DBState.db.characters ?? [] as c, ci ((c.chaId || 'c') + ':' + ci)}
                        {#if c.type === 'character'}
                            <button type="button" class="og-tool-row" onclick={() => handleImportFromOther('char', ci)}>
                                <span>{c.name}</span>
                                <small>{isRegexMode ? (c.customscript?.length ?? 0) : (c.globalLore?.length ?? 0)}개</small>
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
                    <h3>실제 정규식 단계별 추적기</h3>
                    <button type="button" class="og-ghost-btn" onclick={() => { showTraceSheet = false }}>✕</button>
                </div>
                <div class="og-field-row">
                    <select class="og-line-select flex-1" bind:value={traceType} onchange={() => void runRealTrace()}>
                        <option value="editdisplay">화면 표시 (editdisplay)</option>
                        <option value="editoutput">출력문 (editoutput)</option>
                        <option value="editinput">입력문 (editinput)</option>
                        <option value="editprocess">요청문 (editprocess)</option>
                        <option value="edittrans">번역문 (edittrans)</option>
                    </select>
                    <select class="og-line-select flex-1" bind:value={traceScope} onchange={() => void runRealTrace()}>
                        <option value="current">현재 목록만</option>
                        <option value="full">실제 전체 순서(프리셋+봇+모듈)</option>
                    </select>
                </div>
                {#if (targetChar ?? DBState.db.characters?.[$selectedCharID])?.chats?.[0]?.message?.length}
                    {@const c = targetChar ?? DBState.db.characters?.[$selectedCharID]}
                    {@const msgs = c?.chats?.[c.chatPage ?? 0]?.message ?? []}
                    <div class="flex items-center gap-2 overflow-x-auto text-xs">
                        <span class="og-muted shrink-0">최근 채팅:</span>
                        {#each msgs.slice(-4) as m, offset}
                            {@const realIdx = msgs.length - Math.min(4, msgs.length) + offset}
                            <button type="button" class="og-link-accent shrink-0" onclick={() => loadRecentMessageIntoTracer(realIdx)}>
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
                    <button type="button" class="og-ghost-btn" onclick={() => { showConflictSheet = false }}>✕</button>
                </div>
                {#if moduleConflicts.length === 0}
                    <div class="og-empty">켜진 모듈들 사이에 겹치는 로어 키나 중복 정규식이 없어요!</div>
                {:else}
                    <div class="og-tool-list">
                        {#each moduleConflicts.slice(0, 40) as c, cIdx (c.kind + ':' + c.signature + ':' + cIdx)}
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
</div>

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
        gap: 8px;
        padding: 10px 14px 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        background: rgba(0, 0, 0, 0.16);
        flex-shrink: 0;
    }
    .og-header-left { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; }
    .og-header-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .og-title { font-weight: 800; font-size: 14px; flex-shrink: 0; }
    .og-scope-switch { display: flex; gap: 6px; font-size: 11.5px; flex-shrink: 0; }
    .og-scope-switch button { color: var(--risu-theme-textcolor2, #7c8496); padding: 2px 3px; border-bottom: 1.5px solid transparent; }
    .og-scope-switch button.active { color: #9bb8ff; font-weight: 700; border-bottom-color: #9bb8ff; }
    .og-target-select {
        flex: 1; min-width: 0; max-width: 170px; background: transparent; border: 0;
        border-bottom: 1px solid rgba(255, 255, 255, 0.15); color: var(--risu-theme-textcolor, #eef1f7);
        font-size: 12px; padding: 2px 4px; outline: none;
    }
    .og-target-select option { background: #161922; color: #eef1f7; }

    .og-underline-nav {
        display: flex;
        gap: 16px;
        padding: 0 14px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        background: rgba(0, 0, 0, 0.1);
        font-size: 12.5px;
        flex-shrink: 0;
    }
    .og-underline-nav button {
        padding: 9px 2px;
        color: var(--risu-theme-textcolor2, #7c8496);
        border-bottom: 2px solid transparent;
        font-weight: 600;
    }
    .og-underline-nav button.active {
        color: #ffffff;
        font-weight: 700;
        border-bottom-color: #9bb8ff;
    }

    /* Single Ultra-Clean Top Bar */
    .og-topbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 8px 4px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        flex-shrink: 0;
        white-space: nowrap;
    }
    .og-topbar-select {
        background: rgba(155, 184, 255, 0.08);
        border-bottom-color: rgba(155, 184, 255, 0.3);
    }
    .og-fullscreen .og-topbar { padding: 9px 14px; }
    .og-scope-trigger {
        display: flex; align-items: center; gap: 5px; font-size: 13px; font-weight: 700;
        color: var(--risu-theme-textcolor, #eef1f7); min-width: 0;
    }
    .og-caret { font-size: 10px; color: var(--risu-theme-textcolor2, #8d96a8); }
    .og-top-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .og-ghost-btn { font-size: 12px; color: var(--risu-theme-textcolor2, #aeb6c7); padding: 3px 4px; }
    .og-ghost-btn:hover, .og-ghost-btn.active { color: #ffffff; font-weight: 700; }
    .og-accent-btn { font-size: 12px; font-weight: 700; color: #b8ceff; padding: 3px 6px; border-bottom: 1.5px solid rgba(184, 206, 255, 0.55); }
    .og-link-accent { font-size: 12px; font-weight: 700; color: #9bb8ff; }
    .og-danger { color: #f87171; }
    .og-muted { color: var(--risu-theme-textcolor2, #8d96a8); }

    .og-search-row {
        display: flex; align-items: center; gap: 8px; padding: 7px 10px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1); background: rgba(255, 255, 255, 0.02);
    }
    .og-search-row input { flex: 1; min-width: 0; background: transparent; border: 0; outline: none; color: #eef1f7; font-size: 12.5px; }
    .og-scope-badge {
        font-size: 11px; padding: 2px 7px; border-bottom: 1.5px solid rgba(255, 255, 255, 0.2);
        color: #9aa2b2; flex-shrink: 0;
    }
    .og-scope-badge.active { color: #9bb8ff; border-bottom-color: #9bb8ff; font-weight: 700; }

    .og-dropdown {
        background: rgba(18, 21, 29, 0.96);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        border-bottom: 1px solid rgba(255, 255, 255, 0.14);
        font-size: 12.5px;
    }
    .og-dd-scope-row {
        display: flex; gap: 16px; padding: 9px 14px; border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .og-dd-scope-row button { color: #8d96a8; font-weight: 600; }
    .og-dd-scope-row button.active { color: #9bb8ff; font-weight: 700; }
    .og-dd-sec { padding: 4px 0; border-bottom: 1px solid rgba(255, 255, 255, 0.07); }
    .og-dd-row { width: 100%; display: flex; align-items: center; justify-content: space-between; padding: 8px 14px; text-align: left; color: #d5dbe7; }
    .og-dd-row.active { color: #9bb8ff; font-weight: 700; }
    .og-dd-foot { display: flex; align-items: center; justify-content: space-between; padding: 8px 14px; }
    .og-stage-dot { width: 7px; height: 7px; border-radius: 999px; flex-shrink: 0; }

    .og-toast { padding: 7px 12px; font-size: 12px; background: rgba(122, 162, 247, 0.15); border-bottom: 1px solid rgba(122, 162, 247, 0.25); }

    .og-list { flex: 1; overflow-y: auto; display: block; min-height: 140px; }
    .og-list.has-dock { padding-bottom: 64px; }
    .og-empty { padding: 32px 12px; text-align: center; font-size: 12.5px; color: var(--risu-theme-textcolor2, #8d96a8); }

    /* Collapsible Folder Block */
    .og-folder-block {
        border-bottom: 1px solid rgba(255, 255, 255, 0.075);
    }
    .og-folder-header {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 8px 8px 8px 10px;
        background: rgba(252, 211, 77, 0.05);
        border-left: 3px solid rgba(252, 211, 77, 0.65);
    }
    .og-folder-trigger {
        flex: 1;
        min-width: 0;
        display: flex;
        align-items: center;
        gap: 6px;
        text-align: left;
    }
    .og-folder-title {
        font-size: 12.5px;
        font-weight: 700;
        color: #fef3c7;
    }
    .og-folder-count {
        font-size: 10.5px;
        font-weight: 700;
        color: #fcd34d;
        padding: 0 5px;
        background: rgba(252, 211, 77, 0.14);
        flex-shrink: 0;
    }
    .og-folder-children {
        margin-left: 8px;
        border-left: 1.5px solid rgba(252, 211, 77, 0.25);
        background: rgba(255, 255, 255, 0.012);
    }

    /* Swipe-to-Reveal Wrapper */
    .og-swipe-wrap {
        position: relative;
        overflow: hidden;
        flex-shrink: 0;
        border-bottom: 1px solid rgba(255, 255, 255, 0.055);
    }
    .og-swipe-wrap.selected { background: rgba(122, 162, 247, 0.09); }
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
    .og-tray-danger { background: rgba(244, 63, 94, 0.2); color: #fda4af; font-weight: 700; }

    .og-swipe-fg {
        position: relative;
        z-index: 1;
        background: var(--risu-theme-bgcolor, #14161c);
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 10px 6px 10px 10px;
        transition: transform 0.16s ease-out;
        touch-action: pan-y;
    }
    .og-disabled-row { opacity: 0.48; }
    .og-cbs-chip { font-size: 9.5px; font-weight: 700; padding: 1px 5px; border-radius: 4px; white-space: nowrap; flex-shrink: 0; letter-spacing: 0.02em; }
    .og-cbs-on { background: rgba(52, 211, 153, 0.16); border: 1px solid rgba(52, 211, 153, 0.4); color: #6ee7b7; }
    .og-cbs-off { background: rgba(148, 163, 184, 0.12); border: 1px solid rgba(148, 163, 184, 0.25); color: #94a3b8; }
    .og-row-hit { flex: 1; min-width: 0; text-align: left; display: flex; flex-direction: column; gap: 5px; }
    .og-row-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .og-order-mono { font-family: monospace; font-size: 10.5px; color: #6e7788; flex-shrink: 0; }
    .og-row-title { font-size: 13px; font-weight: 700; color: var(--risu-theme-textcolor, #eef1f7); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .og-status-text { font-size: 11px; color: #8d96a8; flex-shrink: 0; font-weight: 600; padding: 1px 4px; }
    .og-status-text.always { color: #6ee7b7; font-weight: 700; }
    .og-more-dots { padding: 4px 6px; font-size: 13px; color: #7c8496; flex-shrink: 0; }
    .og-more-dots:hover { color: #ffffff; }

    /* Regex Distinct Code Pipeline */
    .og-stage-tag { font-size: 10.5px; font-weight: 700; padding: 1px 7px; flex-shrink: 0; }
    .og-code-stack { display: flex; flex-direction: column; gap: 2px; font-family: monospace; font-size: 11px; }
    .og-code-in, .og-code-out {
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        background: rgba(0, 0, 0, 0.28); padding: 2px 6px;
    }
    .og-code-in { color: #fca5a5; }
    .og-code-out { color: #86efac; }
    .og-code-in span, .og-code-out span { color: #7c8496; margin-right: 6px; font-weight: 700; }

    .og-check {
        width: 18px; height: 18px; border: 1.5px solid rgba(255, 255, 255, 0.35);
        display: inline-flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 800; flex-shrink: 0;
    }
    .og-check.checked { background: #9bb8ff; border-color: #9bb8ff; color: #10131a; }

    /* Inline Editorial Drawer */
    .og-drawer {
        padding: 10px 12px 14px;
        background: rgba(255, 255, 255, 0.025);
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        display: flex;
        flex-direction: column;
        gap: 10px;
    }
    .og-drawer-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding-bottom: 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.07);
        font-size: 11.5px;
    }
    .og-field { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: #8d96a8; }
    .og-field-row { display: flex; gap: 10px; }
    .og-check-grid { display: flex; flex-wrap: wrap; gap: 12px; }
    .og-check-label { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: #d5dbe7; }
    .og-line-input, .og-line-select {
        width: 100%; background: transparent; border: 0; border-bottom: 1px solid rgba(255, 255, 255, 0.18);
        padding: 5px 2px; font-size: 13px; color: #eef1f7; outline: none;
    }
    .og-line-input:focus, .og-line-select:focus { border-bottom-color: #9bb8ff; }
    .og-line-select option { background: #161922; color: #eef1f7; }
    .og-area-input {
        width: 100%; background: rgba(0, 0, 0, 0.26); border: 0; border-left: 2px solid rgba(155, 184, 255, 0.45);
        padding: 8px 10px; font-size: 12.5px; color: #eef1f7; outline: none; resize: vertical;
    }

    .og-chat-row { padding: 10px 12px; border-bottom: 1px solid rgba(255, 255, 255, 0.07); }
    .og-chat-row.og-chat-picked { background: rgba(155, 184, 255, 0.07); }
    .og-chat-check { width: 16px; height: 16px; accent-color: #9bb8ff; }
    .og-chat-tools {
        position: sticky; top: 0; z-index: 5;
        display: flex; flex-wrap: wrap; gap: 4px 14px; padding: 8px 12px;
        background: rgba(16, 19, 27, 0.94); border-bottom: 1px solid rgba(155, 184, 255, 0.22);
    }
    .og-chat-tool {
        padding: 4px 0; background: none; border: 0; border-bottom: 1px solid transparent;
        color: #c9d6ff; font-size: 12.5px;
    }
    .og-chat-tool:not(:disabled):active { border-bottom-color: #9bb8ff; }
    .og-chat-tool:disabled { color: rgba(201, 214, 255, 0.35); }

    .og-thumb-dock {
        position: sticky; bottom: 0; left: 0; right: 0; z-index: 25;
        background: rgba(16, 19, 27, 0.94); backdrop-filter: blur(18px);
        border-top: 1px solid rgba(155, 184, 255, 0.3);
        padding: 8px 10px calc(10px + env(safe-area-inset-bottom, 0px));
        font-size: 12px;
    }
    .og-dock-fixed { position: fixed; }
    .og-dock-grid { display: grid; gap: 5px; }
    .og-dock-grid.cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .og-dock-grid.cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .og-dock-grid button {
        padding: 6px 2px;
        font-size: 12px;
        font-weight: 700;
        text-align: center;
        white-space: nowrap;
        background: rgba(255, 255, 255, 0.055);
    }
    .og-dock-grid button:disabled { opacity: 0.35; }

    .og-hit { padding: 10px 12px; border-bottom: 1px solid rgba(255, 255, 255, 0.07); display: flex; flex-direction: column; gap: 4px; }
    .og-hit-head { display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: #8d96a8; }
    .og-hit-title { font-size: 13px; font-weight: 700; }
    .og-hit-sub { font-size: 11.5px; color: #8d96a8; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    .og-sheet-backdrop {
        position: fixed; inset: 0; z-index: 80; background: rgba(6, 8, 12, 0.62); backdrop-filter: blur(5px);
        display: flex; align-items: flex-end; justify-content: center;
    }
    .og-sheet {
        width: 100%; max-width: 560px; max-height: 82vh; overflow-y: auto;
        background: rgba(20, 23, 31, 0.95); backdrop-filter: blur(22px);
        border-top: 1px solid rgba(255, 255, 255, 0.15);
        padding: 14px 16px calc(18px + env(safe-area-inset-bottom, 0px));
        display: flex; flex-direction: column; gap: 10px; color: #eef1f7;
    }
    .og-sheet-tall { max-height: 88vh; }
    .og-sheet-head { display: flex; align-items: center; justify-content: space-between; padding-bottom: 6px; border-bottom: 1px solid rgba(255, 255, 255, 0.08); }
    .og-sheet-head h3 { font-size: 14px; font-weight: 700; margin: 0; }
    .og-tool-list { display: flex; flex-direction: column; }
    .og-tool-row {
        width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 11px 2px; border-bottom: 1px solid rgba(255, 255, 255, 0.065); font-size: 13px; text-align: left;
    }
    .og-tool-row small { font-size: 11px; color: #7c8496; }
    .og-tool-hl span { color: #9bb8ff; font-weight: 700; }
    .og-folder-row { display: flex; align-items: center; gap: 8px; padding: 9px 2px; border-bottom: 1px solid rgba(255, 255, 255, 0.065); }
    .og-import-label { font-size: 11px; font-weight: 700; color: #8d96a8; padding-top: 8px; }
    .og-conflict-row { padding: 9px 2px; border-bottom: 1px solid rgba(255, 255, 255, 0.065); display: flex; flex-direction: column; gap: 2px; }
    .og-primary-full {
        width: 100%; padding: 10px; background: rgba(142, 178, 255, 0.2); border: 1px solid rgba(142, 178, 255, 0.55);
        color: #eef1f7; font-size: 13px; font-weight: 700;
    }
    .og-primary-full:disabled { opacity: 0.4; }
    .og-trace-final { padding: 8px 10px; border-left: 2px solid #9bb8ff; background: rgba(0, 0, 0, 0.24); }
    .og-trace-steps { display: flex; flex-direction: column; gap: 6px; }
    .og-step { padding: 7px 9px; border-left: 2px solid rgba(255, 255, 255, 0.15); background: rgba(255, 255, 255, 0.02); }
    .og-step.matched { border-left-color: #6ee7b7; }
    .og-step.err { border-left-color: #f87171; }
    .og-step-head { display: flex; justify-content: space-between; font-size: 12px; font-weight: 600; }
    .og-pre { margin: 4px 0 0; font-size: 11px; white-space: pre-wrap; word-break: break-word; font-family: monospace; max-height: 120px; overflow-y: auto; }
</style>
