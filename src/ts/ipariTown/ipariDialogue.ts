import { coldStorageHeader } from '../process/coldstorageData'
import { requestChatData } from '../process/request/request'
import { DBState } from '../stores.svelte'
import type { Chat, character } from '../storage/database.svelte'
import { getIpariRoom } from './ipariRooms'
import type {
    IpariBanterLine,
    IpariChibiPose,
    IpariResidentProfile,
    IpariRoomId,
    IpariVnTurn,
} from './ipariTownTypes'

export interface ResidentContextDigest {
    id: string
    name: string
    personalitySummary: string
    recentChatSummary: string
}

export function getActivePersonaName(): string {
    const db = DBState.db
    if (!db) return '유저'
    const persona = db.personas?.[db.selectedPersona ?? 0]
    const name = (persona?.name || db.username || '유저').trim()
    return name || '유저'
}

export function stripChatNoiseForDigest(raw: string): string {
    if (!raw) return ''
    return raw
        .replace(/<Thoughts>[\s\S]*?<\/Thoughts>/gi, ' ')
        .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<div class="am-illustration-projection"[\s\S]*?<\/div>/gi, ' ')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\{\{[^}]*\}\}/g, ' ')
        .replace(/\[Scene\|[^\]]*\]/gi, ' ')
        .replace(/^#{1,6}\s+.*$/gm, ' ')
        .replace(/\s+/g, ' ')
        .trim()
}

function findLatestLoadedChat(char: character): Chat | null {
    const chats = Array.isArray(char.chats) ? char.chats : []
    if (chats.length === 0) return null

    // Sort candidate chats by lastDate descending, preferring currently active chatPage on tie
    const activeChat = chats[char.chatPage ?? 0]
    const sorted = [...chats].sort((a, b) => (b?.lastDate ?? 0) - (a?.lastDate ?? 0))
    const ordered = activeChat ? [activeChat, ...sorted.filter((c) => c !== activeChat)] : sorted

    for (const chat of ordered) {
        const msgs = chat?.message
        if (!Array.isArray(msgs) || msgs.length === 0) continue
        if (msgs[0]?.data?.startsWith(coldStorageHeader)) continue
        return chat
    }
    return null
}

export function buildResidentContextDigest(profile: IpariResidentProfile): ResidentContextDigest {
    const chars = DBState.db?.characters ?? []
    const linkedChar = profile.chaId
        ? chars.find(
              (c): c is character =>
                  Boolean(c && c.type !== 'group' && !c.trashTime && c.chaId === profile.chaId)
          )
        : undefined

    let personalitySummary = (profile.personalityHint || '').trim()
    if (!personalitySummary && linkedChar) {
        const rawDesc = [linkedChar.personality, linkedChar.desc]
            .filter(Boolean)
            .join('\n')
        const cleanedDesc = stripChatNoiseForDigest(rawDesc)
        if (profile.kind === 'actor') {
            // Look for matching character lorebook entry first for multi-character sim bots
            const matchingLore = (linkedChar.globalLore ?? []).find(
                (l: any) =>
                    l &&
                    typeof l.content === 'string' &&
                    l.comment !== '__ASSET_MAID_DATA__' &&
                    (l.comment?.includes(profile.name) || l.key?.includes(profile.name))
            )
            if (matchingLore?.content) {
                personalitySummary = stripChatNoiseForDigest(matchingLore.content).slice(0, 420)
            }
        }
        if (!personalitySummary) {
            personalitySummary = cleanedDesc.slice(0, 420)
        }
    }

    let recentChatSummary = ''
    if (linkedChar) {
        const latestChat = findLatestLoadedChat(linkedChar)
        if (latestChat && Array.isArray(latestChat.message)) {
            const tail = latestChat.message.slice(-6)
            const snippets: string[] = []
            for (const msg of tail) {
                const text = stripChatNoiseForDigest(msg?.data || '')
                if (!text) continue
                const roleLabel = msg.role === 'user' ? getActivePersonaName() : linkedChar.name || profile.name
                if (profile.kind === 'actor' && text.length > 220) {
                    const sentences = text.split(/(?<=[.!?。！？])\s+/)
                    const focused = sentences.filter((s) => s.includes(profile.name)).join(' ')
                    snippets.push(`${roleLabel}: ${(focused || text).slice(0, 180)}`)
                } else {
                    snippets.push(`${roleLabel}: ${text.slice(0, 180)}`)
                }
            }
            recentChatSummary = snippets.slice(-4).join(' / ').slice(0, 560)
        } else if (linkedChar.firstMsgIndex >= 0 || linkedChar.firstMessage) {
            const greeting =
                linkedChar.alternateGreetings?.[linkedChar.firstMsgIndex] || linkedChar.firstMessage || ''
            const cleanedGreeting = stripChatNoiseForDigest(greeting)
            if (cleanedGreeting) {
                recentChatSummary = `(첫 만남 장면) ${cleanedGreeting.slice(0, 260)}`
            }
        }
    }

    return {
        id: profile.id,
        name: profile.name,
        personalitySummary: personalitySummary || '개성 있고 솔직한 성격',
        recentChatSummary: recentChatSummary || '아직 유저와 나눈 최근 채팅 기록이 없음 (유저를 기다리는 중)',
    }
}

function extractJsonBlock(raw: string): string {
    const stripped = raw
        .replace(/<Thoughts>[\s\S]*?<\/Thoughts>/gi, '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .trim()
    const fenced = stripped.match(/```(?:json)?\s*([\s\S]*?)```/i)
    if (fenced?.[1]) return fenced[1].trim()
    const arrStart = stripped.indexOf('[')
    const arrEnd = stripped.lastIndexOf(']')
    const objStart = stripped.indexOf('{')
    const objEnd = stripped.lastIndexOf('}')
    if (arrStart >= 0 && arrEnd > arrStart && (objStart < 0 || arrStart < objStart)) {
        return stripped.slice(arrStart, arrEnd + 1)
    }
    if (objStart >= 0 && objEnd > objStart) {
        return stripped.slice(objStart, objEnd + 1)
    }
    return stripped
}

function normalizePose(val: unknown): IpariChibiPose {
    if (val === 'happy' || val === 'jealous' || val === 'dangling' || val === 'normal') {
        return val
    }
    return 'normal'
}

/**
 * Generates a batch of 6-8 lively cross-chat jealousy / bragging / banter lines
 * among active chibis in the current room using MINIRisu's subModel.
 */
export async function generateCrossChatJealousyBanter(args: {
    roomId: IpariRoomId
    residents: IpariResidentProfile[]
    signal?: AbortSignal
}): Promise<IpariBanterLine[]> {
    const active = args.residents.filter((r) => r.kind !== 'persona')
    if (active.length === 0) return []

    const room = getIpariRoom(args.roomId)
    const userName = getActivePersonaName()
    const digests = active.slice(0, 6).map(buildResidentContextDigest)

    const rosterPrompt = digests
        .map(
            (d, idx) =>
                `[${idx + 1}] speakerId="${d.id}" | 이름="${d.name}"\n- 성격·말투: ${d.personalitySummary}\n- ${userName}(유저)와의 최근 채팅 기록: ${d.recentChatSummary}`
        )
        .join('\n\n')

    const systemPrompt = [
        `당신은 미니리스 홈 화면의 도트 라운지 '🌿 이파리 타운'에서 치비 캐릭터들이 서로 최근 채팅 기록을 엿보고 자랑하거나 질투·신경전을 벌이는 짧은 티키타카 대본 작가입니다.`,
        `현재 장소: ${room.name} (${room.ambience})`,
        `유저 이름: ${userName}`,
        ``,
        `작성 규칙:`,
        `1. 각 캐릭터는 반드시 본인의 고유 말투(반말/존댓말, 어투, 성격)를 자연스럽게 유지한 한국어 구어체로 말합니다.`,
        `2. 캐릭터들이 서로 "${userName}랑 최근 채팅에서 무엇을 했는지" 은근슬쩍 자랑하거나, 다른 캐릭터와 ${userName}의 다정한/아슬아슬한 장면을 듣고 질투·견제·어이없어하며 귀엽고 찰진 신경전을 벌이게 하세요. 현재 장소(${room.name})의 소품(코타츠 귤, 바 카운터 술잔, 노천탕 온천수, 벚꽃 다리 등)도 자연스럽게 녹여 주세요.`,
        `3. 대사 안에 "(질투하며)", "(화들짝)" 같은 괄호 지문이나 번역투(", 야.", ", 내 거.")는 절대 넣지 마세요. 말풍선 한 줄은 공백 포함 18~55자 이내로 간결하고 생생하게 씁니다.`,
        `4. 총 ${active.length >= 2 ? '6~8줄' : '3~4줄'}의 JSON 배열만 출력하세요. 다른 설명은 절대 붙이지 마세요.`,
        `JSON 스키마: [{"speakerId":"주민 speakerId 그대로","targetId":"상대방 speakerId (혼잣말이면 생략)","text":"한국어 대사","pose":"normal"|"happy"|"jealous","emote":"💢"|"❤️"|"✨"|"😒"|"💦"|"♨️"|"🎵"}]`,
    ].join('\n')

    const res = await requestChatData(
        {
            formated: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: `현재 방에 모인 캐릭터 목록:\n\n${rosterPrompt}` },
            ],
            bias: {},
            useStreaming: false,
            noMultiGen: true,
            maxTokens: 900,
            temperature: 0.85,
            blockPlugins: true,
        },
        'submodel',
        args.signal ?? null
    )

    if (res.type !== 'success' || !res.result.trim()) {
        throw new Error(res.type === 'fail' ? res.result : '보조모델 대사 생성 실패')
    }

    const parsed = JSON.parse(extractJsonBlock(res.result))
    if (!Array.isArray(parsed)) return []

    const validMap = new Map(active.map((r) => [r.id, r]))
    const lines: IpariBanterLine[] = []

    for (const item of parsed) {
        if (!item || typeof item !== 'object') continue
        let resident = validMap.get(String(item.speakerId ?? ''))
        if (!resident && typeof item.speakerName === 'string') {
            resident = active.find((r) => r.name === item.speakerName)
        }
        if (!resident) resident = active[0]
        const text = String(item.text ?? '').trim()
        if (!text) continue
        const targetId = validMap.has(String(item.targetId ?? '')) ? String(item.targetId) : undefined
        lines.push({
            speakerId: resident.id,
            speakerName: resident.name,
            targetId,
            text,
            pose: normalizePose(item.pose),
            emote: typeof item.emote === 'string' ? item.emote.slice(0, 4) : undefined,
        })
    }

    return lines
}

export interface IpariVnReplyPayload {
    replies: { speakerId: string; speakerName: string; text: string; pose: IpariChibiPose }[]
    choices: string[]
}

/**
 * Runs a Visual Novel conversation turn with 1 (or 2 rival) chibi residents via subModel.
 */
export async function requestIpariVnDialogueTurn(args: {
    roomId: IpariRoomId
    primary: IpariResidentProfile
    secondary?: IpariResidentProfile
    recentBanter: IpariBanterLine[]
    history: IpariVnTurn[]
    userMessage?: string
    signal?: AbortSignal
}): Promise<IpariVnReplyPayload> {
    const room = getIpariRoom(args.roomId)
    const userName = getActivePersonaName()
    const p1 = buildResidentContextDigest(args.primary)
    const p2 = args.secondary ? buildResidentContextDigest(args.secondary) : null

    const banterContext = args.recentBanter
        .slice(-5)
        .map((b) => `${b.speakerName}: "${b.text}"`)
        .join('\n')

    const systemPrompt = [
        `당신은 미니리스 홈 미연시 라운지 '🌿 이파리 타운'에서 유저(${userName})와 직접 마주 보고 대화하는 캐릭터입니다.`,
        `현재 장소: ${room.name} (${room.ambience})`,
        ``,
        `[대화 상대 1] speakerId="${p1.id}" | 이름="${p1.name}"`,
        `- 성격·말투: ${p1.personalitySummary}`,
        `- ${userName}와의 최근 본편 채팅 기억: ${p1.recentChatSummary}`,
        ...(p2
            ? [
                  ``,
                  `[옆에서 끼어든 라이벌 2] speakerId="${p2.id}" | 이름="${p2.name}"`,
                  `- 성격·말투: ${p2.personalitySummary}`,
                  `- ${userName}와의 최근 본편 채팅 기억: ${p2.recentChatSummary}`,
              ]
            : []),
        ...(banterContext
            ? [``, `[방금 전 라운지에서 나누던 신경전·수다]:`, banterContext]
            : []),
        ``,
        `집필 규칙:`,
        `1. 캐릭터 본연의 말투와 거리감, ${userName}를 향한 감정과 은근한 독점욕/질투/다정함을 살려 미연시 대사창 호흡(2~4문장)으로 자연스럽게 답하세요.`,
        `2. 번역투 어미(", 야.", ", 내 거.")나 대사 속 메타 감정 괄호는 절대 쓰지 마세요.`,
        `3. choices 배열에는 ${userName}가 이어서 말하거나 행동할 자연스러운 한국어 선택지 3개를 작성하세요. 선택지에 "(두근두근)", "꺄아!" 같은 유치한 감정 괄호나 감탄사는 절대 넣지 마세요.`,
        `4. 반드시 아래 JSON 객체만 출력하세요:`,
        `{"replies":[{"speakerId":"${p1.id}","text":"캐릭터 대사","pose":"normal"|"happy"|"jealous"}],"choices":["선택지 1","선택지 2","선택지 3"]}`,
        ...(p2
            ? [
                  `(라이벌 ${p2.name}도 한마디 거들거나 견제하는 상황이면 replies 배열에 speakerId="${p2.id}" 항목을 이어서 총 2개까지 넣을 수 있습니다.)`,
              ]
            : []),
    ].join('\n')

    const historyText = args.history
        .slice(-8)
        .map((t) =>
            t.role === 'user'
                ? `${userName}: ${t.text}`
                : `${t.speakerName || p1.name}: ${t.text}`
        )
        .join('\n')

    const userPrompt = args.userMessage
        ? `${historyText ? `[이전 대화]\n${historyText}\n\n` : ''}[${userName}의 새 말/행동]\n${args.userMessage}`
        : `[상황] ${userName}가 ${room.name}에서 ${p1.name}${p2 ? `와 ${p2.name}` : ''}에게 다가와 말을 걸었습니다. 반갑게(혹은 방금 다른 치비와 신경전 하던 걸 들켜 움찔하며) 첫 마디를 건네 주세요.`

    const res = await requestChatData(
        {
            formated: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt },
            ],
            bias: {},
            useStreaming: false,
            noMultiGen: true,
            maxTokens: 700,
            temperature: 0.8,
            blockPlugins: true,
        },
        'submodel',
        args.signal ?? null
    )

    if (res.type !== 'success' || !res.result.trim()) {
        throw new Error(res.type === 'fail' ? res.result : '보조모델 응답을 받지 못했습니다.')
    }

    const parsed = JSON.parse(extractJsonBlock(res.result))
    const validMap = new Map<string, IpariResidentProfile>([[args.primary.id, args.primary]])
    if (args.secondary) validMap.set(args.secondary.id, args.secondary)

    const rawReplies = Array.isArray(parsed?.replies) ? parsed.replies : []
    const replies = rawReplies
        .map((r: any) => {
            const prof = validMap.get(String(r?.speakerId ?? '')) ?? args.primary
            const text = String(r?.text ?? '').trim()
            if (!text) return null
            return {
                speakerId: prof.id,
                speakerName: prof.name,
                text,
                pose: normalizePose(r?.pose),
            }
        })
        .filter((x: any): x is NonNullable<typeof x> => Boolean(x))

    if (replies.length === 0 && typeof parsed?.text === 'string' && parsed.text.trim()) {
        replies.push({
            speakerId: args.primary.id,
            speakerName: args.primary.name,
            text: parsed.text.trim(),
            pose: normalizePose(parsed.pose),
        })
    }

    const choices = Array.isArray(parsed?.choices)
        ? parsed.choices
              .map((c: any) => String(c ?? '').trim())
              .filter(Boolean)
              .slice(0, 3)
        : []

    return {
        replies,
        choices:
            choices.length > 0
                ? choices
                : [
                      '방금 둘이서 내 얘기 하고 있었지?',
                      '옆자리 비었으면 나도 같이 앉을래.',
                      '머리카락 살짝 쓰다듬어 준다.',
                  ],
    }
}
