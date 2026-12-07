// MINIRisu Built-in Spark Display Engine (r070 + Module r057 lossless port)
// Runs INSIDE `ParseMarkdown` -> `processScriptFull(..., 'editdisplay')` so:
// - Other modules' editdisplay regexes (Ipari_Status, 간단 메시지, Homicipher, GigaTrans) & Markdown work 100% (fixes S2)
// - Original Spark module layout HTML (.ssp-message, .ssp-message-head, .ssp-image-shell, .ssp-avatar,
//   .ssp-story-heading, .ssp-orbit-*, .ssp-ambient, .ssp-copy) is generated identically (fixes S4)
// - Character x Persona photo cards from `public_soft_spark_avatar_cards_v1` (including `스파크 사진 카드`
//   module assets `modasset:<ns>:<name>`) resolve through RisuAI's real CBS + asset pipeline!
// - Source-accurate tap-to-edit verifies raw `msg.data` slices before patching and falls back safely (fixes S1).

import type { customscript } from '../storage/database.svelte'
import {
    isCharSpeakerName,
    isUserSpeakerName,
    normalizeRuleName,
    resolveSparkConfigForBot,
    resolveSpeakerColor,
    sparkStore,
    type SparkAvatarRoleConfig,
} from './sparkSettings.svelte'

export const SKIN_TOKEN_OPEN = '<!--\uE000ssp-skin\uE001'
export const SKIN_TOKEN_CLOSE = '\uE000-->'
export const AVATAR_TOKEN_OPEN = '<!--\uE000ssp-avatar\uE001'
export const AVATAR_TOKEN_CLOSE = '\uE000-->'

export interface SparkDisplayContext {
    chaId?: string
    charName?: string
    charAltName?: string
    userName?: string
    roomKey?: string
    chatID?: number
    foreignEditDisplayScripts?: readonly customscript[]
}

// ------------------------------------------------------------------ Avatar Card Token Builder (r070 exact!)

const AVATAR_MAIN_REF = 'main'
const AVATAR_SEED_CBS = '{{? {{chat_index}} + 1 }}'

function parseAvatarRef(ref: string): { kind: 'main' | 'asset' | 'emotion' | 'modasset'; namespace?: string; name: string } | null {
    if (ref === AVATAR_MAIN_REF) return { kind: 'main', name: '' }
    if (typeof ref !== 'string') return null
    const split = ref.indexOf(':')
    if (split < 0) return null
    const kind = ref.slice(0, split)
    if (kind === 'module') {
        const name = ref.slice(split + 1)
        return name ? { kind: 'modasset', namespace: 'hokhok', name } : null
    }
    if (kind === 'modasset') {
        const rest = ref.slice(split + 1)
        const colon = rest.indexOf(':')
        if (colon < 0) return null
        const namespace = rest.slice(0, colon)
        const name = rest.slice(colon + 1)
        return namespace && name ? { kind: 'modasset', namespace, name } : null
    }
    if (kind === 'asset' || kind === 'emotion') {
        const name = ref.slice(split + 1)
        return name ? { kind, name } : null
    }
    return null
}

function avatarMarkup(roleId: 'char' | 'user', ref: string): string {
    const className = `ssp-avatar ssp-avatar-${roleId}`
    const parsed = parseAvatarRef(ref)
    if (!parsed || parsed.kind === 'main') {
        return `<img class="${className}" src="{{source::${roleId}}}" alt="" loading="lazy" decoding="async" fetchpriority="low">`
    }
    if (parsed.kind === 'emotion') {
        return `<span class="${className} ssp-avatar-frame">{{emotion::${parsed.name}}}</span>`
    }
    // `asset` or `modasset` (e.g. from `스파크 사진 카드` module) resolves via RisuAI `{{raw::name}}`
    return `<img class="${className}" src="{{raw::${parsed.name}}}" alt="" loading="lazy" decoding="async" fetchpriority="low">`
}

function guardedAvatarMarkup(roleId: 'char' | 'user', ref: string): string {
    const parsed = parseAvatarRef(ref)
    if (!parsed || parsed.kind === 'main') return avatarMarkup(roleId, AVATAR_MAIN_REF)
    let listCbs = '{{assetlist}}'
    if (parsed.kind === 'emotion') listCbs = '{{emotionlist}}'
    else if (parsed.kind === 'modasset' && parsed.namespace) listCbs = `{{moduleassetlist::${parsed.namespace}}}`
    const exists = `{{contains::${listCbs}::"${parsed.name}"}}`
    return `{{#if ${exists} }}${avatarMarkup(roleId, ref)}{{/if}}{{#if {{equal::${exists}::0}} }}${avatarMarkup(roleId, AVATAR_MAIN_REF)}{{/if}}`
}

function pickConfigMarkup(roleId: 'char' | 'user', config?: SparkAvatarRoleConfig | null): string {
    if (!config) return avatarMarkup(roleId, AVATAR_MAIN_REF)
    const refs = config.mode === 'random' && config.pool?.length ? config.pool : [config.fixed || AVATAR_MAIN_REF]
    if (refs.length === 1) return guardedAvatarMarkup(roleId, refs[0])
    const pick = `{{calc::${AVATAR_SEED_CBS} % ${refs.length}}}`
    return refs.map((ref, i) => `{{#if {{equal::${pick}::${i}}} }}${guardedAvatarMarkup(roleId, ref)}{{/if}}`).join('')
}

/**
 * Builds the `<!--ssp-avatar...-->` token for the current character & persona using
 * `public_soft_spark_avatar_cards_v1` (pair override -> character/persona general -> main default).
 */
export function buildAvatarTokenForRoom(charName?: string, userName?: string): string {
    const cards = sparkStore.avatarCards
    const pairKey = JSON.stringify([String(charName ?? ''), String(userName ?? '')])
    const pair = cards.pairs[pairKey]
    const charCfg = pair?.char ?? (charName ? cards.characters[charName] : undefined)
    const userCfg = pair?.user ?? (userName ? cards.personas[userName] : undefined)

    if (!charCfg && !userCfg) return ''

    const charPart = pickConfigMarkup('char', charCfg)
    const userPart = pickConfigMarkup('user', userCfg)
    return `${AVATAR_TOKEN_OPEN}{{#if {{equal::{{role}}::char}} }}${charPart}{{/if}}{{#if {{equal::{{role}}::user}} }}${userPart}{{/if}}${AVATAR_TOKEN_CLOSE}\n`
}

// ------------------------------------------------------------------ Foreign Display Claims & Multi-line HTML Protection (S2)

type SpanRange = [number, number]

export function computeForeignDisplayClaims(text: string, scripts?: readonly customscript[]): SpanRange[] {
    if (!scripts || scripts.length === 0) return []
    const claims: SpanRange[] = []
    for (const s of scripts) {
        if (!s || s.type !== 'editdisplay' || !s.in) continue
        // Ignore Spark's own layout scripts
        if (String(s.out ?? '').includes('ssp-message')) continue
        try {
            const rawFlag = s.ableFlag && s.flag ? s.flag : 'g'
            let safeFlag = rawFlag.replace(/<[^>]*>/g, '').replace(/[^dgimsuvy]/g, '')
            if (!safeFlag.includes('g')) safeFlag += 'g'
            const re = new RegExp(s.in, safeFlag)
            for (const m of text.matchAll(re)) {
                if (!m[0] || m[0].includes('<') || m.index === undefined) continue
                claims.push([m.index, m.index + m[0].length])
            }
        } catch {
            // Skip malformed user regex
        }
    }
    return claims
}

function overlapsRange(start: number, end: number, ranges: readonly SpanRange[]): boolean {
    for (const [rs, re] of ranges) {
        if (start < re && end > rs) return true
    }
    return false
}

// Multi-line HTML block detector (fixes S2 where inner lines of <div>...</div> were turned into narration!)
const HTML_BLOCK_OPEN_RE = /^<(div|section|article|aside|details|summary|table|thead|tbody|tr|style|script|blockquote|figure|ul|ol|pre|svg|iframe|form|header|footer|nav|main|lb-[\w-]+|ip-[\w-]+|status[\w-]*)\b[^>]*>/i
const HTML_SELF_CLOSE_RE = /\/>\s*$/
const CUE_LINE_RE = /^([ \t]*)((?:[^\s\w<>"'「」『』()\[\]{}:：\-–—*•·]\uFE0F?|\p{Emoji_Presentation})\s+)?([^:\n\r<>{}"'「」『』]{1,32}?)\s*[:：]\s*(.+)$/u
const SCENE_BREAK_RE = /^\s*(?:[-*_]{3,}|[✦✧❖◆◇✿❀★☆·•]{1,5}|═{3,})\s*$/u
const POV_LINE_RE = /^\s*(?:《|\[POV\s*[:|]\s*|POV\s*[:|]\s*)([^》\]\n]+?)(?:》|\])?\s*$/iu
const TIP_LINE_RE = /^\s*(?:>\s*\[!TIP\]\s*|\[TIP\]\s*|💡\s*TIP\s*[:：]?\s*)(.+)$/i
const HEADING_LINE_RE = /^\s*#{1,6}\s+/
const LIST_OR_TABLE_RE = /^\s*(?:[-*+]\s+|\d+\.\s+|\|.*\|)/

function hexToRgba(hex: string, alpha: number): string {
    const clean = hex.replace('#', '')
    const r = parseInt(clean.slice(0, 2), 16) || 184
    const g = parseInt(clean.slice(2, 4), 16) || 207
    const b = parseInt(clean.slice(4, 6), 16) || 242
    return `rgba(${r},${g},${b},${alpha})`
}

function splitTrailingParenthetical(raw: string): { main: string; parenthetical: string } | null {
    const text = raw.trimEnd()
    if (!text) return null
    const close = text[text.length - 1]
    const open = close === ')' ? '(' : close === '）' ? '（' : ''
    if (!open) return null
    let depth = 0
    for (let i = text.length - 1; i >= 0; i--) {
        const ch = text[i]
        if (ch === close) depth += 1
        else if (ch === open) {
            depth -= 1
            if (depth === 0) {
                const main = text.slice(0, i).trimEnd()
                const parenthetical = text.slice(i + 1, -1).trim()
                if (!main || !parenthetical) return null
                return { main, parenthetical }
            }
        }
    }
    return null
}

function scriptCounts(value: string): { hangul: number; foreign: number } {
    return {
        hangul: (value.match(/[\p{Script=Hangul}]/gu) ?? []).length,
        foreign: (value.match(/[\p{Script=Latin}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/gu) ?? []).length,
    }
}

function orderBilingual(main: string, parenthetical: string): { original: string; translation: string } | null {
    const mc = scriptCounts(main)
    const pc = scriptCounts(parenthetical)
    const firstLetter = main.match(/[\p{L}\p{N}]/u)?.[0] ?? ''
    const mainStartsForeign = /[\p{Script=Latin}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(firstLetter)
    const mainIsKorean = mc.hangul > 0 && mc.hangul >= mc.foreign
    const parIsKorean = pc.hangul > 0 && pc.hangul >= pc.foreign
    const mainIsForeign = mc.foreign > 0 && mc.foreign > mc.hangul
    const parIsForeign = pc.foreign > 0 && pc.foreign > pc.hangul
    if (mainStartsForeign && mc.foreign > 0 && parIsKorean) return { original: main, translation: parenthetical }
    if (mainIsForeign && parIsKorean) return { original: main, translation: parenthetical }
    if (mainIsKorean && parIsForeign) return { original: parenthetical, translation: main }
    return null
}

/**
 * Original Spark r070 bilingual dialogue splitter:
 * Splits `"Japanese/English" (한국어 번역)` (or `(한국어 번역)` inside quotes) into
 * `<span class="spark-bilingual">` with original text on top and smaller translation below.
 */
export function renderBilingualDialogueBody(body: string, bilingualMode: string, isThought: boolean): string {
    const t = body.trim()
    const pairs: Array<[string, string]> = isThought
        ? [["'", "'"], ['‘', '’'], ['『', '』']]
        : [['"', '"'], ['“', '”'], ['「', '」']]

    const trySplit = (): { original: string; translation: string } | null => {
        for (const [open, close] of pairs) {
            if (!t.startsWith(open)) continue
            const closeIdx = t.indexOf(close, open.length)
            if (closeIdx <= open.length) continue
            const spoken = t.slice(open.length, closeIdx).trim()
            const tail = t.slice(closeIdx + close.length).trim()
            if (tail) {
                const out = splitTrailingParenthetical(`x ${tail}`)
                if (out?.main === 'x') {
                    const ord = orderBilingual(spoken, out.parenthetical)
                    if (ord) return ord
                }
            } else {
                const inside = splitTrailingParenthetical(spoken)
                if (inside) {
                    const ord = orderBilingual(inside.main, inside.parenthetical)
                    if (ord) return ord
                }
            }
        }
        const plain = splitTrailingParenthetical(t)
        if (plain) {
            const ord = orderBilingual(stripOuterSpokenQuotes(plain.main), plain.parenthetical)
            if (ord) return ord
        }
        return null
    }

    const bi = trySplit()
    if (bi) {
        const mode = bilingualMode === 'original' || bilingualMode === 'translation' ? bilingualMode : 'parallel'
        const origHtml = `<span class="spark-bilingual-original" x-risu-original="1">${bi.original}</span>`
        const transHtml = `<span class="spark-bilingual-translation" x-risu-translation="1">${bi.translation}</span>`
        const visible = mode === 'original' ? origHtml : mode === 'translation' ? transHtml : origHtml + transHtml
        return `<span class="spark-bilingual spark-bilingual-mode-${mode}" x-risu-bilingual="1" x-risu-bilingual-mode="${mode}">${visible}</span>`
    }

    return isThought ? t : stripOuterSpokenQuotes(t)
}

function stripOuterSpokenQuotes(text: string): string {
    const t = text.trim()
    const pairs: Array<[string, string]> = [
        ['"', '"'],
        ['“', '”'],
        ['「', '」'],
    ]
    for (const [open, close] of pairs) {
        if (t.startsWith(open) && t.endsWith(close) && t.length >= 3) {
            return t.slice(open.length, -close.length).trim()
        }
    }
    return t
}

function isThoughtText(text: string): boolean {
    const t = text.trim()
    return (
        (t.startsWith("'") && t.endsWith("'") && t.length >= 3) ||
        (t.startsWith('‘') && t.endsWith('’') && t.length >= 3) ||
        (t.startsWith('(') && t.endsWith(')') && t.length >= 3) ||
        (t.startsWith('『') && t.endsWith('』') && t.length >= 3)
    )
}

function isOrphanDialogueLine(text: string): boolean {
    const t = text.trim()
    if (
        (t.startsWith('"') && t.endsWith('"') && t.length >= 3) ||
        (t.startsWith('“') && t.endsWith('”') && t.length >= 3) ||
        (t.startsWith('「') && t.endsWith('」') && t.length >= 3) ||
        isThoughtText(t)
    ) {
        return true
    }
    // Also match bilingual orphan dialogue/thought: `"foreign..." (한국어 번역)`
    if ((t.endsWith(')') || t.endsWith('）')) && /^["“「'‘『]/.test(t)) {
        const split = splitTrailingParenthetical(t)
        if (split && isOrphanDialogueLine(split.main)) return true
    }
    return false
}

/**
 * r069: Splits quoted dialogue sentences inside narration paragraphs into standalone dialogue lines
 * while leaving titles (`『...』`), contractions (`don't`), HTML tags, and GTN markers intact.
 */
function splitInlineDialogueInLine(line: string): string[] {
    if (!line.includes('"') && !line.includes('“') && !line.includes('「')) return [line]
    if (line.includes('<') || line.includes('<!--GTN:')) return [line]
    const parts: string[] = []
    const re = /("[^"\n]{2,}[.!?…~—]"|“[^”\n]{2,}[.!?…~—]”|「[^」\n]{2,}[.!?…~—。」]」)/g
    let last = 0
    let matchCount = 0
    for (const m of line.matchAll(re)) {
        const idx = m.index ?? 0
        const before = line.slice(last, idx).trim()
        if (before) parts.push(before)
        parts.push(m[0].trim())
        last = idx + m[0].length
        matchCount++
    }
    if (matchCount === 0) return [line]
    const tail = line.slice(last).trim()
    if (tail) parts.push(tail)
    return parts
}

function makeTtsDotHtml(speakerName: string, lineText: string, enabled: boolean): string {
    if (!enabled) return ''
    const whoKey = normalizeRuleName(speakerName) || 'unknown'
    // Lightweight deterministic fingerprint for S2D.TTS matching
    let h = 0
    for (let i = 0; i < lineText.length; i++) h = ((h << 5) - h + lineText.charCodeAt(i)) | 0
    const fp = (h >>> 0).toString(36)
    return ` <span class="spark-tts spark-tts-who-${whoKey}" data-spark-tts-who="${whoKey}" data-spark-tts-fp="${fp}"></span>`
}

/**
 * Main Spark display decorator — runs inside `processScriptFull(..., 'editdisplay')` BEFORE
 * `risuChatParser` and BEFORE `editdisplay` regexes (including the 4 built-in Spark layout regexes).
 */
export function decorateSparkDisplay(text: string, ctx: SparkDisplayContext): string {
    if (!text) return text
    const cfg = resolveSparkConfigForBot(ctx.chaId, ctx.charName, ctx.charAltName)
    if (!cfg.enabled) return text

    // Avoid double-decorating if text already has Spark layout tokens
    if (text.includes(SKIN_TOKEN_OPEN) || text.includes('ssp-message')) return text

    const foreignClaims = computeForeignDisplayClaims(text, ctx.foreignEditDisplayScripts)
    const lines = text.split('\n')
    const outLines: string[] = []

    let offset = 0
    let htmlBlockDepth = 0
    let htmlBlockTag = ''
    let inCodeFence = false
    let blockIndex = 0

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        const lineStart = offset
        const lineEnd = offset + line.length
        offset = lineEnd + 1

        const trimmed = line.trim()

        // 1. Code fences (```)
        if (trimmed.startsWith('```')) {
            inCodeFence = !inCodeFence
            outLines.push(line)
            continue
        }
        if (inCodeFence) {
            outLines.push(line)
            continue
        }

        // 2. Multi-line HTML block tracking (fixes S2!)
        if (htmlBlockDepth > 0) {
            const closeRe = new RegExp(`</${htmlBlockTag}\\s*>`, 'gi')
            const openRe = new RegExp(`<${htmlBlockTag}\\b[^>]*>`, 'gi')
            const opens = (line.match(openRe) ?? []).length
            const closes = (line.match(closeRe) ?? []).length
            htmlBlockDepth = Math.max(0, htmlBlockDepth + opens - closes)
            outLines.push(line)
            continue
        }

        const openMatch = trimmed.match(HTML_BLOCK_OPEN_RE)
        if (openMatch) {
            const tag = openMatch[1].toLowerCase()
            if (!HTML_SELF_CLOSE_RE.test(trimmed)) {
                const closeRe = new RegExp(`</${tag}\\s*>`, 'gi')
                const openRe = new RegExp(`<${tag}\\b[^>]*>`, 'gi')
                const delta = (line.match(openRe) ?? []).length - (line.match(closeRe) ?? []).length
                if (delta > 0) {
                    htmlBlockTag = tag
                    htmlBlockDepth = delta
                }
            }
            outLines.push(line)
            continue
        }

        // 3. Preserve blank lines, headings, markdown lists/tables, single-line HTML, CBS/Scene tags, or foreign-claimed regions
        if (
            !trimmed ||
            HEADING_LINE_RE.test(line) ||
            LIST_OR_TABLE_RE.test(line) ||
            trimmed.startsWith('<!--') ||
            trimmed.startsWith('[Scene|') ||
            trimmed.startsWith('{{') ||
            (trimmed.startsWith('<') && trimmed.endsWith('>')) ||
            overlapsRange(lineStart, lineEnd, foreignClaims)
        ) {
            outLines.push(line)
            continue
        }

        // 4. Scene break
        if (SCENE_BREAK_RE.test(trimmed)) {
            outLines.push(`<div class="spark-scene-break"><span class="spark-scene-break-mark">✦</span></div>`)
            continue
        }

        // 5. POV marker
        const povMatch = trimmed.match(POV_LINE_RE)
        if (povMatch && povMatch[1].length <= 48) {
            const povName = povMatch[1].trim()
            outLines.push(
                `<div class="spark-pov-marker"><span class="spark-pov-marker-mark"></span><span class="spark-pov-marker-stem"></span><span class="spark-pov-marker-name">${povName}</span></div>`
            )
            continue
        }

        // 6. Theme-styled TIP box
        const tipMatch = trimmed.match(TIP_LINE_RE)
        if (tipMatch && cfg.parts.tipBox) {
            outLines.push(`<div class="spark-tip-box" data-spark-block="${blockIndex++}">${tipMatch[1].trim()}</div>`)
            continue
        }

        // 7. Named speaker cue line (`이름: "대사"` or `이름: '속마음'`)
        const cueMatch = line.match(CUE_LINE_RE)
        if (cueMatch && !trimmed.startsWith('http') && !trimmed.includes('://')) {
            const speaker = cueMatch[3].trim()
            const body = cueMatch[4].trim()
            const color = resolveSpeakerColor(speaker, ctx.roomKey, ctx.userName)
            const cueBg = hexToRgba(color, 0.22)
            const isChar = isCharSpeakerName(speaker, ctx.charName)
            const isUser = !isChar && isUserSpeakerName(speaker, ctx.userName)
            const roleClass = isChar ? ' spark-speaker-char' : (isUser ? ' spark-speaker-user' : '')
            const thought = isThoughtText(body)
            const cueKind = thought ? 'thought' : 'spoken'
            const bodyClass = thought
                ? 'spark-edit-cue spark-edit-cue-dialogue spark-edit-thought'
                : 'spark-edit-cue spark-edit-cue-dialogue spark-edit-spoken'
            const displayBody = renderBilingualDialogueBody(body, cfg.bilingualMode, thought)
            const tts = !thought ? makeTtsDotHtml(speaker, body, cfg.ttsDots) : ''
            const bIdx = blockIndex++
            outLines.push(
                `<span class="spark-edit-cue-label${roleClass}" data-spark-block="${bIdx}" style="--spark-accent:${color};--spark-cue-background:${cueBg}"><span class="spark-cue-spark" x-risu-cue-spark="${cueKind}"></span><span x-risu-cue-name="1">${speaker}</span>${tts}</span>` +
                `<span class="${bodyClass}" x-risu-cue-dialogue="1" x-risu-cue-kind="${cueKind}" data-spark-block="${bIdx}" style="--spark-accent:${color};--spark-cue-background:${cueBg}">${displayBody}</span>`
            )
            continue
        }

        // 8. Orphan dialogue / thought line
        if (isOrphanDialogueLine(trimmed)) {
            const thought = isThoughtText(trimmed)
            const cueKind = thought ? 'thought' : 'spoken'
            const displayBody = renderBilingualDialogueBody(trimmed, cfg.bilingualMode, thought)
            const bIdx = blockIndex++
            outLines.push(
                `<span class="spark-edit-cue spark-edit-cue-dialogue spark-edit-orphan ${thought ? 'spark-edit-thought' : 'spark-edit-spoken'}" x-risu-cue-dialogue="1" x-risu-cue-kind="${cueKind}" data-spark-block="${bIdx}">${displayBody}</span>`
            )
            continue
        }

        // 9. Narration line (with optional r069 splitInlineDialogue)
        const segments = cfg.splitInlineDialogue ? splitInlineDialogueInLine(line) : [line]
        const bIdx = blockIndex++
        if (segments.length === 1) {
            outLines.push(`<span class="spark-edit-narration" data-spark-block="${bIdx}">${line}</span>`)
        } else {
            const wrapped = segments.map((seg) => {
                if (isOrphanDialogueLine(seg)) {
                    return `<span class="spark-edit-orphan spark-edit-cue-dialogue" data-spark-block="${bIdx}">${seg}</span>`
                }
                return `<span class="spark-edit-narration" data-spark-block="${bIdx}">${seg}</span>`
            })
            outLines.push(wrapped.join('\n'))
        }
    }

    const skinValue = [cfg.skinId, ...cfg.offClasses].join(' ')
    const skinToken = `${SKIN_TOKEN_OPEN}${skinValue}${SKIN_TOKEN_CLOSE}\n`
    const avatarToken = buildAvatarTokenForRoom(ctx.charName, ctx.userName)

    return `${skinToken}${avatarToken}${outLines.join('\n')}`
}

// ------------------------------------------------------------------ S1: Source-Accurate Raw Block Resolution

export interface RawTapEditBlock {
    start: number
    end: number
    rawText: string
}

/**
 * Resolves a clicked DOM text block strictly against the TRUE RAW `msg.data` string.
 * - Counts offsets ONLY on `rawMsgData` (never on post-CBS `msgDisplay`!).
 * - Verifies exact match; if CBS (`{{user}}`, `{{getvar}}`) or duplicate occurrences make the target
 *   ambiguous, returns `null` so the caller safely opens the full-message editor (`bigEditor`)
 *   instead of ever corrupting `msg.data` (fixes S1!).
 */
export function resolveRawTapEditBlock(rawMsgData: string, clickedVisibleText: string): RawTapEditBlock | null {
    const cleanTarget = clickedVisibleText.replace(/\s+/g, ' ').trim()
    if (!cleanTarget || cleanTarget.length < 2) return null

    // 1. Exact single-occurrence line match in rawMsgData
    const lines = rawMsgData.split('\n')
    const matches: RawTapEditBlock[] = []
    let pos = 0
    for (const line of lines) {
        const start = pos
        const end = pos + line.length
        pos = end + 1
        const normLine = line.replace(/\s+/g, ' ').trim()
        if (!normLine) continue
        if (normLine === cleanTarget) {
            matches.push({ start, end, rawText: line })
            continue
        }
        // Check named speaker cue line (`이름: 대사` where user tapped either label or dialogue body)
        const cue = line.match(CUE_LINE_RE)
        if (cue) {
            const bodyNorm = cue[4].replace(/\s+/g, ' ').trim()
            if (bodyNorm === cleanTarget || cue[3].trim() === cleanTarget) {
                matches.push({ start, end, rawText: line })
            }
        }
    }

    if (matches.length === 1) {
        const m = matches[0]
        if (rawMsgData.slice(m.start, m.end) === m.rawText) {
            return m
        }
    }

    // 2. Fallback: exact unique substring match in rawMsgData (never guess if ambiguous!)
    const first = rawMsgData.indexOf(clickedVisibleText.trim())
    if (first >= 0) {
        const second = rawMsgData.indexOf(clickedVisibleText.trim(), first + 1)
        if (second < 0) {
            const rawText = clickedVisibleText.trim()
            return { start: first, end: first + rawText.length, rawText }
        }
    }

    // Ambiguous or CBS-transformed -> return null so caller opens full-message editor safely
    return null
}

export function applyVerifiedRawPatch(
    rawMsgData: string,
    block: RawTapEditBlock,
    replacement: string | null
): string | null {
    // Safety verification right before mutation (S1)
    if (rawMsgData.slice(block.start, block.end) !== block.rawText) {
        return null
    }
    const before = rawMsgData.slice(0, block.start)
    const after = rawMsgData.slice(block.end)
    if (replacement === null) {
        // Delete the block cleanly without leaving triple blank lines
        return (before.replace(/\n$/, '') + (after.startsWith('\n') ? after : '\n' + after)).replace(/^\n+/, '')
    }
    return before + replacement + after
}
