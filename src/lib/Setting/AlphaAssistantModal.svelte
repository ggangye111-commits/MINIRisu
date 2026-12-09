<script lang="ts">
    import { onMount, tick } from "svelte";
    import {
        ArrowUpRightIcon,
        CheckCircle2Icon,
        CheckIcon,
        ChevronDownIcon,
        CopyIcon,
        CpuIcon,
        PencilIcon,
        PlayIcon,
        RefreshCwIcon,
        RotateCcwIcon,
        SendHorizontalIcon,
        SparklesIcon,
        SquareIcon,
        Trash2Icon,
        XIcon,
    } from "@lucide/svelte";
    import ModelList from "src/lib/UI/ModelList.svelte";
    import { devLogState } from "src/ts/devlog.svelte";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import {
        ALPHA_MAIN_MODEL_SENTINEL,
        getAlphaModelOverride,
        resolveEffectiveAlphaModel,
        setAlphaModelOverride,
        triggerAlphaJump,
    } from "src/ts/alpha/alphaAssistant";
    import {
        alphaChatState,
        deleteAlphaTurn,
        onAlphaModalOpened,
        resetAlphaConversation,
        retryLastAlphaTurn,
        runAlphaMessageAction,
        sendAlphaMessage,
        setAlphaDraft,
        stopAlphaMessage,
        undoAlphaMessageAction,
    } from "src/ts/alpha/alphaChatStore.svelte";
    import alpha1 from "src/etc/alpha_1.webp";
    import alpha2 from "src/etc/alpha_2.webp";
    import alpha3 from "src/etc/alpha_3.webp";

    const PORTRAITS = [alpha1, alpha2, alpha3]

    const QUICK_PROMPTS = [
        { short: '최근 오류 진단', full: '방금 난 오류나 멈춤 기록 있어? 원인 알려 줘' },
        { short: '플러그인·정규식 점검', full: '지금 켜진 플러그인이랑 모듈·정규식 상태 요약해 줘' },
        { short: '이 봇 시트·로어 요약', full: '이 봇 디스크립션이랑 로어북 핵심 설정 알려 줘' },
        { short: '스파크·에셋 위치', full: '스파크 테마랑 에셋 정리는 어디서 해?' },
    ]

    let showModelDrawer = $state(false)
    let showQuickPrompts = $state(false)
    const initialOverride = getAlphaModelOverride()
    let modelOverride = $state(initialOverride)
    let customModelDraft = $state(
        initialOverride && initialOverride !== ALPHA_MAIN_MODEL_SENTINEL
            ? initialOverride
            : (DBState.db?.subModel || '')
    )
    let copiedMsgId = $state<string | null>(null)
    let scrollEl = $state<HTMLDivElement | null>(null)
    let inputEl = $state<HTMLTextAreaElement | null>(null)

    let activeCharName = $derived.by(() => {
        const idx = $selectedCharID
        const ch = idx >= 0 ? DBState.db?.characters?.[idx] : null
        return ch?.name || null
    })

    let errorCount = $derived((devLogState.entries ?? []).filter((e) => e.level === 'error').length)

    let effectiveModel = $derived.by(() => {
        modelOverride
        DBState.db?.subModel
        DBState.db?.aiModel
        return resolveEffectiveAlphaModel()
    })

    function escapeHtml(raw: string): string {
        return raw
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
    }

    function formatInlineMd(escapedLine: string): string {
        return escapedLine
            .replace(/`([^`\n]+)`/g, '<code class="am-inline-code">$1</code>')
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    }

    /** Safe, zero-XSS lightweight Markdown renderer for A's technical answers. */
    function renderAlphaMarkdown(raw: string): string {
        const text = String(raw ?? '').replace(/\r\n?/g, '\n').trim()
        if (!text) return ''

        const codeBlocks: string[] = []
        const tokenized = text.replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g, (_m, lang, code) => {
            const idx = codeBlocks.length
            const langBadge = lang ? `<span class="am-code-lang">${escapeHtml(lang)}</span>` : ''
            codeBlocks.push(
                `<pre class="am-code-block">${langBadge}<code>${escapeHtml(String(code).replace(/\n$/, ''))}</code></pre>`
            )
            return `\u0000CODEBLOCK_${idx}\u0000`
        })

        const lines = tokenized.split('\n')
        const htmlOut: string[] = []
        let inList = false

        const closeList = () => {
            if (inList) {
                htmlOut.push('</ul>')
                inList = false
            }
        }

        for (const rawLine of lines) {
            const trimmed = rawLine.trim()
            const codeMatch = trimmed.match(/^\u0000CODEBLOCK_(\d+)\u0000$/)
            if (codeMatch) {
                closeList()
                htmlOut.push(codeBlocks[Number(codeMatch[1])] ?? '')
                continue
            }
            if (!trimmed) {
                closeList()
                continue
            }
            const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/)
            if (headingMatch) {
                closeList()
                htmlOut.push(`<div class="am-md-h">${formatInlineMd(escapeHtml(headingMatch[1]))}</div>`)
                continue
            }
            const bulletMatch = trimmed.match(/^(?:[-•·*]|\d+[.)])\s+(.+)$/)
            if (bulletMatch) {
                if (!inList) {
                    htmlOut.push('<ul class="am-md-list">')
                    inList = true
                }
                htmlOut.push(`<li>${formatInlineMd(escapeHtml(bulletMatch[1]))}</li>`)
                continue
            }
            const quoteMatch = trimmed.match(/^>\s*(.+)$/)
            if (quoteMatch) {
                closeList()
                htmlOut.push(`<blockquote class="am-md-quote">${formatInlineMd(escapeHtml(quoteMatch[1]))}</blockquote>`)
                continue
            }
            closeList()
            htmlOut.push(`<p class="am-md-p">${formatInlineMd(escapeHtml(rawLine))}</p>`)
        }
        closeList()

        return htmlOut.join('').replace(/\u0000CODEBLOCK_(\d+)\u0000/g, (_m, i) => codeBlocks[Number(i)] ?? '')
    }

    function formatTime(ts: number): string {
        if (!ts) return ''
        const d = new Date(ts)
        const hh = String(d.getHours()).padStart(2, '0')
        const mm = String(d.getMinutes()).padStart(2, '0')
        return `${hh}:${mm}`
    }

    async function scrollToBottom() {
        await tick()
        if (scrollEl) {
            scrollEl.scrollTop = scrollEl.scrollHeight
        }
    }

    function syncTextareaHeight() {
        const el = inputEl
        if (!el) return
        el.style.height = 'auto'
        el.style.height = `${Math.min(116, Math.max(38, el.scrollHeight))}px`
    }

    function applyModelOverride(next: string) {
        setAlphaModelOverride(next)
        modelOverride = next
        if (next && next !== ALPHA_MAIN_MODEL_SENTINEL) {
            customModelDraft = next
        }
    }

    /** Closing the sheet NEVER aborts an in-flight answer — A finishes in the background! */
    function closePanel() {
        minirisuPanels.alphaChat = false
    }

    async function handleSend(customQuery?: string) {
        const q = (customQuery ?? alphaChatState.inputDraft).trim()
        if (!q || alphaChatState.sending) return
        showQuickPrompts = false
        if (customQuery === undefined) {
            setAlphaDraft('')
            await tick()
            syncTextareaHeight()
        }
        void scrollToBottom()
        await sendAlphaMessage(q)
        void scrollToBottom()
    }

    async function copyMessageText(msgId: string, text: string) {
        try {
            await navigator.clipboard.writeText(text)
            copiedMsgId = msgId
            setTimeout(() => {
                if (copiedMsgId === msgId) copiedMsgId = null
            }, 1400)
        } catch {
            // Ignore clipboard permission failure
        }
    }

    function editUserMessage(msgId: string, text: string) {
        if (alphaChatState.sending) return
        deleteAlphaTurn(msgId)
        setAlphaDraft(text)
        void tick().then(() => {
            syncTextareaHeight()
            inputEl?.focus()
        })
    }

    onMount(() => {
        onAlphaModalOpened()
        syncTextareaHeight()
        void scrollToBottom()
    })

    $effect(() => {
        alphaChatState.messages.length
        alphaChatState.sending
        void scrollToBottom()
    })
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="am-backdrop" onclick={closePanel}>
    <div class="am-sheet" onclick={(e) => e.stopPropagation()}>
        <!-- Top Workroom Header -->
        <header class="am-head">
            <button
                type="button"
                class="am-portrait-btn"
                title="표정 바꾸기"
                onclick={() => { alphaChatState.portraitIdx = (alphaChatState.portraitIdx + 1) % PORTRAITS.length }}
            >
                <img src={PORTRAITS[alphaChatState.portraitIdx]} alt="A" draggable="false" />
            </button>

            <div class="am-head-info">
                <div class="am-head-top">
                    <span class="am-status-dot" class:am-status-busy={alphaChatState.sending}></span>
                    <h3 class="am-name">A</h3>
                    <span class="am-sub">WORKROOM</span>
                    {#if activeCharName}
                        <span class="am-ctx-pill" title={`현재 연결된 방: ${activeCharName}`}>
                            {activeCharName}
                        </span>
                    {/if}
                    {#if errorCount > 0}
                        <span class="am-ctx-pill am-ctx-err">오류 {errorCount}</span>
                    {/if}
                </div>

                <button
                    type="button"
                    class="am-model-trigger"
                    class:am-model-open={showModelDrawer}
                    onclick={() => { showModelDrawer = !showModelDrawer }}
                    title="A가 사용할 모델 바꾸기"
                >
                    <CpuIcon size={11} />
                    <span class="truncate">{effectiveModel.label}</span>
                    <ChevronDownIcon size={11} />
                </button>
            </div>

            <div class="am-head-btns">
                <button
                    type="button"
                    class="am-top-btn"
                    title="대화 새로 시작"
                    onclick={() => resetAlphaConversation()}
                >
                    <Trash2Icon size={15} />
                </button>
                <button
                    type="button"
                    class="am-top-btn"
                    aria-label="닫기 (답변 중이어도 백그라운드에서 계속 받음)"
                    onclick={closePanel}
                >
                    <XIcon size={18} />
                </button>
            </div>
        </header>

        <!-- Collapsible Model Selector -->
        {#if showModelDrawer}
            <div class="am-drawer">
                <div class="am-mode-row">
                    <button
                        type="button"
                        class="am-mode-btn"
                        class:am-mode-on={modelOverride === ''}
                        onclick={() => applyModelOverride('')}
                    >
                        보조 모델
                    </button>
                    <button
                        type="button"
                        class="am-mode-btn"
                        class:am-mode-on={modelOverride === ALPHA_MAIN_MODEL_SENTINEL}
                        onclick={() => applyModelOverride(ALPHA_MAIN_MODEL_SENTINEL)}
                    >
                        메인 모델 따라가기
                    </button>
                    <button
                        type="button"
                        class="am-mode-btn"
                        class:am-mode-on={Boolean(modelOverride && modelOverride !== ALPHA_MAIN_MODEL_SENTINEL)}
                        onclick={() => {
                            const fallback = customModelDraft || DBState.db?.subModel || DBState.db?.aiModel || ''
                            if (fallback) applyModelOverride(fallback)
                        }}
                    >
                        전용 모델 지정
                    </button>
                </div>

                {#if modelOverride && modelOverride !== ALPHA_MAIN_MODEL_SENTINEL}
                    <div class="mt-2">
                        <ModelList
                            bind:value={customModelDraft}
                            noMargin={true}
                            onChange={(v) => applyModelOverride(v)}
                        />
                    </div>
                {/if}
                <p class="am-drawer-note">
                    답변을 기다리는 동안 창을 닫아도 끊기지 않고 뒤에서 끝까지 적어 둬요.
                </p>
            </div>
        {/if}

        <!-- Conversation Log -->
        <div class="am-log" bind:this={scrollEl}>
            {#each alphaChatState.messages as msg, msgIdx (msg.id)}
                {#if msg.role === 'user'}
                    <article class="am-turn-user">
                        <div class="am-user-card">{msg.text}</div>
                        {#if !alphaChatState.sending}
                            <div class="am-turn-tools am-tools-right">
                                <button
                                    type="button"
                                    class="am-tool-btn"
                                    title="질문 고쳐서 다시 묻기"
                                    onclick={() => editUserMessage(msg.id, msg.text)}
                                >
                                    <PencilIcon size={11} /> 수정
                                </button>
                                <button
                                    type="button"
                                    class="am-tool-btn"
                                    title="복사"
                                    onclick={() => copyMessageText(msg.id, msg.text)}
                                >
                                    {#if copiedMsgId === msg.id}
                                        <CheckIcon size={11} /> 복사됨
                                    {:else}
                                        <CopyIcon size={11} /> 복사
                                    {/if}
                                </button>
                                <button
                                    type="button"
                                    class="am-tool-btn"
                                    title="이 메시지 지우기"
                                    onclick={() => deleteAlphaTurn(msg.id)}
                                >
                                    <Trash2Icon size={11} />
                                </button>
                            </div>
                        {/if}
                    </article>
                {:else}
                    <article class="am-turn-alpha">
                        <div class="am-alpha-nameplate">
                            <span class="am-alpha-tag">A</span>
                            {#if msg.modelLabel}
                                <span class="am-alpha-meta">{msg.modelLabel}</span>
                            {/if}
                            {#if msg.timestamp}
                                <span class="am-alpha-time">{formatTime(msg.timestamp)}</span>
                            {/if}
                        </div>

                        <div class="am-alpha-prose">
                            {@html renderAlphaMarkdown(msg.text)}
                        </div>

                        <!-- Executable Actions -->
                        {#if msg.actions && msg.actions.length > 0}
                            <div class="am-act-stack">
                                {#each msg.actions as act, actIdx (act.id)}
                                    <div class="am-act-row">
                                        <div class="am-act-meta">
                                            <span class="am-act-label">{act.label}</span>
                                            {#if act.status === 'applied'}
                                                <span class="am-act-state am-state-ok">
                                                    <CheckCircle2Icon size={11} /> 적용 완료
                                                </span>
                                            {:else if act.status === 'undone'}
                                                <span class="am-act-state">원래대로 되돌림</span>
                                            {:else if act.status === 'error'}
                                                <span class="am-act-state am-state-err">{act.errorText || '실패'}</span>
                                            {/if}
                                        </div>

                                        {#if act.status === 'applied' && act.undo}
                                            <button
                                                type="button"
                                                class="am-act-btn am-btn-undo"
                                                disabled={alphaChatState.busyActionId === act.id}
                                                onclick={() => undoAlphaMessageAction(msgIdx, actIdx)}
                                                title={act.undo.summary}
                                            >
                                                <RotateCcwIcon size={11} /> 되돌리기
                                            </button>
                                        {:else}
                                            <button
                                                type="button"
                                                class="am-act-btn am-btn-run"
                                                disabled={alphaChatState.busyActionId === act.id}
                                                onclick={() => runAlphaMessageAction(msgIdx, actIdx)}
                                            >
                                                <PlayIcon size={11} /> 실행
                                            </button>
                                        {/if}
                                    </div>
                                {/each}
                            </div>
                        {/if}

                        <!-- Direct Panel / Tab Jumps -->
                        {#if msg.jumps && msg.jumps.length > 0}
                            <div class="am-jump-row">
                                {#each msg.jumps as jmp (jmp.id)}
                                    <button
                                        type="button"
                                        class="am-jump-btn"
                                        onclick={() => triggerAlphaJump(jmp)}
                                    >
                                        <ArrowUpRightIcon size={12} />
                                        <span>{jmp.label}</span>
                                    </button>
                                {/each}
                            </div>
                        {/if}

                        {#if msg.id !== 'alpha-intro' && !alphaChatState.sending}
                            <div class="am-turn-tools">
                                <button
                                    type="button"
                                    class="am-tool-btn"
                                    onclick={() => copyMessageText(msg.id, msg.text)}
                                >
                                    {#if copiedMsgId === msg.id}
                                        <CheckIcon size={11} /> 복사됨
                                    {:else}
                                        <CopyIcon size={11} /> 복사
                                    {/if}
                                </button>
                                <button
                                    type="button"
                                    class="am-tool-btn"
                                    onclick={() => retryLastAlphaTurn(msgIdx)}
                                >
                                    <RefreshCwIcon size={11} /> 다시 답 받기
                                </button>
                                <button
                                    type="button"
                                    class="am-tool-btn"
                                    title="이 답변 지우기"
                                    onclick={() => deleteAlphaTurn(msg.id)}
                                >
                                    <Trash2Icon size={11} />
                                </button>
                            </div>
                        {/if}
                    </article>
                {/if}
            {/each}

            {#if alphaChatState.sending}
                <article class="am-turn-alpha am-turn-pending">
                    <div class="am-alpha-nameplate">
                        <span class="am-alpha-tag">A</span>
                        <span class="am-alpha-meta">{(alphaChatState.elapsedTenths / 10).toFixed(1)}초째 확인 중</span>
                    </div>
                    <div class="am-pending-line">
                        <span class="am-typing-bars" aria-hidden="true">
                            <i></i><i></i><i></i>
                        </span>
                        <span>미니리스 로그랑 시트 대조하고 있어… (창 닫아도 계속 적어 둘게)</span>
                    </div>
                </article>
            {/if}

            {#if (alphaChatState.messages.length <= 1 || showQuickPrompts) && !alphaChatState.sending}
                <div class="am-quick-grid">
                    {#each QUICK_PROMPTS as qp}
                        <button
                            type="button"
                            class="am-quick-card"
                            onclick={() => handleSend(qp.full)}
                        >
                            <span class="am-quick-title">{qp.short}</span>
                            <span class="am-quick-desc">{qp.full}</span>
                        </button>
                    {/each}
                </div>
            {/if}
        </div>

        <!-- Composer Footer -->
        <footer class="am-composer">
            <button
                type="button"
                class="am-quick-toggle"
                class:am-quick-toggle-on={showQuickPrompts}
                title="자주 쓰는 진단 질문 보기"
                onclick={() => { showQuickPrompts = !showQuickPrompts }}
            >
                <SparklesIcon size={15} />
            </button>

            <textarea
                bind:this={inputEl}
                class="am-input"
                rows="1"
                placeholder="A에게 물어보기…"
                value={alphaChatState.inputDraft}
                oninput={(e) => {
                    setAlphaDraft((e.currentTarget as HTMLTextAreaElement).value)
                    syncTextareaHeight()
                }}
                onkeydown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && window.innerWidth >= 700) {
                        e.preventDefault()
                        void handleSend()
                    }
                }}
            ></textarea>

            {#if alphaChatState.sending}
                <button
                    type="button"
                    class="am-send am-stop"
                    aria-label="응답 중단"
                    title="응답 중단"
                    onclick={stopAlphaMessage}
                >
                    <SquareIcon size={14} />
                </button>
            {:else}
                <button
                    type="button"
                    class="am-send"
                    disabled={!alphaChatState.inputDraft.trim()}
                    aria-label="보내기"
                    onclick={() => handleSend()}
                >
                    <SendHorizontalIcon size={16} />
                </button>
            {/if}
        </footer>
    </div>
</div>

<style>
    .am-backdrop {
        position: fixed;
        inset: 0;
        z-index: 9200;
        background: rgba(5, 7, 11, 0.72);
        backdrop-filter: blur(4px);
        display: flex;
        align-items: flex-end;
        justify-content: center;
    }
    @media (min-width: 700px) {
        .am-backdrop {
            align-items: center;
            padding: 20px;
        }
    }
    .am-sheet {
        width: 100%;
        max-width: 580px;
        height: min(88dvh, 760px);
        background: #101217;
        border: 1px solid rgba(196, 232, 248, 0.16);
        border-bottom: 0;
        border-radius: 16px 16px 0 0;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        color: #e2e8f0;
        box-shadow: 0 -12px 40px rgba(0, 0, 0, 0.55);
    }
    @media (min-width: 700px) {
        .am-sheet {
            border-bottom: 1px solid rgba(196, 232, 248, 0.16);
            border-radius: 14px;
        }
    }

    /* Header */
    .am-head {
        display: flex;
        align-items: center;
        gap: 11px;
        padding: 11px 13px;
        background: #151820;
        border-bottom: 1px solid rgba(148, 163, 184, 0.14);
        flex-shrink: 0;
    }
    .am-portrait-btn {
        width: 50px;
        height: 50px;
        padding: 0;
        border-radius: 11px;
        overflow: hidden;
        border: 1px solid rgba(186, 230, 253, 0.28);
        background: #0b0d12;
        flex-shrink: 0;
        transition: transform 0.12s ease;
    }
    .am-portrait-btn:active {
        transform: scale(0.95);
    }
    .am-portrait-btn img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center 20%;
        display: block;
    }
    .am-head-info {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 4px;
    }
    .am-head-top {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
    }
    .am-status-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: #7dd3fc;
        box-shadow: 0 0 7px rgba(125, 211, 252, 0.7);
        flex-shrink: 0;
    }
    .am-status-busy {
        background: #fde047;
        box-shadow: 0 0 8px rgba(253, 224, 71, 0.85);
    }
    .am-name {
        margin: 0;
        font-size: 15px;
        font-weight: 800;
        color: #f8fafc;
        letter-spacing: 0.03em;
    }
    .am-sub {
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.12em;
        color: #64748b;
    }
    .am-ctx-pill {
        font-size: 10.5px;
        padding: 1px 7px;
        border-radius: 999px;
        background: rgba(125, 211, 252, 0.1);
        border: 1px solid rgba(125, 211, 252, 0.22);
        color: #bae6fd;
        max-width: 130px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .am-ctx-err {
        background: rgba(248, 113, 113, 0.12);
        border-color: rgba(248, 113, 113, 0.3);
        color: #fca5a5;
    }
    .am-model-trigger {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        width: fit-content;
        max-width: 100%;
        padding: 2px 8px;
        border-radius: 6px;
        font-size: 11px;
        color: #94a3b8;
        background: #0d0f14;
        border: 1px solid rgba(148, 163, 184, 0.18);
    }
    .am-model-open {
        border-color: rgba(125, 211, 252, 0.45);
        color: #e0f2fe;
    }
    .am-head-btns {
        display: flex;
        align-items: center;
        gap: 2px;
        flex-shrink: 0;
    }
    .am-top-btn {
        width: 34px;
        height: 34px;
        border-radius: 8px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: #94a3b8;
    }
    .am-top-btn:hover {
        color: #f1f5f9;
        background: rgba(255, 255, 255, 0.05);
    }

    /* Model Drawer */
    .am-drawer {
        padding: 10px 13px;
        background: #13161d;
        border-bottom: 1px solid rgba(148, 163, 184, 0.14);
        flex-shrink: 0;
    }
    .am-mode-row {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
    }
    .am-mode-btn {
        padding: 5px 10px;
        border-radius: 6px;
        font-size: 11.5px;
        font-weight: 600;
        color: #94a3b8;
        background: #0c0e13;
        border: 1px solid rgba(148, 163, 184, 0.18);
    }
    .am-mode-on {
        color: #e0f2fe;
        background: rgba(125, 211, 252, 0.14);
        border-color: rgba(125, 211, 252, 0.48);
    }
    .am-drawer-note {
        margin: 6px 0 0;
        font-size: 11px;
        color: #64748b;
    }

    /* Log Body */
    .am-log {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        padding: 15px 14px;
        display: flex;
        flex-direction: column;
        gap: 16px;
    }

    /* User Turn */
    .am-turn-user {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 4px;
    }
    .am-user-card {
        max-width: 84%;
        padding: 8px 12px;
        border-radius: 10px 10px 2px 10px;
        background: #1c222d;
        border: 1px solid rgba(186, 230, 253, 0.2);
        color: #f1f5f9;
        font-size: 13.5px;
        line-height: 1.5;
        white-space: pre-wrap;
        word-break: keep-all;
        overflow-wrap: anywhere;
    }

    /* Alpha Turn — Editorial Workroom Line Layout (No clunky fat bubble!) */
    .am-turn-alpha {
        display: flex;
        flex-direction: column;
        gap: 7px;
        padding-left: 11px;
        border-left: 2px solid rgba(125, 211, 252, 0.42);
    }
    .am-turn-pending {
        border-left-color: rgba(253, 224, 71, 0.55);
    }
    .am-alpha-nameplate {
        display: flex;
        align-items: center;
        gap: 7px;
    }
    .am-alpha-tag {
        font-size: 12px;
        font-weight: 800;
        letter-spacing: 0.06em;
        color: #7dd3fc;
    }
    .am-alpha-meta {
        font-size: 10.5px;
        color: #64748b;
        max-width: 200px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .am-alpha-time {
        font-size: 10px;
        color: #475569;
        margin-left: auto;
    }
    .am-alpha-prose {
        font-size: 13.5px;
        line-height: 1.62;
        color: #e2e8f0;
        word-break: keep-all;
        overflow-wrap: anywhere;
        display: flex;
        flex-direction: column;
        gap: 7px;
    }
    .am-alpha-prose :global(.am-md-p) {
        margin: 0;
        white-space: pre-wrap;
    }
    .am-alpha-prose :global(.am-md-h) {
        font-size: 13.5px;
        font-weight: 700;
        color: #f8fafc;
        margin-top: 2px;
    }
    .am-alpha-prose :global(strong) {
        color: #f8fafc;
        font-weight: 700;
    }
    .am-alpha-prose :global(.am-inline-code) {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
        padding: 1px 5px;
        border-radius: 4px;
        background: rgba(148, 163, 184, 0.14);
        border: 1px solid rgba(148, 163, 184, 0.2);
        color: #bae6fd;
    }
    .am-alpha-prose :global(.am-code-block) {
        margin: 2px 0;
        padding: 9px 11px;
        border-radius: 8px;
        background: #0a0c10;
        border: 1px solid rgba(148, 163, 184, 0.18);
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
        line-height: 1.5;
        color: #cbd5e1;
        overflow-x: auto;
        position: relative;
    }
    .am-alpha-prose :global(.am-code-lang) {
        display: block;
        font-size: 10px;
        color: #64748b;
        margin-bottom: 4px;
        text-transform: uppercase;
        letter-spacing: 0.06em;
    }
    .am-alpha-prose :global(.am-md-list) {
        margin: 0;
        padding-left: 17px;
        display: flex;
        flex-direction: column;
        gap: 4px;
    }
    .am-alpha-prose :global(.am-md-list li::marker) {
        color: #7dd3fc;
    }
    .am-alpha-prose :global(.am-md-quote) {
        margin: 0;
        padding: 5px 10px;
        border-left: 2px solid rgba(148, 163, 184, 0.35);
        background: rgba(255, 255, 255, 0.025);
        color: #cbd5e1;
        font-size: 12.5px;
    }

    /* Per-turn micro tools */
    .am-turn-tools {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-top: 1px;
    }
    .am-tools-right {
        justify-content: flex-end;
    }
    .am-tool-btn {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 2px 5px;
        border-radius: 4px;
        font-size: 11px;
        color: #64748b;
        transition: color 0.12s ease, background 0.12s ease;
    }
    .am-tool-btn:hover {
        color: #cbd5e1;
        background: rgba(255, 255, 255, 0.04);
    }

    /* Pending animation */
    .am-pending-line {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 12.5px;
        color: #94a3b8;
    }
    .am-typing-bars {
        display: inline-flex;
        align-items: center;
        gap: 3px;
    }
    .am-typing-bars i {
        width: 3px;
        height: 11px;
        border-radius: 2px;
        background: #7dd3fc;
        display: inline-block;
        animation: amBarWave 0.9s ease-in-out infinite;
    }
    .am-typing-bars i:nth-child(2) { animation-delay: 0.15s; }
    .am-typing-bars i:nth-child(3) { animation-delay: 0.3s; }
    @keyframes amBarWave {
        0%, 100% { opacity: 0.3; transform: scaleY(0.55); }
        50% { opacity: 1; transform: scaleY(1); }
    }

    /* Reversible Action Cards */
    .am-act-stack {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin-top: 2px;
    }
    .am-act-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 8px 10px;
        border-radius: 8px;
        background: #161922;
        border: 1px solid rgba(148, 163, 184, 0.18);
    }
    .am-act-meta {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
    }
    .am-act-label {
        font-size: 12.5px;
        font-weight: 600;
        color: #f1f5f9;
        line-height: 1.35;
    }
    .am-act-state {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        font-size: 10.5px;
        color: #94a3b8;
    }
    .am-state-ok { color: #6ee7b7; }
    .am-state-err { color: #fca5a5; }
    .am-act-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 5px 10px;
        border-radius: 6px;
        font-size: 11.5px;
        font-weight: 700;
        white-space: nowrap;
        flex-shrink: 0;
    }
    .am-btn-run {
        background: rgba(125, 211, 252, 0.16);
        border: 1px solid rgba(125, 211, 252, 0.45);
        color: #e0f2fe;
    }
    .am-btn-undo {
        background: rgba(253, 224, 71, 0.12);
        border: 1px solid rgba(253, 224, 71, 0.38);
        color: #fef08a;
    }

    /* Jump buttons */
    .am-jump-row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 2px;
    }
    .am-jump-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 4px 10px;
        border-radius: 6px;
        font-size: 11.5px;
        font-weight: 600;
        color: #bae6fd;
        background: rgba(125, 211, 252, 0.08);
        border: 1px solid rgba(125, 211, 252, 0.26);
    }

    /* Quick Prompt Grid */
    .am-quick-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 7px;
        margin-top: 4px;
    }
    .am-quick-card {
        text-align: left;
        padding: 8px 10px;
        border-radius: 8px;
        background: #151821;
        border: 1px solid rgba(148, 163, 184, 0.16);
        display: flex;
        flex-direction: column;
        gap: 2px;
        transition: border-color 0.14s ease, background 0.14s ease;
    }
    .am-quick-card:hover {
        border-color: rgba(125, 211, 252, 0.4);
        background: #191d28;
    }
    .am-quick-title {
        font-size: 12px;
        font-weight: 700;
        color: #e2e8f0;
    }
    .am-quick-desc {
        font-size: 11px;
        color: #64748b;
        line-height: 1.35;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
    }

    /* Composer */
    .am-composer {
        display: flex;
        align-items: flex-end;
        gap: 7px;
        padding: 9px 11px calc(10px + env(safe-area-inset-bottom, 0px));
        background: #151820;
        border-top: 1px solid rgba(148, 163, 184, 0.14);
        flex-shrink: 0;
    }
    .am-quick-toggle {
        width: 38px;
        height: 38px;
        border-radius: 9px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        color: #94a3b8;
        background: #0d0f14;
        border: 1px solid rgba(148, 163, 184, 0.18);
    }
    .am-quick-toggle-on {
        color: #7dd3fc;
        border-color: rgba(125, 211, 252, 0.45);
        background: rgba(125, 211, 252, 0.1);
    }
    .am-input {
        flex: 1;
        min-width: 0;
        height: 38px;
        max-height: 116px;
        padding: 8px 11px;
        border-radius: 9px;
        border: 1px solid rgba(148, 163, 184, 0.2);
        background: #0c0e13;
        color: #f1f5f9;
        font-size: 13.5px;
        line-height: 1.45;
        resize: none;
        outline: none;
    }
    .am-input::placeholder {
        color: #64748b;
    }
    .am-input:focus {
        border-color: rgba(125, 211, 252, 0.5);
    }
    .am-send {
        width: 38px;
        height: 38px;
        border-radius: 9px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        background: rgba(125, 211, 252, 0.18);
        border: 1px solid rgba(125, 211, 252, 0.45);
        color: #e0f2fe;
    }
    .am-send:disabled {
        opacity: 0.35;
    }
    .am-stop {
        background: rgba(239, 68, 68, 0.2);
        border-color: rgba(239, 68, 68, 0.5);
        color: #fca5a5;
    }
</style>
