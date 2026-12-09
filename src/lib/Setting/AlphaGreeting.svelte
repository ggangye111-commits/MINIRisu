<script lang="ts">
    // A (알파) — MINIRisu's developer character. Quiet, cat-like, close to Jeongmin.
    // Says hello at the top of the settings menu; tap for another line. When new errors were
    // logged since she last looked, A mentions them and the tap opens the developer window.
    import { DBState } from "src/ts/stores.svelte";
    import { devLogState } from "src/ts/devlog.svelte";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import alpha1 from "src/etc/alpha_1.webp";
    import alpha2 from "src/etc/alpha_2.webp";
    import alpha3 from "src/etc/alpha_3.webp";

    const PORTRAITS = [alpha1, alpha2, alpha3]
    /** When the developer window's log was last looked at through A (so only new errors count). */
    const SEEN_KEY = 'minirisu_alpha_seen_errors'

    const rawName = (DBState.db.username && DBState.db.username !== 'User') ? DBState.db.username : ''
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
        '네비 점은 편해? 위치 바꾸고 싶으면 여기서 옮겨.',
        '이상한 오류 뜨면 숨기지 말고 나한테 보여 줘.',
        '여기 설정, 자주 쓰는 것만 위로 올려 뒀어.',
        '…잠깐, 내 머리 위에 뭐 묻었어? 왜 그렇게 봐.',
        '응, 보고 있어. …딴짓 안 했어.',
        '말 안 걸어도 괜찮아. 그냥 여기 앉아 있어도 돼.',
        '가끔은 아무것도 안 고치고 그냥 쉬어도 돼.',
        '좋아하는 캐릭터랑 재밌게 놀다 와. 난 여기 있을게.',
        '배경에서 조용히 돌아가는 게 내 특기야.',
        '오늘도 여기 와 줘서 고마워. …그냥, 말하고 싶었어.',
        '혹시 불편한 거 생기면 바로 적어 둬. 다 고쳐 줄게.',
        '에셋 많아서 무거울 텐데, 잘 버티고 있어. 기특하지.',
        '…음, 방금 코드 한 줄 예쁘게 정리했어. 티는 안 나겠지만.',
        '눈 깜빡여. 화면만 뚫어지게 보면 건조해져.',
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

    const errorCount = () => devLogState.entries.filter(e => e.level === 'error').length
    let seen = Number(localStorage.getItem(SEEN_KEY) ?? 0)
    // The log is capped, so its count can drop below what was seen; then everything there is "seen".
    if (seen > errorCount()) seen = errorCount()
    const unseenAtOpen = errorCount() - seen
    let newErrors = $state(unseenAtOpen)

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
        let candidates = pool.filter(l => !recentLines.includes(l))
        if (candidates.length === 0) {
            recentLines.length = 0
            candidates = pool.filter(l => l !== line)
        }
        const chosen = pick(candidates.length ? candidates : pool)
        recentLines.push(chosen)
        if (recentLines.length > 18) recentLines.shift()
        return chosen
    }

    let portrait = $state(pick(PORTRAITS))
    let line = $state(unseenAtOpen > 0
        ? `…오류 ${unseenAtOpen}개 봤어. 같이 볼래?`
        : pick(getPool()))

    function openAlphaChat() {
        if (newErrors > 0) {
            localStorage.setItem(SEEN_KEY, String(errorCount()))
            newErrors = 0
        }
        minirisuPanels.alphaChat = true
    }

    function pokeLine(e: MouseEvent) {
        e.stopPropagation()
        const now = Date.now()
        if (now - lastTapAt < 2500) {
            tapStreak += 1
        } else {
            tapStreak = 1
        }
        lastTapAt = now

        portrait = pick(PORTRAITS)
        if (STREAK_LINES[tapStreak]) {
            line = STREAK_LINES[tapStreak]
            if (tapStreak >= 20) tapStreak = 0
            return
        }
        line = pickFreshLine()
    }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="alpha-greeting" role="button" tabindex="0" onclick={openAlphaChat} aria-label="A에게 질문하기">
    <button type="button" class="alpha-portrait-tap" onclick={pokeLine} title="A 톡톡 건드리기">
        <img src={portrait} alt="A" draggable="false" />
    </button>
    <span class="bubble">
        <span class="bubble-head">
            <b>A</b>
            <span class="ask-hint">{newErrors > 0 ? `새 오류 ${newErrors}개 · 물어보기 ›` : '물어보기 ›'}</span>
        </span>
        <span>{line}</span>
    </span>
</div>

<style>
    .alpha-greeting {
        display: flex; align-items: flex-end; gap: 10px; width: 100%; text-align: left;
        margin-bottom: 6px; -webkit-tap-highlight-color: transparent; cursor: pointer;
    }
    .alpha-portrait-tap {
        padding: 0; flex-shrink: 0; background: transparent; border: 0;
    }
    .alpha-greeting img {
        width: 52px; height: 52px; border-radius: 14px; object-fit: cover; flex-shrink: 0;
        border: 1px solid var(--risu-theme-darkborderc); display: block;
    }
    .bubble {
        flex: 1; min-width: 0;
        display: flex; flex-direction: column; gap: 2px; padding: 8px 12px; border-radius: 14px 14px 14px 4px;
        background: var(--risu-theme-darkbutton); border: 1px solid var(--risu-theme-darkborderc);
        font-size: 13px; line-height: 1.45; color: var(--risu-theme-textcolor);
    }
    .bubble-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .bubble b { font-size: 11px; letter-spacing: 0.08em; color: var(--risu-theme-textcolor2); }
    .ask-hint { font-size: 10.5px; color: #9bb8ff; font-weight: 600; white-space: nowrap; }
</style>
