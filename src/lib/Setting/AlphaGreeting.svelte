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
    import alpha1 from "src/etc/alpha_1.webp";
    import alpha2 from "src/etc/alpha_2.webp";
    import alpha3 from "src/etc/alpha_3.webp";

    let { variant = 'compact' }: { variant?: 'compact' | 'home' } = $props()

    const PORTRAITS = [alpha1, alpha2, alpha3]

    const rawName = (DBState.db?.username && DBState.db.username !== 'User') ? DBState.db.username : ''
    const who = rawName || '정민'

    function timeLines(hour: number): string[] {
        if (hour < 6) {
            return [
                '…아직 안 자? 나도 안 자지만.',
                '새벽이야. 버그도 좀 자야 하는데.',
                '화면 밝기, 조금만 낮춰. 눈 아파.',
                '새벽 공기가 조용해서 좋아. …그래도 잠은 자야 해.',
                '이 시간까지 깨어 있으면 내일 피곤할 텐데. …옆에 있어 줄게.',
                '새벽 3시는 코드가 제일 잘 깨지는 시간이야. 내가 보고 있어.',
                '(꾸벅) …안 졸았어. 그냥 눈만 잠깐 감은 거야.',
                '물 한 모금만 마시고 와. 목 마르잖아.',
            ]
        }
        if (hour < 11) {
            return [
                '…일찍 왔네. 물은 마셨어?',
                '아침이다. 아직 머리가 덜 켜졌어.',
                '잘 잤어? …표정 보니까 조금 더 자고 싶었구나.',
                '아침 햇빛 너무 밝아… 난 구석에 있을게.',
                '오늘도 별일 없으면 좋겠다. 저장은 잘 돼 있어.',
                '기지개 한 번 펴. …고양이처럼.',
                '커피 말고 물부터 마셔. 잔소리 같나.',
                '아침부터 여기 들러 줬네. …기분 좋다.',
            ]
        }
        if (hour < 17) {
            return [
                '왔어? …뭐 만질 거야.',
                '낮엔 조용해서 좋아.',
                '점심은 챙겨 먹었어? 거르면 안 돼.',
                '오후엔 살짝 나른하네. …잠깐 쉬다 가도 돼.',
                '햇볕 드는 자리 있으면 거기서 좀 자고 싶다.',
                '채팅방 다 잘 정리돼 있어. 안심하고 놀아.',
                '잠깐 숨 돌리러 왔구나. 잘했어.',
                '오늘 바빴어? 여긴 늘 그대로 있으니까 천천히 해.',
            ]
        }
        if (hour < 22) {
            return [
                '저녁 먹었어? …난 에너지 드링크.',
                '오늘 하루 고생했어.',
                '해 졌다. 이제 마음 편히 쉬어도 되는 시간.',
                '저녁인데 어때, 오늘 채팅 재밌었어?',
                '어깨 힘 빼. 하루 종일 굳어 있었잖아.',
                '배고프면 뭐라도 챙겨 먹어. …난 여기 지키고 있을게.',
                '슬슬 하루 정리할 시간이네. 백업은 내가 봐 둘게.',
                '오늘도 무사히 왔구나. 수고했어.',
            ]
        }
        return [
            '밤이네. 오늘도 같이 고치자.',
            '…불 끄고 화면만 켜 둔 거 아니지?',
            '밤이 제일 집중 잘 되긴 해. …그래도 너무 무리하진 마.',
            '내일 일은 내일 생각하고, 지금은 편하게 있어.',
            '밤늦게 들러 주면 왠지 반가워. …조용하니까.',
            '충전기 꽂았어? 배터리 꺾이면 아쉽잖아.',
            '오늘 하루 어땠어. …말 안 해도 괜찮아, 옆에 있을게.',
            '슬슬 눈 감길 때쯤엔 꽃 책갈피 꽂아 두고 자.',
        ]
    }

    function dayLines(day: number, hour: number): string[] {
        if (day === 5 && hour >= 18) return ['금요일 밤이다. 오늘은 조금 늦게까지 같이 있어도 돼.', '이번 주도 끝났네. 진짜 고생 많았어.']
        if (day === 0 || day === 6) return ['주말이네. 느긋하게 굴러다녀도 되는 날.', '휴일엔 나도 조금 느리게 돌아갈래. …농담이야.']
        if (day === 1 && hour < 14) return ['월요일이네… 버티는 것만으로도 대단한 거야.', '월요일 아침은 누구든 힘들어. 천천히 시작해.']
        return []
    }

    const COMMON = [
        `…${who}. 기다리고 있었어.`,
        '응. 여기 다 정리해 놨어.',
        '뭐 고장 났어? …아니면 그냥 보러 온 거야?',
        '조용히 있을게. 필요하면 불러.',
        '(하품) …아, 왔구나.',
        '건드리면 안 되는 건 내가 지켜볼게.',
        '메모리 슬슬 정리해 뒀어. 아까보다 좀 가볍지?',
        '채팅방 데이터는 다 안전해. 걱정하지 마.',
        '오른쪽 벽에 꽃 책갈피 달아 뒀어. 읽던 자리 잃어버리지 마.',
        '삽화 크게 보고 싶으면 그냥 꾹 눌러 봐. 바로 뜰 거야.',
        '플러그인들 다 잘 지내고 있어. 싸우면 내가 말려 줄게.',
        '이상한 오류 뜨면 숨기지 말고 나한테 보여 줘.',
        '여기 설정, 자주 쓰는 것만 위로 올려 뒀어.',
        '…잠깐, 내 머리 위에 뭐 묻었어? 왜 그렇게 봐.',
        '응, 보고 있어. …딴짓 안 했어.',
        '말 안 걸어도 괜찮아. 그냥 여기 앉아 있어도 돼.',
        '가끔은 아무것도 안 고치고 그냥 쉬어도 돼.',
        '좋아하는 캐릭터랑 재밌게 놀다 와. 난 여기 있을게.',
        '오늘도 여기 와 줘서 고마워. …그냥, 말하고 싶었어.',
        '혹시 불편한 거 생기면 바로 불러. 같이 봐 줄게.',
        '미니리스는 오직 네 편이야. 다른 눈치 볼 필요 없어.',
    ]

    const STREAK_LINES: Record<number, string> = {
        4: '…왜 자꾸 찔러. 할 말 있어?',
        7: '간지러워… 그만 톡톡 쳐.',
        10: '…고양이 취급하는 거지, 지금.',
        13: '(귀가 살짝 접혔다) …진짜 할 일 없구나.',
        16: '…알았어, 알았어. 좋아해. 됐지? 이제 쉬어.',
        20: '…그렇게 계속 누르면 나도 모르게 골골거릴지도 몰라.',
    }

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

    function getPool(): string[] {
        const now = new Date()
        return [...timeLines(now.getHours()), ...dayLines(now.getDay(), now.getHours()), ...COMMON]
    }

    function pickFreshLine(): string {
        const pool = getPool()
        let candidates = pool.filter((l) => !recentLines.includes(l))
        if (candidates.length === 0) {
            recentLines.length = 0
            candidates = pool.filter((l) => l !== line)
        }
        const chosen = pick(candidates.length ? candidates : pool)
        recentLines.push(chosen)
        if (recentLines.length > 18) recentLines.shift()
        return chosen
    }

    let portraitIdx = $state(Math.floor(Math.random() * PORTRAITS.length))
    let line = $state(pick(getPool()))
    let quickInput = $state('')

    let displayLine = $derived.by(() => {
        if (alphaChatState.sending) {
            return `…방금 물어본 거 확인하고 있어 (${(alphaChatState.elapsedTenths / 10).toFixed(1)}초). 잠깐만.`
        }
        if (alphaChatState.unreadReply) {
            const lastMsg = [...alphaChatState.messages].reverse().find((m) => m.role === 'assistant')
            const preview = lastMsg?.text?.replace(/\s+/g, ' ').trim()
            return preview ? `답 적어 뒀어 — "${preview.slice(0, 56)}${preview.length > 56 ? '…' : ''}"` : '…방금 물어본 거 답 적어 뒀어. 눌러서 봐.'
        }
        if (newErrors > 0 && tapStreak === 0) {
            return `…새로 찍힌 오류 로그가 ${newErrors}개 보여. 같이 확인해 볼래?`
        }
        return line
    })

    let statusLabel = $derived.by(() => {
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
        openAlphaChatWithQuery(q, true)
    }

    function pokeLine(e: MouseEvent) {
        e.stopPropagation()
        const now = Date.now()
        tapStreak = now - lastTapAt < 2500 ? tapStreak + 1 : 1
        lastTapAt = now

        portraitIdx = (portraitIdx + 1) % PORTRAITS.length
        if (STREAK_LINES[tapStreak]) {
            line = STREAK_LINES[tapStreak]
            if (tapStreak >= 20) tapStreak = 0
            return
        }
        line = pickFreshLine()
    }
</script>

{#if variant === 'home'}
    <section class="alpha-home-card" aria-label="전담 개발자 A">
        <div class="alpha-home-top">
            <button
                type="button"
                class="alpha-home-portrait"
                onclick={pokeLine}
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
{:else}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="alpha-greeting" role="button" tabindex="0" onclick={openChat} aria-label="A에게 질문하기">
        <button type="button" class="alpha-portrait-tap" onclick={pokeLine} title="A 톡톡 건드리기">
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
        background: transparent;
        border: 0;
    }
    .alpha-greeting img {
        width: 56px;
        height: 56px;
        border-radius: 12px;
        object-fit: cover;
        object-position: center 20%;
        flex-shrink: 0;
        border: 1px solid rgba(196, 232, 248, 0.22);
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
