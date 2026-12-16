<script lang="ts">
    // A (알파) — MINIRisu's resident developer persona.
    // Supports two layouts:
    //  - 'compact' (Settings top banner)
    //  - 'home' (Main home screen card with large unobstructed portrait + quick inline ask bar)
    import { MessageSquareTextIcon, SendHorizontalIcon } from "@lucide/svelte";
    import { DBState } from "src/ts/stores.svelte";
    import { devLogState } from "src/ts/devlog.svelte";
    import {
        ALPHA_SEEN_ERRORS_KEY,
        alphaChatState,
        openAlphaChatWithQuery,
    } from "src/ts/alpha/alphaChatStore.svelte";
    import {
        buildAlphaLinePool,
        pickAlphaOpeningLine,
        readAndRecordAlphaVisit,
        STREAK_LINES,
        STREAK_RESET_AT,
        type AlphaLineContext,
    } from "src/ts/alpha/alphaLines";
    import {
        CAME_BACK_LINES,
        FOUND_LINES,
        HIDE_MS,
        matchAlphaSecretWord,
        PEEK_LINES,
        PEEK_MS,
        PET_HOLD_MS,
        PET_REPEAT_MS,
        petLine,
        RARE_CHANCE,
        rareLines,
    } from "src/ts/alpha/alphaEasterEggs";
    import { activeReplies, onReplyProgress } from "src/ts/process/replyProgress";
    import { daysSinceBackup } from "src/ts/drive/backupRecord";
    import alpha1 from "src/etc/alpha_1.webp";
    import alpha2 from "src/etc/alpha_2.webp";
    import alpha3 from "src/etc/alpha_3.webp";

    let { variant = 'compact' }: { variant?: 'compact' | 'home' } = $props()

    const PORTRAITS = [alpha1, alpha2, alpha3]

    const rawName = (DBState.db?.username && DBState.db.username !== 'User') ? DBState.db.username : ''
    const who = rawName || '정민'

    let newErrors = $derived.by(() => {
        const total = (devLogState.entries ?? []).filter((e) => e.level === 'error').length
        let seen = Number(localStorage.getItem(ALPHA_SEEN_ERRORS_KEY) ?? 0)
        if (seen > total) seen = total
        return Math.max(0, total - seen)
    })

    const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)]
    const recentLines: string[] = []
    let tapStreak = 0
    let lastTapAt = 0

    // Facts A reacts to; the lines themselves live in alphaLines.ts.
    const awayMs = readAndRecordAlphaVisit()
    const replyingNamesNow = () => activeReplies().map((r) => r.charName)
    let replyingNames = $state<string[]>(replyingNamesNow())
    $effect(() => onReplyProgress(() => { replyingNames = replyingNamesNow() }))

    function lineContext(): AlphaLineContext {
        return { now: new Date(), who, awayMs, replyingNames, daysSinceBackup: daysSinceBackup() }
    }

    function getPool(): string[] {
        return buildAlphaLinePool(lineContext())
    }

    function pickFreshLine(): string {
        if (Math.random() < RARE_CHANCE) return pick(rareLines(who))
        const pool = getPool()
        let candidates = pool.filter((l) => !recentLines.includes(l))
        if (candidates.length === 0) {
            recentLines.length = 0
            candidates = pool.filter((l) => l !== line)
        }
        const chosen = pick(candidates.length ? candidates : pool)
        recentLines.push(chosen)
        // Remember most of the pool so a line comes back only after many others.
        while (recentLines.length > Math.max(1, Math.floor(pool.length * 0.6))) recentLines.shift()
        return chosen
    }

    let portraitIdx = $state(Math.floor(Math.random() * PORTRAITS.length))
    let line = $state(pickAlphaOpeningLine(lineContext()))
    let quickInput = $state('')

    let displayLine = $derived.by(() => {
        // While she hides or is being petted the bubble is hers; status lines wait until she is back.
        if (mood !== 'idle') return line
        if (alphaChatState.sending) {
            return `…방금 물어본 거 확인하고 있어 (${(alphaChatState.elapsedTenths / 10).toFixed(1)}초). 잠깐만.`
        }
        if (alphaChatState.unreadReply) {
            const lastMsg = [...alphaChatState.messages].reverse().find((m) => m.role === 'assistant')
            const preview = lastMsg?.text?.replace(/\s+/g, ' ').trim()
            return preview ? `답 적어 뒀어 — "${preview.slice(0, 56)}${preview.length > 56 ? '…' : ''}"` : '…방금 물어본 거 답 적어 뒀어. 눌러서 봐.'
        }
        if (newErrors > 0 && tapStreak === 0 && !lineIsEgg) {
            return `…새로 찍힌 오류 로그가 ${newErrors}개 보여. 같이 확인해 볼래?`
        }
        return line
    })

    let statusLabel = $derived.by(() => {
        if (mood === 'hiding') return '숨는 중…'
        if (mood === 'peeking') return '빼꼼'
        if (mood === 'petted') return '골골…'
        if (alphaChatState.sending) return '답변 작성 중…'
        if (alphaChatState.unreadReply) return '새 답변 도착'
        if (newErrors > 0) return `새 오류 ${newErrors}건`
        return '말 걸기 ›'
    })

    function openChat() {
        openAlphaChatWithQuery()
    }

    function submitQuickAsk(e?: Event) {
        e?.preventDefault()
        e?.stopPropagation()
        const q = quickInput.trim()
        if (!q) {
            openChat()
            return
        }
        quickInput = ''
        // Secret words get her own reply instead of a question to the model.
        const secret = matchAlphaSecretWord(q, who)
        if (secret) {
            sayEgg(secret)
            return
        }
        openAlphaChatWithQuery(q, true)
    }

    // ---------------- Easter eggs: hide and seek, petting (lines in alphaEasterEggs.ts)
    type Mood = 'idle' | 'hiding' | 'peeking' | 'petted'
    let mood = $state<Mood>('idle')
    /** The line on screen came from an easter egg; status lines (new errors) wait until the next normal line. */
    let lineIsEgg = $state(false)
    let moodTimer: ReturnType<typeof setTimeout> | null = null
    let petTimer: ReturnType<typeof setTimeout> | null = null
    import { ebookStealthState } from "src/ts/gui/ebookStealthMode.svelte";

    let petCount = 0
    let suppressNextClick = false

    function clearMoodTimer() {
        if (moodTimer) clearTimeout(moodTimer)
        moodTimer = null
    }
    function sayEgg(text: string) {
        line = text
        lineIsEgg = true
    }
    function sayNormal(text: string) {
        line = text
        lineIsEgg = false
    }

    function startHiding(hideLine: string) {
        clearMoodTimer()
        mood = 'hiding'
        sayEgg(hideLine)
        moodTimer = setTimeout(() => {
            mood = 'peeking'
            sayEgg(pick(PEEK_LINES))
            moodTimer = setTimeout(() => comeBack(pick(CAME_BACK_LINES)), PEEK_MS)
        }, HIDE_MS)
    }
    function comeBack(text: string) {
        clearMoodTimer()
        mood = 'idle'
        tapStreak = 0
        sayEgg(text)
    }

    $effect(() => () => {
        clearMoodTimer()
        if (petTimer) clearTimeout(petTimer)
    })

    function pokeLine(e: MouseEvent) {
        e.stopPropagation()
        if (suppressNextClick) {
            // The tap that ended a long press is not a poke.
            suppressNextClick = false
            return
        }
        if (mood === 'hiding' || mood === 'peeking') {
            comeBack(pick(FOUND_LINES))
            return
        }
        const now = Date.now()
        tapStreak = now - lastTapAt < 2500 ? tapStreak + 1 : 1
        lastTapAt = now

        portraitIdx = (portraitIdx + 1) % PORTRAITS.length
        if (STREAK_LINES[tapStreak]) {
            if (tapStreak >= STREAK_RESET_AT) {
                startHiding(STREAK_LINES[tapStreak])
                return
            }
            sayEgg(STREAK_LINES[tapStreak])
            return
        }
        sayNormal(pickFreshLine())
    }

    function petStart(e: PointerEvent) {
        if (mood === 'hiding' || mood === 'peeking') return
        if (e.pointerType === 'mouse' && e.button !== 0) return
        if (petTimer) clearTimeout(petTimer)
        // A long press that ended outside the portrait sends no click, so the flag must not wait for one.
        suppressNextClick = false
        const pet = () => {
            petCount += 1
            mood = 'petted'
            suppressNextClick = true
            sayEgg(petLine(petCount))
            petTimer = setTimeout(pet, PET_REPEAT_MS)
        }
        petTimer = setTimeout(pet, PET_HOLD_MS)
    }
    function petEnd() {
        if (petTimer) clearTimeout(petTimer)
        petTimer = null
        if (mood === 'petted') mood = 'idle'
        // Each long press counts again from the start; "enough" means enough in one go.
        petCount = 0
    }
</script>

{#if variant === 'home'}
    {#if ebookStealthState.enabled}
        <section class="mb-4 rounded-lg border border-darkborderc/70 bg-darkbg/60 px-3 py-2.5" aria-label="메모 도우미">
            <form class="flex items-center gap-2" onsubmit={submitQuickAsk}>
                <input
                    type="text"
                    class="flex-1 min-w-0 bg-transparent text-xs text-textcolor placeholder:text-textcolor2 outline-none"
                    placeholder="메모 검색 또는 질문 입력…"
                    bind:value={quickInput}
                />
                {#if quickInput.trim()}
                    <button type="submit" class="px-2 py-1 text-xs font-medium text-textcolor" aria-label="보내기">
                        전송
                    </button>
                {:else}
                    <button type="button" class="px-2 py-1 text-xs text-textcolor2 hover:text-textcolor" onclick={openChat}>
                        메모창
                    </button>
                {/if}
            </form>
        </section>
    {:else}
    <section class="alpha-home-card" aria-label="전담 개발자 A">
        <div class="alpha-home-top">
            <button
                type="button"
                class="alpha-home-portrait alpha-frame"
                class:alpha-hiding={mood === 'hiding'}
                class:alpha-peeking={mood === 'peeking'}
                class:alpha-petted={mood === 'petted'}
                onclick={pokeLine}
                onpointerdown={petStart}
                onpointerup={petEnd}
                onpointerleave={petEnd}
                onpointercancel={petEnd}
                oncontextmenu={(e) => e.preventDefault()}
                title="톡톡 눌러 표정·대사 바꾸기"
            >
                <img src={PORTRAITS[portraitIdx]} alt="A" draggable="false" />
            </button>

            <div class="alpha-home-main">
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div class="alpha-home-speech" onclick={openChat} role="button" tabindex="0">
                    <div class="alpha-home-meta">
                        <span class="alpha-home-name">
                            <span class="alpha-dot" class:alpha-dot-busy={alphaChatState.sending} class:alpha-dot-unread={alphaChatState.unreadReply}></span>
                            A
                            <small>전담 개발자</small>
                        </span>
                        <span
                            class="alpha-home-badge"
                            class:alpha-badge-unread={alphaChatState.unreadReply}
                            class:alpha-badge-err={!alphaChatState.unreadReply && newErrors > 0}
                        >
                            {statusLabel}
                        </span>
                    </div>
                    <p class="alpha-home-line">{displayLine}</p>
                </div>

                <form class="alpha-home-ask" onsubmit={submitQuickAsk}>
                    <input
                        type="text"
                        class="alpha-home-input"
                        placeholder="A에게 바로 물어보기…"
                        bind:value={quickInput}
                    />
                    {#if quickInput.trim()}
                        <button type="submit" class="alpha-home-send" aria-label="A에게 보내기">
                            <SendHorizontalIcon size={14} />
                        </button>
                    {:else}
                        <button type="button" class="alpha-home-open" onclick={openChat}>
                            <MessageSquareTextIcon size={13} />
                            <span>대화창</span>
                        </button>
                    {/if}
                </form>
            </div>
        </div>
    </section>
    {/if}
{:else}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="alpha-greeting" role="button" tabindex="0" onclick={openChat} aria-label="A에게 질문하기">
        <button
            type="button"
            class="alpha-portrait-tap alpha-frame"
            class:alpha-hiding={mood === 'hiding'}
            class:alpha-peeking={mood === 'peeking'}
            class:alpha-petted={mood === 'petted'}
            onclick={pokeLine}
            onpointerdown={petStart}
            onpointerup={petEnd}
            onpointerleave={petEnd}
            onpointercancel={petEnd}
            oncontextmenu={(e) => e.preventDefault()}
            title="A 톡톡 건드리기"
        >
            <img src={PORTRAITS[portraitIdx]} alt="A" draggable="false" />
        </button>
        <span class="bubble" class:bubble-unread={alphaChatState.unreadReply}>
            <span class="bubble-head">
                <span class="bubble-who">
                    <span class="alpha-dot" class:alpha-dot-busy={alphaChatState.sending} class:alpha-dot-unread={alphaChatState.unreadReply}></span>
                    <b>A</b>
                </span>
                <span class="ask-hint" class:ask-hint-unread={alphaChatState.unreadReply}>{statusLabel}</span>
            </span>
            <span class="bubble-line">{displayLine}</span>
        </span>
    </div>
{/if}

<style>
    .alpha-dot {
        width: 6px;
        height: 6px;
        border-radius: 999px;
        background: #7dd3fc;
        display: inline-block;
        flex-shrink: 0;
        box-shadow: 0 0 6px rgba(125, 211, 252, 0.6);
    }
    .alpha-dot-busy {
        background: #fde047;
        box-shadow: 0 0 8px rgba(253, 224, 71, 0.8);
        animation: alphaPulse 1.1s ease-in-out infinite;
    }
    .alpha-dot-unread {
        background: #6ee7b7;
        box-shadow: 0 0 8px rgba(110, 231, 183, 0.85);
    }
    @keyframes alphaPulse {
        0%, 100% { opacity: 0.45; transform: scale(0.9); }
        50% { opacity: 1; transform: scale(1.15); }
    }

    /* ---------------- Easter eggs (both layouts): hide and seek, petting ---------------- */
    .alpha-frame {
        position: relative;
        -webkit-touch-callout: none;
        user-select: none;
        touch-action: manipulation;
    }
    .alpha-frame img {
        transform-origin: 50% 100%;
        transition: transform 0.5s cubic-bezier(0.34, 1.3, 0.5, 1);
        pointer-events: none;
    }
    /* Slides down and sideways into the bottom-right corner of her frame: gone except a sliver of hair. */
    .alpha-frame.alpha-hiding img {
        transform: translate(38%, 92%) rotate(-14deg);
        transition-duration: 0.42s;
        transition-timing-function: cubic-bezier(0.6, -0.2, 0.7, 0.4);
    }
    /* Peeks back up: only the top of her head and eyes show over the edge. */
    .alpha-frame.alpha-peeking img {
        transform: translate(24%, 58%) rotate(-8deg);
        animation: alphaPeek 1.8s ease-in-out infinite;
    }
    @keyframes alphaPeek {
        0%, 100% { translate: 0 0; }
        50% { translate: 0 -5%; }
    }
    .alpha-frame.alpha-petted img {
        animation: alphaPurr 0.9s ease-in-out infinite;
    }
    @keyframes alphaPurr {
        0%, 100% { transform: rotate(0deg) scale(1); }
        25% { transform: rotate(-2.5deg) scale(1.015); }
        75% { transform: rotate(2.5deg) scale(1.015); }
    }
    @media (prefers-reduced-motion: reduce) {
        .alpha-frame img,
        .alpha-frame.alpha-peeking img,
        .alpha-frame.alpha-petted img {
            transition: none;
            animation: none;
        }
    }

    /* ---------------- Home Screen Card (Large Unobstructed Portrait) ---------------- */
    .alpha-home-card {
        width: 100%;
        margin-bottom: 18px;
        padding: 12px;
        border-radius: 14px;
        background: #14161c;
        border: 1px solid rgba(196, 232, 248, 0.16);
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
        -webkit-tap-highlight-color: transparent;
    }
    .alpha-home-top {
        display: flex;
        align-items: stretch;
        gap: 13px;
    }
    .alpha-home-portrait {
        padding: 0;
        margin: 0;
        border: 1px solid rgba(196, 232, 248, 0.24);
        border-radius: 11px;
        overflow: hidden;
        background: #0d1016;
        width: 104px;
        height: 104px;
        flex-shrink: 0;
        cursor: pointer;
        transition: transform 0.14s ease, border-color 0.14s ease;
    }
    .alpha-home-portrait:active {
        transform: scale(0.97);
    }
    .alpha-home-portrait img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center 22%;
        display: block;
    }
    .alpha-home-main {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 9px;
    }
    .alpha-home-speech {
        cursor: pointer;
        display: flex;
        flex-direction: column;
        gap: 5px;
    }
    .alpha-home-meta {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
    }
    .alpha-home-name {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 13.5px;
        font-weight: 800;
        letter-spacing: 0.03em;
        color: #f1f5f9;
    }
    .alpha-home-name small {
        font-size: 11px;
        font-weight: 500;
        color: #94a3b8;
        letter-spacing: 0;
    }
    .alpha-home-badge {
        font-size: 10.5px;
        font-weight: 600;
        color: #93c5fd;
        padding: 2px 7px;
        border-radius: 999px;
        background: rgba(147, 197, 253, 0.1);
        border: 1px solid rgba(147, 197, 253, 0.22);
        white-space: nowrap;
    }
    .alpha-badge-unread {
        color: #6ee7b7;
        background: rgba(110, 231, 183, 0.12);
        border-color: rgba(110, 231, 183, 0.35);
    }
    .alpha-badge-err {
        color: #fca5a5;
        background: rgba(248, 113, 113, 0.12);
        border-color: rgba(248, 113, 113, 0.35);
    }
    .alpha-home-line {
        margin: 0;
        font-size: 13px;
        line-height: 1.46;
        color: #e2e8f0;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        word-break: keep-all;
    }
    .alpha-home-ask {
        display: flex;
        align-items: center;
        gap: 6px;
    }
    .alpha-home-input {
        flex: 1;
        min-width: 0;
        height: 33px;
        padding: 0 10px;
        border-radius: 8px;
        border: 1px solid rgba(148, 163, 184, 0.22);
        background: #0d0f14;
        color: #f1f5f9;
        font-size: 12.5px;
        outline: none;
        transition: border-color 0.15s ease;
    }
    .alpha-home-input::placeholder {
        color: #64748b;
    }
    .alpha-home-input:focus {
        border-color: rgba(125, 211, 252, 0.55);
    }
    .alpha-home-send,
    .alpha-home-open {
        height: 33px;
        border-radius: 8px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        font-size: 11.5px;
        font-weight: 600;
        flex-shrink: 0;
        white-space: nowrap;
        transition: background 0.15s ease, border-color 0.15s ease;
    }
    .alpha-home-send {
        width: 34px;
        background: rgba(125, 211, 252, 0.18);
        border: 1px solid rgba(125, 211, 252, 0.45);
        color: #e0f2fe;
    }
    .alpha-home-open {
        padding: 0 10px;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(148, 163, 184, 0.22);
        color: #cbd5e1;
    }

    /* ---------------- Settings Compact Banner ---------------- */
    .alpha-greeting {
        display: flex;
        align-items: center;
        gap: 10px;
        width: 100%;
        text-align: left;
        margin-bottom: 8px;
        -webkit-tap-highlight-color: transparent;
        cursor: pointer;
    }
    .alpha-portrait-tap {
        padding: 0;
        flex-shrink: 0;
        background: #0d1016;
        border: 1px solid rgba(196, 232, 248, 0.22);
        border-radius: 12px;
        overflow: hidden;
        width: 56px;
        height: 56px;
    }
    .alpha-greeting img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center 20%;
        display: block;
    }
    .bubble {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 3px;
        padding: 9px 12px;
        border-radius: 12px;
        background: #14161c;
        border: 1px solid rgba(196, 232, 248, 0.15);
        font-size: 13px;
        line-height: 1.45;
        color: #e2e8f0;
    }
    .bubble-unread {
        border-color: rgba(110, 231, 183, 0.42);
    }
    .bubble-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
    }
    .bubble-who {
        display: inline-flex;
        align-items: center;
        gap: 5px;
    }
    .bubble b {
        font-size: 11.5px;
        letter-spacing: 0.06em;
        color: #cbd5e1;
    }
    .bubble-line {
        word-break: keep-all;
    }
    .ask-hint {
        font-size: 10.5px;
        color: #93c5fd;
        font-weight: 600;
        white-space: nowrap;
    }
    .ask-hint-unread {
        color: #6ee7b7;
    }
</style>
