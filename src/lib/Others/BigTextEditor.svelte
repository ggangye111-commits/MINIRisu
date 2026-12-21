<script lang="ts">
    // Full-screen editor for any text box (opened from src/ts/gui/bigEditor.svelte.ts).
    // Features follow and surpass the canvus V2.1 plugin: multi-row wrap toolbar (no horizontal scroll)
    // with collapse toggle, select all / clear selection, undo/redo, case-sensitive & regex find/replace,
    // highlighter marks that stay on their words, a memo pad, code view, markdown clean-up, copy/paste.
    // Nothing reaches the original box until "적용". Colors come from the Risu theme.
    import {
        AArrowDownIcon, AArrowUpIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, ChevronUpIcon,
        ClipboardPasteIcon, CodeIcon, CopyIcon, EraserIcon, HighlighterIcon, LocateIcon, NotebookPenIcon,
        PlusIcon, Redo2Icon, RemoveFormattingIcon, ReplaceAllIcon, ReplaceIcon, SearchIcon,
        SquareDashedMousePointerIcon, TextCursorIcon, TextCursorInputIcon, Trash2Icon, Undo2Icon, XIcon
    } from "@lucide/svelte";
    import { onMount, tick } from "svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import {
        applyBigEditor,
        bigEditor,
        findMatchesWithOptions,
        replaceAllMatchesWithOptions,
        replaceSingleMatchWithOptions,
        requestCloseBigEditor
    } from "src/ts/gui/bigEditor.svelte";
    import {
        cleanMarkdown, EditHistory, highlightSyntax, markRanges, mergeRanges, relocateHighlights,
        replaceRange, type Highlight, type TextRange
    } from "src/ts/gui/bigEditorTools";

    // ---- saved settings, marks and memos (this device only) ----
    const FONT_KEY = 'minirisu_big_editor_font'
    const CODE_KEY = 'minirisu_big_editor_code'
    const TOOLBAR_COLLAPSED_KEY = 'minirisu_big_editor_toolbar_collapsed'
    const MARKS_KEY = 'minirisu_big_editor_highlights'
    const MEMOS_KEY = 'minirisu_big_editor_memos'
    const MAX_SAVED_MARK_SETS = 100

    interface Memo { id: number, name: string, content: string, open: boolean }

    function readJson<T>(key: string, fallback: T): T {
        try {
            const raw = localStorage.getItem(key)
            return raw ? JSON.parse(raw) as T : fallback
        } catch {
            return fallback
        }
    }
    function writeJson(key: string, value: unknown) {
        try { localStorage.setItem(key, JSON.stringify(value)) } catch (e) { console.warn('[BigTextEditor] could not save', key, e) }
    }

    let fontSize = $state(Math.min(28, Math.max(12, Number(localStorage.getItem(FONT_KEY)) || 16)))
    let codeMode = $state(localStorage.getItem(CODE_KEY) === '1')
    let toolbarCollapsed = $state(localStorage.getItem(TOOLBAR_COLLAPSED_KEY) === '1')
    let highlights: Highlight[] = $state(relocateHighlights(readJson<Record<string, Highlight[]>>(MARKS_KEY, {})[bigEditor.highlightKey] ?? [], bigEditor.value))
    let memos: Memo[] = $state(readJson<Memo[]>(MEMOS_KEY, []))
    let memoOpen = $state(false)

    let searchOpen = $state(false)
    let query = $state('')
    let replacement = $state('')
    let caseSensitive = $state(false)
    let useRegex = $state(false)
    let searchError = $state<string | null>(null)
    let matches: TextRange[] = $state([])
    let matchIndex = $state(-1)

    let toast = $state('')
    let toastTimer: ReturnType<typeof setTimeout> | undefined
    const say = (message: string) => {
        toast = message
        clearTimeout(toastTimer)
        toastTimer = setTimeout(() => { toast = '' }, 1800)
    }

    let area: HTMLTextAreaElement = $state()
    let markLayer: HTMLDivElement = $state()
    let searchLayer: HTMLDivElement = $state()
    let gutter: HTMLDivElement = $state()
    let measurer: HTMLDivElement = $state()
    let searchInput: HTMLInputElement = $state()

    const history = new EditHistory(bigEditor.value)
    let canUndo = $state(false)
    let canRedo = $state(false)
    const syncHistoryButtons = () => { canUndo = history.canUndo; canRedo = history.canRedo }

    function toggleToolbarCollapsed() {
        toolbarCollapsed = !toolbarCollapsed
        try { localStorage.setItem(TOOLBAR_COLLAPSED_KEY, toolbarCollapsed ? '1' : '0') } catch {}
    }

    // ---- what the layers behind the text show ----
    // Built only when something needs showing, and at most once per frame, so long texts stay smooth.
    let markHtml = $state('')
    let searchHtml = $state('')
    let lineCount = $state(1)
    let frame = 0
    function syncLayerMetrics() {
        if (!area) return
        const cw = area.clientWidth
        if (cw <= 0) return
        const w = `${cw}px`
        for (const el of [markLayer, searchLayer, measurer]) {
            if (el && el.style.width !== w) {
                el.style.width = w
                el.style.right = 'auto'
            }
        }
    }

    function refreshLayers() {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => {
            const text = bigEditor.value
            if (codeMode) markHtml = highlightSyntax(text) + '\n'
            else markHtml = highlights.length ? markRanges(text, highlights) + '\n' : ''
            searchHtml = searchOpen && matches.length ? markRanges(text, matches, matchIndex) + '\n' : ''
            lineCount = codeMode ? text.split('\n').length : 1
            void tick().then(() => {
                syncLayerMetrics()
                syncScroll()
            })
        })
    }

    function syncScroll() {
        if (!area) return
        syncLayerMetrics()
        for (const layer of [markLayer, searchLayer]) {
            if (layer) { layer.scrollTop = area.scrollTop; layer.scrollLeft = area.scrollLeft }
        }
        if (gutter) gutter.scrollTop = area.scrollTop
    }

    // ---- editing ----
    let historyTimer: ReturnType<typeof setTimeout> | undefined
    function onInput() {
        highlights = relocateHighlights(highlights, bigEditor.value)
        if (searchOpen) runSearch(false)
        clearTimeout(historyTimer)
        historyTimer = setTimeout(() => { history.push(bigEditor.value); syncHistoryButtons() }, 400)
        refreshLayers()
    }

    /** Replaces the whole text from a tool (undo, replace, MD clean...) and records it for undo. */
    function setText(next: string, selection?: TextRange) {
        clearTimeout(historyTimer)
        history.push(bigEditor.value)
        bigEditor.value = next
        history.push(next)
        syncHistoryButtons()
        highlights = relocateHighlights(highlights, next)
        if (searchOpen) runSearch(false)
        refreshLayers()
        if (selection) tick().then(() => area?.setSelectionRange(selection.start, selection.end))
    }

    function undo() {
        clearTimeout(historyTimer)
        history.push(bigEditor.value)
        const text = history.undo()
        if (text === null) return
        bigEditor.value = text
        syncHistoryButtons()
        onAfterHistory()
    }
    function redo() {
        const text = history.redo()
        if (text === null) return
        bigEditor.value = text
        syncHistoryButtons()
        onAfterHistory()
    }
    function onAfterHistory() {
        highlights = relocateHighlights(highlights, bigEditor.value)
        if (searchOpen) runSearch(false)
        refreshLayers()
    }

    /** Scrolls so the range sits in the middle of the editor, measured with the real line wrapping.
     *  `select` moves the focus into the text and selects the range. Searching while typing must not do that:
     *  taking the focus out of the find box cut the word being typed (Korean IME composition), so "성인" could
     *  not be typed once "성" already matched. The current match is shown by the search layer instead. */
    async function revealRange(range: TextRange, select = true) {
        await tick()
        if (!area || !measurer) return
        syncLayerMetrics()
        measurer.textContent = bigEditor.value.slice(0, range.start)
        const probe = document.createElement('span')
        probe.textContent = '​'
        measurer.appendChild(probe)
        const top = probe.offsetTop
        measurer.textContent = ''
        if (select) {
            area.focus({ preventScroll: true })
            area.setSelectionRange(range.start, range.end)
        }
        area.scrollTop = Math.max(0, top - area.clientHeight / 2)
        syncScroll()
        requestAnimationFrame(syncScroll)
    }

    // ---- selection helpers (Canvas V2.1 parity + mobile clear selection) ----
    function selectAllText() {
        if (!area) return
        const len = bigEditor.value.length
        area.focus({ preventScroll: true })
        area.setSelectionRange(0, len)
        if (len === 0) {
            say('선택할 내용이 없어요')
        } else {
            say(`전체 ${len.toLocaleString()}자를 선택했어요`)
        }
    }

    function clearTextSelection() {
        if (!area) return
        const start = area.selectionStart ?? 0
        const end = area.selectionEnd ?? start
        area.focus({ preventScroll: true })
        area.setSelectionRange(end, end)
        if (start === end) {
            say('선택된 영역이 없어요')
        } else {
            say('선택을 해제했어요')
        }
    }

    // ---- find & replace ----
    function runSearch(jump: boolean) {
        const result = findMatchesWithOptions(bigEditor.value, query, {
            caseSensitive,
            regex: useRegex,
        })
        searchError = result.error
        matches = result.matches
        if (matches.length === 0) { matchIndex = -1; refreshLayers(); return }
        if (jump) {
            const caret = area?.selectionStart ?? 0
            const next = matches.findIndex(m => m.start >= caret)
            matchIndex = next === -1 ? 0 : next
            revealRange(matches[matchIndex], false)
        } else if (matchIndex < 0 || matchIndex >= matches.length) {
            matchIndex = 0
        }
        refreshLayers()
    }
    function toggleCaseSensitive() {
        caseSensitive = !caseSensitive
        runSearch(true)
    }
    function toggleUseRegex() {
        useRegex = !useRegex
        runSearch(true)
    }
    function stepMatch(delta: number) {
        if (matches.length === 0) { runSearch(true); return }
        matchIndex = (matchIndex + delta + matches.length) % matches.length
        revealRange(matches[matchIndex])
        refreshLayers()
    }
    async function openSearch() {
        searchOpen = true
        const selected = area ? bigEditor.value.slice(area.selectionStart, area.selectionEnd) : ''
        if (selected && selected.length < 100 && !selected.includes('\n')) query = selected
        await tick()
        searchInput?.focus()
        searchInput?.select()
        if (query) runSearch(true)
    }
    function closeSearch() {
        searchOpen = false
        searchError = null
        matches = []
        matchIndex = -1
        refreshLayers()
    }
    function replaceCurrent() {
        if (searchError) { say(searchError); return }
        if (matchIndex < 0 || !matches[matchIndex]) { runSearch(true); return }
        if (searchError || matchIndex < 0 || !matches[matchIndex]) return
        const range = matches[matchIndex]
        const replaced = replaceSingleMatchWithOptions(bigEditor.value, range, query, replacement, {
            caseSensitive,
            regex: useRegex,
        })
        if (replaced.error) {
            searchError = replaced.error
            say(replaced.error)
            return
        }
        setText(replaced.text, { start: replaced.nextCursor, end: replaced.nextCursor })
        runSearch(false)
        if (matches.length) revealRange(matches[Math.min(matchIndex, matches.length - 1)])
        say('1건 바꿨어요')
    }
    function replaceEvery() {
        const result = replaceAllMatchesWithOptions(bigEditor.value, query, replacement, {
            caseSensitive,
            regex: useRegex,
        })
        if (result.error) {
            searchError = result.error
            say(result.error)
            return
        }
        if (result.count === 0) { say('바꿀 내용이 없어요'); return }
        setText(result.text)
        say(`${result.count}건 모두 바꿨어요`)
    }

    // ---- highlighter ----
    function saveHighlights() {
        const all = readJson<Record<string, Highlight[]>>(MARKS_KEY, {})
        delete all[bigEditor.highlightKey]
        if (highlights.length) all[bigEditor.highlightKey] = highlights
        const keys = Object.keys(all)
        while (keys.length > MAX_SAVED_MARK_SETS) delete all[keys.shift()!]
        writeJson(MARKS_KEY, all)
    }
    function addHighlight() {
        if (!area || area.selectionStart === area.selectionEnd) { say('형광펜을 칠할 글을 먼저 골라 주세요'); return }
        highlights = mergeRanges([...highlights, { start: area.selectionStart, end: area.selectionEnd }], bigEditor.value)
        saveHighlights()
        refreshLayers()
        say('형광펜을 칠했어요')
    }
    function nextHighlight() {
        if (highlights.length === 0) { say('형광펜 칠한 곳이 없어요'); return }
        const caret = area?.selectionEnd ?? 0
        const next = highlights.find(h => h.start >= caret) ?? highlights[0]
        revealRange(next)
        say(`형광펜 ${highlights.indexOf(next) + 1}/${highlights.length}`)
    }
    function clearHighlights() {
        highlights = []
        saveHighlights()
        refreshLayers()
        say('형광펜을 모두 지웠어요')
    }

    // ---- other tools ----
    function toggleCode() {
        codeMode = !codeMode
        localStorage.setItem(CODE_KEY, codeMode ? '1' : '0')
        refreshLayers()
    }
    function changeFont(delta: number) {
        fontSize = Math.min(28, Math.max(12, fontSize + delta))
        localStorage.setItem(FONT_KEY, String(fontSize))
        refreshLayers()
    }
    function cleanMd() {
        const cleaned = cleanMarkdown(bigEditor.value)
        if (cleaned === bigEditor.value) { say('정리할 ** 가 없어요'); return }
        setText(cleaned)
        say('** 를 지웠어요')
    }
    async function copyAll() {
        try { await navigator.clipboard.writeText(bigEditor.value); say('전체를 복사했어요') }
        catch { say('복사하지 못했어요') }
    }
    function insertAtCursor(text: string) {
        const start = area?.selectionStart ?? bigEditor.value.length
        const end = area?.selectionEnd ?? start
        setText(replaceRange(bigEditor.value, { start, end }, text), { start: start + text.length, end: start + text.length })
    }
    async function pasteClipboard() {
        try {
            const text = await navigator.clipboard.readText()
            if (!text) { say('클립보드가 비어 있어요'); return }
            insertAtCursor(text)
            say('붙여넣었어요')
        } catch {
            say('클립보드를 읽지 못했어요')
        }
    }

    // ---- memo pad ----
    const saveMemos = () => writeJson(MEMOS_KEY, memos)
    const memoTitle = (m: Memo) => m.name || m.content.split('\n')[0].slice(0, 30) || '빈 메모'
    function addMemo() {
        memos.forEach(m => { m.open = false })
        memos.push({ id: Date.now(), name: '', content: '', open: true })
        saveMemos()
    }
    async function copyMemo(m: Memo) {
        try { await navigator.clipboard.writeText(m.content); say('메모를 복사했어요') }
        catch { say('복사하지 못했어요') }
    }
    function deleteMemo(m: Memo) {
        memos = memos.filter(x => x.id !== m.id)
        saveMemos()
    }

    function onKeydown(e: KeyboardEvent) {
        const mod = e.ctrlKey || e.metaKey
        if (mod && e.key === 'Enter') { e.preventDefault(); applyBigEditor() }
        else if (mod && (e.key === 'f' || e.key === 'F' || e.key === 'h' || e.key === 'H')) { e.preventDefault(); openSearch() }
        else if (mod && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); if (e.shiftKey) redo(); else undo() }
        else if (mod && (e.key === 'y' || e.key === 'Y')) { e.preventDefault(); redo() }
        else if (e.key === 'Escape') {
            if (memoOpen) { e.preventDefault(); memoOpen = false }
            else if (searchOpen) { e.preventDefault(); closeSearch() }
            else { e.preventDefault(); requestCloseBigEditor() }
        }
        else if (codeMode && e.key === 'Tab') { e.preventDefault(); insertAtCursor('    ') }
    }

    onMount(() => {
        syncLayerMetrics()
        refreshLayers()
        const ro = typeof ResizeObserver !== 'undefined' && area
            ? new ResizeObserver(() => { syncLayerMetrics(); syncScroll() })
            : null
        if (ro && area) ro.observe(area)
        area?.focus()
        const first = highlights[0]
        if (first) { revealRange(first); say(`형광펜 ${highlights.length}곳을 다시 칠했어요`) }
        else area?.setSelectionRange(0, 0)
        return () => { ro?.disconnect(); cancelAnimationFrame(frame); clearTimeout(historyTimer); clearTimeout(toastTimer) }
    })
</script>

<!-- Root back layer first so child BackLayers (searchOpen / memoOpen) stack above it in LIFO order -->
<BackLayer onback={requestCloseBigEditor} />
{#if searchOpen}
    <BackLayer onback={closeSearch} />
{/if}
{#if memoOpen}
    <BackLayer onback={() => { memoOpen = false }} />
{/if}

<div class="minirisu-big-editor fixed inset-0 z-[9999] flex flex-col bg-bgcolor text-textcolor" style:--be-font="{fontSize}px">
    <!-- header -->
    <div class="flex items-center gap-2 px-3 py-2 border-b border-darkborderc">
        <button type="button" class="be-icon" aria-label="닫기" onclick={requestCloseBigEditor}><XIcon size={20} /></button>
        <span class="grow truncate text-sm text-textcolor2">{bigEditor.title || '글 편집'}</span>
        <span class="text-xs text-textcolor2 tabular-nums">{bigEditor.value.length.toLocaleString()}자</span>
        <button
            type="button"
            class="be-tool"
            aria-expanded={!toolbarCollapsed}
            aria-label={toolbarCollapsed ? '툴바 펼치기' : '툴바 접기'}
            title={toolbarCollapsed ? '툴바 펼치기' : '툴바 접기'}
            onclick={toggleToolbarCollapsed}
        >
            {#if toolbarCollapsed}
                <ChevronDownIcon size={15} /><span>도구 펼치기</span>
            {:else}
                <ChevronUpIcon size={15} /><span>도구 접기</span>
            {/if}
        </button>
        <button type="button" class="flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-md bg-selected text-textcolor font-semibold" onclick={applyBigEditor}>
            <CheckIcon size={18} /><span>적용</span>
        </button>
    </div>

    <!-- toolbar: multi-row flex-wrap layout so every button is visible at once without horizontal scrolling -->
    {#if !toolbarCollapsed}
        <div class="be-toolbar flex flex-wrap items-center gap-1.5 px-2.5 py-2 border-b border-darkborderc bg-darkbg">
            <button type="button" class="be-tool" disabled={!canUndo} onclick={undo}><Undo2Icon size={16} /><span>되돌리기</span></button>
            <button type="button" class="be-tool" disabled={!canRedo} onclick={redo}><Redo2Icon size={16} /><span>다시</span></button>
            <span class="be-sep"></span>
            <button type="button" class="be-tool" onclick={selectAllText}><SquareDashedMousePointerIcon size={16} /><span>전체 선택</span></button>
            <button type="button" class="be-tool" onclick={clearTextSelection}><TextCursorIcon size={16} /><span>선택 해제</span></button>
            <span class="be-sep"></span>
            <button type="button" class="be-tool" class:on={searchOpen} onclick={() => searchOpen ? closeSearch() : openSearch()}><SearchIcon size={16} /><span>찾기·바꾸기</span></button>
            <span class="be-sep"></span>
            <button type="button" class="be-tool" onclick={addHighlight}><HighlighterIcon size={16} /><span>형광펜</span></button>
            <button type="button" class="be-tool" onclick={nextHighlight}><LocateIcon size={16} /><span>형광펜 이동</span></button>
            <button type="button" class="be-tool" onclick={clearHighlights}><EraserIcon size={16} /><span>형광펜 지우기</span></button>
            <span class="be-sep"></span>
            <button type="button" class="be-tool" class:on={codeMode} onclick={toggleCode}><CodeIcon size={16} /><span>코드 보기</span></button>
            <button type="button" class="be-tool" onclick={cleanMd}><RemoveFormattingIcon size={16} /><span>MD정리</span></button>
            <span class="be-sep"></span>
            <button type="button" class="be-tool" onclick={copyAll}><CopyIcon size={16} /><span>전체 복사</span></button>
            <button type="button" class="be-tool" onclick={pasteClipboard}><ClipboardPasteIcon size={16} /><span>붙여넣기</span></button>
            <span class="be-sep"></span>
            <button type="button" class="be-tool" class:on={memoOpen} onclick={() => { memoOpen = !memoOpen }}><NotebookPenIcon size={16} /><span>메모</span></button>
            <span class="be-sep"></span>
            <button type="button" class="be-tool" aria-label="글자 작게" title="글자 작게" onclick={() => changeFont(-1)}><AArrowDownIcon size={16} /><span>작게</span></button>
            <button type="button" class="be-tool" aria-label="글자 크게" title="글자 크게" onclick={() => changeFont(1)}><AArrowUpIcon size={16} /><span>크게</span></button>
        </div>
    {:else}
        <div class="flex items-center justify-between gap-1.5 px-2.5 py-1 border-b border-darkborderc bg-darkbg text-xs text-textcolor2">
            <div class="flex items-center gap-1">
                <button type="button" class="be-tool be-tool-compact" disabled={!canUndo} aria-label="되돌리기" onclick={undo}><Undo2Icon size={15} /></button>
                <button type="button" class="be-tool be-tool-compact" disabled={!canRedo} aria-label="다시" onclick={redo}><Redo2Icon size={15} /></button>
                <button type="button" class="be-tool be-tool-compact" onclick={selectAllText}>전체 선택</button>
                <button type="button" class="be-tool be-tool-compact" onclick={clearTextSelection}>선택 해제</button>
                <button type="button" class="be-tool be-tool-compact" class:on={searchOpen} aria-label="찾기·바꾸기" onclick={() => searchOpen ? closeSearch() : openSearch()}><SearchIcon size={15} /></button>
            </div>
            <button type="button" class="be-tool be-tool-compact" onclick={toggleToolbarCollapsed}>
                <ChevronDownIcon size={14} /><span>모든 도구 보기</span>
            </button>
        </div>
    {/if}

    <!-- find & replace -->
    {#if searchOpen}
        <div class="flex flex-col gap-1.5 px-2.5 py-2 border-b border-darkborderc bg-darkbg/60">
            <div class="flex flex-wrap items-center gap-1">
                <input
                    bind:this={searchInput}
                    bind:value={query}
                    class="be-input grow min-w-[130px]"
                    class:be-input-error={!!searchError}
                    placeholder={useRegex ? '정규식 패턴 (예: ^#+\\s+)' : '찾을 내용'}
                    oninput={() => runSearch(true)}
                    onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); stepMatch(e.shiftKey ? -1 : 1) } }}
                />
                <button
                    type="button"
                    class="be-opt"
                    class:on={caseSensitive}
                    aria-pressed={caseSensitive}
                    title="대소문자 구분 (Aa)"
                    onclick={toggleCaseSensitive}
                >Aa</button>
                <button
                    type="button"
                    class="be-opt font-mono"
                    class:on={useRegex}
                    aria-pressed={useRegex}
                    title="정규식 검색 (.*)"
                    onclick={toggleUseRegex}
                >.*</button>
                <span class="text-xs text-textcolor2 tabular-nums min-w-12 text-center">{matches.length ? matchIndex + 1 : 0}/{matches.length}</span>
                <button type="button" class="be-icon" aria-label="이전" onclick={() => stepMatch(-1)}><ChevronUpIcon size={18} /></button>
                <button type="button" class="be-icon" aria-label="다음" onclick={() => stepMatch(1)}><ChevronDownIcon size={18} /></button>
                <button type="button" class="be-icon" aria-label="찾기 닫기" onclick={closeSearch}><XIcon size={18} /></button>
            </div>
            {#if searchError}
                <div class="px-2 py-1 rounded text-xs text-red-300 bg-red-500/15 border border-red-500/40" role="alert">
                    {searchError}
                </div>
            {/if}
            <div class="flex flex-wrap items-center gap-1">
                <input
                    bind:value={replacement}
                    class="be-input grow min-w-[130px]"
                    placeholder={useRegex ? '바꿀 내용 ($1 그룹 참조 가능)' : '바꿀 내용'}
                    onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) replaceEvery(); else replaceCurrent() } }}
                />
                <button type="button" class="be-tool" disabled={!!searchError} onclick={replaceCurrent}><ReplaceIcon size={16} /><span>바꾸기</span></button>
                <button type="button" class="be-tool" disabled={!!searchError} onclick={replaceEvery}><ReplaceAllIcon size={16} /><span>모두</span></button>
            </div>
        </div>
    {/if}

    <!-- editor: the text box sits on top of the layers that paint marks and code colors -->
    <div class="be-editor relative grow min-h-0 flex" class:code={codeMode}>
        {#if codeMode}
            <div bind:this={gutter} class="be-gutter" aria-hidden="true">
                {#each { length: lineCount } as _, i}<div>{i + 1}</div>{/each}
            </div>
        {/if}
        <div class="relative grow min-w-0">
            <div bind:this={markLayer} class="be-text be-layer" class:be-syntax={codeMode} aria-hidden="true">{@html markHtml}</div>
            <div bind:this={searchLayer} class="be-text be-layer be-search" aria-hidden="true">{@html searchHtml}</div>
            <div bind:this={measurer} class="be-text be-measure" aria-hidden="true"></div>
            <textarea
                bind:this={area}
                bind:value={bigEditor.value}
                class="be-text be-area"
                spellcheck="false"
                placeholder="내용을 입력하세요"
                oninput={onInput}
                onscroll={syncScroll}
                onkeydown={onKeydown}
            ></textarea>
        </div>
    </div>

    <!-- memo pad: a sheet over the lower part of the editor -->
    {#if memoOpen}
        <div class="be-memo flex flex-col border-t border-darkborderc bg-darkbg">
            <div class="flex items-center gap-2 px-3 py-2 border-b border-darkborderc">
                <NotebookPenIcon size={16} />
                <span class="grow text-sm font-semibold">메모</span>
                <button type="button" class="be-tool" onclick={addMemo}><PlusIcon size={16} /><span>새 메모</span></button>
                <button type="button" class="be-icon" aria-label="메모 닫기" onclick={() => { memoOpen = false }}><XIcon size={18} /></button>
            </div>
            <div class="grow overflow-y-auto p-2 flex flex-col gap-2">
                {#if memos.length === 0}
                    <p class="text-sm text-textcolor2 text-center py-6">메모가 없어요. "새 메모"를 눌러 보세요.</p>
                {/if}
                {#each memos as memo (memo.id)}
                    <div class="rounded-md border border-darkborderc bg-bgcolor">
                        <div class="flex items-center gap-1 px-2 py-1.5">
                            <button type="button" class="flex items-center gap-1 grow min-w-0 text-left" onclick={() => { memo.open = !memo.open; saveMemos() }}>
                                <span class="transition-transform" class:rotate-90={memo.open}><ChevronRightIcon size={16} /></span>
                                <span class="truncate text-sm" class:text-textcolor2={!memo.name && !memo.content}>{memoTitle(memo)}</span>
                            </button>
                            <button type="button" class="be-icon" aria-label="글에 넣기" title="커서 자리에 넣기" onclick={() => { insertAtCursor(memo.content); say('메모를 글에 넣었어요') }}><TextCursorInputIcon size={16} /></button>
                            <button type="button" class="be-icon" aria-label="메모 복사" onclick={() => copyMemo(memo)}><CopyIcon size={16} /></button>
                            <button type="button" class="be-icon" aria-label="메모 삭제" onclick={() => deleteMemo(memo)}><Trash2Icon size={16} /></button>
                        </div>
                        {#if memo.open}
                            <div class="flex flex-col gap-1.5 px-2 pb-2">
                                <input class="be-input" placeholder="메모 이름 (선택)" bind:value={memo.name} oninput={saveMemos} />
                                <textarea class="be-input min-h-24 resize-y" placeholder="메모 내용" bind:value={memo.content} oninput={saveMemos}></textarea>
                            </div>
                        {/if}
                    </div>
                {/each}
            </div>
        </div>
    {/if}

    {#if toast}
        <div class="absolute left-1/2 bottom-6 -translate-x-1/2 px-4 py-2 rounded-md bg-bgcolor border border-borderc text-sm shadow-lg pointer-events-none z-10">{toast}</div>
    {/if}
</div>

<style>
    .be-icon {
        display: flex; align-items: center; justify-content: center;
        min-width: 36px; min-height: 36px;
        padding: 6px; border-radius: 6px; color: var(--risu-theme-textcolor2);
    }
    .be-icon:hover { color: var(--risu-theme-textcolor); background: var(--risu-theme-selected); }
    .be-toolbar {
        flex-wrap: wrap;
    }
    .be-tool {
        flex: 0 0 auto; display: flex; align-items: center; gap: 4px;
        min-height: 34px;
        padding: 5px 9px; border-radius: 6px; font-size: 12px; white-space: nowrap;
        color: var(--risu-theme-textcolor2); background: var(--risu-theme-darkbutton);
        border: 1px solid var(--risu-theme-darkborderc);
    }
    .be-tool-compact {
        min-height: 28px;
        padding: 3px 7px;
        font-size: 11px;
    }
    .be-tool:disabled { opacity: 0.4; }
    .be-tool.on { color: var(--risu-theme-textcolor); background: var(--risu-theme-selected); border-color: var(--risu-theme-borderc); }
    .be-opt {
        flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center;
        min-width: 34px; min-height: 34px; padding: 0 7px;
        border-radius: 6px; font-size: 12px; font-weight: 600;
        color: var(--risu-theme-textcolor2); background: var(--risu-theme-darkbutton);
        border: 1px solid var(--risu-theme-darkborderc);
    }
    .be-opt.on {
        color: var(--risu-theme-textcolor);
        background: var(--risu-theme-selected);
        border-color: var(--risu-theme-borderc);
    }
    .be-sep { flex: 0 0 1px; height: 20px; margin: 2px 1px; background: var(--risu-theme-darkborderc); }
    .be-input {
        background: var(--risu-theme-bgcolor); color: var(--risu-theme-textcolor);
        border: 1px solid var(--risu-theme-darkborderc); border-radius: 6px; padding: 6px 8px; font-size: 14px; outline: none;
    }
    .be-input:focus { border-color: var(--risu-theme-borderc); }
    .be-input.be-input-error { border-color: rgb(239, 68, 68); }

    /* The text box and the layers must wrap text exactly the same way, so they share one rule. */
    .be-text {
        position: absolute; inset: 0; margin: 0; border: 0; box-sizing: border-box;
        padding: 14px 16px; font-size: var(--be-font); line-height: 1.7;
        font-family: inherit; font-kerning: none; font-variant-ligatures: none; letter-spacing: normal;
        white-space: pre-wrap; overflow-wrap: break-word; word-break: normal;
        tab-size: 4; overflow-y: auto; overflow-x: hidden;
    }
    /* Code view does not wrap, so each line number sits next to its own line. */
    .be-editor.code .be-text {
        font-family: ui-monospace, "JetBrains Mono", Consolas, monospace; line-height: 1.6;
        white-space: pre; overflow-wrap: normal; word-break: normal; overflow-x: auto;
    }
    .be-area {
        width: 100%; height: 100%; resize: none; outline: none; background: transparent;
        color: var(--risu-theme-textcolor); caret-color: var(--risu-theme-textcolor); z-index: 2;
    }
    .be-editor.code .be-area { color: transparent; }
    .be-area::placeholder { color: var(--risu-theme-textcolor2); }
    .be-layer { pointer-events: none; color: transparent; z-index: 1; scrollbar-width: none; }
    .be-layer::-webkit-scrollbar { display: none; }
    .be-measure { visibility: hidden; pointer-events: none; height: auto; bottom: auto; overflow: visible; }
    .be-layer :global(mark) { color: transparent; background: rgba(250, 204, 21, 0.38); border-radius: 2px; }
    .be-search { z-index: 3; }
    .be-search :global(mark) { background: rgba(250, 204, 21, 0.28); }
    .be-search :global(mark.current) { background: rgba(249, 115, 22, 0.55); box-shadow: 0 0 0 1px rgb(249, 115, 22); }

    .be-gutter {
        flex: 0 0 auto; min-width: 2.6em; padding: 14px 6px 14px 0; overflow: hidden; text-align: right;
        font-family: ui-monospace, "JetBrains Mono", Consolas, monospace; font-size: calc(var(--be-font) * 0.8);
        color: var(--risu-theme-textcolor2); border-right: 1px solid var(--risu-theme-darkborderc); user-select: none;
    }
    .be-gutter div { height: calc(var(--be-font) * 1.6); line-height: calc(var(--be-font) * 1.6); }
    .be-syntax { color: var(--risu-theme-textcolor); }
    .be-syntax :global(.tok-macro) { color: #c586c0; }
    .be-syntax :global(.tok-tag) { color: #569cd6; }
    .be-syntax :global(.tok-string) { color: #ce9178; }
    .be-syntax :global(.tok-comment), .be-syntax :global(.tok-quote) { color: #6a9955; }
    .be-syntax :global(.tok-code-block) { color: #d7ba7d; }
    /* Colors only: bold or italic letters would be wider than the see-through text on top. */
    .be-syntax :global(.tok-title), .be-syntax :global(.tok-bold) { color: #4fc1ff; }
    .be-syntax :global(.tok-italic) { color: #9cdcfe; }
    .be-syntax :global(.tok-number) { color: #b5cea8; }

    .be-memo { height: 45%; max-height: 85dvh; }
</style>
