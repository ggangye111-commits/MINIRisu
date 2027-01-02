/**
 * MINIRisu Visual Novel Protocol v1 Parser & Zero-Config Scene/Emotion/Mood Inference
 *
 * Supports:
 *  1) Explicit bot directives hidden in raw message data:
 *     `<!--VN: bg=rooftop_sunset | char=kazuki:smile@center,minsu:smirk@right | bgm=sunset_piano | fx=shake -->`
 *     or `[VN|bg=...|char=...|bgm=...|cg=...|fx=...]`
 *  2) Existing bot zero-config compatibility:
 *     - `[Scene|날짜|시간|장소]` or scene caption headers -> normalized location + timeOfDay
 *     - `[Choices]` / `<choices>` blocks -> interactive VN choice buttons
 *     - Dialogue/narration emotion inference -> 10 standard VN emotions
 *     - Scene/dialogue mood inference -> 8 standard BGM moods
 */

import {
    VN_BGM_MOODS,
    VN_EMOTIONS,
    type VnBgmMoodId,
    type VnCharDirective,
    type VnCharMotion,
    type VnChoiceItem,
    type VnDirective,
    type VnEmotionId,
    type VnFxKind,
    type VnParsedScene,
    type VnStageSlot,
    type VnTimeOfDay,
} from './vnTypes'

const EMOTION_ALIAS_MAP: Record<string, VnEmotionId> = {
    neutral: 'neutral',
    default: 'neutral',
    normal: 'neutral',
    calm: 'neutral',
    기본: 'neutral',
    평온: 'neutral',
    무표정: 'neutral',

    smile: 'smile',
    smiling: 'smile',
    warm: 'smile',
    soft: 'smile',
    gentle: 'smile',
    미소: 'smile',
    웃음: 'smile',

    happy: 'happy',
    joy: 'happy',
    laugh: 'happy',
    cheerful: 'happy',
    grin: 'happy',
    활짝: 'happy',
    기쁨: 'happy',
    행복: 'happy',

    shy: 'shy',
    blush: 'shy',
    embarrassed: 'shy',
    bashful: 'shy',
    부끄: 'shy',
    부끄럼: 'shy',
    홍조: 'shy',
    수줍: 'shy',

    sad: 'sad',
    cry: 'sad',
    crying: 'sad',
    tears: 'sad',
    depressed: 'sad',
    lonely: 'sad',
    melancholy: 'sad',
    슬픔: 'sad',
    우울: 'sad',
    눈물: 'sad',

    angry: 'angry',
    mad: 'angry',
    annoyed: 'angry',
    furious: 'angry',
    glare: 'angry',
    irritated: 'angry',
    화남: 'angry',
    분노: 'angry',
    짜증: 'angry',

    surprised: 'surprised',
    shock: 'surprised',
    shocked: 'surprised',
    startled: 'surprised',
    놀람: 'surprised',
    충격: 'surprised',

    smirk: 'smirk',
    tease: 'smirk',
    teasing: 'smirk',
    confident: 'smirk',
    playful: 'smirk',
    능글: 'smirk',
    여유: 'smirk',
    비웃음: 'smirk',

    serious: 'serious',
    stern: 'serious',
    intense: 'serious',
    focused: 'serious',
    cold: 'serious',
    진지: 'serious',
    냉정: 'serious',
    긴장: 'serious',

    flustered: 'flustered',
    panic: 'flustered',
    nervous: 'flustered',
    confused: 'flustered',
    당황: 'flustered',
    허둥: 'flustered',
}

export function normalizeVnEmotion(raw: string | undefined): VnEmotionId | undefined {
    if (!raw) return undefined
    const k = raw.trim().toLowerCase()
    if (!k) return undefined
    if ((VN_EMOTIONS as readonly string[]).includes(k)) return k as VnEmotionId
    return EMOTION_ALIAS_MAP[k]
}

export function normalizeVnSlot(raw: string | undefined): VnStageSlot | undefined {
    if (!raw) return undefined
    const k = raw.trim().toLowerCase()
    if (k === 'left' || k === 'l' || k === '좌' || k === '왼쪽') return 'left'
    if (k === 'center' || k === 'c' || k === 'mid' || k === 'middle' || k === '중' || k === '중앙') return 'center'
    if (k === 'right' || k === 'r' || k === '우' || k === '오른쪽') return 'right'
    return undefined
}

export function normalizeVnFx(raw: string | undefined): VnFxKind | undefined {
    if (!raw) return undefined
    const k = raw.trim().toLowerCase()
    if (k === 'shake' || k === 'quake' || k === '흔들림') return 'shake'
    if (k === 'flash' || k === 'white' || k === '플래시' || k === '섬광') return 'flash'
    if (k === 'fade' || k === 'blackout' || k === '암전') return 'fade'
    if (k === 'heartbeat' || k === 'thump' || k === '두근' || k === '심장') return 'heartbeat'
    if (k === 'none' || k === 'clear') return 'none'
    return undefined
}

export function normalizeVnMotion(raw: string | undefined): VnCharMotion | undefined {
    if (!raw) return undefined
    const k = raw.trim().toLowerCase()
    if (k === 'enter' || k === 'in') return 'enter'
    if (k === 'exit' || k === 'out' || k === 'leave') return 'exit'
    if (k === 'hop' || k === 'jump' || k === 'bounce') return 'hop'
    if (k === 'shake' || k === 'shiver') return 'shake'
    if (k === 'nod') return 'nod'
    if (k === 'none') return 'none'
    return undefined
}

export function detectTimeOfDay(text: string): VnTimeOfDay {
    const s = text.toLowerCase()
    if (/(?:비\s*오|빗소리|폭우|장마|소나기|rainy|raining|storm|thunder|雨)/.test(s)) return 'rain'
    if (/(?:새벽|밤|자정|심야|한밤|월광|달빛|별빛|야경|midnight|night|late\s*night|2[0-3]:\d\d|0[0-4]:\d\d|夜|深夜)/.test(s)) {
        return 'night'
    }
    if (/(?:노을|석양|해질녘|황혼|저녁|해\s*질|sunset|dusk|twilight|evening|1[7-9]:\d\d|夕方|夕暮れ)/.test(s)) {
        return 'sunset'
    }
    if (/(?:아침|이른\s*아침|동틀녘|여명|오전|morning|dawn|sunrise|0[5-9]:\d\d|10:\d\d|朝)/.test(s)) {
        return 'morning'
    }
    if (/(?:낮|정오|오후|한낮|맑음|햇살|afternoon|noon|daytime|1[1-6]:\d\d|昼|午後)/.test(s)) {
        return 'day'
    }
    return 'unknown'
}

export function normalizeVnKey(raw: string): string {
    return raw
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '_')
        .replace(/^_+|_+$/g, '')
}

/**
 * Parses a single char specifier:
 *   `kazuki:smile@center`
 *   `kazuki:suit/angry@left!shake`
 *   `minsu:exit`
 */
function parseSingleCharSpec(spec: string): VnCharDirective | null {
    const trimmed = spec.trim()
    if (!trimmed) return null

    let motion: VnCharMotion | undefined
    let rest = trimmed
    const bangIdx = rest.indexOf('!')
    if (bangIdx >= 0) {
        motion = normalizeVnMotion(rest.slice(bangIdx + 1))
        rest = rest.slice(0, bangIdx).trim()
    }

    let slot: VnStageSlot | undefined
    const atIdx = rest.indexOf('@')
    if (atIdx >= 0) {
        slot = normalizeVnSlot(rest.slice(atIdx + 1))
        rest = rest.slice(0, atIdx).trim()
    }

    const colonIdx = rest.indexOf(':')
    if (colonIdx < 0) {
        return { name: rest, slot, action: 'show', motion }
    }

    const name = rest.slice(0, colonIdx).trim()
    const rhs = rest.slice(colonIdx + 1).trim()
    if (!name) return null

    const rhsLower = rhs.toLowerCase()
    if (rhsLower === 'exit' || rhsLower === 'out' || rhsLower === 'hide' || rhsLower === 'leave') {
        return { name, slot, action: 'exit', motion: 'exit' }
    }

    let outfit: string | undefined
    let emotion: VnEmotionId | undefined
    if (rhs.includes('/')) {
        const parts = rhs.split('/').map((p) => p.trim()).filter(Boolean)
        if (parts.length >= 2) {
            outfit = parts[0]
            emotion = normalizeVnEmotion(parts[1])
        } else if (parts.length === 1) {
            emotion = normalizeVnEmotion(parts[0])
        }
    } else {
        emotion = normalizeVnEmotion(rhs)
        if (!emotion && rhs) {
            outfit = rhs
        }
    }

    return {
        name,
        emotion,
        outfit,
        slot,
        action: 'show',
        motion,
    }
}

/**
 * Parses the inside body of `<!--VN: ... -->` or `[VN|...]`.
 */
export function parseVnDirectiveBody(body: string, rawTag?: string): VnDirective | null {
    const clean = body.trim()
    if (!clean) return null

    const directive: VnDirective = { rawTag }
    const segments = clean
        .split(/\s*[|;]\s*/)
        .map((s) => s.trim())
        .filter(Boolean)

    let hasAny = false
    for (const seg of segments) {
        const eqIdx = seg.indexOf('=')
        if (eqIdx < 0) continue
        const key = seg.slice(0, eqIdx).trim().toLowerCase()
        const val = seg.slice(eqIdx + 1).trim()
        if (!val) continue

        if (key === 'bg' || key === 'background' || key === '배경') {
            directive.bg = val
            const tod = detectTimeOfDay(val)
            if (tod !== 'unknown') directive.timeOfDay = tod
            hasAny = true
        } else if (key === 'time' || key === 'tod' || key === '시간') {
            directive.timeOfDay = detectTimeOfDay(val)
            hasAny = true
        } else if (key === 'char' || key === 'chars' || key === 'standing' || key === '캐릭터' || key === '스탠딩') {
            const parsedChars = val
                .split(/\s*,\s*/)
                .map(parseSingleCharSpec)
                .filter((c): c is VnCharDirective => Boolean(c))
            if (parsedChars.length > 0) {
                directive.chars = [...(directive.chars ?? []), ...parsedChars]
                hasAny = true
            }
        } else if (key === 'cg' || key === 'eventcg') {
            if (/^(?:none|clear|off|reset)$/i.test(val)) {
                directive.clearCg = true
            } else {
                directive.cg = val
            }
            hasAny = true
        } else if (key === 'bgm' || key === 'music' || key === '브금') {
            if (/^(?:none|stop|off|mute|silence)$/i.test(val)) {
                directive.stopBgm = true
            } else {
                directive.bgm = val
            }
            hasAny = true
        } else if (key === 'se' || key === 'sfx' || key === '효과음') {
            directive.se = val
            hasAny = true
        } else if (key === 'fx' || key === 'effect' || key === '연출') {
            const fx = normalizeVnFx(val)
            if (fx) {
                directive.fx = fx
                hasAny = true
            }
        }
    }

    return hasAny ? directive : null
}

const VN_COMMENT_TAG_RE = /<!--\s*VN\s*[:|]\s*([\s\S]*?)-->/gi
const VN_BRACKET_TAG_RE = /\[VN\s*[:|]\s*([^\]]+)\]/gi

export interface PositionedVnDirective {
    /** Approximate character ratio (0..1) inside the raw message */
    ratio: number
    directive: VnDirective
}

/**
 * Extracts all explicit VN directives from raw message text (`msg.data`) with relative positions
 * so they can be synchronized with parsed HTML VN steps even after DOMPurify strips HTML comments.
 */
export function extractRawVnDirectives(rawData: string | undefined): PositionedVnDirective[] {
    if (!rawData || typeof rawData !== 'string') return []
    const len = Math.max(1, rawData.length)
    const found: Array<{ index: number; directive: VnDirective }> = []

    const scan = (re: RegExp) => {
        re.lastIndex = 0
        let m: RegExpExecArray | null
        while ((m = re.exec(rawData)) !== null) {
            const parsed = parseVnDirectiveBody(m[1], m[0])
            if (parsed) {
                found.push({ index: m.index, directive: parsed })
            }
        }
    }

    scan(VN_COMMENT_TAG_RE)
    scan(VN_BRACKET_TAG_RE)
    found.sort((a, b) => a.index - b.index)

    return found.map((item) => ({
        ratio: item.index / len,
        directive: item.directive,
    }))
}

/**
 * Removes inline `[VN|...]` or `<!--VN:...-->` tags from visible text so they never leak into dialogue boxes.
 */
export function stripVnDirectiveTags(text: string): string {
    return text
        .replace(VN_COMMENT_TAG_RE, '')
        .replace(VN_BRACKET_TAG_RE, '')
        .trim()
}

/**
 * Parses `[Scene|날짜|시간|장소]` or caption ribbons like `2026.05.12 · 밤 · 학교 옥상`
 * into a structured scene object suitable for background caching and NAI generation.
 */
export function parseSceneHeader(rawText: string | undefined): VnParsedScene | null {
    if (!rawText) return null
    const clean = rawText.trim()
    if (!clean) return null

    // Pattern 1: `[Scene|date|time|location]` or `Scene | ...`
    const bracketMatch = clean.match(/^\[?\s*Scene\s*\|\s*([^\]]+?)\s*\]?$/i)
    if (bracketMatch) {
        const parts = bracketMatch[1].split('|').map((p) => p.trim()).filter(Boolean)
        if (parts.length >= 3) {
            const location = parts.slice(2).join(', ')
            const timeOfDay = detectTimeOfDay(`${parts[1]} ${location}`)
            const cacheKey = `${normalizeVnKey(location) || 'scene'}__${timeOfDay}`
            return { raw: clean, location, timeOfDay, cacheKey }
        }
        if (parts.length === 2) {
            const location = parts[1]
            const timeOfDay = detectTimeOfDay(clean)
            const cacheKey = `${normalizeVnKey(location) || 'scene'}__${timeOfDay}`
            return { raw: clean, location, timeOfDay, cacheKey }
        }
        if (parts.length === 1) {
            const location = parts[0]
            const timeOfDay = detectTimeOfDay(location)
            const cacheKey = `${normalizeVnKey(location) || 'scene'}__${timeOfDay}`
            return { raw: clean, location, timeOfDay, cacheKey }
        }
    }

    // Pattern 2: Delimited ribbon (`2026년 4월 12일 · 오후 6시 · 카페 테라스` or `날짜 | 시간 | 장소`)
    const delimParts = clean
        .split(/\s*[·•|｜/]\s*/)
        .map((p) => p.trim())
        .filter(Boolean)
    if (delimParts.length >= 2) {
        // Pick the segment most likely to be a place (skip pure dates, timestamps, volume/chapter headings)
        const nonDateParts = delimParts.filter(
            (p) =>
                !/^\d{2,4}[.\-/년]\s*\d{1,2}/.test(p) &&
                !/^(?:오전|오후|AM|PM)?\s*\d{1,2}:\d{2}$/i.test(p) &&
                !/^(?:월|화|수|목|금|토|일)요일$/.test(p) &&
                !/^(?:Vol|Volume|Ch|Chapter|Episode|Ep|Act|Part|볼륨|챕터)\b/i.test(p),
        )
        const candidate = nonDateParts[nonDateParts.length - 1]
        if (candidate && candidate.length >= 2 && candidate.length <= 60) {
            const timeOfDay = detectTimeOfDay(clean)
            const cacheKey = `${normalizeVnKey(candidate) || 'scene'}__${timeOfDay}`
            return { raw: clean, location: candidate, timeOfDay, cacheKey }
        }
    }

    return null
}

/**
 * Extracts `[Scene|...]` headers directly from raw message data (works even if a bot regex turns Scene into custom HTML).
 */
export function extractSceneFromRaw(rawData: string | undefined): VnParsedScene | null {
    if (!rawData) return null
    const m = rawData.match(/\[Scene\|[^\]]+\]/i)
    if (!m) return null
    return parseSceneHeader(m[0])
}

/**
 * Extracts interactive VN choice buttons from `[Choices]` / `<choices>` / `### 선택지` blocks in raw message data.
 * Designed conservatively so ordinary numbered lists inside prose are never misclassified as choices.
 */
export function extractChoicesFromRaw(rawData: string | undefined): VnChoiceItem[] {
    if (!rawData || typeof rawData !== 'string') return []

    let blockText = ''

    // 1. Explicit `<choices>...</choices>` tag
    const xmlMatch = rawData.match(/<choices\b[^>]*>([\s\S]*?)<\/choices>/i)
    if (xmlMatch?.[1]) {
        blockText = xmlMatch[1]
    }

    // 2. Explicit `[Choices]` or `### 선택지` header near the tail of the message
    if (!blockText) {
        const headerMatch = rawData.match(
            /(?:^|\n)\s*(?:\[\s*Choices?\s*\]|#{1,4}\s*(?:선택지|Choices?)|【\s*선택지\s*】)\s*\n([\s\S]{4,1400})$/i,
        )
        if (headerMatch?.[1]) {
            blockText = headerMatch[1]
        }
    }

    if (!blockText.trim()) return []

    // Stop at any trailing status block or HTML comment footer
    blockText = blockText
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<(?:details|table|style|script)\b[\s\S]*$/i, '')
        .trim()

    const items: VnChoiceItem[] = []
    const lines = blockText.split(/\r?\n/)

    for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line) continue
        if (/^(?:---|\*\*\*|___)$/.test(line)) break

        // Match `1. ...`, `1) ...`, `[1] ...`, `- ...`, `• ...`, `▶ ...`
        const m = line.match(/^(?:(?:\[(\d+)\]|(\d+)[.)]|([A-Da-d])[.)]|[-*•▸▶◆◇])\s+)(.+)$/)
        if (!m) continue
        const body = m[4]
            .replace(/^\*{1,2}(.+?)\*{1,2}$/, '$1')
            .replace(/^["'“”‘’](.+)["'“”‘’]$/, '$1')
            .trim()
        if (!body || body.length > 220) continue
        items.push({
            index: items.length + 1,
            label: m[1] || m[2] || m[3] || String(items.length + 1),
            text: body,
        })
        if (items.length >= 6) break
    }

    return items.length >= 2 ? items : []
}

const EMOTION_PATTERNS: Array<{ emotion: VnEmotionId; re: RegExp }> = [
    {
        emotion: 'flustered',
        re: /(?:당황|허둥|말을\s*더듬|얼굴이\s*새빨개|어, 어\.\.\.|뭐, 뭐라고|flustered|stammer|慌て|えっ、いや)/i,
    },
    {
        emotion: 'shy',
        re: /(?:부끄|수줍|볼이\s*붉|귀끝이\s*붉|홍조|시선을\s*피하|blush|shy|恥ずかし|照れ)/i,
    },
    {
        emotion: 'angry',
        re: /(?:짜증|화나|분노|노려보|이를\s*악물|미간을\s*찌푸|닥쳐|꺼져|angry|glare|furious|怒|イラ|うるさい)/i,
    },
    {
        emotion: 'sad',
        re: /(?:눈물|울먹|울음|서글프|쓸쓸|한숨을\s*길게|고개를\s*떨구|미안해|외로|sad|tears|cry|sorry|悲し|泣|ごめん)/i,
    },
    {
        emotion: 'surprised',
        re: /(?:놀라|눈이\s*커지|눈을\s*크게|깜짝|설마|진짜로\?|뭐\?!|surprised|shocked|what\?!|驚|えっ\?|まさか)/i,
    },
    {
        emotion: 'smirk',
        re: /(?:피식|비웃|능글|입꼬리를\s*올|장난스럽|여유롭|흐응|재밌네|smirk|teasing|heh|ニヤ|ふーん)/i,
    },
    {
        emotion: 'happy',
        re: /(?:활짝\s*웃|환하게\s*웃|웃음소리|하하|히히|기뻐|행복|신나|반갑|laugh|happy|cheerful|嬉し|はは)/i,
    },
    {
        emotion: 'smile',
        re: /(?:미소|부드럽게\s*웃|작게\s*웃|다정하게|고마워|좋아해|smile|gentle|warmly|微笑|ありがと|好き)/i,
    },
    {
        emotion: 'serious',
        re: /(?:진지|낮게\s*가라앉|서늘하게|굳어지|결심|위험|조심해|serious|stern|careful|真剣|危ない)/i,
    },
]

/**
 * Infers one of the 10 standard VN emotions from dialogue/narration text when no explicit VN tag is present.
 */
export function inferEmotionFromText(text: string): VnEmotionId {
    if (!text) return 'neutral'
    for (const rule of EMOTION_PATTERNS) {
        if (rule.re.test(text)) return rule.emotion
    }
    return 'neutral'
}

const BGM_MOOD_PATTERNS: Array<{ mood: VnBgmMoodId; re: RegExp }> = [
    {
        mood: 'battle',
        re: /(?:전투|검을\s*뽑|공격|피가\s*튀|폭발|싸움|격돌|달려들|battle|fight|clash|blood|attack|戦闘|攻撃)/i,
    },
    {
        mood: 'tension',
        re: /(?:긴장|위험|숨을\s*죽이|발소리|경계|추격|위협|차가운\s*공기|tension|danger|threat|suspense|緊張|危険)/i,
    },
    {
        mood: 'romantic',
        re: /(?:키스|입술|포옹|품에\s*안|손을\s*잡|심장이\s*뛰|두근|사랑|고백|속삭|kiss|embrace|hold\s*hand|love|whisper|キス|抱き|愛)/i,
    },
    {
        mood: 'melancholy',
        re: /(?:눈물|이별|후회|그리움|회상|쓸쓸|비\s*내리|상처|아픔|tears|regret|farewell|memory|lonely|涙|別れ|後悔)/i,
    },
    {
        mood: 'mystery',
        re: /(?:안개|비밀|수수께끼|마법|저주|환상|꿈속|기묘|신비|mystery|magic|curse|dream|eerie|謎|魔法|幻想)/i,
    },
    {
        mood: 'upbeat',
        re: /(?:축제|웃음|장난|신나|노래|파티|쇼핑|산책|festival|party|laugh|excited|fun|祭り|楽しい)/i,
    },
]

/**
 * Infers one of the 8 standard BGM moods from text and time of day.
 */
export function inferBgmMoodFromText(text: string, timeOfDay?: VnTimeOfDay): VnBgmMoodId {
    if (text) {
        for (const rule of BGM_MOOD_PATTERNS) {
            if (rule.re.test(text)) return rule.mood
        }
    }
    if (timeOfDay === 'night') return 'night'
    if (timeOfDay === 'rain') return 'melancholy'
    return 'daily'
}

export function normalizeBgmMood(raw: string | undefined): VnBgmMoodId | undefined {
    if (!raw) return undefined
    const k = raw.trim().toLowerCase()
    if ((VN_BGM_MOODS as readonly string[]).includes(k)) return k as VnBgmMoodId
    if (/일상|평온|calm|slice|peace/.test(k)) return 'daily'
    if (/로맨|사랑|달달|설렘|love|sweet|romance/.test(k)) return 'romantic'
    if (/긴장|위기|서스펜스|suspense|dark|danger/.test(k)) return 'tension'
    if (/우울|슬픔|회상|비|sad|rain|piano|nostalgia/.test(k)) return 'melancholy'
    if (/밤|새벽|고요|sleep|midnight|lofi/.test(k)) return 'night'
    if (/활기|유쾌|즐거|happy|cheer|comedy/.test(k)) return 'upbeat'
    if (/전투|액션|보스|action|boss|fight|epic/.test(k)) return 'battle'
    if (/신비|몽환|마법|magic|fantasy|dream/.test(k)) return 'mystery'
    return undefined
}
