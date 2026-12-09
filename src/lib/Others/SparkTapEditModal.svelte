<script lang="ts">
    import { tick } from "svelte";
    import { ChevronDownIcon, ChevronUpIcon, Maximize2Icon, PaletteIcon, RotateCcwIcon, SearchIcon, Trash2Icon, XIcon } from "@lucide/svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import {
        clearSpeakerCustomColor,
        hasExplicitSpeakerColor,
        resolveSpeakerColor,
        setSpeakerCustomColor,
        sparkStore,
    } from "src/ts/spark/sparkSettings.svelte";
    import { extractSpeakerFromRawBlock } from "src/ts/spark/sparkEngine";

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

    let draft = $state(initialText)
    // Follow the speaker typed in the draft (e.g. `アヤト:` → `ライト:`), falling back to the tapped speaker.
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
    let textareaEl = $state<HTMLTextAreaElement | null>(null)
    let findQuery = $state('')
    let activeMatchIdx = $state(0)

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
            if (out.length >= 200) break
        }
        return out
    })

    function scrollTextareaToRange(start: number, end: number, selectText = true) {
        const el = textareaEl
        if (!el) return
        const len = Math.max(1, el.value.length)
        const clampedStart = Math.max(0, Math.min(len, start))
        const clampedEnd = Math.max(clampedStart, Math.min(len, end))
        if (selectText) {
            el.focus({ preventScroll: true })
            el.setSelectionRange(clampedStart, clampedEnd)
        }
        // Compute accurate vertical scroll position from line ratio
        const before = el.value.slice(0, clampedStart)
        const totalLines = Math.max(1, el.value.split('\n').length)
        const targetLine = before.split('\n').length - 1
        const ratio = Math.max(0, Math.min(1, targetLine / totalLines))
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
        el.scrollTop = Math.max(0, Math.round(maxScroll * ratio - el.clientHeight * 0.28))
    }

    function jumpToMatch(idx: number) {
        if (matchPositions.length === 0) return
        const wrapped = ((idx % matchPositions.length) + matchPositions.length) % matchPositions.length
        activeMatchIdx = wrapped
        const start = matchPositions[wrapped]
        scrollTextareaToRange(start, start + findQuery.trim().length, true)
    }

    $effect(() => {
        draft = initialText
        const full = isFullMessageFallback
        const range = focusRange
        if (full && !range && initialSearch && !findQuery) {
            // Pre-populate search box only when offset wasn't auto-found so user can refine immediately
            findQuery = initialSearch.slice(0, 14)
        }
        if (full && range) {
            void tick().then(() => {
                requestAnimationFrame(() => {
                    scrollTextareaToRange(range.start, range.end, true)
                })
            })
        }
    })

    let modalTitle = $derived(
        isFullMessageFallback
            ? '메시지 전체 고치기'
            : blockKind === 'html-block'
                ? 'HTML·CSS 블록 고치기'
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
                {#if !isFullMessageFallback && onOpenFullMessage}
                    <button type="button" class="ste-chip" onclick={onOpenFullMessage} title="메시지 전체 원문에서 이 위치로 이동">
                        <Maximize2Icon size={12} /> 전체
                    </button>
                {/if}
                <button type="button" class="ste-close" onclick={onClose} aria-label="닫기"><XIcon size={18} /></button>
            </div>
        </div>

        {#if isFullMessageFallback}
            <p class="ste-hint">
                {#if focusRange}
                    방금 탭한 위치로 자동 이동했어요 ({draft.length.toLocaleString()}자).
                {:else}
                    정규식·CBS로 만들어진 구간이라 전체 원문({draft.length.toLocaleString()}자)을 열었어요. 아래 검색으로 바로 찾아보세요.
                {/if}
            </p>
            <div class="ste-find-bar">
                <SearchIcon size={13} class="text-textcolor2 shrink-0" />
                <input
                    type="text"
                    class="ste-find-input"
                    placeholder="원문 안에서 빠른 찾기..."
                    bind:value={findQuery}
                    onkeydown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault()
                            jumpToMatch(e.shiftKey ? activeMatchIdx - 1 : activeMatchIdx + 1)
                        }
                    }}
                />
                {#if findQuery.trim()}
                    <span class="ste-find-count">
                        {matchPositions.length > 0 ? `${(activeMatchIdx % matchPositions.length) + 1}/${matchPositions.length}` : '0'}
                    </span>
                    <button type="button" class="ste-find-btn" disabled={matchPositions.length === 0} onclick={() => jumpToMatch(activeMatchIdx - 1)} aria-label="이전 결과">
                        <ChevronUpIcon size={14} />
                    </button>
                    <button type="button" class="ste-find-btn" disabled={matchPositions.length === 0} onclick={() => jumpToMatch(activeMatchIdx + 1)} aria-label="다음 결과">
                        <ChevronDownIcon size={14} />
                    </button>
                {/if}
            </div>
        {:else if blockKind === 'html-block'}
            <p class="ste-hint">HTML·CSS 태그 짝이 깨지지 않도록 이 블록만 안전하게 잘라냈어요.</p>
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
                </div>
            </div>
        {/if}

        <textarea
            bind:this={textareaEl}
            class="ste-input"
            class:ste-input-mono={blockKind === 'html-block' || isFullMessageFallback}
            rows={isFullMessageFallback ? 11 : blockKind === 'html-block' ? 8 : 5}
            bind:value={draft}
        ></textarea>

        <div class="ste-actions">
            {#if !isFullMessageFallback}
                <button type="button" class="ste-btn ste-danger" onclick={onDelete}>
                    <Trash2Icon size={15} /> {blockKind === 'html-block' ? '이 블록 지우기' : '이 문단 지우기'}
                </button>
            {/if}
            <button type="button" class="ste-btn ste-primary" onclick={() => onSave(draft)}>
                저장하기
            </button>
        </div>
    </div>
</div>

<style>
    .ste-backdrop { position: fixed; inset: 0; z-index: 85; background: rgba(0,0,0,0.62); display: flex; align-items: flex-end; justify-content: center; }
    .ste-sheet { width: 100%; max-width: 560px; background: var(--risu-theme-bgcolor); border-top: 1px solid var(--risu-theme-darkborderc); padding: 14px 16px calc(16px + env(safe-area-inset-bottom, 0px)); display: flex; flex-direction: column; gap: 9px; color: var(--risu-theme-textcolor); }
    .ste-head { display: flex; align-items: center; justify-content: space-between; }
    .ste-head h3 { margin: 0; font-size: 14.5px; font-weight: 700; }
    .ste-chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 5px; font-size: 11px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); white-space: nowrap; }
    .ste-close { padding: 4px; color: var(--risu-theme-textcolor2); }
    .ste-hint { margin: 0; font-size: 11.5px; color: var(--risu-theme-textcolor2); line-height: 1.4; }
    .ste-find-bar { display: flex; align-items: center; gap: 6px; padding: 5px 8px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); }
    .ste-find-input { flex: 1; min-width: 0; background: transparent; border: 0; outline: none; font-size: 12.5px; color: var(--risu-theme-textcolor); }
    .ste-find-count { font-size: 11px; color: #9bb8ff; font-family: monospace; white-space: nowrap; }
    .ste-find-btn { padding: 2px 3px; color: var(--risu-theme-textcolor2); }
    .ste-find-btn:hover:not(:disabled) { color: var(--risu-theme-textcolor); }
    .ste-find-btn:disabled { opacity: 0.35; }
    .ste-input { width: 100%; padding: 10px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); color: var(--risu-theme-textcolor); font-size: 14px; line-height: 1.55; resize: vertical; }
    .ste-input-mono { font-size: 12.5px; line-height: 1.5; }
    .ste-actions { display: flex; gap: 8px; justify-content: flex-end; }
    .ste-btn { display: inline-flex; align-items: center; gap: 5px; padding: 9px 14px; font-size: 13px; font-weight: 600; border: 1px solid var(--risu-theme-darkborderc); white-space: nowrap; }
    .ste-primary { background: var(--risu-theme-selected); border-color: var(--risu-theme-selected); color: var(--risu-theme-textcolor); flex: 1; justify-content: center; }
    .ste-danger { background: rgba(239, 68, 68, 0.14); border-color: rgba(239, 68, 68, 0.45); color: #fca5a5; }
    .ste-color-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 6px 9px; border: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg); }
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
</style>
