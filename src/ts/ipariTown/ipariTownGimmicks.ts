import type {
    IpariFloorNote,
    IpariGiftDrop,
    IpariResidentProfile,
    IpariRoomId,
    IpariRpsShowdown,
    IpariTimeOfDay,
    IpariWeatherKind,
} from './ipariTownTypes'

export function makePairKey(idA: string, idB: string): string {
    return [idA, idB].sort().join('::')
}

export function formatTimeHHMM(ts = Date.now()): string {
    const d = new Date(ts)
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    return `${hh}:${mm}`
}

export function getTodayDateKey(ts = Date.now()): string {
    const d = new Date(ts)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function getCurrentTimeOfDay(ts = Date.now()): IpariTimeOfDay {
    const h = new Date(ts).getHours()
    if (h >= 4 && h < 7) return 'dawn'
    if (h >= 7 && h < 12) return 'morning'
    if (h >= 12 && h < 17) return 'afternoon'
    if (h >= 17 && h < 20) return 'sunset'
    return 'night'
}

export function getTimeOfDayTintStyle(timeOfDay: IpariTimeOfDay): string {
    switch (timeOfDay) {
        case 'dawn':
            return 'background: linear-gradient(180deg, rgba(168,142,208,0.16) 0%, rgba(255,190,170,0.08) 100%);'
        case 'morning':
            return 'background: linear-gradient(180deg, rgba(255,244,210,0.07) 0%, rgba(210,245,255,0.04) 100%);'
        case 'afternoon':
            return ''
        case 'sunset':
            return 'background: linear-gradient(180deg, rgba(255,132,76,0.16) 0%, rgba(180,82,112,0.08) 100%);'
        case 'night':
            return 'background: linear-gradient(180deg, rgba(18,24,52,0.22) 0%, rgba(10,12,26,0.14) 100%);'
    }
}

export function getTimeOfDayLabel(timeOfDay: IpariTimeOfDay): string {
    switch (timeOfDay) {
        case 'dawn':
            return '새벽'
        case 'morning':
            return '아침'
        case 'afternoon':
            return '오후'
        case 'sunset':
            return '노을'
        case 'night':
            return '밤'
    }
}

export function rollRoomWeather(roomId: IpariRoomId): IpariWeatherKind {
    const r = Math.random()
    if (roomId === 'sakura_garden') {
        if (r < 0.22) return 'rain'
        if (r < 0.34) return 'snow'
        if (r < 0.48) return 'meteor'
        return 'clear'
    }
    if (roomId === 'starry_onsen') {
        if (r < 0.28) return 'meteor'
        if (r < 0.44) return 'snow'
        if (r < 0.56) return 'rain'
        return 'clear'
    }
    if (r < 0.14) return 'rain'
    if (r < 0.22) return 'snow'
    return 'clear'
}

export function getWeatherLabel(weather: IpariWeatherKind): string {
    switch (weather) {
        case 'rain':
            return '🌧️ 비'
        case 'snow':
            return '❄️ 눈'
        case 'meteor':
            return '🌠 유성우'
        default:
            return ''
    }
}

const ROOM_NOTE_TEMPLATES: Record<IpariRoomId, ((userName: string) => string)[]> = {
    kotatsu_lounge: [
        (u) => `${u}, 아까 들렀는데 없네. 코타츠에 귤 하나 남겨 둠.`,
        () => '코타츠가 너무 따뜻해서 나도 모르게 20분 졸다 감.',
        (u) => `다음에 올 때는 따뜻한 차 같이 마시자, ${u}.`,
        () => '귤 껍질은ちゃんと 치우고 갔어. 진짜야.',
    ],
    midnight_cafe: [
        (u) => `${u} 자리 비워 뒀으니까 늦더라도 한 번 들러.`,
        () => '원두 갈아 놨는데 아무도 없어서 괜히 커피만 두 잔 내림.',
        () => '오늘 밤 음악 꽤 괜찮았는데, 같이 들었으면 좋았을 텐데.',
        (u) => `${u} 좋아할 만한 디저트 메모해 뒀어.`,
    ],
    starry_onsen: [
        (u) => `오늘 별 진짜 많이 뜨더라. ${u} 생각나서 잠깐 보고 감.`,
        () => '수건 개어 두고 감. 너무 오래 들어가 있지 마.',
        () => '물 온도 딱 좋았어. 다음에 또 마주치면 좋겠네.',
        (u) => `${u} 오기 전에 바람 좀 쐬다 갈게.`,
    ],
    sakura_garden: [
        (u) => `바람이 좋아서 벚꽃잎이 꽤 내려왔어. ${u} 보여주려고 주워 둠.`,
        () => '다리 위에서 한참 서 있다 감. 조용해서 좋더라.',
        (u) => `${u}, 잠깐이라도 좋으니까 나중에 정원으로 나와.`,
        () => '꽃잎 잡기 혼자 해 봤는데 영 시시하네.',
    ],
}

export function createFloorNote(args: {
    roomId: IpariRoomId
    author: IpariResidentProfile
    userName: string
}): IpariFloorNote {
    const templates = ROOM_NOTE_TEMPLATES[args.roomId]
    const raw = templates[Math.floor(Math.random() * templates.length)](args.userName)
    // Clean accidental non-Korean typo safety
    const text = raw.replace('ちゃんと', '제대로')
    return {
        id: `note:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
        roomId: args.roomId,
        authorId: args.author.id,
        authorName: args.author.name,
        text,
        x: 34 + Math.random() * 34,
        y: 74 + Math.random() * 12,
        createdAt: Date.now(),
    }
}

const TREASURE_POOL = [
    { emoji: '🍊', label: '잘 익은 귤', lines: ['이거 달더라. 주머니에 남아서.', '그냥 길에 있어서 가져왔어.'] },
    { emoji: '💎', label: '반짝이는 돌', lines: ['햇빛 받길래 주웠어. 너 닮아서.', '딱히 쓸 데는 없는데 예쁘잖아.'] },
    { emoji: '🌸', label: '예쁜 벚꽃잎', lines: ['아까 바람 타고 날아온 거야.', '모양 안 구겨진 걸로 골랐어.'] },
    { emoji: '🍀', label: '네잎클로버', lines: ['우연히 찾았거든. 너한테 줄게.', '오늘 좋은 일 있으면 내 덕분인 줄 알아.'] },
    { emoji: '🍬', label: '작은 사탕', lines: ['당 떨어질까 봐 챙겨 둔 거야.', '나머지 하나는… 네가 먹어.'] },
    { emoji: '🐚', label: '작은 조개껍데기', lines: ['어디선가 굴러다닌 거 발견했어.', '그냥 슬쩍 놓고 가는 거야.'] },
]

export function createTreasureGift(args: {
    roomId: IpariRoomId
    fromActorId: string
    fromActorName: string
    x: number
    y: number
}): IpariGiftDrop {
    const item = TREASURE_POOL[Math.floor(Math.random() * TREASURE_POOL.length)]
    return {
        id: `gift:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
        roomId: args.roomId,
        fromActorId: args.fromActorId,
        fromActorName: args.fromActorName,
        emoji: item.emoji,
        label: item.label,
        line: item.lines[Math.floor(Math.random() * item.lines.length)],
        x: args.x,
        y: args.y,
        createdAt: Date.now(),
    }
}

const SLEEP_TALK_LINES = [
    '…응… 그거 내 귤인데…',
    '…가지 마… 조금만 더 있어…',
    '…아직 안 잘 거야… 눈만 감은 거라고…',
    '…흐음… 따뜻하다…',
    '…저 녀석한테 주지 마… 내 거…',
    '…5분만… 정말 딱 5분만…',
    '…별이 많네… 음냐…',
]

const IDLE_CHECK_LINES = [
    '혹시 거기서 잠들었어?',
    '심심한데… 나 좀 봐 줘.',
    '아까부터 가만히 있네. 괜찮아?',
    '눈 마주쳤다. 이제 놀아 줄 차례야.',
    '말 걸어 주기 전까지 여기 옆에 붙어 있을 거야.',
]

const WELCOME_BACK_LINES = [
    '오, 방금까지 얘기하고 있었잖아. 반가워.',
    '벌써 왔네. 조금 더 있어도 되는데.',
    '아까 한 말 아직 기억하고 있어.',
    '여기에 또 와 줬구나.',
]

const JEALOUS_RETURN_LINES = [
    '방금까지 다른 데 다녀온 거 다 알아.',
    '…어디 갔다 왔어? 좀 늦었네.',
    '흥, 다른 애랑 재밌게 놀고 온 표정인데.',
    '나도 여기 있었는데 이제야 눈길 주네.',
]

const STACK_TOP_LINES = [
    '오, 전망 완전 좋은데!',
    '으앗, 흔들려! 떨어지겠어!',
    '이게 바로 2층 자리인가…',
    '아래 괜찮아? 나 생각보다 가벼울걸.',
]

const STACK_BOTTOM_LINES = [
    '자, 잠깐만! 왜 내 머리 위야!',
    '무, 무겁다고…! 내려가!',
    '으으… 균형 잡기 힘들어…',
    '이거 무슨 곡예단이냐고…',
]

const STACK_COLLAPSE_LINES = [
    '으아악—! 무너진다!!',
    '쿠당탕! 아, 허리야…',
    '누가 흔들었어! 다 엉켰잖아!',
    '탑 쌓기 대실패…',
]

const HIDE_FOUND_LINES = [
    '으앗, 벌써 들켰네!',
    '여기까지 어떻게 찾았어?!',
    '아, 몰래 쉬려던 게 아닌데…!',
    '깜짝이야… 완전 완벽하게 숨었다고 생각했는데.',
]

const SEAT_WIN_LINES = [
    '여긴 내 자리야!',
    '딱 맞췄네. 먼저 온 사람이 임자지.',
    '옆자리 접수 완료.',
]

const SEAT_LOSE_LINES = [
    '아, 한 발 늦었네…!',
    '치, 다음엔 내가 먼저 앉을 거야.',
    '조금만 더 비켜 봐…',
]

const WATER_SPLASH_ATTACK_LINES = [
    '에잇, 물장구 받아라!',
    '야, 거기 물 좀 튀겨 볼게!',
]

const WATER_SPLASH_HIT_LINES = [
    '으앗! 얼굴에 다 튀었잖아!',
    '방금 일부러 튀긴 거지?!',
]

const HEAD_RUB_LINES = [
    '으응… 그 손길 반칙이야…',
    '…살살 문지르니까 졸려지잖아…',
    '화난 거 풀라고 이러는 거지…?',
    '기분 묘하게 좋아지네… 조금만 더…',
    '머리 다 헝클어졌잖아… 근데 싫진 않아.',
]

const LUCKY_ITEMS = ['잘 익은 귤', '따뜻한 코코아', '민트색 머리끈', '작은 유리컵', '젖지 않은 수건', '달달한 푸딩', '접힌 메모지']

export function pickSimpleLine(
    kind:
        | 'sleepTalk'
        | 'idleCheck'
        | 'welcomeBack'
        | 'jealousReturn'
        | 'stackTop'
        | 'stackBottom'
        | 'stackCollapse'
        | 'hideFound'
        | 'seatWin'
        | 'seatLose'
        | 'waterAttack'
        | 'waterHit'
        | 'headRub'
): string {
    const map = {
        sleepTalk: SLEEP_TALK_LINES,
        idleCheck: IDLE_CHECK_LINES,
        welcomeBack: WELCOME_BACK_LINES,
        jealousReturn: JEALOUS_RETURN_LINES,
        stackTop: STACK_TOP_LINES,
        stackBottom: STACK_BOTTOM_LINES,
        stackCollapse: STACK_COLLAPSE_LINES,
        hideFound: HIDE_FOUND_LINES,
        seatWin: SEAT_WIN_LINES,
        seatLose: SEAT_LOSE_LINES,
        waterAttack: WATER_SPLASH_ATTACK_LINES,
        waterHit: WATER_SPLASH_HIT_LINES,
        headRub: HEAD_RUB_LINES,
    }
    const list = map[kind]
    return list[Math.floor(Math.random() * list.length)]
}

export function pickFallbackFortune(authorName: string): { luckyItem: string; text: string } {
    const luckyItem = LUCKY_ITEMS[Math.floor(Math.random() * LUCKY_ITEMS.length)]
    const templates = [
        `오늘은 너무 조급해하지 말고 쉬엄쉬엄 가도 다 잘 풀릴 거야.`,
        `생각지도 못한 타이밍에 기분 좋은 한마디를 듣게 될 것 같아.`,
        `잠깐 한눈팔고 싶은 순간이 올지도 몰라. 그때 딱 나랑 수다 떨면 돼.`,
        `소소한 간식 하나가 하루 분위기를 싹 바꿔 줄 거야.`,
    ]
    return {
        luckyItem,
        text: templates[Math.floor(Math.random() * templates.length)],
    }
}

export function rollRpsShowdown(
    roomId: IpariRoomId,
    itemEmoji: string,
    participantIds: string[]
): IpariRpsShowdown | null {
    if (participantIds.length < 2) return null
    const hands: ('✊' | '✌️' | '🖐️')[] = ['✊', '✌️', '🖐️']
    const winnerHand = hands[Math.floor(Math.random() * hands.length)]
    const loserHand: '✊' | '✌️' | '🖐️' =
        winnerHand === '✊' ? '✌️' : winnerHand === '✌️' ? '🖐️' : '✊'
    const winnerIdx = Math.floor(Math.random() * participantIds.length)
    const winnerId = participantIds[winnerIdx]
    const results: Record<string, '✊' | '✌️' | '🖐️'> = {}
    const loserIds: string[] = []
    participantIds.forEach((id, idx) => {
        if (idx === winnerIdx) {
            results[id] = winnerHand
        } else {
            results[id] = loserHand
            loserIds.push(id)
        }
    })
    return {
        id: `rps:${Date.now()}`,
        roomId,
        itemEmoji,
        results,
        winnerId,
        loserIds,
        expiresAt: Date.now() + 3400,
    }
}
