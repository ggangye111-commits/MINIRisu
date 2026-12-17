<script lang="ts">
    import { onMount, tick, untrack } from "svelte";
    import {
        ChevronDownIcon,
        ChevronUpIcon,
        CodeIcon,
        ImageIcon,
        Maximize2Icon,
        PaletteIcon,
        RotateCcwIcon,
        SearchIcon,
        Trash2Icon,
        XIcon,
    } from "@lucide/svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import {
        bindSpeakerAliasToGroup,
        clearSpeakerCustomColor,
        hasExplicitSpeakerColor,
        resolveSpeakerColor,
        resolveSpeakerDisplayName,
        setSpeakerCustomColor,
        setSpeakerDisplayName,
        sparkStore,
    } from "src/ts/spark/sparkSettings.svelte";
    import {
        extractSpeakerFromRawBlock,
        findAssetImageSlotSpans,
    } from "src/ts/spark/sparkEngine";

    const QUICK_SPEAKER_SWATCHES = [
        '#B8CFF2',
        '#F4A6C1',
        '#A8E6CF',
        '#FFD3A5',
        '#D4B5FF',
        '#93E2F7',
        '#F9B4AB',
        '#E6D596',
    ] as const

    let {
        initialText = '',
        isFullMessageFallback = false,
        blockKind = undefined,
        focusRange = null,
        initialSearch = '',
        speakerName = null,
        roomKey = undefined,
        userName = undefined,
        onSave = (_val: string) => {},
        onDelete = () => {},
        onOpenFullMessage = undefined,
        onClose = () => {},
    }: {
        initialText?: string
        isFullMessageFallback?: boolean
        blockKind?: 'line' | 'html-block' | 'substring'
        focusRange?: { start: number; end: number } | null
        initialSearch?: string
        speakerName?: string | null
        roomKey?: string
        userName?: string
        onSave?: (val: string) => void
        onDelete?: () => void
        onOpenFullMessage?: () => void
        onClose?: () => void
    } = $props()

    // AssetMaid slot folding for huge full-message raw texts (`<span class="am-image"...>...</span>` -> `⟦🖼 삽화 #1 · #37⟧`)
    interface FoldEntry {
        token: string
        rawHtml: string
        origStart: number
        origEnd: number
    }

    function foldRawAssetHtml(raw: string): { foldedText: string; entries: FoldEntry[] } {
        const spans = findAssetImageSlotSpans(raw)
        if (spans.length === 0) return { foldedText: raw, entries: [] }
        const entries: FoldEntry[] = []
        let out = ''
        let cursor = 0
        spans.forEach((sp, i) => {
            out += raw.slice(cursor, sp.start)
            const token = `⟦🖼 삽화 슬롯 ${sp.slotLabel} (코드숨김:${i + 1})⟧`
            entries.push({
                token,
                rawHtml: sp.rawHtml,
                origStart: sp.start,
                origEnd: sp.end,
            })
            out += token
            cursor = sp.end
        })
        out += raw.slice(cursor)
        return { foldedText: out, entries }
    }

    function unfoldAssetTokens(edited: string, entries: readonly FoldEntry[]): string {
        if (entries.length === 0) return edited
        let result = edited
        for (const entry of entries) {
            // Split/join avoids `$` special replacement patterns inside rawHtml
            result = result.split(entry.token).join(entry.rawHtml)
        }
        return result
    }

    function remapRawOffsetToFolded(rawOffset: number, entries: readonly FoldEntry[]): number {
        if (entries.length === 0) return rawOffset
        let delta = 0
        for (const e of entries) {
            if (rawOffset >= e.origEnd) {
                delta += e.token.length - (e.origEnd - e.origStart)
            } else if (rawOffset > e.origStart) {
                return e.origStart + delta
            } else {
                break
            }
        }
        return Math.max(0, rawOffset + delta)
    }

    let foldAssets = $state(untrack(() => Boolean(isFullMessageFallback)))
    let foldTable = $state<FoldEntry[]>([])
    let draft = $state('')
    let lastLoadedSignature = ''

    // Seed search query ONLY ONCE when opening in full fallback without an exact focusRange — NEVER re-populate when cleared!
    let findQuery = $state(
        untrack(() => (isFullMessageFallback && !focusRange && initialSearch ? initialSearch.slice(0, 16).trim() : ''))
    )
    let activeMatchIdx = $state(0)
    let textareaEl = $state<HTMLTextAreaElement | null>(null)
    let mirrorEl = $state<HTMLDivElement | null>(null)
    let mirrorBeforeEl = $state<HTMLSpanElement | null>(null)
    let mirrorMarkerEl = $state<HTMLSpanElement | null>(null)

    function loadSourceIntoDraft(rawSource: string, useFold: boolean) {
        if (useFold) {
            const { foldedText, entries } = foldRawAssetHtml(rawSource)
            foldTable = entries
            draft = foldedText
        } else {
            foldTable = []
            draft = rawSource
        }
    }

    function toggleAssetFolding() {
        if (foldAssets) {
            const unfolded = unfoldAssetTokens(draft, foldTable)
            foldAssets = false
            foldTable = []
            draft = unfolded
        } else {
            foldAssets = true
            loadSourceIntoDraft(draft, true)
        }
    }

    // Only reload draft when the parent genuinely switches between paragraph mode <-> full message mode or opens a new target
    $effect(() => {
        const sig = `${isFullMessageFallback ? 'full' : 'block'}:${initialText.length}:${initialText.slice(0, 32)}`
        const range = focusRange
        if (sig !== lastLoadedSignature) {
            lastLoadedSignature = sig
            const shouldFold = isFullMessageFallback && findAssetImageSlotSpans(initialText).length > 0
            foldAssets = shouldFold
            loadSourceIntoDraft(initialText, shouldFold)

            if (isFullMessageFallback && range) {
                const mappedStart = shouldFold ? remapRawOffsetToFolded(range.start, foldTable) : range.start
                const mappedEnd = shouldFold ? remapRawOffsetToFolded(range.end, foldTable) : range.end
                void tick().then(() => {
                    scrollTextareaToRange(mappedStart, Math.max(mappedStart + 1, mappedEnd), true)
                })
            }
        }
    })

    let hasFoldableAssets = $derived(foldTable.length > 0 || (isFullMessageFallback && findAssetImageSlotSpans(draft).length > 0))

    let liveSpeaker = $derived(speakerName ? (extractSpeakerFromRawBlock(draft) ?? speakerName) : null)

    let currentSpeakerColor = $derived.by(() => {
        sparkStore.revision
        if (!liveSpeaker) return '#B8CFF2'
        return resolveSpeakerColor(liveSpeaker, roomKey, userName)
    })

    let isCustomSpeakerColor = $derived.by(() => {
        sparkStore.revision
        if (!liveSpeaker) return false
        return hasExplicitSpeakerColor(liveSpeaker)
    })

    let showSpeakerTools = $state(false)
    let displayAliasDraft = $state('')
    let bindGroupIdx = $state(-1)

    $effect(() => {
        sparkStore.revision
        const sp = liveSpeaker
        if (!sp) {
            displayAliasDraft = ''
            return
        }
        const mapped = resolveSpeakerDisplayName(sp)
        displayAliasDraft = mapped !== sp ? mapped : ''
    })

    function handleSaveDisplayAlias() {
        if (!liveSpeaker) return
        setSpeakerDisplayName(liveSpeaker, displayAliasDraft)
    }

    function handleBindToPaletteGroup() {
        if (!liveSpeaker || bindGroupIdx < 0) return
        if (bindSpeakerAliasToGroup(bindGroupIdx, liveSpeaker)) {
            bindGroupIdx = -1
        }
    }

    let matchPositions = $derived.by(() => {
        const q = findQuery.trim().toLowerCase()
        if (!q || !draft) return [] as number[]
        const hay = draft.toLowerCase()
        const out: number[] = []
        let pos = 0
        while (pos < hay.length) {
            const found = hay.indexOf(q, pos)
            if (found < 0) break
            out.push(found)
            pos = found + Math.max(1, q.length)
            if (out.length >= 300) break
        }
        return out
    })

    // Clamp activeMatchIdx whenever match count changes
    $effect(() => {
        if (matchPositions.length === 0) {
            activeMatchIdx = 0
        } else if (activeMatchIdx >= matchPositions.length) {
            activeMatchIdx = 0
        }
    })

    let activeMatchPreview = $derived.by(() => {
        const q = findQuery.trim()
        if (!q || matchPositions.length === 0) return null
        const idx = ((activeMatchIdx % matchPositions.length) + matchPositions.length) % matchPositions.length
        const start = matchPositions[idx]
        const end = start + q.length
        const before = draft.slice(Math.max(0, start - 24), start).replace(/\s+/g, ' ')
        const hit = draft.slice(start, end).replace(/\s+/g, ' ')
        const after = draft.slice(end, Math.min(draft.length, end + 28)).replace(/\s+/g, ' ')
        return {
            before: start > 24 ? `…${before}` : before,
            hit,
            after: end + 28 < draft.length ? `${after}…` : after,
        }
    })

    /**
     * Exact pixel-accurate soft-wrap scroll measurement using a hidden mirror div matching the textarea's
     * clientWidth, font, line-height, and padding — works reliably even with 10,000-char single-line HTML!
     */
    function measureOffsetPixelTop(el: HTMLTextAreaElement, charOffset: number): number {
        if (mirrorEl && mirrorBeforeEl && mirrorMarkerEl) {
            const cs = window.getComputedStyle(el)
            mirrorEl.style.width = `${el.clientWidth}px`
            mirrorEl.style.font = cs.font
            mirrorEl.style.lineHeight = cs.lineHeight
            mirrorEl.style.padding = cs.padding
            mirrorEl.style.letterSpacing = cs.letterSpacing
            mirrorBeforeEl.textContent = el.value.slice(0, charOffset)
            mirrorMarkerEl.textContent = el.value.slice(charOffset, charOffset + 1) || '​'
            return mirrorMarkerEl.offsetTop
        }
        // Fallback line-ratio only if mirror isn't mounted yet
        const totalLines = Math.max(1, el.value.split('\n').length)
        const targetLine = el.value.slice(0, charOffset).split('\n').length - 1
        return (el.scrollHeight - el.clientHeight) * (targetLine / totalLines)
    }

    function scrollTextareaToRange(start: number, end: number, focusTextarea = false) {
        const el = textareaEl
        if (!el) return
        const len = el.value.length
        const clampedStart = Math.max(0, Math.min(len, start))
        const clampedEnd = Math.max(clampedStart, Math.min(len, end))

        const pixelTop = measureOffsetPixelTop(el, clampedStart)
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
        const targetScroll = Math.max(0, Math.min(maxScroll, Math.round(pixelTop - el.clientHeight * 0.34)))

        if (focusTextarea) {
            el.focus({ preventScroll: true })
        }
        try {
            el.setSelectionRange(clampedStart, clampedEnd)
        } catch {
            // Ignore selection errors on detached inputs
        }
        el.scrollTop = targetScroll
        // Re-assert on next frame because Android WebView sometimes snaps scrollTop after setSelectionRange
        requestAnimationFrame(() => {
            if (textareaEl === el) {
                el.scrollTop = targetScroll
            }
        })
    }

    function jumpToMatch(nextIdx: number, focusTextarea = true) {
        if (matchPositions.length === 0) return
        const wrapped = ((nextIdx % matchPositions.length) + matchPositions.length) % matchPositions.length
        activeMatchIdx = wrapped
        const start = matchPositions[wrapped]
        const qLen = findQuery.trim().length
        scrollTextareaToRange(start, start + qLen, focusTextarea)
    }

    function handleSave() {
        const finalRaw = foldAssets ? unfoldAssetTokens(draft, foldTable) : draft
        onSave(finalRaw)
    }

    onMount(() => {
        if (findQuery.trim() && matchPositions.length > 0 && !focusRange) {
            scrollTextareaToRange(matchPositions[0], matchPositions[0] + findQuery.trim().length, false)
        }
    })

    let modalTitle = $derived(
        isFullMessageFallback
            ? '메시지 전체 고치기'
            : blockKind === 'html-block'
                ? 'CSS 블록 고치기'
                : '문단 바로 고치기'
    )
</script>

<BackLayer onback={onClose} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="ste-backdrop" onclick={onClose}>
    <div class="ste-sheet" onclick={(e) => e.stopPropagation()}>
        <div class="ste-head">
            <h3>{modalTitle}</h3>
            <div class="flex items-center gap-1.5">
                {#if isFullMessageFallback && hasFoldableAssets}
                    <button
                        type="button"
                        class="ste-chip"
                        class:ste-chip-on={foldAssets}
                        onclick={toggleAssetFolding}
                        title="긴 삽화 HTML 태그를 한 줄로 접거나 원본 코드를 펼쳐 봅니다"
                    >
                        {#if foldAssets}
                            <ImageIcon size={12} /> 삽화 코드 접힘 ({foldTable.length})
                        {:else}
                            <CodeIcon size={12} /> 삽화 HTML 펼침
                        {/if}
                    </button>
                {/if}
                {#if !isFullMessageFallback && onOpenFullMessage}
                    <button type="button" class="ste-chip" onclick={onOpenFullMessage} title="메시지 전체 원문에서 이 위치로 이동">
                        <Maximize2Icon size={12} /> 전체
                    </button>
                {/if}
                <button type="button" class="ste-close" onclick={onClose} aria-label="닫기"><XIcon size={18} /></button>
            </div>
        </div>

        {#if isFullMessageFallback}
            <div class="ste-find-wrap">
                <div class="ste-find-bar">
                    <SearchIcon size={13} class="text-textcolor2 shrink-0" />
                    <input
                        type="text"
                        class="ste-find-input"
                        placeholder="찾을 단어 입력…"
                        bind:value={findQuery}
                        oninput={() => {
                            activeMatchIdx = 0
                            if (findQuery.trim()) {
                                void tick().then(() => {
                                    if (matchPositions.length > 0) {
                                        scrollTextareaToRange(matchPositions[0], matchPositions[0] + findQuery.trim().length, false)
                                    }
                                })
                            }
                        }}
                        onkeydown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault()
                                jumpToMatch(e.shiftKey ? activeMatchIdx - 1 : activeMatchIdx + 1, false)
                            }
                        }}
                    />
                    {#if findQuery}
                        <button
                            type="button"
                            class="ste-find-clear"
                            aria-label="검색어 지우기"
                            title="검색어 지우기"
                            onclick={() => { findQuery = ''; activeMatchIdx = 0 }}
                        >
                            <XIcon size={13} />
                        </button>
                    {/if}
                    {#if findQuery.trim()}
                        <span class="ste-find-count">
                            {matchPositions.length > 0 ? `${(activeMatchIdx % matchPositions.length) + 1}/${matchPositions.length}` : '0건'}
                        </span>
                        <button
                            type="button"
                            class="ste-find-btn"
                            disabled={matchPositions.length === 0}
                            onclick={() => jumpToMatch(activeMatchIdx - 1, true)}
                            aria-label="이전 위치로 이동"
                        >
                            <ChevronUpIcon size={15} />
                        </button>
                        <button
                            type="button"
                            class="ste-find-btn"
                            disabled={matchPositions.length === 0}
                            onclick={() => jumpToMatch(activeMatchIdx + 1, true)}
                            aria-label="다음 위치로 이동"
                        >
                            <ChevronDownIcon size={15} />
                        </button>
                    {/if}
                </div>

                {#if activeMatchPreview}
                    <button
                        type="button"
                        class="ste-match-preview"
                        onclick={() => jumpToMatch(activeMatchIdx, true)}
                        title="탭하면 이 위치로 커서를 바로 옮겨요"
                    >
                        <span>{activeMatchPreview.before}</span><mark>{activeMatchPreview.hit}</mark><span>{activeMatchPreview.after}</span>
                    </button>
                {/if}
            </div>
        {:else if blockKind === 'html-block'}
            <p class="ste-hint">CSS 태그 짝이 깨지지 않도록 이 블록만 깔끔하게 잘라냈어요.</p>
        {/if}

        {#if !isFullMessageFallback && liveSpeaker}
            <div class="ste-color-bar">
                <div class="ste-color-who">
                    <span class="ste-color-dot" style="background:{currentSpeakerColor}"></span>
                    <span class="ste-color-name" title={liveSpeaker}>{liveSpeaker}</span>
                    <span class="ste-color-tag">지정색</span>
                </div>
                <div class="ste-color-swatches">
                    {#each QUICK_SPEAKER_SWATCHES as sw}
                        <button
                            type="button"
                            class="ste-swatch"
                            class:ste-swatch-active={currentSpeakerColor.toUpperCase() === sw}
                            style="background:{sw}"
                            title={sw}
                            aria-label={`${liveSpeaker} 색상을 ${sw}로 변경`}
                            onclick={() => liveSpeaker && setSpeakerCustomColor(liveSpeaker, sw)}
                        ></button>
                    {/each}
                    <label class="ste-color-picker-btn" title="직접 색상 고르기">
                        <PaletteIcon size={12} />
                        <input
                            type="color"
                            class="ste-color-native"
                            value={currentSpeakerColor}
                            oninput={(e) => liveSpeaker && setSpeakerCustomColor(liveSpeaker, (e.currentTarget as HTMLInputElement).value)}
                        />
                    </label>
                    {#if isCustomSpeakerColor}
                        <button
                            type="button"
                            class="ste-color-reset"
                            title="자동 색상으로 되돌리기"
                            onclick={() => liveSpeaker && clearSpeakerCustomColor(liveSpeaker)}
                        >
                            <RotateCcwIcon size={11} /> 자동
                        </button>
                    {/if}
                    <button
                        type="button"
                        class="ste-color-reset"
                        class:ste-chip-on={showSpeakerTools}
                        onclick={() => { showSpeakerTools = !showSpeakerTools }}
                    >
                        이름·묶기 {showSpeakerTools ? '▴' : '▾'}
                    </button>
                </div>
            </div>
            {#if showSpeakerTools}
                <div class="ste-speaker-tools">
                    <div class="ste-tool-row">
                        <span class="ste-tool-label">표시 이름</span>
                        <input
                            type="text"
                            class="ste-tool-input"
                            placeholder={`비워두면 「${liveSpeaker}」 그대로 표시`}
                            bind:value={displayAliasDraft}
                            onkeydown={(e) => { if (e.key === 'Enter') handleSaveDisplayAlias() }}
                        />
                        <button type="button" class="ste-tool-btn" onclick={handleSaveDisplayAlias}>적용</button>
                        {#if displayAliasDraft}
                            <button
                                type="button"
                                class="ste-tool-btn"
                                onclick={() => { displayAliasDraft = ''; handleSaveDisplayAlias() }}
                            >해제</button>
                        {/if}
                    </div>
                    {#if sparkStore.palette.entries.length > 0}
                        <div class="ste-tool-row">
                            <span class="ste-tool-label">별명 묶기</span>
                            <select class="ste-tool-select" bind:value={bindGroupIdx}>
                                <option value={-1}>기존 화자 색상 그룹 선택…</option>
                                {#each sparkStore.palette.entries as grp, gIdx (gIdx)}
                                    <option value={gIdx}>{grp.names.join(', ')} ({grp.color})</option>
                                {/each}
                            </select>
                            <button
                                type="button"
                                class="ste-tool-btn"
                                disabled={bindGroupIdx < 0}
                                onclick={handleBindToPaletteGroup}
                            >묶기</button>
                        </div>
                    {/if}
                </div>
            {/if}
        {/if}

        <div class="ste-editor-wrap">
            <textarea
                bind:this={textareaEl}
                class="ste-input"
                class:ste-input-mono={blockKind === 'html-block' || isFullMessageFallback}
                rows={isFullMessageFallback ? 11 : blockKind === 'html-block' ? 8 : 5}
                bind:value={draft}
            ></textarea>
            <!-- Hidden pixel-exact mirror for soft-wrapped scroll calculation -->
            <div bind:this={mirrorEl} class="ste-mirror" aria-hidden="true">
                <span bind:this={mirrorBeforeEl}></span><span bind:this={mirrorMarkerEl}></span>
            </div>
        </div>

        <div class="ste-actions">
            {#if !isFullMessageFallback}
                <button type="button" class="ste-btn ste-danger" onclick={onDelete}>
                    <Trash2Icon size={15} /> {blockKind === 'html-block' ? '이 블록 지우기' : '이 문단 지우기'}
                </button>
            {/if}
            <button type="button" class="ste-btn ste-primary" onclick={handleSave}>
                저장하기
            </button>
        </div>
    </div>
</div>

<style>
    .ste-backdrop { position: fixed; inset: 0; z-index: 85; background: rgba(0,0,0,0.65); display: flex; align-items: flex-end; justify-content: center; }
    .ste-sheet { width: 100%; max-width: 560px; background: var(--risu-theme-bgcolor); border-top: 1px solid var(--risu-theme-darkborderc); padding: 14px 16px calc(16px + env(safe-area-inset-bottom, 0px)); display: flex; flex-direction: column; gap: 9px; color: var(--risu-theme-textcolor); }
    .ste-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .ste-head h3 { margin: 0; font-size: 14.5px; font-weight: 700; }
    .ste-chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 5px; font-size: 11px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor2); white-space: nowrap; }
    .ste-chip-on { border-color: rgba(125, 211, 252, 0.45); color: #bae6fd; background: rgba(125, 211, 252, 0.1); }
    .ste-close { padding: 4px; color: var(--risu-theme-textcolor2); }
    .ste-hint { margin: 0; font-size: 11.5px; color: var(--risu-theme-textcolor2); line-height: 1.4; }
    .ste-find-wrap { display: flex; flex-direction: column; gap: 5px; }
    .ste-find-bar { display: flex; align-items: center; gap: 5px; padding: 5px 8px; border-radius: 7px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); }
    .ste-find-input { flex: 1; min-width: 0; background: transparent; border: 0; outline: none; font-size: 13px; color: var(--risu-theme-textcolor); }
    .ste-find-clear { padding: 3px; border-radius: 4px; color: var(--risu-theme-textcolor2); display: inline-flex; align-items: center; justify-content: center; }
    .ste-find-clear:hover { color: var(--risu-theme-textcolor); background: rgba(255,255,255,0.06); }
    .ste-find-count { font-size: 11px; color: #9bb8ff; font-family: ui-monospace, monospace; white-space: nowrap; padding: 0 2px; }
    .ste-find-btn { width: 26px; height: 24px; border-radius: 5px; display: inline-flex; align-items: center; justify-content: center; color: var(--risu-theme-textcolor); background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.08); }
    .ste-find-btn:active:not(:disabled) { background: rgba(155, 184, 255, 0.22); }
    .ste-find-btn:disabled { opacity: 0.3; }
    .ste-match-preview { text-align: left; font-size: 11.5px; line-height: 1.4; padding: 5px 8px; border-radius: 6px; background: rgba(125, 211, 252, 0.06); border: 1px solid rgba(125, 211, 252, 0.2); color: var(--risu-theme-textcolor2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ste-match-preview mark { background: rgba(253, 224, 71, 0.28); color: #fef08a; padding: 0 2px; border-radius: 3px; font-weight: 700; }
    .ste-editor-wrap { position: relative; width: 100%; }
    .ste-input { width: 100%; padding: 10px; border-radius: 7px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor); font-size: 14px; line-height: 1.55; resize: vertical; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
    .ste-input-mono { font-size: 13px; line-height: 1.52; }
    .ste-mirror { position: fixed; top: -9999px; left: -9999px; visibility: hidden; pointer-events: none; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; box-sizing: border-box; }
    .ste-actions { display: flex; gap: 8px; justify-content: flex-end; }
    .ste-btn { display: inline-flex; align-items: center; gap: 5px; padding: 9px 14px; border-radius: 7px; font-size: 13px; font-weight: 600; border: 1px solid var(--risu-theme-darkborderc); white-space: nowrap; }
    .ste-primary { background: var(--risu-theme-selected); border-color: var(--risu-theme-selected); color: var(--risu-theme-textcolor); flex: 1; justify-content: center; }
    .ste-danger { background: rgba(239, 68, 68, 0.14); border-color: rgba(239, 68, 68, 0.45); color: #fca5a5; }
    .ste-color-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 6px 9px; border-radius: 7px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); }
    .ste-color-who { display: inline-flex; align-items: center; gap: 5px; min-width: 0; }
    .ste-color-dot { width: 9px; height: 9px; border-radius: 2px; transform: rotate(45deg); flex-shrink: 0; box-shadow: 0 0 6px rgba(255,255,255,0.22); }
    .ste-color-name { font-size: 12px; font-weight: 700; max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ste-color-tag { font-size: 10.5px; color: var(--risu-theme-textcolor2); white-space: nowrap; }
    .ste-color-swatches { display: inline-flex; align-items: center; gap: 5px; flex-wrap: wrap; }
    .ste-swatch { width: 17px; height: 17px; border-radius: 999px; border: 1.5px solid rgba(255,255,255,0.18); padding: 0; flex-shrink: 0; transition: transform 0.12s ease; }
    .ste-swatch-active { border-color: #ffffff; transform: scale(1.16); box-shadow: 0 0 0 1.5px rgba(255,255,255,0.45); }
    .ste-color-picker-btn { position: relative; display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 5px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-bgcolor); color: var(--risu-theme-textcolor); cursor: pointer; flex-shrink: 0; }
    .ste-color-native { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; cursor: pointer; }
    .ste-color-reset { display: inline-flex; align-items: center; gap: 3px; padding: 2px 6px; border-radius: 4px; font-size: 10.5px; border: 1px solid var(--risu-theme-darkborderc); background: transparent; color: var(--risu-theme-textcolor2); white-space: nowrap; }
    .ste-speaker-tools { display: flex; flex-direction: column; gap: 6px; padding: 7px 9px; border-radius: 7px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); }
    .ste-tool-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .ste-tool-label { font-size: 11px; font-weight: 700; color: var(--risu-theme-textcolor2); width: 52px; flex-shrink: 0; }
    .ste-tool-input, .ste-tool-select { flex: 1; min-width: 120px; height: 28px; padding: 0 8px; border-radius: 5px; font-size: 12px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-bgcolor); color: var(--risu-theme-textcolor); outline: none; }
    .ste-tool-btn { height: 28px; padding: 0 9px; border-radius: 5px; font-size: 11px; font-weight: 700; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-bgcolor); color: var(--risu-theme-textcolor); white-space: nowrap; }
    .ste-tool-btn:disabled { opacity: 0.4; }
</style>
