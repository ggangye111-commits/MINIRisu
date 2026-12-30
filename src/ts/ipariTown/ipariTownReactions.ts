import type {
    IpariAftermathMood,
    IpariChibiPose,
    IpariReactionKind,
    IpariResidentReactionSet,
    IpariRoomId,
} from './ipariTownTypes'

export interface IpariReactionMeta {
    emote: string
    labels: string[]
    badgeClass: string
    overlayAnimClass: string
    stageAnimClass: string
}

export const IPARI_REACTION_META: Record<Exclude<IpariReactionKind, 'none'>, IpariReactionMeta> = {
    shock: {
        emote: '❗',
        labels: ['헉!', '어?!', '잠깐!', '뭐야?!', '깜짝이야', '에?!'],
        badgeClass: 'bg-amber-400 text-[#181620] animate-bounce',
        overlayAnimClass: 'ipari-react-shock',
        stageAnimClass: 'ipari-stage-shock',
    },
    fume: {
        emote: '💢',
        labels: ['ㅂㄷㅂㄷ', '부글부글', '크르릉', '어이없어', '부들부들', '참을 인'],
        badgeClass: 'bg-rose-600/95 text-white animate-bounce',
        overlayAnimClass: 'ipari-react-fume',
        stageAnimClass: 'ipari-stage-fume',
    },
    blush: {
        emote: '💕',
        labels: ['움찔', '화끈', '두근…', '어, 어…', '말 돌리지 마'],
        badgeClass: 'bg-pink-500/85 text-white',
        overlayAnimClass: 'ipari-react-blush',
        stageAnimClass: 'ipari-stage-blush',
    },
    happy: {
        emote: '🌸',
        labels: ['방긋', '싱글벙글', '헤헤', '만족', '기분 좋아'],
        badgeClass: 'bg-emerald-500/85 text-white',
        overlayAnimClass: 'ipari-react-happy',
        stageAnimClass: 'ipari-stage-happy',
    },
    sweat: {
        emote: '💦',
        labels: ['식은땀', '머쓱', '진땀', '곤란하네', '아이고…'],
        badgeClass: 'bg-sky-700/90 text-sky-50 border border-sky-300/40',
        overlayAnimClass: 'ipari-react-sweat',
        stageAnimClass: '',
    },
    smug: {
        emote: '✨',
        labels: ['우쭐', '으쓱', '훗', '당연하지', '승리!'],
        badgeClass: 'bg-amber-300/90 text-[#1f1a10] border border-amber-100/70',
        overlayAnimClass: 'ipari-react-smug',
        stageAnimClass: 'ipari-stage-happy',
    },
    sulk: {
        emote: '🌧️',
        labels: ['시무룩', '삐짐', '흥', '축 처짐', '구석으로…'],
        badgeClass: 'bg-slate-600/90 text-slate-100 border border-slate-400/40',
        overlayAnimClass: 'ipari-react-sulk',
        stageAnimClass: 'ipari-stage-sulk',
    },
    sigh: {
        emote: '💨',
        labels: ['하아…', '체념', '못 말려', '절레절레', '또 저러네'],
        badgeClass: 'bg-zinc-700/90 text-zinc-100 border border-zinc-400/35',
        overlayAnimClass: 'ipari-react-sigh',
        stageAnimClass: '',
    },
    sparkle: {
        emote: '👀',
        labels: ['오호?', '번쩍!', '관심 집중', '궁금', '귀 쫑긋'],
        badgeClass: 'bg-yellow-300/90 text-[#1d190f] border border-yellow-100/70',
        overlayAnimClass: 'ipari-react-sparkle',
        stageAnimClass: 'ipari-stage-shock',
    },
    laugh: {
        emote: '🤣',
        labels: ['푸핫', '빵 터짐', '크크', '웃기네', '어이없어 웃김'],
        badgeClass: 'bg-teal-500/90 text-white',
        overlayAnimClass: 'ipari-react-laugh',
        stageAnimClass: 'ipari-stage-happy',
    },
    glare: {
        emote: '⚡',
        labels: ['찌릿', '싸늘', '경계', '눈빛 매서움', '말 조심'],
        badgeClass: 'bg-purple-800/95 text-purple-100 border border-purple-400/50',
        overlayAnimClass: 'ipari-react-glare',
        stageAnimClass: 'ipari-stage-fume',
    },
    dizzy: {
        emote: '💫',
        labels: ['어질어질', '??', '뇌 정지', '멍…', '그게 무슨'],
        badgeClass: 'bg-indigo-600/90 text-indigo-50 border border-indigo-300/45',
        overlayAnimClass: 'ipari-react-dizzy',
        stageAnimClass: 'ipari-stage-dizzy',
    },
}

export const ALL_REACTION_KINDS: Exclude<IpariReactionKind, 'none'>[] = Object.keys(
    IPARI_REACTION_META
) as Exclude<IpariReactionKind, 'none'>[]

export interface IpariAftermathMeta {
    emote: string
    pose: IpariChibiPose
    label: string
    speedMult: number
    idleAnimClass: string
}

export const IPARI_AFTERMATH_META: Record<
    Exclude<IpariAftermathMood, 'none'>,
    IpariAftermathMeta
> = {
    happy: {
        emote: '🌸🎵',
        pose: 'happy',
        label: '신남',
        speedMult: 1.15,
        idleAnimClass: 'animate-bounce',
    },
    grumpy: {
        emote: '💢🌀',
        pose: 'jealous',
        label: '투덜',
        speedMult: 1.28,
        idleAnimClass: 'animate-pulse',
    },
    blush: {
        emote: '💕✨',
        pose: 'normal',
        label: '설렘',
        speedMult: 0.85,
        idleAnimClass: 'animate-pulse',
    },
    smug: {
        emote: '😏✨',
        pose: 'happy',
        label: '우쭐',
        speedMult: 1.0,
        idleAnimClass: 'animate-bounce',
    },
    sulk: {
        emote: '🌧️',
        pose: 'jealous',
        label: '시무룩',
        speedMult: 0.65,
        idleAnimClass: 'opacity-90',
    },
    determined: {
        emote: '🔥',
        pose: 'normal',
        label: '의욕·경쟁심',
        speedMult: 1.25,
        idleAnimClass: 'animate-bounce',
    },
    sleepy: {
        emote: '💤',
        pose: 'normal',
        label: '녹초',
        speedMult: 0.55,
        idleAnimClass: 'animate-pulse',
    },
    curious: {
        emote: '👀',
        pose: 'normal',
        label: '궁금',
        speedMult: 1.08,
        idleAnimClass: 'animate-pulse',
    },
}

export const ALL_AFTERMATH_MOODS: Exclude<IpariAftermathMood, 'none'>[] = Object.keys(
    IPARI_AFTERMATH_META
) as Exclude<IpariAftermathMood, 'none'>[]

function stableHash(seed: string): number {
    let h = 2166136261
    for (let i = 0; i < seed.length; i++) {
        h ^= seed.charCodeAt(i)
        h = Math.imul(h, 16777619)
    }
    return Math.abs(h)
}

export function pickReactionDisplay(
    kind: IpariReactionKind,
    customText?: string,
    seed = ''
): { emote: string; label: string; badgeClass: string; overlayAnimClass: string } {
    if (kind === 'none') {
        return { emote: '', label: '', badgeClass: '', overlayAnimClass: '' }
    }
    const meta = IPARI_REACTION_META[kind]
    const trimmed = typeof customText === 'string' ? customText.trim() : ''
    const label = trimmed
        ? trimmed.slice(0, 10)
        : meta.labels[stableHash(seed || kind) % meta.labels.length]
    return {
        emote: meta.emote,
        label,
        badgeClass: meta.badgeClass,
        overlayAnimClass: meta.overlayAnimClass,
    }
}

export type IpariBasicLineSituation =
    | 'grab'
    | 'pat'
    | 'dizzy'
    | 'drop'
    | 'onsenSplash'
    | 'onsenExit'
    | 'wake'
    | 'comfort'
    | 'caught'

const BASE_REACTIONS: Record<IpariBasicLineSituation, string[]> = {
    grab: [
        '으앗, 갑자기 어디로 데려가는 거야?!',
        '잠깐, 목덜미 잡지 마…!',
        '대롱대롱 매달리는 거 은근 어지럽다고.',
        '내려놔…! 아니, 조금만 더 들고 있어도 되고.',
        '헛, 발이 땅에서 떨어졌잖아!',
        '뭐야, 나 택배 아니야!',
        '에, 예고 좀 하고 들어 올리라고.',
        '시야가 갑자기 높아졌어… 조금 무섭네.',
        '어디 좋은 자리라도 찾은 거야?',
        '이, 이러면 발 동동 구르게 되잖아.',
        '옷 구겨지니까 살살 좀 들어 줘.',
        '자꾸 집어 들면 버릇된다니까.',
        '잠깐만, 나 방금 좋은 생각하고 있었는데.',
        '어허, 이쪽도 사정이라는 게 있거든.',
        '이렇게 매달린 꼴은 남들한테 보이지 마…',
        '후욱— 갑자기 하늘을 날고 있네.',
        '원하는 자리 있어? 걸어갈 수도 있었는데.',
        '흠… 생각보다 시점이 신선하긴 하네.',
        '아, 발끝이 간지러워.',
        '또 시작이네… 그래서 어디로 가려고?',
    ],
    pat: [
        '으응? 머리 쓰다듬은 거야?',
        '…조금 더 해 줘도 되는데.',
        '갑자기 톡톡 건드리지 마.',
        '기분 좋아지네, 이상하게.',
        '음? 부른 거야, 아니면 그냥 장난친 거야?',
        '손길 꽤 따뜻하네.',
        '머리 눌려… 그래도 뭐, 봐줄게.',
        '왜 그래, 할 말 있어?',
        '톡 건드리고 모른 척하기 없기야.',
        '딱 한 번만 더… 아니, 별말 안 했어.',
        '여기 조용해서 좋네. 옆에 앉을래?',
        '눈 마주쳤다. 도망가지 마.',
        '지금 나 놀리는 거 아니지?',
        '간지럽잖아… 조금만 살살.',
        '방금 좀 귀여웠다고 생각한 거 아냐?',
        '할 일 없으면 나랑 조금만 더 있어 줘.',
        '손가락 되게 부지런하네.',
        '잠깐 숨 돌리는 중이야. 너도 쉴래?',
    ],
    dizzy: [
        '으으… 너무 흔들어서 어지러워…',
        '그, 그만… 방이 빙글빙글 돌아…',
        '멀미 나… 내려놓으면 가만 안 둬…',
        '세상이 두 개로 보이는데…?',
        '잠깐, 흔드는 거 반칙이야…',
        '나 지금 쉐이크 된 기분이야…',
        '어지럽다고… 눈이 핑핑 도네.',
        '정지! 정지 버튼 어디 있어!',
        '방금 바닥이 천장으로 갔던 것 같은데…',
        '으아… 속 울렁거려…',
        '이 정도면 놀이기구 타는 수준인데…',
        '제발… 한 번만 멈춰 줘…',
    ],
    drop: [
        '휴, 살았다…',
        '착지 성공! …은 무슨, 다리 풀렸네.',
        '아, 여기 꽤 괜찮은 자리네.',
        '쿵— 좀 부드럽게 내려놔 줘.',
        '드디어 발이 땅에 닿았어.',
        '여기 데려다 놓고 어디 가는 건 아니지?',
        '오, 나름 명당인데.',
        '옷 매무새 좀 고치고… 흠.',
        '다음엔 예고 좀 하고 내려놓기야.',
        '뭐야, 놓아주니까 괜히 아쉽네.',
    ],
    onsenSplash: [
        '첨벙! 아, 따뜻해…',
        '어푸, 예고 없이 퐁당 빠뜨리지 마!',
        '오… 여기 물 온도 딱 좋다.',
        '물 튀었잖아! …그래도 기분은 좋네.',
        '스르르 녹는 기분이야…',
    ],
    onsenExit: [
        '어질어질… 물에 너무 오래 있었나 봐.',
        '볼이 뜨끈뜨끈해… 잠깐 바람 좀 쐴게.',
        '이러다 푹 익겠어. 마루에 좀 앉아 있어야지.',
        '으으, 현기증 온다… 시원한 거 마시고 싶네.',
        '온천이 좋긴 한데 너무 욕심냈나…',
        '수건 챙기고… 잠깐만 식히고 올게.',
    ],
    wake: [
        '으앗, 깜빡 졸았네…!',
        '응… 5분만… 아니, 깼어!',
        '나 안 잤어. 그냥 눈 감고 생각한 거야.',
        '어… 여기 어디지? 아, 다행이다.',
        '깜짝이야… 좋은 꿈 꾸고 있었는데.',
        '흐암… 네가 깨워 줬어?',
        '침 안 흘렸지? 괜찮지?',
        '졸다 깨니까 시간이 훅 갔네…',
    ],
    comfort: [
        '…뭐야, 눈치채고 말 걸어 준 거야?',
        '아, 아니… 딱히 삐진 건 아닌데…',
        '그렇게 다정하게 굴면 더 이상 토라지기 힘들잖아.',
        '흥… 조금은 풀렸으니까 너무 신경 쓰지 마.',
        '…옆에 있어 주면 금방 괜찮아질 것 같아.',
        '알았어, 알았어. 이제 툴툴 안 거릴게.',
        '바보… 진작 그렇게 말해 주지.',
        '후우… 네 목소리 들으니까 좀 나아지네.',
    ],
    caught: [
        '헉, 언제부터 거기 있었어?!',
        '방금 거 못 들은 거지? 그렇지?',
        '아, 아니야! 그냥 날씨 얘기하고 있었어!',
        '어, 어서 와… 우린 아무 말도 안 했어.',
        '깜짝이야! 인기척 좀 내고 와!',
        '크흠… 마침 좋은 타이밍이네.',
    ],
}

const ROOM_GRAB_EXTRAS: Record<IpariRoomId, string[]> = {
    kotatsu_lounge: [
        '아, 코타츠 안에서 막 따뜻해졌는데!',
        '귤 하나만 챙기게 해 줘!',
        '발 시렵다고… 금방 다시 넣어 줘.',
    ],
    midnight_cafe: [
        '어어, 잔 쏟아지겠어!',
        '바 안쪽에서 쫓겨나는 기분인데…',
        '커피 식으면 네가 다시 타 줘야 돼.',
    ],
    starry_onsen: [
        '으앗, 젖은 채로 들면 추워!',
        '머리 수건 떨어지겠어, 잠깐!',
        '물방울 뚝뚝 떨어지는데 괜찮아?',
    ],
    sakura_garden: [
        '꽃잎 잡으려고 했는데 놓쳤잖아!',
        '바람 부니까 꽤 시원하네.',
        '다리에 벚꽃잎 붙어 버렸어.',
    ],
}

const MOOD_PAT_EXTRAS: Partial<Record<Exclude<IpariAftermathMood, 'none'>, string[]>> = {
    happy: [
        '방금 기분 최고였는데, 너 보니까 더 좋다.',
        '흥얼흥얼~ 좋은 일 생길 것 같아.',
    ],
    blush: [
        '아, 아직 얼굴 열 안 식었는데 가까이 오지 마…',
        '…그렇게 쳐다보면 말 막히잖아.',
    ],
    smug: [
        '봤지? 역시 내가 한 수 위였지?',
        '칭찬해 줄 거면 지금 해 줘도 돼.',
    ],
    determined: [
        '아까 건 절대 안 져. 너도 내 편 맞지?',
        '다음엔 내가 먼저 네 옆자리 차지할 거야.',
    ],
    sleepy: [
        '하암… 기운 다 빠졌어. 어깨 좀 빌려줄래?',
        '아까 너무 시끄러웠나 봐… 눈꺼풀이 무거워.',
    ],
    curious: [
        '마침 물어보고 싶은 게 있었는데!',
        '너도 아까 그 얘기 알고 있었어?',
    ],
}

const MOOD_GRAB_EXTRAS: Partial<Record<Exclude<IpariAftermathMood, 'none'>, string[]>> = {
    grumpy: [
        '아직 기분 안 풀렸으니까 살살 다뤄!',
        '지금 건드리면 좀 까칠하게 나갈 수도 있어.',
    ],
    sulk: [
        '…흥, 구석에 조용히 있고 싶었는데.',
        '들면 풀릴 줄 알았어? …조금만 더 버텨 볼래.',
    ],
    sleepy: [
        '으응… 자고 있는데 누가 옮기는 거야…',
        '아무 데나 따뜻한 곳으로 놓아 줘…',
    ],
    determined: [
        '오, 나부터 집어 든 거야? 좋아!',
        '어디든 좋아. 제일 잘 보이는 자리로 데려가.',
    ],
}

const recentPickedByActor = new Map<string, string[]>()

function rememberPicked(actorId: string, text: string): void {
    const prev = recentPickedByActor.get(actorId) ?? []
    const next = [text, ...prev.filter((t) => t !== text)].slice(0, 6)
    recentPickedByActor.set(actorId, next)
}

export function pickBasicReactionLine(opts: {
    actorId: string
    situation: IpariBasicLineSituation
    roomId: IpariRoomId
    mood?: IpariAftermathMood
    customSet?: IpariResidentReactionSet
}): string {
    const customList =
        opts.situation === 'grab'
            ? opts.customSet?.grab
            : opts.situation === 'pat'
              ? opts.customSet?.pat
              : opts.situation === 'drop'
                ? opts.customSet?.drop
                : opts.situation === 'dizzy'
                  ? opts.customSet?.dizzy
                  : undefined

    const baseCandidates: string[] = [...BASE_REACTIONS[opts.situation]]
    if (opts.situation === 'grab') {
        baseCandidates.push(...(ROOM_GRAB_EXTRAS[opts.roomId] ?? []))
        if (opts.mood && opts.mood !== 'none') {
            baseCandidates.push(...(MOOD_GRAB_EXTRAS[opts.mood] ?? []))
        }
    } else if (opts.situation === 'pat' && opts.mood && opts.mood !== 'none') {
        baseCandidates.push(...(MOOD_PAT_EXTRAS[opts.mood] ?? []))
    }

    const recent = new Set(recentPickedByActor.get(opts.actorId) ?? [])

    // Strongly favor character-voiced cached lines from subModel (no extra API call!)
    if (customList && customList.length > 0) {
        const freshCustom = customList.filter((t) => t && !recent.has(t))
        if (freshCustom.length > 0 && (Math.random() < 0.72 || baseCandidates.length === 0)) {
            const picked = freshCustom[Math.floor(Math.random() * freshCustom.length)]
            rememberPicked(opts.actorId, picked)
            return picked
        }
    }

    const freshBase = baseCandidates.filter((t) => t && !recent.has(t))
    const pool = freshBase.length > 0 ? freshBase : baseCandidates
    const picked = pool[Math.floor(Math.random() * pool.length)] ?? ''
    if (picked) rememberPicked(opts.actorId, picked)
    return picked
}

export function resetRecentReactionHistoryForTest(): void {
    recentPickedByActor.clear()
}
