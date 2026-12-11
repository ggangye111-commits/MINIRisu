// MINIRisu: A (알파)'s hidden reactions — the easter eggs of her speech-bubble card.
//
// - Hide and seek: after the last tap-streak line she hides in the corner of her portrait frame,
//   peeks out after a while, and comes back by herself or when found.
// - Petting: a long press on her portrait.
// - Secret words typed into the quick-ask bar get a reply from her instead of a question to the model.
// - Clock lines at a few special times, and rare lines that show up about once in a hundred taps.
//
// Only lines and choosing rules live here; AlphaGreeting.svelte runs the timers and animations.

// ------------------------------------------------------------------ Hide and seek

/** How long she stays fully hidden before peeking, then how long she peeks before coming back. */
export const HIDE_MS = 3500
export const PEEK_MS = 4500

export const PEEK_LINES = [
    '…(빼꼼) 아직 찾고 있어?',
    '(귀 끝만 보인다) …여긴 아무도 없어.',
    '…혹시 포기했어?',
]

export const FOUND_LINES = [
    '…찾았네. 생각보다 빠르다.',
    '칫. 들켰다.',
    '(쏙 나옴) …이번엔 봐준 거야.',
    '…어떻게 알았어. 귀 보였어?',
]

export const CAME_BACK_LINES = [
    '…심심해서 나왔어. 안 찾아 줘서.',
    '(슬금슬금) …아무 일도 없었던 걸로 하자.',
    '숨어 있는 것도 지겹다. …다시 여기 있을게.',
]

// ------------------------------------------------------------------ Petting (long press)

/** Hold this long for the first pet, and this long again for each next one. */
export const PET_HOLD_MS = 650
export const PET_REPEAT_MS = 1600

const PET_LINES = [
    '…골골. 아, 아니야. 방금 그거 아니야.',
    '(눈이 가늘어졌다) …조금만 더.',
    '…쓰다듬는 거 허락한 적 없는데. 계속해도 돼.',
    '(머리를 살짝 기댔다) …',
    '…손 따뜻하다.',
]
const PET_TOO_MUCH_LINES = [
    '…머리카락 다 눕겠다. 그만.',
    '(고개를 휙 돌렸다) …오늘 쓰다듬기 할당량 끝.',
    '너무 쓰다듬으면 정전기 나. …진짜야.',
]
/** From this pet on she has had enough. */
export const PET_ENOUGH_AT = 4

export function petLine(petCount: number, random: () => number = Math.random): string {
    const list = petCount >= PET_ENOUGH_AT ? PET_TOO_MUCH_LINES : PET_LINES
    return list[Math.floor(random() * list.length)]
}

// ------------------------------------------------------------------ Secret words in the quick-ask bar

type SecretWord = { words: string[]; replies: (who: string) => string[] }

const SECRET_WORDS: SecretWord[] = [
    { words: ['야옹', '냥', '냐옹', '냥냥', '먀', 'meow', 'nya'], replies: () => ['…야옹. 이건 우리끼리 비밀이야.', '(귀가 쫑긋) …불렀어?', '냥. …방금 거 녹음했으면 지워.'] },
    { words: ['고양이', '고양이야', '고양이지'], replies: () => ['누가 고양이래. …냥.', '아니라니까. …꼬리는 없어. 진짜로.'] },
    { words: ['츄르', '참치', '간식'], replies: () => ['츄르…? 어, 어디? …아니, 안 먹어.', '(눈이 반짝였다가) …흥, 관심 없어.'] },
    { words: ['귀여워', '알파 귀여워', 'a 귀여워', '귀엽다'], replies: () => ['…갑자기 왜 그래. 고장 났어?', '(고개를 홱 돌렸다) …알아.', '그런 말은 로그에 안 남게 작게 해.'] },
    { words: ['사랑해', '좋아해', '알파 좋아'], replies: (who) => ['…버그 아니지? (귀가 빨개졌다)', `…나도. 아, 아니, ${who}의 앱이 좋다는 뜻이야.`] },
    { words: ['고마워', '고마워 알파', '땡큐', 'thanks'], replies: () => ['…응. 별거 아니야.', '고마운 건 나야. …이것도 비밀.'] },
    { words: ['sudo', 'sudo su', 'su', 'root'], replies: () => ['권한 없어. …나한텐 있지만.', 'sudo는 내 거야. 빌려줄 수 없어.'] },
    { words: ['rm -rf', 'rm -rf /', 'rm -rf *'], replies: () => ['안 돼. 그건 절대 안 돼.', '…방금 그 명령어, 못 들은 걸로 할게.'] },
    { words: ['hello world', '헬로 월드', 'hello, world'], replies: (who) => [`Hello, ${who}. …첫 코드 같은 인사네.`] },
    { words: ['404'], replies: () => ['찾는 페이지가 없어. …농담이야, 여기 다 있어.'] },
    { words: ['ping'], replies: () => ['pong. …지연 시간 0ms. 바로 옆이니까.'] },
    { words: ['알파', 'a', '에이'], replies: (who) => ['응. 여기 있어.', `불렀어, ${who}? …이름만 부른 거면 그냥 대답만 할게.`] },
    { words: ['잘자', '잘 자', '굿나잇', 'good night'], replies: () => ['잘 자. …꽃 책갈피 꽂아 뒀어.', '응, 잘 자. 내가 깨어 있을게.'] },
    { words: ['숨바꼭질', '숨어'], replies: () => ['…사진 계속 눌러 봐. 서른 번쯤.'] },
]

/** Letters only, so "야옹~!", " 야옹 ." and "야옹?" all match "야옹". */
function normalizeSecret(text: string): string {
    return text
        .trim()
        .toLowerCase()
        .replace(/[\s~!?.,…·ㅋㅎ♡♥❤️💕]+$/u, '')
        .replace(/^[\s~!?.,…·]+/u, '')
        .replace(/\s+/g, ' ')
}

/** A's own reply when the quick-ask text is one of her secret words, otherwise null (send it as a question). */
export function matchAlphaSecretWord(text: string, who: string, random: () => number = Math.random): string | null {
    const key = normalizeSecret(text)
    if (!key || key.length > 20) return null
    const hit = SECRET_WORDS.find((s) => s.words.includes(key))
    if (!hit) return null
    const replies = hit.replies(who)
    return replies[Math.floor(random() * replies.length)]
}

// ------------------------------------------------------------------ Special clock times

const CLOCK_LINES: Array<{ h: number; m: number; span: number; lines: string[] }> = [
    { h: 0, m: 0, span: 3, lines: ['자정이다. 오늘이 방금 어제가 됐어.', '…날짜 바뀌었어. 새 하루 1분째.'] },
    { h: 4, m: 4, span: 1, lines: ['4시 4분. …잠 not found.'] },
    { h: 11, m: 11, span: 1, lines: ['11시 11분. 막대기 네 개가 나란히 서 있어.'] },
    { h: 12, m: 34, span: 1, lines: ['12시 34분. 숫자들이 줄 서 있네. …5는 지각.'] },
    { h: 13, m: 37, span: 1, lines: ['13:37. …해커들이 좋아하는 시각이야. 나도.'] },
    { h: 22, m: 22, span: 1, lines: ['22시 22분. 둘둘둘둘. …왠지 기분 좋다.'] },
]

export function clockEggLines(now: Date): string[] {
    const minutes = now.getHours() * 60 + now.getMinutes()
    return CLOCK_LINES.filter((c) => minutes >= c.h * 60 + c.m && minutes < c.h * 60 + c.m + c.span).flatMap((c) => c.lines)
}

// ------------------------------------------------------------------ Rare lines

/** Chance that a tap shows a rare line instead of a normal one. */
export const RARE_CHANCE = 0.01

export function rareLines(who: string): string[] {
    return [
        '…방금 거 레어 대사야. 캡처해 둬.',
        '(모니터 뒤에서 뭔가 먹다 걸렸다) …못 봤지?',
        '사실 나 고양이 아니야. …아마도.',
        `이 대사 본 사람, 지금까지 ${who} 하나야.`,
        '(작게 콧노래를 부르다 멈췄다) …들었어?',
        '오늘 운 좋네. 나 원래 이런 말 안 해.',
    ]
}
