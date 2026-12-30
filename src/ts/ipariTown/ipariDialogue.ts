import { coldStorageHeader } from '../process/coldstorageData'
import { requestChatData } from '../process/request/request'
import { DBState } from '../stores.svelte'
import type { Chat, character } from '../storage/database.svelte'
import { getIpariRoom } from './ipariRooms'
import {
    ALL_AFTERMATH_MOODS,
    ALL_REACTION_KINDS,
} from './ipariTownReactions'
import type {
    IpariAftermathMood,
    IpariBanterLine,
    IpariChibiPose,
    IpariHuddleLine,
    IpariMumbleItem,
    IpariPairMemory,
    IpariReactionKind,
    IpariResidentProfile,
    IpariResidentReactionSet,
    IpariRoomHuddle,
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

export function getActivePersonaSummary(): string {
    const db = DBState.db
    if (!db) return ''
    const persona = db.personas?.[db.selectedPersona ?? 0]
    const raw = (persona?.personaPrompt || db.personaPrompt || '').trim()
    if (!raw) return ''
    const userName = getActivePersonaName()
    return stripChatNoiseForDigest(raw, { userName, keepHeaders: true }).slice(0, 420)
}

export function stripChatNoiseForDigest(
    raw: string,
    opts?: { userName?: string; charName?: string; keepHeaders?: boolean }
): string {
    if (!raw) return ''
    const userName = opts?.userName || getActivePersonaName()
    const charName = opts?.charName || ''
    let text = raw
        .replace(/<Thoughts>[\s\S]*?<\/Thoughts>/gi, ' ')
        .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<div class="am-illustration-projection"[\s\S]*?<\/div>/gi, ' ')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/\{\{\s*user\s*\}\}/gi, userName)
    if (charName) {
        text = text.replace(/\{\{\s*char\s*\}\}/gi, charName)
    }
    text = text
        .replace(/<[^>]+>/g, ' ')
        .replace(/\{\{[^}]*\}\}/g, ' ')
        .replace(/\[Scene\|[^\]]*\]/gi, ' ')
    if (!opts?.keepHeaders) {
        text = text.replace(/^#{1,6}\s+.*$/gm, ' ')
    } else {
        text = text.replace(/^#{1,6}\s+/gm, '[')
    }
    return text.replace(/\s+/g, ' ').trim()
}

function findLatestLoadedChat(char: character): Chat | null {
    const chats = Array.isArray(char.chats) ? char.chats : []
    if (chats.length === 0) return null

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

const LORE_META_EXCLUDE_RE =
    /(?:^__ASSET_MAID|^(?:lb-xnai|asset-maid)|tagging\s*guide|for\s*\{\{\s*user\s*\}\}|\btr\.rule|image\s*tag|상태창|지침|규칙|memory\s*note|기억\s*노트)/iu

export function getLoreEntryRefId(lore: any, idx: number): string {
    if (lore?.id && typeof lore.id === 'string' && lore.id.trim()) {
        return lore.id.trim()
    }
    const label = String(lore?.comment || lore?.key || '').trim().slice(0, 60)
    return `idx:${idx}:${label}`
}

export interface SelectableLoreEntry {
    refId: string
    label: string
    keyHint: string
    charLength: number
    alwaysActive: boolean
}

export function listSelectableLoreEntriesForChar(char: character | undefined): SelectableLoreEntry[] {
    if (!char || !Array.isArray(char.globalLore)) return []
    const out: SelectableLoreEntry[] = []
    char.globalLore.forEach((l: any, idx: number) => {
        if (!l || l.mode === 'folder') return
        if (typeof l.content !== 'string' || !l.content.trim()) return
        const title = `${l.comment || ''} ${l.key || ''} ${l.secondkey || ''}`.trim()
        if (LORE_META_EXCLUDE_RE.test(title)) return
        const label = String(l.comment || l.key || `로어북 #${idx + 1}`).trim()
        out.push({
            refId: getLoreEntryRefId(l, idx),
            label,
            keyHint: String(l.key || '').trim(),
            charLength: l.content.trim().length,
            alwaysActive: l.alwaysActive === true,
        })
    })
    return out
}

export function buildResidentContextDigest(profile: IpariResidentProfile): ResidentContextDigest {
    const chars = DBState.db?.characters ?? []
    const linkedChar = profile.chaId
        ? chars.find(
              (c): c is character =>
                  Boolean(c && c.type !== 'group' && !c.trashTime && c.chaId === profile.chaId)
          )
        : undefined

    const customHint = (profile.personalityHint || '').trim()
    const userName = getActivePersonaName()
    let sheetSummary = ''
    if (linkedChar) {
        const charName = profile.name || linkedChar.name || ''
        const shouldReadDesc = profile.readDescription !== false
        const cleanedDesc = shouldReadDesc
            ? stripChatNoiseForDigest(
                  [linkedChar.personality, linkedChar.desc, linkedChar.scenario]
                      .filter(Boolean)
                      .join('\n'),
                  {
                      userName,
                      charName,
                      keepHeaders: true,
                  }
              ).slice(0, 3200)
            : ''
        const cleanedSpeech =
            shouldReadDesc && linkedChar.exampleMessage
                ? stripChatNoiseForDigest(linkedChar.exampleMessage, {
                      userName,
                      charName,
                      keepHeaders: false,
                  }).slice(0, 500)
                : ''

        const manualLoreIds = Array.isArray(profile.selectedLoreIds)
            ? new Set(profile.selectedLoreIds.filter(Boolean))
            : null
        const hasManualLoreSelection = Boolean(manualLoreIds && manualLoreIds.size > 0)

        const allLores = Array.isArray(linkedChar.globalLore) ? linkedChar.globalLore : []
        const nameLower = profile.name.toLowerCase()
        const pickedLoreTexts: string[] = []

        allLores.forEach((l: any, idx: number) => {
            if (!l || l.mode === 'folder') return
            if (typeof l.content !== 'string' || !l.content.trim()) return
            const refId = getLoreEntryRefId(l, idx)

            if (hasManualLoreSelection) {
                if (!manualLoreIds!.has(refId)) return
                const entryLabel = String(l.comment || l.key || '').trim()
                const body = stripChatNoiseForDigest(l.content, {
                    userName,
                    charName,
                    keepHeaders: true,
                }).slice(0, 2500)
                if (body) {
                    pickedLoreTexts.push(entryLabel ? `[${entryLabel}] ${body}` : body)
                }
                return
            }

            // Auto-match when user hasn't explicitly picked specific lore entries
            if (pickedLoreTexts.length >= 6) return
            const title = `${l.comment || ''} ${l.key || ''} ${l.secondkey || ''}`.trim()
            if (LORE_META_EXCLUDE_RE.test(title)) return
            const titleLower = title.toLowerCase()
            const matched =
                profile.kind === 'actor'
                    ? Boolean(nameLower && titleLower.includes(nameLower))
                    : l.alwaysActive === true || Boolean(nameLower && titleLower.includes(nameLower))
            if (!matched) return
            const entryLabel = String(l.comment || l.key || '').trim()
            const body = stripChatNoiseForDigest(l.content, {
                userName,
                charName,
                keepHeaders: true,
            }).slice(0, 1200)
            if (body) {
                pickedLoreTexts.push(entryLabel ? `[${entryLabel}] ${body}` : body)
            }
        })

        const loreJoined = pickedLoreTexts.join('\n').slice(0, hasManualLoreSelection ? 6000 : 3000)

        if (profile.kind === 'actor') {
            sheetSummary = [
                loreJoined,
                cleanedDesc,
                cleanedSpeech ? `[말투 예시] ${cleanedSpeech}` : '',
            ]
                .filter(Boolean)
                .join('\n')
                .slice(0, 6500)
        } else {
            sheetSummary = [
                cleanedDesc,
                cleanedSpeech ? `[말투 예시] ${cleanedSpeech}` : '',
                loreJoined,
            ]
                .filter(Boolean)
                .join('\n')
                .slice(0, 6500)
        }
    }

    const personalitySummary = [
        customHint ? `(강조 말투·성격) ${customHint}` : '',
        sheetSummary,
    ]
        .filter(Boolean)
        .join(' / ')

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
                    snippets.push(`${roleLabel}: ${(focused || text).slice(0, 170)}`)
                } else {
                    snippets.push(`${roleLabel}: ${text.slice(0, 170)}`)
                }
            }
            recentChatSummary = snippets.slice(-4).join(' / ').slice(0, 500)
        } else if (linkedChar.firstMsgIndex >= 0 || linkedChar.firstMessage) {
            const greeting =
                linkedChar.alternateGreetings?.[linkedChar.firstMsgIndex] || linkedChar.firstMessage || ''
            const cleanedGreeting = stripChatNoiseForDigest(greeting)
            if (cleanedGreeting) {
                recentChatSummary = `(첫 만남) ${cleanedGreeting.slice(0, 220)}`
            }
        }
    }

    return {
        id: profile.id,
        name: profile.name,
        personalitySummary: personalitySummary || '개성 있고 솔직한 성격',
        recentChatSummary: recentChatSummary || '아직 유저와 나눈 최근 채팅 기록이 없음',
    }
}

function extractJsonBlock(raw: string): string {
    const stripped = raw
        .replace(/<Thoughts>[\s\S]*?<\/Thoughts>/gi, '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .trim()
    const fenced = stripped.match(/```(?:json)?\s*([\s\S]*?)```/i)
    if (fenced?.[1]) return fenced[1].trim()
    // Handle truncated fenced block (opening ```json without closing ```)
    const openFence = stripped.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim()
    const objStart = openFence.indexOf('{')
    const arrStart = openFence.indexOf('[')
    if (arrStart >= 0 && (objStart < 0 || arrStart < objStart)) {
        return openFence.slice(arrStart)
    }
    if (objStart >= 0) {
        return openFence.slice(objStart)
    }
    return openFence
}

function sanitizeJsonText(src: string): string {
    // Escape raw newlines/tabs inside JSON string literals & strip trailing commas
    let out = ''
    let inStr = false
    let escaped = false
    for (let i = 0; i < src.length; i++) {
        const ch = src[i]
        if (inStr) {
            if (escaped) {
                out += ch
                escaped = false
            } else if (ch === '\\') {
                out += ch
                escaped = true
            } else if (ch === '"') {
                out += ch
                inStr = false
            } else if (ch === '\n') {
                out += '\\n'
            } else if (ch === '\r') {
                out += '\\r'
            } else if (ch === '\t') {
                out += '\\t'
            } else {
                out += ch
            }
        } else {
            if (ch === '"') inStr = true
            out += ch
        }
    }
    return out.replace(/,\s*([}\]])/g, '$1')
}

function closeTruncatedJson(src: string): string {
    const stack: string[] = []
    let inStr = false
    let escaped = false
    for (let i = 0; i < src.length; i++) {
        const ch = src[i]
        if (inStr) {
            if (escaped) {
                escaped = false
            } else if (ch === '\\') {
                escaped = true
            } else if (ch === '"') {
                inStr = false
            }
        } else {
            if (ch === '"') {
                inStr = true
            } else if (ch === '{') {
                stack.push('}')
            } else if (ch === '[') {
                stack.push(']')
            } else if ((ch === '}' || ch === ']') && stack.length > 0 && stack[stack.length - 1] === ch) {
                stack.pop()
            }
        }
    }
    let repaired = src.trimEnd()
    if (inStr) {
        if (escaped) repaired = repaired.slice(0, -1)
        repaired += '"'
    }
    // Remove dangling comma, colon, or unfinished key before closing brackets
    repaired = repaired
        .replace(/,\s*$/, '')
        .replace(/,\s*"[^"]*"\s*:\s*$/, '')
        .replace(/,\s*"[^"]*"\s*$/, '')
        .replace(/:\s*$/, ': null')
    while (stack.length > 0) {
        repaired += stack.pop()
    }
    return repaired.replace(/,\s*([}\]])/g, '$1')
}

export function safeParseLlmJson(raw: string): any {
    const extracted = extractJsonBlock(raw)
    try {
        return JSON.parse(extracted)
    } catch {
        // Retry after sanitizing control chars & trailing commas
    }

    const sanitized = sanitizeJsonText(extracted)
    try {
        return JSON.parse(sanitized)
    } catch {
        // Retry closing truncated JSON (e.g. if subModel hit maxTokens mid-output)
    }

    try {
        return JSON.parse(closeTruncatedJson(sanitized))
    } catch {
        // Last resort: rewind to the last complete '}' or ']' before truncation
    }

    for (let cut = sanitized.length - 1; cut > 2; cut--) {
        const ch = sanitized[cut]
        if (ch !== '}' && ch !== ']') continue
        const prefix = sanitized.slice(0, cut + 1)
        try {
            return JSON.parse(closeTruncatedJson(prefix))
        } catch {
            // Keep rewinding
        }
    }

    return JSON.parse(sanitized)
}

function normalizePose(val: unknown): IpariChibiPose {
    if (val === 'happy' || val === 'jealous' || val === 'dangling' || val === 'normal') {
        return val
    }
    return 'normal'
}

const VALID_REACTIONS = new Set<string>(ALL_REACTION_KINDS)
const VALID_AFTERMATHS = new Set<string>(ALL_AFTERMATH_MOODS)

function normalizeReaction(val: unknown): IpariReactionKind {
    const key = typeof val === 'string' ? val.trim() : ''
    if (VALID_REACTIONS.has(key)) {
        return key as IpariReactionKind
    }
    return 'none'
}

function normalizeAftermathMood(val: unknown): IpariAftermathMood {
    const key = typeof val === 'string' ? val.trim() : ''
    if (VALID_AFTERMATHS.has(key)) {
        return key as IpariAftermathMood
    }
    return 'none'
}

function cleanStringList(val: unknown, maxLen: number, maxItems: number): string[] {
    if (!Array.isArray(val)) return []
    const out: string[] = []
    for (const item of val) {
        const s = typeof item === 'string' ? item.trim() : ''
        if (!s || out.includes(s)) continue
        out.push(s.slice(0, maxLen))
        if (out.length >= maxItems) break
    }
    return out
}

function resolveResidentFromList(
    list: IpariResidentProfile[],
    idVal: unknown,
    nameVal?: unknown
): IpariResidentProfile {
    const byId = list.find((r) => r.id === String(idVal ?? ''))
    if (byId) return byId
    if (typeof nameVal === 'string' && nameVal.trim()) {
        const byName = list.find((r) => r.name === nameVal.trim())
        if (byName) return byName
    }
    return list[0]
}

export interface IpariRoomAmbienceBundle {
    mumbles: IpariMumbleItem[]
    huddle: IpariRoomHuddle | null
    reactionsByResident: Record<string, IpariResidentReactionSet>
}

/**
 * Single cost-safe subModel call per room visit:
 * 1) Short ambient mumbles ("혼잣말 쫑알쫑알") for each resident in the room
 * 2) Character-voiced grab / pat / drop / dizzy basic interaction lines (cached per resident!)
 * 3) When 2+ residents are present, an Animal-Crossing style eavesdrop huddle (2-3 participants)
 *    with 12 varied listener reactions (+ custom short badge text!) and 8 aftermath moods + mutter!
 */
export async function generateRoomAmbienceBundle(args: {
    roomId: IpariRoomId
    residents: IpariResidentProfile[]
    forcedHuddleParticipants?: IpariResidentProfile[]
    forcedTopic?: string
    includeHuddle?: boolean
    pairMemories?: IpariPairMemory[]
    signal?: AbortSignal
}): Promise<IpariRoomAmbienceBundle> {
    const active = args.residents.filter((r) => r.kind !== 'persona')
    if (active.length === 0) return { mumbles: [], huddle: null, reactionsByResident: {} }

    const room = getIpariRoom(args.roomId)
    const userName = getActivePersonaName()
    const userPersonaSummary = getActivePersonaSummary()
    const digests = active.slice(0, 5).map(buildResidentContextDigest)

    const wantsHuddle = args.includeHuddle !== false
    const huddleCast = !wantsHuddle
        ? []
        : args.forcedHuddleParticipants && args.forcedHuddleParticipants.length >= 2
          ? args.forcedHuddleParticipants.slice(0, 3)
          : active.length >= 2
            ? active.slice(0, Math.min(3, active.length))
            : []

    const rosterPrompt = digests
        .map(
            (d, idx) =>
                `[${idx + 1}] speakerId="${d.id}" | 이름="${d.name}"\n- 성격·말투: ${d.personalitySummary}\n- ${userName}(유저)와의 최근 채팅 기록: ${d.recentChatSummary}`
        )
        .join('\n\n')

    const huddleCastDesc = huddleCast.map((r) => `${r.name}(${r.id})`).join(', ')
    const relevantMemories = (args.pairMemories ?? []).filter((m) =>
        huddleCast.length >= 2 &&
        m.participantIds.every((id) => huddleCast.some((r) => r.id === id))
    )
    const forcedTopic = args.forcedTopic?.trim() || ''

    const systemPrompt = [
        `당신은 도트 라운지 '🌿 이파리 타운'의 연출 작가입니다. 동물의 숲 주민들처럼 살아 숨 쉬는 짧은 혼잣말과, 유저가 몰래 엿보는 2~3인 수다·신경전 대본을 작성합니다.`,
        `현재 장소: ${room.name} (${room.ambience})`,
        `유저 이름: ${userName}`,
        ...(userPersonaSummary
            ? [`유저 프로필 (성별·호칭·특징 엄수): ${userPersonaSummary}`]
            : []),
        ...(relevantMemories.length > 0
            ? [
                  `이전에 이 주민들이 나눴던 기억(자연스럽게 이어서 들먹여 주세요!):`,
                  ...relevantMemories.slice(0, 3).map((m) => `- ${m.participantNames.join('·')}: ${m.summary}`),
              ]
            : []),
        ...(forcedTopic
            ? [`[필수 지정 주제] 유저가 방에 던진 주제: "${forcedTopic}" — 이번 수다는 반드시 이 주제를 중심으로 티격태격·토론·자랑하세요!`]
            : []),
        ``,
        `규칙:`,
        `1. 각 캐릭터의 설정·성격·말투(반말/존댓말, 말버릇, 원작·시트 캐해)를 철저히 지킨 한국어 구어체만 쓰세요. 임의로 성격을 순화하거나 딴사람처럼 말하지 마세요.`,
        `2. 유저(${userName})의 성별과 호칭은 반드시 위 '유저 프로필'을 정확히 따르세요. 성별을 멋대로 추측하거나 바꿔 부르지 마세요.`,
        `3. "(질투하며)", "(화들짝)" 같은 괄호 지문이나 ", 야.", ", 내 거." 같은 어색한 번역투는 절대 쓰지 마세요.`,
        `3. mumbles 배열: 방에 있는 캐릭터별로 아주 짧은 혼잣말 1~2개씩(10~26자, 예: 귤 까먹기, 온천 물 온도, ${userName} 생각 등).`,
        `4. reactions 객체: 방에 있는 캐릭터 ID를 키로 하여, 그 캐릭터 말투 그대로의 기본 상호작용 대사를 적으세요.`,
        `   - grab: 유저가 공중으로 휙 들어 올렸을 때(2개, 12~30자)`,
        `   - pat: 유저가 톡톡 쓰다듬거나 눌렀을 때(2개, 10~28자)`,
        `   - drop: 바닥에 내려놨을 때(1개, 8~24자)`,
        `   - dizzy: 너무 흔들어서 어지러울 때(1개, 10~26자)`,
        ...(huddleCast.length >= 2
            ? [
                  `5. huddle 객체: [${huddleCastDesc}] ${huddleCast.length}명이 유저 몰래 나누는 5~7줄 수다·질투·자랑·티격태격·장난 대본!`,
                  `   - 서로 최근 채팅에서 ${userName}랑 있었던 일을 은근슬쩍 자랑하거나, 어이없어하거나 질투·경계·폭소·체념하며 티키타카합니다.`,
                  `   - 매 대사마다 듣는 상대(listenerId)의 리액션 listenerReaction을 다음 12종 중 다채롭게 섞어 고르세요(shock/fume만 반복 금지!):`,
                  `     "shock"(헉/놀람), "fume"(발끈/열받음), "blush"(당황/설렘), "happy"(방긋/신남), "sweat"(식은땀/난감), "smug"(우쭐/승리감), "sulk"(시무룩/삐짐), "sigh"(한숨/체념), "sparkle"(관심/번쩍), "laugh"(푸핫/폭소), "glare"(싸늘/경계), "dizzy"(멍/어질어질), "none".`,
                  `   - listenerReactionText에는 그 캐릭터 말투가 묻어나는 아주 짧은 배지 문구(2~7자, 예: "칫…", "오호?", "살살 좀", "어이없네", "푸핫", "헐…")를 매 줄 다르게 적어 주세요.`,
                  `   - aftermath에는 대화가 끝난 뒤 각 캐릭터의 기분(mood)을 다음 8종 중 상황에 맞게 골라 적고(happy·grumpy만 반복 금지!), 돌아다니며 중얼거릴 10~24자 혼잣말(mutter)을 적으세요:`,
                  `     "happy"(신남), "grumpy"(투덜), "blush"(설렘), "smug"(우쭐), "sulk"(시무룩/구석행), "determined"(경쟁심/의욕 폭발), "sleepy"(진 빠져 졸림), "curious"(유저 궁금/관심).`,
                  `   - memorySummary: 다음에 이 둘이 또 만났을 때 이어 쓸 수 있는 1줄 요약(16~38자).`,
              ]
            : [`5. 이번 호출은 엿보기 수다 없이 혼잣말과 기본 반응만 만드므로 huddle은 null로 두세요.`]),
        `6. 반드시 순수 JSON 객체 하나만 출력하세요(설명·코드블록 금지, 대사 안에 큰따옴표 대신 작은따옴표 사용):`,
        `{"mumbles":[{"speakerId":"캐릭터ID","text":"짧은 혼잣말","emote":"💭"}],"reactions":{"캐릭터ID":{"grab":["들기1","들기2"],"pat":["쓰다듬기1","쓰다듬기2"],"drop":["착지1"],"dizzy":["어지러움1"]}},"huddle":${
            huddleCast.length >= 2
                ? `{"topicHint":"한줄 주제","badgeEmote":"...","memorySummary":"한줄 기억 요약","lines":[{"speakerId":"화자ID","text":"대사 (18~52자)","pose":"normal","emote":"💢","listenerId":"듣는상대ID","listenerReaction":"sparkle","listenerReactionText":"오호?"}],"aftermath":{"화자ID":{"mood":"smug","mutter":"대화 뒤 혼잣말"}}}`
                : 'null'
        }}`,
        `   (pose: normal/happy/jealous 중 택1)`,
    ].join('\n')

    const res = await requestChatData(
        {
            formated: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: `현재 ${room.name}에 있는 주민들:\n\n${rosterPrompt}` },
            ],
            bias: {},
            useStreaming: false,
            noMultiGen: true,
            maxTokens: huddleCast.length >= 2 ? 3000 : 1600,
            temperature: 0.88,
        },
        'submodel',
        args.signal ?? null
    )

    if (res.type !== 'success' || !res.result.trim()) {
        throw new Error(res.type === 'fail' ? res.result : '보조모델 응답이 비어 있습니다.')
    }

    const parsed = safeParseLlmJson(res.result)

    const mumbles: IpariMumbleItem[] = []
    if (Array.isArray(parsed?.mumbles)) {
        for (const m of parsed.mumbles) {
            if (!m || typeof m !== 'object') continue
            const resident = resolveResidentFromList(active, m.speakerId, m.speakerName)
            const text = String(m.text ?? '').trim()
            if (!text) continue
            mumbles.push({
                speakerId: resident.id,
                text,
                emote: typeof m.emote === 'string' ? m.emote.slice(0, 4) : '💭',
            })
        }
    }

    const reactionsByResident: Record<string, IpariResidentReactionSet> = {}
    if (parsed?.reactions && typeof parsed.reactions === 'object') {
        for (const resident of active) {
            const rawSet = parsed.reactions[resident.id] ?? parsed.reactions[resident.name]
            if (!rawSet || typeof rawSet !== 'object') continue
            reactionsByResident[resident.id] = {
                grab: cleanStringList(rawSet.grab, 42, 4),
                pat: cleanStringList(rawSet.pat, 40, 4),
                drop: cleanStringList(rawSet.drop, 36, 3),
                dizzy: cleanStringList(rawSet.dizzy, 38, 3),
            }
        }
    }

    let huddle: IpariRoomHuddle | null = null
    if (huddleCast.length >= 2 && parsed?.huddle && Array.isArray(parsed.huddle.lines)) {
        const lines: IpariHuddleLine[] = []
        for (const item of parsed.huddle.lines) {
            if (!item || typeof item !== 'object') continue
            const speaker = resolveResidentFromList(huddleCast, item.speakerId, item.speakerName)
            const text = String(item.text ?? '').trim()
            if (!text) continue
            const listenerCandidate = item.listenerId
                ? huddleCast.find((r) => r.id === String(item.listenerId))
                : huddleCast.find((r) => r.id !== speaker.id)
            const rawBadgeText =
                typeof item.listenerReactionText === 'string'
                    ? item.listenerReactionText.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim()
                    : ''
            lines.push({
                speakerId: speaker.id,
                speakerName: speaker.name,
                text,
                pose: normalizePose(item.pose),
                emote: typeof item.emote === 'string' ? item.emote.slice(0, 4) : undefined,
                listenerId: listenerCandidate?.id,
                listenerReaction: normalizeReaction(item.listenerReaction),
                listenerReactionText: rawBadgeText ? rawBadgeText.slice(0, 10) : undefined,
            })
        }

        if (lines.length > 0) {
            const aftermath: Record<string, { mood: IpariAftermathMood; mutter: string }> = {}
            const rawAfter =
                parsed.huddle.aftermath && typeof parsed.huddle.aftermath === 'object'
                    ? parsed.huddle.aftermath
                    : {}
            for (const participant of huddleCast) {
                const entry = rawAfter[participant.id] ?? rawAfter[participant.name]
                if (entry && typeof entry === 'object') {
                    aftermath[participant.id] = {
                        mood: normalizeAftermathMood(entry.mood),
                        mutter: String(entry.mutter ?? '').trim(),
                    }
                }
            }
            const rawBadge = String(parsed.huddle.badgeEmote ?? '...').trim()
            const rawMemory = String(parsed.huddle.memorySummary ?? '').trim()
            huddle = {
                id: `huddle:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
                roomId: args.roomId,
                participantIds: huddleCast.map((r) => r.id),
                topicHint: forcedTopic || String(parsed.huddle.topicHint ?? '속닥속닥 대화 중').trim(),
                badgeEmote: rawBadge.slice(0, 4) || '...',
                lines,
                aftermath,
                memorySummary: rawMemory ? rawMemory.slice(0, 60) : undefined,
                viewed: false,
            }
        }
    }

    return { mumbles, huddle, reactionsByResident }
}

export interface IpariPropReactionLine {
    speakerId: string
    text: string
    pose: IpariChibiPose
    emote: string
    reaction: IpariReactionKind
}

/**
 * Generates instant in-character reactions when the user drops ANY custom emoji prop
 * (e.g. 💩, 🦖, 🍊, 💍, 🍰) onto the room floor!
 */
export async function generatePropReactionLines(args: {
    roomId: IpariRoomId
    residents: IpariResidentProfile[]
    emoji: string
    label: string
    signal?: AbortSignal
}): Promise<IpariPropReactionLine[]> {
    const active = args.residents.filter((r) => r.kind !== 'persona').slice(0, 4)
    if (active.length === 0) return []

    const room = getIpariRoom(args.roomId)
    const userName = getActivePersonaName()
    const userPersonaSummary = getActivePersonaSummary()
    const digests = active.map(buildResidentContextDigest)
    const itemDesc = args.label && args.label !== args.emoji ? `${args.emoji} (${args.label})` : args.emoji

    const rosterPrompt = digests
        .map((d) => `- speakerId="${d.id}" | 이름="${d.name}" | 말투·성격: ${d.personalitySummary}`)
        .join('\n')

    const res = await requestChatData(
        {
            formated: [
                {
                    role: 'system',
                    content: [
                        `유저(${userName}${userPersonaSummary ? ` — ${userPersonaSummary.slice(0, 180)}` : ''})가 '${room.name}' 바닥에 소품 [${itemDesc}]을(를) 툭 놓고 갔습니다!`,
                        `방에 있는 각 캐릭터가 시트의 성격·말투·캐해를 철저히 지켜 황당해하거나, 좋아하거나, 경악하거나, 장난치는 짧은 반응 한 줄(12~38자)을 쓰세요. 유저 성별·호칭을 임의로 바꾸지 마세요.`,
                        `괄호 지문이나 번역투(", 야.") 금지. 순수 JSON 배열만 출력(대사 안 큰따옴표 대신 작은따옴표 사용):`,
                        `[{"speakerId":"캐릭터ID","text":"반응 대사","pose":"normal","emote":"❗","reaction":"shock"}]`,
                        `(pose: normal/happy/jealous, reaction: ${ALL_REACTION_KINDS.join('/')} / none 중 택1)`,
                    ].join('\n'),
                },
                { role: 'user', content: rosterPrompt },
            ],
            bias: {},
            useStreaming: false,
            noMultiGen: true,
            maxTokens: 1400,
            temperature: 0.9,
        },
        'submodel',
        args.signal ?? null
    )

    if (res.type !== 'success' || !res.result.trim()) {
        throw new Error(res.type === 'fail' ? res.result : '소품 반응 생성 실패')
    }

    const parsed = safeParseLlmJson(res.result)
    if (!Array.isArray(parsed)) return []

    const out: IpariPropReactionLine[] = []
    for (const item of parsed) {
        if (!item || typeof item !== 'object') continue
        const resident = resolveResidentFromList(active, item.speakerId, item.speakerName)
        const text = String(item.text ?? '').trim()
        if (!text) continue
        out.push({
            speakerId: resident.id,
            text,
            pose: normalizePose(item.pose),
            emote: typeof item.emote === 'string' ? item.emote.slice(0, 4) : '❗',
            reaction: normalizeReaction(item.reaction),
        })
    }
    return out
}

/**
 * Generates reactions when the user hands/feeds a prop directly to ONE resident
 * while other residents in the same room watch (potentially getting jealous!).
 */
export async function generateDirectGiftReaction(args: {
    roomId: IpariRoomId
    target: IpariResidentProfile
    bystanders: IpariResidentProfile[]
    emoji: string
    label: string
    signal?: AbortSignal
}): Promise<IpariPropReactionLine[]> {
    const room = getIpariRoom(args.roomId)
    const userName = getActivePersonaName()
    const userPersonaSummary = getActivePersonaSummary()
    const itemDesc = args.label && args.label !== args.emoji ? `${args.emoji} (${args.label})` : args.emoji
    const cast = [args.target, ...args.bystanders.filter((b) => b.id !== args.target.id)].slice(0, 3)
    const digests = cast.map(buildResidentContextDigest)

    const rosterPrompt = digests
        .map((d, idx) =>
            idx === 0
                ? `- [직접 받은 사람] speakerId="${d.id}" | 이름="${d.name}" | 말투·성격: ${d.personalitySummary}`
                : `- [옆에서 지켜본 사람] speakerId="${d.id}" | 이름="${d.name}" | 말투·성격: ${d.personalitySummary}`
        )
        .join('\n')

    const res = await requestChatData(
        {
            formated: [
                {
                    role: 'system',
                    content: [
                        `유저(${userName}${userPersonaSummary ? ` — ${userPersonaSummary.slice(0, 160)}` : ''})가 '${room.name}'에서 ${args.target.name}에게만 직접 [${itemDesc}]을(를) 쏙 건네주었습니다!`,
                        `받은 사람(${args.target.name})은 진하게 반응(좋아함/설렘 또는 똥·이상한 거면 경악/분노)하고, 옆에서 지켜본 사람은 편애 목격 질투나 어이없음·부러움 반응을 한 줄(12~38자)씩 쓰세요.`,
                        `괄호 지문·번역투 금지. 순수 JSON 배열만 출력:`,
                        `[{"speakerId":"캐릭터ID","text":"반응 대사","pose":"happy","emote":"💕","reaction":"blush"}]`,
                        `(pose: normal/happy/jealous, reaction: ${ALL_REACTION_KINDS.join('/')} / none 중 택1)`,
                    ].join('\n'),
                },
                { role: 'user', content: rosterPrompt },
            ],
            bias: {},
            useStreaming: false,
            noMultiGen: true,
            maxTokens: 1200,
            temperature: 0.9,
        },
        'submodel',
        args.signal ?? null
    )

    if (res.type !== 'success' || !res.result.trim()) {
        throw new Error(res.type === 'fail' ? res.result : '선물 반응 생성 실패')
    }
    const parsed = safeParseLlmJson(res.result)
    if (!Array.isArray(parsed)) return []

    const out: IpariPropReactionLine[] = []
    for (const item of parsed) {
        if (!item || typeof item !== 'object') continue
        const resident = resolveResidentFromList(cast, item.speakerId, item.speakerName)
        const text = String(item.text ?? '').trim()
        if (!text) continue
        out.push({
            speakerId: resident.id,
            text,
            pose: normalizePose(item.pose),
            emote: typeof item.emote === 'string' ? item.emote.slice(0, 4) : '💕',
            reaction: normalizeReaction(item.reaction),
        })
    }
    return out
}

/**
 * Generates a once-per-day fortune cookie message in the selected resident's voice.
 */
export async function generateFortuneLine(args: {
    resident: IpariResidentProfile
    signal?: AbortSignal
}): Promise<{ luckyItem: string; text: string }> {
    const userName = getActivePersonaName()
    const userPersonaSummary = getActivePersonaSummary()
    const d = buildResidentContextDigest(args.resident)
    const res = await requestChatData(
        {
            formated: [
                {
                    role: 'system',
                    content: [
                        `당신은 '${d.name}'입니다. 성격·말투: ${d.personalitySummary}`,
                        `유저(${userName}${userPersonaSummary ? ` — ${userPersonaSummary.slice(0, 140)}` : ''})가 오늘의 포춘쿠키를 열었습니다. 자기 말투 그대로 짧은 오늘의 운세(1~2문장, 24~70자)와 행운의 물건 1개를 전하세요.`,
                        `순수 JSON 객체만 출력:`,
                        `{"luckyItem":"행운의 소품","text":"운세 한마디"}`,
                    ].join('\n'),
                },
                { role: 'user', content: '오늘의 포춘쿠키를 열어 줘.' },
            ],
            bias: {},
            useStreaming: false,
            noMultiGen: true,
            maxTokens: 600,
            temperature: 0.9,
        },
        'submodel',
        args.signal ?? null
    )
    if (res.type !== 'success' || !res.result.trim()) {
        throw new Error('포춘쿠키 생성 실패')
    }
    const parsed = safeParseLlmJson(res.result)
    const luckyItem = String(parsed?.luckyItem ?? '작은 사탕').trim().slice(0, 20)
    const text = String(parsed?.text ?? '').trim().slice(0, 120)
    if (!text) throw new Error('운세 문장이 비어 있습니다.')
    return { luckyItem, text }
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
    const userPersonaSummary = getActivePersonaSummary()
    const p1 = buildResidentContextDigest(args.primary)
    const p2 = args.secondary ? buildResidentContextDigest(args.secondary) : null

    const banterContext = args.recentBanter
        .slice(-5)
        .map((b) => `${b.speakerName}: "${b.text}"`)
        .join('\n')

    const systemPrompt = [
        `당신은 미니리스 홈 미연시 라운지 '🌿 이파리 타운'에서 유저(${userName})와 직접 마주 보고 대화하는 캐릭터입니다.`,
        `현재 장소: ${room.name} (${room.ambience})`,
        ...(userPersonaSummary
            ? [`유저 프로필 (성별·호칭·특징 엄수): ${userPersonaSummary}`]
            : []),
        ``,
        `[대화 상대 1] speakerId="${p1.id}" | 이름="${p1.name}"`,
        `- 성격·말투: ${p1.personalitySummary}`,
        `- ${userName}와의 최근 본편 채팅 기억: ${p1.recentChatSummary}`,
        ...(p2
            ? [
                  ``,
                  `[옆에서 끼어든 상대 2] speakerId="${p2.id}" | 이름="${p2.name}"`,
                  `- 성격·말투: ${p2.personalitySummary}`,
                  `- ${userName}와의 최근 본편 채팅 기억: ${p2.recentChatSummary}`,
              ]
            : []),
        ...(banterContext
            ? [``, `[방금 전 라운지에서 나누던 수다]:`, banterContext]
            : []),
        ``,
        `집필 규칙:`,
        `1. 캐릭터 시트 본연의 성격·말투·거리감·${userName}를 향한 감정을 철저히 살려 미연시 대사창 호흡(2~4문장)으로 답하세요. 유저 성별·호칭은 반드시 '유저 프로필'을 따르세요.`,
        `2. 번역투 어미(", 야.", ", 내 거.")나 대사 속 괄호 지문은 쓰지 마세요.`,
        `3. choices 배열에는 ${userName}가 이어서 말하거나 행동할 자연스러운 한국어 선택지 3개를 작성하세요(메타 감정 괄호 금지).`,
        `4. 반드시 순수 JSON 객체만 출력하세요(pose는 normal/happy/jealous 중 택1):`,
        `{"replies":[{"speakerId":"${p1.id}","text":"캐릭터 대사","pose":"normal"}],"choices":["선택지 1","선택지 2","선택지 3"]}`,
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
        : `[상황] ${userName}가 ${room.name}에서 ${p1.name}${p2 ? `와 ${p2.name}` : ''}에게 다가와 말을 걸었습니다. 자연스럽게 첫 마디를 건네 주세요.`

    const res = await requestChatData(
        {
            formated: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt },
            ],
            bias: {},
            useStreaming: false,
            noMultiGen: true,
            maxTokens: 1600,
            temperature: 0.8,
        },
        'submodel',
        args.signal ?? null
    )

    if (res.type !== 'success' || !res.result.trim()) {
        throw new Error(res.type === 'fail' ? res.result : '보조모델 응답을 받지 못했습니다.')
    }

    const parsed = safeParseLlmJson(res.result)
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
                      '방금 여기서 무슨 얘기 하고 있었어?',
                      '옆자리 비었으면 나도 잠깐 앉을래.',
                      '가만히 다가가서 머리를 살짝 쓰다듬어 준다.',
                  ],
    }
}
