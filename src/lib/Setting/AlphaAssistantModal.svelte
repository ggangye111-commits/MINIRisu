<script lang="ts">
    import { tick } from "svelte";
    import {
        ArrowUpRightIcon,
        CheckCircle2Icon,
        ChevronDownIcon,
        CpuIcon,
        PlayIcon,
        RotateCcwIcon,
        SendHorizontalIcon,
        SquareIcon,
        Trash2Icon,
        XIcon,
    } from "@lucide/svelte";
    import alpha1 from "src/etc/alpha_1.webp";
    import alpha2 from "src/etc/alpha_2.webp";
    import alpha3 from "src/etc/alpha_3.webp";
    import ModelList from "src/lib/UI/ModelList.svelte";
    import { devLogState } from "src/ts/devlog.svelte";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import {
        ALPHA_MAIN_MODEL_SENTINEL,
        askAlphaAssistant,
        executeAlphaAction,
        getAlphaModelOverride,
        resolveEffectiveAlphaModel,
        setAlphaModelOverride,
        triggerAlphaJump,
        undoAlphaAction,
        type AlphaChatMessage,
        type AlphaProposedAction,
    } from "src/ts/alpha/alphaAssistant";

    const PORTRAITS = [alpha1, alpha2, alpha3]
    const SESSION_HISTORY_KEY = 'minirisu_alpha_chat_session_v1'
    const SEEN_ERRORS_KEY = 'minirisu_alpha_seen_errors'

    const QUICK_PROMPTS = [
        '방금 난 오류나 멈춤 기록 있어?',
        '지금 켜진 플러그인이랑 모듈·정규식 상태 요약해 줘',
        '이 봇 디스크립션이랑 로어북 핵심 설정 알려 줘',
        '스파크 테마랑 에셋 정리는 어디서 해?',
    ]

    let portraitIdx = $state(0)
    let showModelDrawer = $state(false)
    const initialOverride = getAlphaModelOverride()
    let modelOverride = $state(initialOverride)
    let customModelDraft = $state(
        initialOverride && initialOverride !== ALPHA_MAIN_MODEL_SENTINEL ? initialOverride : (DBState.db?.subModel || '')
    )
    let inputDraft = $state('')
    let sending = $state(false)
    let busyActionId = $state<string | null>(null)
    let abortCtrl: AbortController | null = null
    let scrollEl = $state<HTMLDivElement | null>(null)

    let activeCharName = $derived.by(() => {
        const idx = $selectedCharID
        const ch = idx >= 0 ? DBState.db?.characters?.[idx] : null
        return ch?.name || null
    })

    let effectiveModel = $derived.by(() => {
        modelOverride
        DBState.db?.subModel
        DBState.db?.aiModel
        return resolveEffectiveAlphaModel()
    })

    function makeIntroMessage(): AlphaChatMessage {
        const who = (DBState.db?.username && DBState.db.username !== 'User') ? DBState.db.username : '정민'
        const errCount = (devLogState.entries ?? []).filter((e) => e.level === 'error').length
        const seen = Number(localStorage.getItem(SEEN_ERRORS_KEY) ?? 0)
        const unseen = Math.max(0, errCount - Math.min(seen, errCount))
        localStorage.setItem(SEEN_ERRORS_KEY, String(errCount))

        const botNote = activeCharName ? `지금 열려 있는 방은 '${activeCharName}'이고, ` : ''
        const errNote = unseen > 0
            ? `새로 찍힌 오류 로그가 ${unseen}개 보여. 바로 원인 봐 줄까?`
            : '오류 로그, 설정 위치, 플러그인·정규식, 이 봇 로어북이나 디스크립션 내용까지 다 보고 있으니까 편하게 물어봐.'

        return {
            id: 'alpha-intro',
            role: 'assistant',
            text: `…불렀어, ${who}? ${botNote}${errNote}`,
            timestamp: Date.now(),
        }
    }

    function loadInitialMessages(): AlphaChatMessage[] {
        try {
            const raw = sessionStorage.getItem(SESSION_HISTORY_KEY)
            if (raw) {
                const parsed = JSON.parse(raw)
                // Only restore real conversations. An intro-only session is regenerated so the greeting
                // reflects the room that is open now (e.g. after switching characters).
                if (Array.isArray(parsed) && parsed.some((m: AlphaChatMessage) => m?.role === 'user')) {
                    return parsed.map((m: AlphaChatMessage) => ({
                        ...m,
                        // Undo closures cannot survive JSON serialization across full reloads; mark un-applied safely
                        actions: (m.actions ?? []).map((a) => ({
                            ...a,
                            status: a.status === 'applied' ? 'idle' : a.status,
                            undo: undefined,
                        })),
                    }))
                }
            }
        } catch {
            // Ignore corrupt session cache
        }
        return [makeIntroMessage()]
    }

    let messages = $state<AlphaChatMessage[]>(loadInitialMessages())

    function persistSession() {
        try {
            const serializable = messages.slice(-24).map((m) => ({
                id: m.id,
                role: m.role,
                text: m.text,
                jumps: m.jumps,
                actions: (m.actions ?? []).map(({ undo: _u, ...rest }) => rest),
                usedFallback: m.usedFallback,
                modelLabel: m.modelLabel,
                timestamp: m.timestamp,
            }))
            sessionStorage.setItem(SESSION_HISTORY_KEY, JSON.stringify(serializable))
        } catch {
            // Ignore quota errors
        }
    }

    async function scrollToBottom() {
        await tick()
        if (scrollEl) {
            scrollEl.scrollTop = scrollEl.scrollHeight
        }
    }

    function applyModelOverride(next: string) {
        setAlphaModelOverride(next)
        modelOverride = next
        if (next && next !== ALPHA_MAIN_MODEL_SENTINEL) {
            customModelDraft = next
        }
    }

    function resetConversation() {
        if (sending) {
            abortCtrl?.abort()
            sending = false
        }
        sessionStorage.removeItem(SESSION_HISTORY_KEY)
        messages = [makeIntroMessage()]
    }

    function closePanel() {
        if (sending) {
            abortCtrl?.abort()
            sending = false
        }
        minirisuPanels.alphaChat = false
    }

    async function sendQuery(customQuery?: string) {
        const q = (customQuery ?? inputDraft).trim()
        if (!q || sending) return
        if (!customQuery) inputDraft = ''

        const priorHistory = [...messages]
        const userMsg: AlphaChatMessage = {
            id: `alpha-u-${Date.now()}`,
            role: 'user',
            text: q,
            timestamp: Date.now(),
        }
        messages = [...messages, userMsg]
        persistSession()
        await scrollToBottom()

        sending = true
        portraitIdx = (portraitIdx + 1) % PORTRAITS.length
        abortCtrl = new AbortController()
        try {
            const reply = await askAlphaAssistant(priorHistory, q, abortCtrl.signal)
            messages = [...messages, reply]
            persistSession()
            await scrollToBottom()
        } finally {
            sending = false
            abortCtrl = null
        }
    }

    async function handleRunAction(msgIdx: number, actIdx: number) {
        const act = messages[msgIdx]?.actions?.[actIdx]
        if (!act || busyActionId) return
        busyActionId = act.id
        try {
            await executeAlphaAction(act)
            messages[msgIdx].actions![actIdx] = { ...act }
            messages = [...messages]
        } finally {
            busyActionId = null
        }
    }

    async function handleUndoAction(msgIdx: number, actIdx: number) {
        const act = messages[msgIdx]?.actions?.[actIdx]
        if (!act || !act.undo || busyActionId) return
        busyActionId = act.id
        try {
            await undoAlphaAction(act)
            messages[msgIdx].actions![actIdx] = { ...act }
            messages = [...messages]
        } finally {
            busyActionId = null
        }
    }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="alpha-backdrop" onclick={closePanel}>
    <div class="alpha-sheet" onclick={(e) => e.stopPropagation()}>
        <!-- Header -->
        <header class="alpha-head">
            <div class="alpha-head-left">
                <button
                    type="button"
                    class="alpha-avatar-btn"
                    title="A 표정 바꾸기"
                    onclick={() => { portraitIdx = (portraitIdx + 1) % PORTRAITS.length }}
                >
                    <img src={PORTRAITS[portraitIdx]} alt="A" draggable="false" />
                </button>
                <div class="alpha-title-wrap">
                    <div class="alpha-title-row">
                        <h3>A</h3>
                        <span class="alpha-role-tag">전담 개발자</span>
                        {#if activeCharName}
                            <span class="alpha-room-chip" title={`현재 보고 있는 캐릭터: ${activeCharName}`}>
                                {activeCharName}
                            </span>
                        {/if}
                    </div>
                    <button
                        type="button"
                        class="alpha-model-pill"
                        onclick={() => { showModelDrawer = !showModelDrawer }}
                        title="A가 사용할 모델 선택"
                    >
                        <CpuIcon size={11} />
                        <span class="truncate">{effectiveModel.label}</span>
                        <ChevronDownIcon size={11} />
                    </button>
                </div>
            </div>

            <div class="alpha-head-actions">
                <button
                    type="button"
                    class="alpha-icon-btn"
                    title="대화 새로 시작"
                    onclick={resetConversation}
                >
                    <Trash2Icon size={15} />
                </button>
                <button
                    type="button"
                    class="alpha-icon-btn"
                    aria-label="닫기"
                    onclick={closePanel}
                >
                    <XIcon size={18} />
                </button>
            </div>
        </header>

        <!-- Dedicated Model Override Drawer -->
        {#if showModelDrawer}
            <div class="alpha-model-drawer">
                <div class="alpha-model-modes">
                    <button
                        type="button"
                        class="alpha-mode-chip"
                        class:alpha-mode-active={modelOverride === ''}
                        onclick={() => applyModelOverride('')}
                    >
                        보조 모델 (기본)
                    </button>
                    <button
                        type="button"
                        class="alpha-mode-chip"
                        class:alpha-mode-active={modelOverride === ALPHA_MAIN_MODEL_SENTINEL}
                        onclick={() => applyModelOverride(ALPHA_MAIN_MODEL_SENTINEL)}
                    >
                        메인 채팅 모델
                    </button>
                    <button
                        type="button"
                        class="alpha-mode-chip"
                        class:alpha-mode-active={Boolean(modelOverride && modelOverride !== ALPHA_MAIN_MODEL_SENTINEL)}
                        onclick={() => {
                            const fallback = customModelDraft || DBState.db?.subModel || DBState.db?.aiModel || ''
                            if (fallback) applyModelOverride(fallback)
                        }}
                    >
                        A 전용 모델 지정
                    </button>
                </div>

                {#if modelOverride && modelOverride !== ALPHA_MAIN_MODEL_SENTINEL}
                    <div class="mt-1.5">
                        <ModelList
                            bind:value={customModelDraft}
                            noMargin={true}
                            onChange={(v) => applyModelOverride(v)}
                        />
                    </div>
                {/if}
                <p class="alpha-model-hint">
                    프로바이더 매니저 모델도 그대로 쓸 수 있고, API가 막혔을 때는 로컬 진단 모드로 자동 전환돼요.
                </p>
            </div>
        {/if}

        <!-- Chat Messages -->
        <div class="alpha-body" bind:this={scrollEl}>
            {#each messages as msg, msgIdx (msg.id)}
                {#if msg.role === 'user'}
                    <div class="alpha-row alpha-row-user">
                        <div class="alpha-bubble alpha-bubble-user">{msg.text}</div>
                    </div>
                {:else}
                    <div class="alpha-row alpha-row-assistant">
                        <img class="alpha-mini-avatar" src={PORTRAITS[0]} alt="A" draggable="false" />
                        <div class="alpha-assistant-col">
                            <div class="alpha-bubble alpha-bubble-assistant">
                                <div class="alpha-text">{msg.text}</div>
                            </div>

                            <!-- Executable Reversible Actions -->
                            {#if msg.actions && msg.actions.length > 0}
                                <div class="alpha-actions-list">
                                    {#each msg.actions as act, actIdx (act.id)}
                                        <div class="alpha-action-card">
                                            <div class="alpha-action-info">
                                                <span class="alpha-action-title">{act.label}</span>
                                                {#if act.status === 'applied'}
                                                    <span class="alpha-action-badge alpha-badge-ok">
                                                        <CheckCircle2Icon size={11} /> 적용됨
                                                    </span>
                                                {:else if act.status === 'undone'}
                                                    <span class="alpha-action-badge">되돌림 완료</span>
                                                {:else if act.status === 'error'}
                                                    <span class="alpha-action-badge alpha-badge-err">{act.errorText || '실패'}</span>
                                                {/if}
                                            </div>

                                            <div class="alpha-action-btns">
                                                {#if act.status === 'applied' && act.undo}
                                                    <button
                                                        type="button"
                                                        class="alpha-act-btn alpha-act-undo"
                                                        disabled={busyActionId === act.id}
                                                        onclick={() => handleUndoAction(msgIdx, actIdx)}
                                                        title={act.undo.summary}
                                                    >
                                                        <RotateCcwIcon size={12} /> 되돌리기
                                                    </button>
                                                {:else}
                                                    <button
                                                        type="button"
                                                        class="alpha-act-btn alpha-act-run"
                                                        disabled={busyActionId === act.id}
                                                        onclick={() => handleRunAction(msgIdx, actIdx)}
                                                    >
                                                        <PlayIcon size={12} /> 실행
                                                    </button>
                                                {/if}
                                            </div>
                                        </div>
                                    {/each}
                                </div>
                            {/if}

                            <!-- Quick Settings / Panel Jump Buttons -->
                            {#if msg.jumps && msg.jumps.length > 0}
                                <div class="alpha-jumps">
                                    {#each msg.jumps as jmp (jmp.id)}
                                        <button
                                            type="button"
                                            class="alpha-jump-chip"
                                            onclick={() => triggerAlphaJump(jmp)}
                                        >
                                            <ArrowUpRightIcon size={12} />
                                            <span>{jmp.label}</span>
                                        </button>
                                    {/each}
                                </div>
                            {/if}
                        </div>
                    </div>
                {/if}
            {/each}

            {#if sending}
                <div class="alpha-row alpha-row-assistant">
                    <img class="alpha-mini-avatar" src={PORTRAITS[portraitIdx]} alt="A" draggable="false" />
                    <div class="alpha-bubble alpha-bubble-assistant alpha-thinking">
                        …로그랑 설정 뒤져 보는 중…
                    </div>
                </div>
            {/if}

            {#if messages.length <= 1 && !sending}
                <div class="alpha-starters">
                    {#each QUICK_PROMPTS as qp}
                        <button
                            type="button"
                            class="alpha-starter-chip"
                            onclick={() => sendQuery(qp)}
                        >
                            {qp}
                        </button>
                    {/each}
                </div>
            {/if}
        </div>

        <!-- Input Bar -->
        <footer class="alpha-foot">
            <textarea
                class="alpha-input"
                rows="1"
                placeholder="오류 원인, 설정 위치, 정규식, 이 봇 로어북/시트 내용 물어보기..."
                bind:value={inputDraft}
                onkeydown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && window.innerWidth >= 700) {
                        e.preventDefault()
                        void sendQuery()
                    }
                }}
            ></textarea>
            {#if sending}
                <button
                    type="button"
                    class="alpha-send-btn alpha-stop-btn"
                    aria-label="중단"
                    onclick={() => abortCtrl?.abort()}
                >
                    <SquareIcon size={15} />
                </button>
            {:else}
                <button
                    type="button"
                    class="alpha-send-btn"
                    disabled={!inputDraft.trim()}
                    aria-label="보내기"
                    onclick={() => sendQuery()}
                >
                    <SendHorizontalIcon size={16} />
                </button>
            {/if}
        </footer>
    </div>
</div>

<style>
    .alpha-backdrop {
        position: fixed;
        inset: 0;
        z-index: 9200;
        background: rgba(0, 0, 0, 0.62);
        display: flex;
        align-items: flex-end;
        justify-content: center;
    }
    @media (min-width: 700px) {
        .alpha-backdrop {
            align-items: center;
            padding: 20px;
        }
    }
    .alpha-sheet {
        width: 100%;
        max-width: 560px;
        height: min(84dvh, 720px);
        background: var(--risu-theme-bgcolor);
        border: 1px solid var(--risu-theme-darkborderc);
        border-radius: 16px 16px 0 0;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        color: var(--risu-theme-textcolor);
        box-shadow: 0 -8px 32px rgba(0, 0, 0, 0.45);
    }
    @media (min-width: 700px) {
        .alpha-sheet {
            border-radius: 16px;
        }
    }
    .alpha-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 11px 13px;
        border-bottom: 1px solid var(--risu-theme-darkborderc);
        background: var(--risu-theme-darkbg);
        flex-shrink: 0;
    }
    .alpha-head-left {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
        flex: 1;
    }
    .alpha-avatar-btn {
        padding: 0;
        flex-shrink: 0;
        border-radius: 12px;
        overflow: hidden;
        border: 1px solid var(--risu-theme-darkborderc);
    }
    .alpha-avatar-btn img {
        width: 40px;
        height: 40px;
        object-fit: cover;
        display: block;
    }
    .alpha-title-wrap {
        display: flex;
        flex-direction: column;
        gap: 3px;
        min-width: 0;
        flex: 1;
    }
    .alpha-title-row {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
    }
    .alpha-title-row h3 {
        margin: 0;
        font-size: 14.5px;
        font-weight: 800;
        letter-spacing: 0.04em;
    }
    .alpha-role-tag {
        font-size: 10.5px;
        color: var(--risu-theme-textcolor2);
        white-space: nowrap;
    }
    .alpha-room-chip {
        font-size: 10px;
        padding: 1px 6px;
        border-radius: 999px;
        background: rgba(155, 184, 255, 0.14);
        color: #b8cff2;
        max-width: 120px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .alpha-model-pill {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        width: fit-content;
        max-width: 100%;
        padding: 2px 7px;
        border-radius: 6px;
        font-size: 11px;
        color: var(--risu-theme-textcolor2);
        background: var(--risu-theme-bgcolor);
        border: 1px solid var(--risu-theme-darkborderc);
    }
    .alpha-head-actions {
        display: flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
    }
    .alpha-icon-btn {
        padding: 6px;
        border-radius: 8px;
        color: var(--risu-theme-textcolor2);
    }
    .alpha-icon-btn:hover {
        color: var(--risu-theme-textcolor);
        background: rgba(255, 255, 255, 0.05);
    }
    .alpha-model-drawer {
        padding: 10px 13px;
        border-bottom: 1px solid var(--risu-theme-darkborderc);
        background: var(--risu-theme-darkbg);
        flex-shrink: 0;
    }
    .alpha-model-modes {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
    }
    .alpha-mode-chip {
        padding: 4px 9px;
        border-radius: 6px;
        font-size: 11.5px;
        font-weight: 600;
        border: 1px solid var(--risu-theme-darkborderc);
        background: var(--risu-theme-bgcolor);
        color: var(--risu-theme-textcolor2);
    }
    .alpha-mode-active {
        border-color: #9bb8ff;
        background: rgba(155, 184, 255, 0.16);
        color: var(--risu-theme-textcolor);
    }
    .alpha-model-hint {
        margin: 6px 0 0;
        font-size: 10.5px;
        color: var(--risu-theme-textcolor2);
        line-height: 1.35;
    }
    .alpha-body {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        padding: 13px;
        display: flex;
        flex-direction: column;
        gap: 12px;
    }
    .alpha-row {
        display: flex;
        gap: 8px;
        max-width: 100%;
    }
    .alpha-row-user {
        justify-content: flex-end;
    }
    .alpha-row-assistant {
        align-items: flex-start;
    }
    .alpha-mini-avatar {
        width: 28px;
        height: 28px;
        border-radius: 9px;
        object-fit: cover;
        flex-shrink: 0;
        margin-top: 2px;
        border: 1px solid var(--risu-theme-darkborderc);
    }
    .alpha-assistant-col {
        display: flex;
        flex-direction: column;
        gap: 6px;
        min-width: 0;
        max-width: calc(100% - 38px);
    }
    .alpha-bubble {
        padding: 9px 12px;
        font-size: 13px;
        line-height: 1.54;
        word-break: keep-all;
        overflow-wrap: anywhere;
    }
    .alpha-bubble-user {
        max-width: 82%;
        border-radius: 14px 14px 4px 14px;
        background: var(--risu-theme-selected);
        color: var(--risu-theme-textcolor);
        white-space: pre-wrap;
    }
    .alpha-bubble-assistant {
        border-radius: 4px 14px 14px 14px;
        background: var(--risu-theme-darkbutton);
        border: 1px solid var(--risu-theme-darkborderc);
    }
    .alpha-text {
        white-space: pre-wrap;
    }
    .alpha-thinking {
        color: var(--risu-theme-textcolor2);
        font-size: 12.5px;
    }
    .alpha-actions-list {
        display: flex;
        flex-direction: column;
        gap: 5px;
    }
    .alpha-action-card {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 7px 10px;
        border-radius: 10px;
        border: 1px solid var(--risu-theme-darkborderc);
        background: var(--risu-theme-darkbg);
    }
    .alpha-action-info {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
    }
    .alpha-action-title {
        font-size: 12px;
        font-weight: 600;
        line-height: 1.35;
    }
    .alpha-action-badge {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        font-size: 10.5px;
        color: var(--risu-theme-textcolor2);
    }
    .alpha-badge-ok {
        color: #6ee7b7;
    }
    .alpha-badge-err {
        color: #fca5a5;
    }
    .alpha-action-btns {
        flex-shrink: 0;
    }
    .alpha-act-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 5px 10px;
        border-radius: 7px;
        font-size: 11.5px;
        font-weight: 700;
        white-space: nowrap;
    }
    .alpha-act-run {
        background: rgba(155, 184, 255, 0.2);
        border: 1px solid rgba(155, 184, 255, 0.48);
        color: #dbeafe;
    }
    .alpha-act-undo {
        background: rgba(252, 211, 77, 0.14);
        border: 1px solid rgba(252, 211, 77, 0.42);
        color: #fde68a;
    }
    .alpha-jumps {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
    }
    .alpha-jump-chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 4px 9px;
        border-radius: 999px;
        font-size: 11.5px;
        font-weight: 600;
        border: 1px solid rgba(155, 184, 255, 0.35);
        background: rgba(155, 184, 255, 0.1);
        color: #c7dbff;
    }
    .alpha-starters {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 4px;
        padding-left: 36px;
    }
    .alpha-starter-chip {
        text-align: left;
        padding: 6px 10px;
        border-radius: 10px;
        font-size: 11.5px;
        line-height: 1.35;
        border: 1px solid var(--risu-theme-darkborderc);
        background: var(--risu-theme-darkbg);
        color: var(--risu-theme-textcolor2);
    }
    .alpha-starter-chip:hover {
        color: var(--risu-theme-textcolor);
        border-color: rgba(155, 184, 255, 0.4);
    }
    .alpha-foot {
        display: flex;
        align-items: flex-end;
        gap: 8px;
        padding: 10px 12px calc(10px + env(safe-area-inset-bottom, 0px));
        border-top: 1px solid var(--risu-theme-darkborderc);
        background: var(--risu-theme-darkbg);
        flex-shrink: 0;
    }
    .alpha-input {
        flex: 1;
        min-width: 0;
        min-height: 38px;
        max-height: 110px;
        padding: 8px 11px;
        border-radius: 10px;
        border: 1px solid var(--risu-theme-darkborderc);
        background: var(--risu-theme-bgcolor);
        color: var(--risu-theme-textcolor);
        font-size: 13.5px;
        line-height: 1.45;
        resize: none;
        outline: none;
    }
    .alpha-send-btn {
        width: 38px;
        height: 38px;
        border-radius: 10px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        background: var(--risu-theme-selected);
        color: var(--risu-theme-textcolor);
        border: 1px solid var(--risu-theme-darkborderc);
    }
    .alpha-send-btn:disabled {
        opacity: 0.4;
    }
    .alpha-stop-btn {
        background: rgba(239, 68, 68, 0.22);
        border-color: rgba(239, 68, 68, 0.5);
        color: #fca5a5;
    }
</style>
