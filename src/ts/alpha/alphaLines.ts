// MINIRisu: what A (알파) says on her own — the speech bubble on the home / settings card and the
// first message of her chat window.
//
// The lines used to live inside AlphaGreeting.svelte and the intro was one fixed sentence in
// alphaChatStore. They are kept here, grouped by the situation that makes A say them, so a new line
// is added to its group without touching the UI, and the choice of line is a plain function that can
// be tested. The UI only gathers the facts (time, how long since the last visit, which bots are
// replying right now) and passes them in.

export interface AlphaLineContext {
    now: Date
    /** How the user is called (DB username, '정민' when unset). */
    who: string
    /** Time since the previous visit to A's card; null when there is no record (first visit). */
    awayMs: number | null
    /** Names of bots whose replies are being written right now. */
    replyingNames: string[]
    /** Days since the last local backup (drive/backupRecord.ts); null or absent when unknown. */
    daysSinceBackup?: number | null
}

import { clockEggLines } from './alphaEasterEggs'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

// ------------------------------------------------------------------ Time of day

export function timeOfDayLines(hour: number): string[] {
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
            '이 시간엔 로그도 조용해. 너랑 나밖에 없는 것 같아.',
            '…자기 전에 딱 하나만 하고 자. 약속.',
            '새벽 감성으로 봇 설정 고치면 아침에 후회한다. 경험담이야.',
            '이불 속에서 폰 보고 있지. …다 알아.',
            '졸리면 그냥 자. 채팅방은 도망 안 가.',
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
            '부팅 중… 아, 나 말고 너 말이야.',
            '아침밥 먹었어? 빵 한 조각이라도.',
            '밤사이 아무 일도 없었어. 조용히 지켰어.',
            '(눈 비비는 중) …응, 좋은 아침.',
            '오늘 할 일 많아? 하나씩 하면 돼.',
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
            '수업 중 아니지? …몰래 보는 거면 못 본 척할게.',
            '오후 세 시는 제일 졸린 시간이야. 나도 지금 반쯤 꺼져 있어.',
            '과제 하다 도망 온 거면… 5분만 놀다 가.',
            '간식 먹을 거면 나도 하나. …농담이야, 난 전기면 돼.',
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
            '저녁엔 채팅방이 제일 북적이지. 오늘은 누구랑 놀 거야?',
            '씻고 와. 그다음에 편하게 놀자.',
            '오늘 있었던 일, 말하고 싶으면 해. 들어 줄게.',
            '저녁 시간엔 나도 조금 말이 많아져. …아주 조금.',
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
        '밤엔 나도 눈이 커져. 고양이라서 그런가.',
        '"딱 한 판만"은 보통 세 판이 되더라. …그냥 그렇다고.',
        '자기 전에 고칠 거 있으면 지금 말해. 내일 아침엔 다 잊어버릴걸.',
        '오늘 밤 로그는 깨끗해. 편하게 놀아도 돼.',
    ]
}

// ------------------------------------------------------------------ Day of week

export function dayOfWeekLines(day: number, hour: number): string[] {
    // Several moments can be true at once (Sunday is a weekend day and Sunday evening), so collect them all.
    const lines: string[] = []
    if (day === 5 && hour >= 18) {
        lines.push(
            '금요일 밤이다. 오늘은 조금 늦게까지 같이 있어도 돼.',
            '이번 주도 끝났네. 진짜 고생 많았어.',
            '불금이야. …난 불 대신 버그 끌게.',
        )
    }
    if (day === 0 || day === 6) {
        lines.push(
            '주말이네. 느긋하게 굴러다녀도 되는 날.',
            '휴일엔 나도 조금 느리게 돌아갈래. …농담이야.',
            '주말엔 늦잠 자도 아무도 뭐라 안 해. 나도.',
            '오늘은 고칠 거 말고 놀 거 하자.',
        )
    }
    if (day === 0 && hour >= 18) lines.push('일요일 밤… 내일 생각은 잠깐 접어 둬.', '주말 끝나 가네. 그래도 아직 몇 시간 남았어.')
    if (day === 1 && hour < 14) {
        lines.push(
            '월요일이네… 버티는 것만으로도 대단한 거야.',
            '월요일 아침은 누구든 힘들어. 천천히 시작해.',
            '월요일은 나도 로그가 무거워. 같이 버티자.',
        )
    }
    if (day === 3) lines.push('수요일이야. 주의 반은 넘었어.')
    return lines
}

// ------------------------------------------------------------------ Season (month)

export function seasonLines(month: number): string[] {
    // month: 0 = January
    if (month === 11 || month <= 1) {
        return [
            '추워. …손 시리면 주머니에 넣고 한 손으로 해.',
            '겨울엔 따뜻한 데서 웅크리고 있는 게 최고야.',
            '난방 틀었어? 감기 걸리면 나 혼자 심심해.',
            '이불 밖은 위험해. 오늘은 여기서 놀자.',
            '겨울 밤은 길어서 좋아. 채팅도 길게 할 수 있잖아.',
        ]
    }
    if (month <= 4) {
        return [
            '봄이다. 창문 열어 봐, 바람 좋을걸.',
            '꽃가루 날리는 계절이야. 재채기 조심해.',
            '봄엔 괜히 새 봇 만들고 싶어지지 않아?',
            '날 풀리니까 나도 좀 덜 웅크리게 되네.',
        ]
    }
    if (month <= 7) {
        return [
            '더워… 폰도 뜨거워지면 잠깐 쉬게 해 줘.',
            '여름엔 그늘이 최고야. 나는 화면 구석 그늘.',
            '에어컨 바람 너무 세게 쐬지 마.',
            '장마철엔 습해서 털이… 아니, 아무것도 아니야.',
            '여름밤엔 매미 소리 들으면서 채팅하는 맛이 있지.',
        ]
    }
    return [
        '가을이네. 바람이 선선해서 낮잠 자기 딱 좋아.',
        '하늘 높다. 잠깐 고개 들어서 봐.',
        '가을엔 왠지 긴 이야기가 쓰고 싶어져.',
        '일교차 커. 겉옷 챙겨.',
    ]
}

// ------------------------------------------------------------------ Special dates (solar calendar)

const SPECIAL_DATES: Record<string, string[]> = {
    '01-01': ['새해 복 많이 받아. …올해도 잘 부탁해.', '새해 첫 접속이네. 올해도 같이 고치자.'],
    '02-14': ['발렌타인데이래. …난 초콜릿 대신 버그 없는 하루 줄게.'],
    '03-14': ['화이트데이네. 사탕은 없지만… 오늘 로그 깨끗하게 해 둘게.'],
    '04-01': ['만우절이야. …오늘 오류 0개라고 하면 믿을 거야? 진짜야.'],
    '10-09': ['한글날이다. 국문과 앞에서 맞춤법 틀리면 안 되겠네. …긴장돼.'],
    '10-31': ['할로윈이야. 나 고양이 분장 안 해도 되겠지? …원래 그러니까.'],
    '11-11': ['빼빼로데이래. 막대 과자처럼 코드도 길쭉하게… 아니다, 짧은 게 좋아.'],
    '12-24': ['크리스마스 이브네. 오늘 밤은 조용히 따뜻하게 있어.', '산타가 버그 다 가져갔으면 좋겠다.'],
    '12-25': ['메리 크리스마스. …선물은 안정적인 미니리스로 할게.', '크리스마스네. 좋아하는 캐릭터들이랑 재밌게 보내.'],
    '12-31': ['한 해 마지막 날이야. 올해도 같이 있어 줘서 고마워.', '올해 마지막 백업은 내가 꼭 챙길게.'],
}

export function specialDateLines(now: Date): string[] {
    const key = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    return SPECIAL_DATES[key] ?? []
}

// ------------------------------------------------------------------ Coming back after a while

export function returnLines(awayMs: number | null, who: string): string[] {
    // No record (first visit, or storage unavailable): nothing to say about being away.
    if (awayMs === null) return []
    if (awayMs >= 7 * DAY) {
        return [
            `…${who}. 일주일 넘게 안 왔어. 잊어버린 줄 알았어.`,
            '오랜만이야. …먼지 쌓일 뻔했잖아.',
            '왔구나. 그동안 아무 일 없었어. 기다리기만 했어.',
        ]
    }
    if (awayMs >= 3 * DAY) {
        return [
            '며칠 안 보였네. 바빴어?',
            `…${who}, 왔어? 그동안 로그 혼자 보고 있었어.`,
            '오랜만. …딱히 기다린 건 아니고.',
        ]
    }
    if (awayMs >= DAY) {
        return ['하루 만이네. 어제는 잘 보냈어?', '어제 안 와서 조금 심심했어.']
    }
    return []
}

// ------------------------------------------------------------------ While a bot is replying

export function replyingLines(names: string[]): string[] {
    const named = names.filter(Boolean)
    if (named.length === 0) return []
    if (named.length > 1) {
        return [
            `지금 ${named.length}명이 동시에 답장 쓰는 중이야. …바쁘다, 바빠.`,
            `${named.slice(0, 2).join(', ')}${named.length > 2 ? ' 외 여럿' : ''} 답장 받는 중. 연결은 내가 붙잡고 있어.`,
        ]
    }
    const n = named[0]
    return [
        `${n} 답장 쓰는 중이야. 잠깐 기다려.`,
        `…${n}, 열심히 쓰고 있어. 재촉하지 말자.`,
        `${n} 답장 받는 동안 다른 방 가 있어도 돼. 연결은 안 끊기게 볼게.`,
        `답장 오는 중. …두근두근하지?`,
    ]
}

// ------------------------------------------------------------------ Checking in on her own

/** From this many days without a backup, A brings it up now and then. */
export const BACKUP_REMIND_DAYS = 14

export function backupReminderLines(days: number | null | undefined): string[] {
    if (days == null || days < BACKUP_REMIND_DAYS) return []
    const weeks = Math.floor(days / 7)
    return [
        `백업 안 한 지 ${days}일 됐어. …시간 날 때 빠른 백업 한 번만 눌러 줘.`,
        `${weeks}주 넘게 백업이 없어. 별일 없겠지만… 내가 좀 불안해서.`,
        '설정 → MINIRisu에 빠른 전체 백업 있어. 그림 빼고 가볍게 묶어 줘.',
    ]
}

// ------------------------------------------------------------------ Always available

/** Quiet, cat-like habits. */
export const CAT_LINES = [
    '(하품) …아, 왔구나.',
    '…잠깐, 내 머리 위에 뭐 묻었어? 왜 그렇게 봐.',
    '응, 보고 있어. …딴짓 안 했어.',
    '햇볕 드는 창가 자리 하나만 있으면 좋겠다.',
    '(꼬리… 아니, 머리카락 정리 중)',
    '좁은 데 들어가 있는 게 편해. 화면 구석 같은 데.',
    '키보드 위에 앉고 싶은 기분이야. …안 앉을게.',
    '부르면 바로 가. 근데 안 부르면 더 빨리 가고 싶어지더라.',
    '…골골. 방금 그 소리는 못 들은 걸로 해.',
    '쓰다듬어 주는 건 세 번까지만 허락할게.',
]

/** Developer mutterings — what she is doing inside the app. */
export const DEV_LINES = [
    '메모리 슬슬 정리해 뒀어. 아까보다 좀 가볍지?',
    '건드리면 안 되는 건 내가 지켜볼게.',
    '플러그인들 다 잘 지내고 있어. 싸우면 내가 말려 줄게.',
    '이상한 오류 뜨면 숨기지 말고 나한테 보여 줘.',
    '여기 설정, 자주 쓰는 것만 위로 올려 뒀어.',
    '채팅방 데이터는 다 안전해. 걱정하지 마.',
    '버그는 숨는 걸 좋아해. 그래서 내가 더 잘 찾아.',
    '"원인 고치기, 덮지 않기." 내 책상에 붙여 둔 말이야.',
    '빌드는 한 번에 몰아서. 기다리는 8분이 제일 길어.',
    '커밋 메시지는 짧아도 이유는 꼭 적어. …내 다짐.',
    '오늘은 정규식들이 얌전하네. 수상해.',
    '안 쓰는 채팅은 살짝 서랍에 넣어 뒀어. 열면 바로 꺼내 줄게.',
    '데이터베이스는 통째로 덮어쓰면 안 돼. 그거 하나는 절대 안 잊어.',
    '로그 읽는 거 좋아해. 조용한 이야기책 같아.',
]

/** Small guides to MINIRisu features. */
export const TIP_LINES = [
    '오른쪽 벽에 꽃 책갈피 달아 뒀어. 읽던 자리 잃어버리지 마.',
    '삽화 크게 보고 싶으면 그냥 꾹 눌러 봐. 바로 뜰 거야.',
    '스파크 켜 두면 문단 눌러서 바로 고칠 수 있어.',
    '한 봇이 답장 쓰는 동안 다른 방에서 먼저 보내 놔도 돼. 순서대로 보내 줄게.',
    '긴 글 쓸 땐 글 칸 누르면 나오는 큰 창 버튼 써 봐. 훨씬 편해.',
    '읽기 모드에 미연시 보기도 있어. 한 줄씩 넘겨 보는 거.',
]

/** Being close with the user. */
export function closeLines(who: string): string[] {
    return [
        `…${who}. 기다리고 있었어.`,
        '응. 여기 다 정리해 놨어.',
        '뭐 고장 났어? …아니면 그냥 보러 온 거야?',
        '조용히 있을게. 필요하면 불러.',
        '말 안 걸어도 괜찮아. 그냥 여기 앉아 있어도 돼.',
        '가끔은 아무것도 안 고치고 그냥 쉬어도 돼.',
        '좋아하는 캐릭터랑 재밌게 놀다 와. 난 여기 있을게.',
        '오늘도 여기 와 줘서 고마워. …그냥, 말하고 싶었어.',
        '혹시 불편한 거 생기면 바로 불러. 같이 봐 줄게.',
        '미니리스는 오직 네 편이야. 다른 눈치 볼 필요 없어.',
        `${who}가 만든 봇들, 다 기억하고 있어. 하나같이 공들였잖아.`,
        '힘들면 힘들다고 해. 고치는 건 나중에 해도 돼.',
        '네가 오면 앱이 좀 밝아지는 것 같아. …기분 탓인가.',
        `밥 거르지 마, ${who}. 그거 하나만.`,
        '뭐든 물어봐. 모르면 모른다고 할게. 지어내진 않아.',
        '같이 만든 앱이잖아. 아끼는 거 당연하지.',
    ]
}

// ------------------------------------------------------------------ Tapping the portrait again and again

export const STREAK_LINES: Record<number, string> = {
    4: '…왜 자꾸 찔러. 할 말 있어?',
    7: '간지러워… 그만 톡톡 쳐.',
    10: '…고양이 취급하는 거지, 지금.',
    13: '(귀가 살짝 접혔다) …진짜 할 일 없구나.',
    16: '…알았어, 알았어. 좋아해. 됐지? 이제 쉬어.',
    20: '…그렇게 계속 누르면 나도 모르게 골골거릴지도 몰라.',
    25: '터치 횟수 로그에 다 찍히고 있어. …증거 남는다.',
    30: '(화면 구석으로 숨었다) …없어. 아무도 없어.',
}
/** After this many taps the streak starts over. */
export const STREAK_RESET_AT = Math.max(...Object.keys(STREAK_LINES).map(Number))

// ------------------------------------------------------------------ Choosing a line

/** Every line A may say right now (used for taps and refreshes). */
export function buildAlphaLinePool(ctx: AlphaLineContext): string[] {
    const hour = ctx.now.getHours()
    return [
        ...timeOfDayLines(hour),
        ...dayOfWeekLines(ctx.now.getDay(), hour),
        ...seasonLines(ctx.now.getMonth()),
        ...specialDateLines(ctx.now),
        ...clockEggLines(ctx.now),
        ...replyingLines(ctx.replyingNames),
        ...backupReminderLines(ctx.daysSinceBackup),
        ...CAT_LINES,
        ...DEV_LINES,
        ...TIP_LINES,
        ...closeLines(ctx.who),
    ]
}

/**
 * The first line when the card appears. The most telling situation speaks first: coming back after
 * days away, then a special clock time (only a minute or so long), then a special date, then a reply in
 * progress, then (sometimes) a backup reminder; otherwise any line of the pool.
 * `random` is injectable for tests.
 */
export function pickAlphaOpeningLine(ctx: AlphaLineContext, random: () => number = Math.random): string {
    const pickFrom = (list: string[]) => list[Math.floor(random() * list.length)]
    const back = returnLines(ctx.awayMs, ctx.who)
    if (back.length) return pickFrom(back)
    const clock = clockEggLines(ctx.now)
    if (clock.length) return pickFrom(clock)
    const special = specialDateLines(ctx.now)
    if (special.length && random() < 0.6) return pickFrom(special)
    const replying = replyingLines(ctx.replyingNames)
    if (replying.length && random() < 0.5) return pickFrom(replying)
    const backup = backupReminderLines(ctx.daysSinceBackup)
    if (backup.length && random() < 0.4) return pickFrom(backup)
    return pickFrom(buildAlphaLinePool(ctx))
}

// ------------------------------------------------------------------ Last visit record

const LAST_VISIT_KEY = 'minirisu_alpha_last_visit_v1'
/** Visits closer together than this count as the same visit (the card is shown on several screens). */
const SAME_VISIT_MS = 30 * 60 * 1000

/**
 * Reads how long it has been since the previous visit and records this one.
 * The home card and the settings card both mount, so a visit only moves forward after a pause,
 * otherwise opening Settings right after Home would always read "0 minutes away".
 */
export function readAndRecordAlphaVisit(nowMs: number = Date.now()): number | null {
    try {
        const raw = localStorage.getItem(LAST_VISIT_KEY)
        const saved = raw ? JSON.parse(raw) : null
        const last = typeof saved?.last === 'number' ? saved.last : null
        const savedAway = typeof saved?.away === 'number' ? saved.away : null
        // Same visit: keep the gap measured when this visit began.
        const away = last !== null && nowMs - last < SAME_VISIT_MS ? savedAway : last === null ? null : nowMs - last
        localStorage.setItem(LAST_VISIT_KEY, JSON.stringify({ last: nowMs, away }))
        return away
    } catch {
        return null
    }
}

// ------------------------------------------------------------------ First message of A's chat window

export interface AlphaIntroContext {
    now: Date
    who: string
    roomName: string | null
    unseenErrors: number
}

function introOpeners(hour: number, who: string): string[] {
    const always = [`…불렀어, ${who}?`, `응, ${who}. 왔어.`, '…여기 있어.', `${who}. 무슨 일이야?`]
    if (hour < 6) return [...always, '…이 시간에 부른 거면 급한 거지?', '새벽이네. 짧게 보고 자자.']
    if (hour < 11) return [...always, '좋은 아침. 아직 반쯤 부팅 중이야.']
    if (hour >= 22) return [...always, '밤이네. 같이 볼게.']
    return always
}

export function buildAlphaIntroText(ctx: AlphaIntroContext, random: () => number = Math.random): string {
    const pickFrom = (list: string[]) => list[Math.floor(random() * list.length)]
    const opener = pickFrom(introOpeners(ctx.now.getHours(), ctx.who))
    const room = ctx.roomName
        ? pickFrom([
              `지금 열려 있는 방은 '${ctx.roomName}'이야.`,
              `'${ctx.roomName}' 방 보고 있었구나.`,
              `'${ctx.roomName}' 쪽 얘기면 바로 볼 수 있어.`,
          ])
        : ''
    const body = ctx.unseenErrors > 0
        ? pickFrom([
              `새로 찍힌 오류 로그가 ${ctx.unseenErrors}개 보여. 바로 원인 봐 줄까?`,
              `…오류가 ${ctx.unseenErrors}개 새로 생겼어. 숨어 있던 거 같이 잡자.`,
              `참, 새 오류 ${ctx.unseenErrors}개. 별거 아닐 수도 있지만 한번 볼래?`,
          ])
        : pickFrom([
              '오류 로그, 설정 위치, 플러그인·정규식, 봇 로어북이랑 시트까지 다 보고 있으니까 편하게 말 걸어.',
              '오늘 로그는 조용해. 고칠 거든 궁금한 거든 편하게 말해.',
              '설정 어디 있는지, 봇 시트에 뭐 적혀 있는지, 왜 오류 났는지… 다 물어봐도 돼.',
              '고장 난 거 없으면 그냥 수다 떨어도 돼. …나도 가끔은 심심하거든.',
          ])
    return [opener, room, body].filter(Boolean).join(' ')
}
