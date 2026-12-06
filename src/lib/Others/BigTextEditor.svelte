<script lang="ts">
    // Full-screen editor for any text box (opened from src/ts/gui/bigEditor.svelte.ts).
    // Features follow the canvus plugin: undo/redo, find & replace, highlighter marks that stay on
    // their words, a memo pad, code view, markdown clean-up, copy/paste. Nothing reaches the
    // original box until "적용". Colors come from the Risu theme.
    import {
        AArrowDownIcon, AArrowUpIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, ChevronUpIcon,
        ClipboardPasteIcon, CodeIcon, CopyIcon, EraserIcon, HighlighterIcon, LocateIcon, NotebookPenIcon,
        PlusIcon, Redo2Icon, RemoveFormattingIcon, ReplaceAllIcon, ReplaceIcon, SearchIcon,
        TextCursorInputIcon, Trash2Icon, Undo2Icon, XIcon
    } from "@lucide/svelte";
    import { onMount, tick } from "svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import { applyBigEditor, bigEditor, requestCloseBigEditor } from "src/ts/gui/bigEditor.svelte";
    import {
        cleanMarkdown, EditHistory, findAll, highlightSyntax, markRanges, mergeRanges, relocateHighlights,
        replaceAllMatches, replaceRange, type Highlight, type TextRange
    } from "src/ts/gui/bigEditorTools";

    // ---- saved settings, marks and memos (this device only) ----
    const FONT_KEY = 'minirisu_big_editor_font'
    const CODE_KEY = 'minirisu_big_editor_code'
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
    let highlights: Highlight[] = $state(relocateHighlights(readJson<Record<string, Highlight[]>>(MARKS_KEY, {})[bigEditor.highlightKey] ?? [], bigEditor.value))
    let memos: Memo[] = $state(readJson<Memo[]>(MEMOS_KEY, []))
    let memoOpen = $state(false)

    let searchOpen = $state(false)
    let query = $state('')
    let replacement = $state('')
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

    // ---- what the layers behind the text show ----
    // Built only when something needs showing, and at most once per frame, so long texts stay smooth.
    let markHtml = $state('')
    let searchHtml = $state('')
    let lineCount = $state(1)
    let frame = 0
    function refreshLayers() {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => {
            const text = bigEditor.value
            if (codeMode) markHtml = highlightSyntax(text) + '\n'
            else markHtml = highlights.length ? markRanges(text, highlights) + '\n' : ''
            searchHtml = searchOpen && matches.length ? markRanges(text, matches, matchIndex) + '\n' : ''
            lineCount = codeMode ? text.split('\n').length : 1
            syncScroll()
        })
    }

    function syncScroll() {
        if (!area) return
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
    }

    // ---- find & replace ----
    function runSearch(jump: boolean) {
        matches = findAll(bigEditor.value, query)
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
        matches = []
        matchIndex = -1
        refreshLayers()
    }
    function replaceCurrent() {
        if (matchIndex < 0 || !matches[matchIndex]) { runSearch(true); return }
        const range = matches[matchIndex]
        setText(replaceRange(bigEditor.value, range, replacement))
        runSearch(false)
        if (matches.length) revealRange(matches[Math.min(matchIndex, matches.length - 1)])
        say('1건 바꿨어요')
    }
    function replaceEvery() {
        const { text, count } = replaceAllMatches(bigEditor.value, query, replacement)
        if (count === 0) { say('바꿀 내용이 없어요'); return }
        setText(text)
        say(`${count}건 모두 바꿨어요`)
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
        else if (codeMode && e.key === 'Tab') { e.preventDefault(); insertAtCursor('    ') }
    }

    onMount(() => {
        refreshLayers()
        area?.focus()
        const first = highlights[0]
        if (first) { revealRange(first); say(`형광펜 ${highlights.length}곳을 다시 칠했어요`) }
        else area?.setSelectionRange(0, 0)
        return () => { cancelAnimationFrame(frame); clearTimeout(historyTimer); clearTimeout(toastTimer) }
    })
</script>

{#if searchOpen}
    <BackLayer onback={closeSearch} />
{/if}
{#if memoOpen}
    <BackLayer onback={() => { memoOpen = false }} />
{/if}

<div class="minirisu-big-editor fixed inset-0 z-[9999] flex flex-col bg-bgcolor text-textcolor" style:--be-font="{fontSize}px">
    <!-- header -->
    <div class="flex items-center gap-2 px-3 py-2 border-b border-darkborderc">
        <button class="be-icon" aria-label="닫기" onclick={requestCloseBigEditor}><XIcon size={20} /></button>
        <span class="grow truncate text-sm text-textcolor2">{bigEditor.title || '글 편집'}</span>
        <span class="text-xs text-textcolor2 tabular-nums">{bigEditor.value.length.toLocaleString()}자</span>
        <button class="flex items-center gap-1 px-3 py-1.5 rounded-md bg-selected text-textcolor font-semibold" onclick={applyBigEditor}>
            <CheckIcon size={18} /><span>적용</span>
        </button>
    </div>

    <!-- toolbar: one scrollable row -->
    <div class="be-toolbar flex gap-1 px-2 py-1.5 overflow-x-auto border-b border-darkborderc bg-darkbg">
        <button class="be-tool" disabled={!canUndo} onclick={undo}><Undo2Icon size={16} /><span>되돌리기</span></button>
        <button class="be-tool" disabled={!canRedo} onclick={redo}><Redo2Icon size={16} /><span>다시</span></button>
        <span class="be-sep"></span>
        <button class="be-tool" class:on={searchOpen} onclick={() => searchOpen ? closeSearch() : openSearch()}><SearchIcon size={16} /><span>찾기·바꾸기</span></button>
        <span class="be-sep"></span>
        <button class="be-tool" onclick={addHighlight}><HighlighterIcon size={16} /><span>형광펜</span></button>
        <button class="be-tool" onclick={nextHighlight}><LocateIcon size={16} /><span>형광펜 이동</span></button>
        <button class="be-tool" onclick={clearHighlights}><EraserIcon size={16} /><span>형광펜 지우기</span></button>
        <span class="be-sep"></span>
        <button class="be-tool" class:on={codeMode} onclick={toggleCode}><CodeIcon size={16} /><span>코드 보기</span></button>
        <button class="be-tool" onclick={cleanMd}><RemoveFormattingIcon size={16} /><span>MD정리</span></button>
        <span class="be-sep"></span>
        <button class="be-tool" onclick={copyAll}><CopyIcon size={16} /><span>전체 복사</span></button>
        <button class="be-tool" onclick={pasteClipboard}><ClipboardPasteIcon size={16} /><span>붙여넣기</span></button>
        <span class="be-sep"></span>
        <button class="be-tool" class:on={memoOpen} onclick={() => { memoOpen = !memoOpen }}><NotebookPenIcon size={16} /><span>메모</span></button>
        <span class="be-sep"></span>
        <button class="be-tool" aria-label="글자 작게" onclick={() => changeFont(-1)}><AArrowDownIcon size={16} /></button>
        <button class="be-tool" aria-label="글자 크게" onclick={() => changeFont(1)}><AArrowUpIcon size={16} /></button>
    </div>

    <!-- find & replace -->
    {#if searchOpen}
        <div class="flex flex-col gap-1.5 px-2 py-2 border-b border-darkborderc">
            <div class="flex items-center gap-1">
                <input bind:this={searchInput} bind:value={query} class="be-input grow" placeholder="찾을 내용"
                    oninput={() => runSearch(true)}
                    onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); stepMatch(e.shiftKey ? -1 : 1) } }} />
                <span class="text-xs text-textcolor2 tabular-nums min-w-12 text-center">{matches.length ? matchIndex + 1 : 0}/{matches.length}</span>
                <button class="be-icon" aria-label="이전" onclick={() => stepMatch(-1)}><ChevronUpIcon size={18} /></button>
                <button class="be-icon" aria-label="다음" onclick={() => stepMatch(1)}><ChevronDownIcon size={18} /></button>
                <button class="be-icon" aria-label="찾기 닫기" onclick={closeSearch}><XIcon size={18} /></button>
            </div>
            <div class="flex items-center gap-1">
                <input bind:value={replacement} class="be-input grow" placeholder="바꿀 내용"
                    onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) replaceEvery(); else replaceCurrent() } }} />
                <button class="be-tool" onclick={replaceCurrent}><ReplaceIcon size={16} /><span>바꾸기</span></button>
                <button class="be-tool" onclick={replaceEvery}><ReplaceAllIcon size={16} /><span>모두</span></button>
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
                <button class="be-tool" onclick={addMemo}><PlusIcon size={16} /><span>새 메모</span></button>
                <button class="be-icon" aria-label="메모 닫기" onclick={() => { memoOpen = false }}><XIcon size={18} /></button>
            </div>
            <div class="grow overflow-y-auto p-2 flex flex-col gap-2">
                {#if memos.length === 0}
                    <p class="text-sm text-textcolor2 text-center py-6">메모가 없어요. "새 메모"를 눌러 보세요.</p>
                {/if}
                {#each memos as memo (memo.id)}
                    <div class="rounded-md border border-darkborderc bg-bgcolor">
                        <div class="flex items-center gap-1 px-2 py-1.5">
                            <button class="flex items-center gap-1 grow min-w-0 text-left" onclick={() => { memo.open = !memo.open; saveMemos() }}>
                                <span class="transition-transform" class:rotate-90={memo.open}><ChevronRightIcon size={16} /></span>
                                <span class="truncate text-sm" class:text-textcolor2={!memo.name && !memo.content}>{memoTitle(memo)}</span>
                            </button>
                            <button class="be-icon" aria-label="글에 넣기" title="커서 자리에 넣기" onclick={() => { insertAtCursor(memo.content); say('메모를 글에 넣었어요') }}><TextCursorInputIcon size={16} /></button>
                            <button class="be-icon" aria-label="메모 복사" onclick={() => copyMemo(memo)}><CopyIcon size={16} /></button>
                            <button class="be-icon" aria-label="메모 삭제" onclick={() => deleteMemo(memo)}><Trash2Icon size={16} /></button>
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
        <div class="absolute left-1/2 bottom-6 -translate-x-1/2 px-4 py-2 rounded-md bg-bgcolor border border-borderc text-sm shadow-lg pointer-events-none">{toast}</div>
    {/if}
</div>

<style>
    .be-icon {
        display: flex; align-items: center; justify-content: center;
        padding: 6px; border-radius: 6px; color: var(--risu-theme-textcolor2);
    }
    .be-icon:hover { color: var(--risu-theme-textcolor); background: var(--risu-theme-selected); }
    .be-toolbar { scrollbar-width: none; }
    .be-toolbar::-webkit-scrollbar { display: none; }
    .be-tool {
        flex: 0 0 auto; display: flex; align-items: center; gap: 4px;
        padding: 6px 9px; border-radius: 6px; font-size: 12px; white-space: nowrap;
        color: var(--risu-theme-textcolor2); background: var(--risu-theme-darkbutton);
        border: 1px solid var(--risu-theme-darkborderc);
    }
    .be-tool:disabled { opacity: 0.4; }
    .be-tool.on { color: var(--risu-theme-textcolor); background: var(--risu-theme-selected); border-color: var(--risu-theme-borderc); }
    .be-sep { flex: 0 0 1px; align-self: stretch; margin: 4px 2px; background: var(--risu-theme-darkborderc); }
    .be-input {
        background: var(--risu-theme-bgcolor); color: var(--risu-theme-textcolor);
        border: 1px solid var(--risu-theme-darkborderc); border-radius: 6px; padding: 6px 8px; font-size: 14px; outline: none;
    }
    .be-input:focus { border-color: var(--risu-theme-borderc); }

    /* The text box and the layers must wrap text exactly the same way, so they share one rule. */
    .be-text {
        position: absolute; inset: 0; margin: 0; border: 0;
        padding: 14px 16px; font-size: var(--be-font); line-height: 1.7;
        font-family: inherit; white-space: pre-wrap; overflow-wrap: break-word; word-break: break-word;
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

    .be-memo { height: 45%; }
</style>
