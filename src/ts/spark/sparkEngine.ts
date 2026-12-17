// MINIRisu Built-in Spark Display Engine (r070 + Module r057 lossless port)
// Runs INSIDE `ParseMarkdown` -> `processScriptFull(..., 'editdisplay')` so:
// - Other modules' editdisplay regexes (Ipari_Status, 간단 메시지, Homicipher, GigaTrans) & Markdown work 100%
// - Original Spark r070 quote registry (22 quote pairs), multiline cues, bilingual splitting
//   (`"foreign" (한국어)` / `'thought' (한국어)` / `"foreign"\n(한국어)` / inline split bilingual),
//   inline quote highlights (`.spark-inline-quote`), and S2D.TTS FNV-1a fingerprints work identically!
// - Source-accurate tap-to-edit verifies raw `msg.data` slices before patching and falls back safely.

import type { customscript } from '../storage/database.svelte'
import { splitNarrationIntoBreaths } from './sparkReadingMode.svelte'
import {
    isCharSpeakerName,
    isUserSpeakerName,
    normalizeName,
    resolveSparkConfigForBot,
    resolveSpeakerColor,
    resolveSpeakerDisplayName,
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
    breathSplit?: boolean
}

// ------------------------------------------------------------------ Quote Pair Registry (Exact r070!)

export interface QuotePairDef {
    open: string
    close: string
    alternates: readonly string[]
    kind: 'double' | 'single'
}

export interface MatchedQuotePair {
    open: string
    close: string
    kind: 'double' | 'single'
}

export const SPARK_QUOTE_PAIRS: readonly QuotePairDef[] = [
    { open: '“', close: '”', alternates: ['"', '＂', '❞', '“'], kind: 'double' },
    { open: '”', close: '”', alternates: ['“', '"', '＂'], kind: 'double' },
    { open: '„', close: '“', alternates: ['”', '"', '＂'], kind: 'double' },
    { open: '«', close: '»', alternates: ['"', '＂'], kind: 'double' },
    { open: '»', close: '«', alternates: ['"', '＂'], kind: 'double' },
    { open: '〝', close: '〞', alternates: ['〟', '"', '＂'], kind: 'double' },
    { open: '❝', close: '❞', alternates: ['”', '"', '＂'], kind: 'double' },
    { open: '＂', close: '＂', alternates: ['”', '"'], kind: 'double' },
    { open: '「', close: '」', alternates: ['｣'], kind: 'double' },
    { open: '｢', close: '｣', alternates: ['」'], kind: 'double' },
    { open: '《', close: '》', alternates: [], kind: 'double' },
    { open: '‘', close: '’', alternates: ["'", '＇', '❜', '‘'], kind: 'single' },
    { open: '’', close: '’', alternates: ['‘', "'", '＇'], kind: 'single' },
    { open: '‚', close: '‘', alternates: ['’', "'", '＇'], kind: 'single' },
    { open: '‹', close: '›', alternates: ["'", '＇'], kind: 'single' },
    { open: '›', close: '‹', alternates: ["'", '＇'], kind: 'single' },
    { open: '❛', close: '❜', alternates: ['’', "'", '＇'], kind: 'single' },
    { open: '＇', close: '＇', alternates: ['’', "'"], kind: 'single' },
    { open: '『', close: '』', alternates: [], kind: 'single' },
    { open: '〈', close: '〉', alternates: [], kind: 'single' },
    { open: '"', close: '"', alternates: ['”', '＂', '❞'], kind: 'double' },
    { open: "'", close: "'", alternates: ['’', '＇', '❜'], kind: 'single' },
]

const QUOTE_ENTITIES = new Map<string, string>([
    ['"', '&quot;'], ["'", '&#39;'], ['“', '&#8220;'], ['”', '&#8221;'],
    ['‘', '&#8216;'], ['’', '&#8217;'], ['「', '&#12300;'], ['」', '&#12301;'],
    ['『', '&#12302;'], ['』', '&#12303;'],
])

const QUOTE_CLOSING_CHARS = new Set(SPARK_QUOTE_PAIRS.flatMap((p) => [p.close, ...p.alternates]))
const QUOTE_OPENING_CHARS = new Set(SPARK_QUOTE_PAIRS.map((p) => p.open))
const QUOTE_OPEN_BOUNDARY = /[\s\p{Ps}\p{Pi}\p{Pd}]/u
const LATIN_OR_DIGIT = /[\p{Script=Latin}\p{N}]/u
const SPOKEN_QUOTE_END = /[.!?,…~\-—、。♥♡★☆♫♪\u2049\u203C]$/u

export function quotePairClass(pair: { open: string; close: string }): string {
    const encode = (val: string) => Array.from(val, (ch) => ch.codePointAt(0)!.toString(16)).join('-')
    return `spark-quote-pair-u${encode(pair.open)}-u${encode(pair.close)}`
}

function escapeText(value: string): string {
    let out = ''
    for (const ch of String(value)) {
        if (ch === '&') out += '&amp;'
        else if (ch === '<') out += '&lt;'
        else if (ch === '>') out += '&gt;'
        else out += QUOTE_ENTITIES.get(ch) ?? ch
    }
    return out
}

function isWordCharacter(ch?: string): boolean {
    return Boolean(ch && /[\p{Script=Latin}\p{N}_]/u.test(ch))
}

function isApostropheInsideWord(text: string, idx: number, quote: string): boolean {
    if (quote !== "'" && quote !== '’') return false
    return isWordCharacter(text[idx - 1]) && isWordCharacter(text[idx + 1])
}

function canOpenQuoteAt(text: string, idx: number, open: string): boolean {
    if (text[idx - 1] === '\\' || isApostropheInsideWord(text, idx, open)) return false
    if (!QUOTE_CLOSING_CHARS.has(open)) return true
    const before = text[idx - 1]
    const after = text[idx + open.length]
    return (!before || QUOTE_OPEN_BOUNDARY.test(before)) && Boolean(after) && !/\s/u.test(after)
}

function canCloseQuoteAt(text: string, idx: number, close: string): boolean {
    if (text[idx - 1] === '\\' || isApostropheInsideWord(text, idx, close)) return false
    if (!QUOTE_OPENING_CHARS.has(close)) return true
    const before = text[idx - 1]
    const after = text[idx + close.length]
    return Boolean(before) && !/\s/u.test(before) && !(after && LATIN_OR_DIGIT.test(after))
}

function closingQuoteCandidates(text: string, openLen: number, startIdx: number, close: string): number[] {
    const out: number[] = []
    for (let i = startIdx + openLen; i < text.length; i++) {
        if (!text.startsWith(close, i)) continue
        if (isApostropheInsideWord(text, i, close)) continue
        if (text[i - 1] === '\\') continue
        out.push(i)
    }
    return out
}

function findClosingQuote(
    text: string,
    pair: QuotePairDef,
    startIdx: number,
    preferLast = false,
): { index: number; close: string } | null {
    const preferred = closingQuoteCandidates(text, pair.open.length, startIdx, pair.close)
    if (preferred.length > 0) {
        return { index: preferLast ? preferred[preferred.length - 1] : preferred[0], close: pair.close }
    }
    for (const alt of pair.alternates) {
        const fb = closingQuoteCandidates(text, pair.open.length, startIdx, alt)
        if (fb.length > 0) {
            return { index: preferLast ? fb[fb.length - 1] : fb[0], close: alt }
        }
    }
    return null
}

export function findOuterQuote(body: string): { pair: MatchedQuotePair; openIndex: number; closeIndex: number } | null {
    const leadingLen = body.length - body.trimStart().length
    for (const pair of SPARK_QUOTE_PAIRS) {
        if (!body.startsWith(pair.open, leadingLen)) continue
        // First check if there is a trailing parenthetical translation after an earlier closing quote!
        // Example: `"Hello" (안녕)` where `preferLast` still finds the quote before `(안녕)`,
        // OR `"Hello (안녕)"` where the closing quote is at the end.
        // However, if the translation itself contains quotes like `"Hello" ("안녕")`, prefer the first valid outer quote whose tail is a parenthetical!
        const allCandidates: Array<{ index: number; close: string }> = []
        for (const c of [pair.close, ...pair.alternates]) {
            for (const idx of closingQuoteCandidates(body, pair.open.length, leadingLen, c)) {
                allCandidates.push({ index: idx, close: c })
            }
        }
        if (allCandidates.length === 0) continue
        allCandidates.sort((a, b) => a.index - b.index)

        // Check if any closing quote leaves ONLY a parenthetical tail (e.g. `"foreign" (번역)`)
        for (const cand of allCandidates) {
            if (cand.index <= leadingLen) continue
            const tail = body.slice(cand.index + cand.close.length).trim()
            if (tail && (tail.startsWith('(') || tail.startsWith('（')) && splitTrailingParenthetical(`x ${tail}`)?.main === 'x') {
                return {
                    pair: { open: pair.open, close: cand.close, kind: pair.kind },
                    openIndex: leadingLen,
                    closeIndex: cand.index,
                }
            }
        }

        const closing = findClosingQuote(body, pair, leadingLen, true)
        if (closing && closing.index > leadingLen) {
            return {
                pair: { open: pair.open, close: closing.close, kind: pair.kind },
                openIndex: leadingLen,
                closeIndex: closing.index,
            }
        }
    }
    return null
}

function findInlineQuote(
    text: string,
    from: number,
): { pair: MatchedQuotePair; openIndex: number; closeIndex: number } | null {
    for (let i = from; i < text.length; i++) {
        for (const pair of SPARK_QUOTE_PAIRS) {
            if (!text.startsWith(pair.open, i) || !canOpenQuoteAt(text, i, pair.open)) continue
            const lineEnd = text.indexOf('\n', i)
            const limit = lineEnd < 0 ? text.length : lineEnd
            let best: { close: string; closeIndex: number } | null = null
            for (const close of [pair.close, ...pair.alternates]) {
                for (let probe = i + pair.open.length; probe < limit && (!best || probe < best.closeIndex); probe++) {
                    if (!text.startsWith(close, probe) || !canCloseQuoteAt(text, probe, close)) continue
                    best = { close, closeIndex: probe }
                    break
                }
            }
            if (!best || !text.slice(i + pair.open.length, best.closeIndex).trim()) continue
            return {
                pair: { open: pair.open, close: best.close, kind: pair.kind },
                openIndex: i,
                closeIndex: best.closeIndex,
            }
        }
    }
    return null
}

function renderQuoteShell(content: string, pair: MatchedQuotePair, style = '', extraClass = ''): string {
    const cls = ['spark-quote-shell', `spark-quote-${pair.kind}`, quotePairClass(pair), extraClass]
        .filter(Boolean)
        .join(' ')
    const styleAttr = style ? ` style="${style}"` : ''
    return `<span class="${cls}"${styleAttr}>${content}</span>`
}

function findNextNestedPair(
    text: string,
    excludedPair: MatchedQuotePair | null,
): { pair: MatchedQuotePair; openIndex: number; closeIndex: number } | null {
    let winner: { pair: MatchedQuotePair; openIndex: number; closeIndex: number } | null = null
    for (const pair of SPARK_QUOTE_PAIRS) {
        if (excludedPair && pair.open === excludedPair.open && pair.close === excludedPair.close) continue
        for (let i = 0; i < text.length; i++) {
            if (!text.startsWith(pair.open, i) || !canOpenQuoteAt(text, i, pair.open)) continue
            const closing = findClosingQuote(text, pair, i, false)
            if (!closing) continue
            const matched: MatchedQuotePair = { open: pair.open, close: closing.close, kind: pair.kind }
            if (!winner || i < winner.openIndex) {
                winner = { pair: matched, openIndex: i, closeIndex: closing.index }
            }
            break
        }
    }
    return winner
}

function renderNestedQuotes(text: string, outerPair: MatchedQuotePair | null, hue = 215): string {
    const match = findNextNestedPair(text, outerPair)
    if (!match) return escapeText(text)
    const { pair, openIndex, closeIndex } = match
    const before = text.slice(0, openIndex)
    const inside = text.slice(openIndex + pair.open.length, closeIndex)
    const after = text.slice(closeIndex + pair.close.length)
    // Preserve original quote/bracket symbols literally while applying distinct nested tint + CSS
    const nestedHue = (hue + (pair.kind === 'single' ? 46 : 314)) % 360
    const nestedColor = `hsl(${nestedHue}, 70%, 84%)`
    const openEsc = escapeText(pair.open)
    const closeEsc = escapeText(pair.close)
    return (
        escapeText(before) +
        `<span class="spark-quote-nested spark-quote-nested-${pair.kind}" style="color:${nestedColor};--spark-nested-color:${nestedColor}">${openEsc}${renderNestedQuotes(inside, pair, nestedHue)}${closeEsc}</span>` +
        renderNestedQuotes(after, outerPair, hue)
    )
}

export function renderInlineQuotes(text: string, bilingualMode: string = 'parallel'): string {
    const mode = bilingualMode === 'original' || bilingualMode === 'translation' ? bilingualMode : 'parallel'
    let out = ''
    let cursor = 0
    for (let match = findInlineQuote(text, cursor); match; match = findInlineQuote(text, cursor)) {
        const { pair, openIndex, closeIndex } = match
        const afterQuote = closeIndex + pair.close.length
        const inner = text.slice(openIndex + pair.open.length, closeIndex)
        const trailing = matchTrailingBilingualParen(text, afterQuote, inner.trim())
        out += text.slice(cursor, openIndex)
        if (trailing) {
            const origSpan =
                `<span class="spark-inline-quote spark-inline-quote-${pair.kind} ${quotePairClass(pair)}">` +
                renderInlineQuotes(inner, mode) +
                '</span>'
            const transSpan = `<span class="spark-inline-bilingual-translation" x-risu-translation="1">(${escapeText(trailing.translation)})</span>`
            const visible = mode === 'original' ? origSpan : mode === 'translation' ? transSpan : `${origSpan} ${transSpan}`
            out += `<span class="spark-inline-bilingual spark-inline-bilingual-mode-${mode}" x-risu-bilingual="1" x-risu-bilingual-mode="${mode}">${visible}</span>`
            cursor = trailing.end
        } else {
            out +=
                `<span class="spark-inline-quote spark-inline-quote-${pair.kind} ${quotePairClass(pair)}">` +
                renderInlineQuotes(inner, mode) +
                '</span>'
            cursor = afterQuote
        }
    }
    return out + text.slice(cursor)
}

// ------------------------------------------------------------------ Avatar Card Token Builder (r070 exact!)

const AVATAR_MAIN_REF = 'main'
// Matches original 스파크 개인판.js r070: message index + timestamp hash so each message keeps a stable card across re-renders while regenerations re-roll!
const AVATAR_SEED_CBS = '{{hash::{{chat_index}}|{{messagetime}}}}'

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

const PROSE_QUOTE_CANARY = '그는 조용히 ‘안녕’ 하고 중얼거렸다.\n그녀가 “그래.” 하고 고개를 끄덕였다.'

export function isSparkOwnScript(s: Partial<customscript> | null | undefined): boolean {
    if (!s) return false
    const inPat = String(s.in ?? '')
    const outPat = String(s.out ?? '')
    return outPat.includes('ssp-message') || /spark-|ssp-|\uE000|\\uE000/u.test(inPat)
}

export function computeForeignDisplayClaims(text: string, scripts?: readonly customscript[]): SpanRange[] {
    if (!scripts || scripts.length === 0) return []
    const claims: SpanRange[] = []
    for (const s of scripts) {
        if (!s || s.type !== 'editdisplay' || !s.in) continue
        // Match original 스파크 개인판.js foreignScriptRecords: skip Spark readers and CBS-dependent patterns
        if (s.in.includes('{{') || s.flag?.includes('<cbs>')) continue
        if (isSparkOwnScript(s)) continue
        if (/^\^.*\[\\s\\S\]|^\^.*\[\\S\\s\]/u.test(s.in)) continue
        try {
            const rawFlag = s.ableFlag && s.flag ? s.flag : 'g'
            let safeFlag = rawFlag.replace(/<[^>]*>/g, '').replace(/[^dgimsuvy]/g, '')
            if (!safeFlag.includes('g')) safeFlag += 'g'
            const re = new RegExp(s.in, safeFlag)
            // Skip generic prose / quote styling regexes (e.g. 소악마 따옴표 정규식, 뷰익 일반 문장 검출)
            // so only structured syntax widgets (e.g. 간단 메세지 모듈, [SMS], 상태창) claim narration ranges!
            re.lastIndex = 0
            if (re.test(PROSE_QUOTE_CANARY)) continue
            re.lastIndex = 0
            for (const m of text.matchAll(re)) {
                if (!m[0] || m[0].includes('<') || m.index === undefined) continue
                if (m[0].length >= text.length) continue
                const leadNl = m[0].length - m[0].replace(/^[\r\n]+/, '').length
                const trailNl = m[0].length - m[0].replace(/[\r\n]+$/, '').length
                const coreStart = m.index + leadNl
                const coreEnd = m.index + m[0].length - trailNl
                if (coreEnd <= coreStart) continue
                const core = text.slice(coreStart, coreEnd)
                if (core.includes('\n')) continue
                claims.push([coreStart, coreEnd])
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

const HTML_BLOCK_OPEN_RE = /^<(div|section|article|aside|details|summary|table|thead|tbody|tr|style|script|blockquote|figure|ul|ol|pre|svg|iframe|form|header|footer|nav|main|lb-[\w-]+|ip-[\w-]+|imh-[\w-]+|status[\w-]*|GigaTrans)\b[^>]*>/i
const HTML_SELF_CLOSE_RE = /\/>\s*$/
// Paired control/data block opener with an identifier-style tag: `[SKIP_RECORD]`, `[skip_record]`, `[LOG-2: x]`,
// also wrapped in `**…**`. Only treated as a block when the matching `[/TAG]` actually exists ahead.
// Human-readable section headers (`[인상 깊은 장면]...[/인상 깊은 장면]`) are NOT blocks: only their marker lines are
// skipped, so the prose/dialogue inside still gets Spark styling (module regexes rely on that).
const BRACKET_BLOCK_OPEN_RE = /^\[([A-Za-z][A-Za-z0-9_-]*)(?::[^\]\r\n]*)?\]$/
const BRACKET_MARKER_LINE_RE = /^\[\/?[^\[\]\n\r<>]{1,48}\]$/
// A bracketed line ending like a sentence (`[조용한 정적이 흘렀다.]`) is narration, not a module marker.
const BRACKET_SENTENCE_END_RE = /[.!?。！？…~"”'’)）]\s*\]$/u

function stripMarkdownEmphasisWrap(s: string): string {
    return s.replace(/^(\*{1,3}|_{1,3})(\[[\s\S]*\])\1$/, '$2')
}

function isBracketMarkerLine(trimmed: string): boolean {
    const t = stripMarkdownEmphasisWrap(trimmed)
    if (!BRACKET_MARKER_LINE_RE.test(t)) return false
    if (t.startsWith('[/')) return true
    return !BRACKET_SENTENCE_END_RE.test(t)
}
const EMOJI_ATOM_SRC = String.raw`(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|[\u2600-\u27BF\u2B00-\u2BFF])(?:\uFE0F|\uFE0E|\p{Emoji_Modifier})*`
const EMOJI_LEAD_SRC = String.raw`${EMOJI_ATOM_SRC}(?:\u200D${EMOJI_ATOM_SRC})*`
const CUE_LINE_RE = new RegExp(
    String.raw`^([ \t]*)(?:(${EMOJI_LEAD_SRC})[ \t]*)?([^:\n\r<>：]{1,80}?)[ \t]*[:：][ \t]*([^\n\r]*)$`,
    'u',
)
const SCENE_BREAK_RE = /^[ \t]*(?:\*[ \t]*|(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|[✦✧❖◆◇✿❀★☆·•]{1,5}|═{3,})\r?$/u
const POV_LINE_RE = /^\s*(?:《\s*([^《》<>\n]{1,60}?)\s*(?:['’]s\s+[A-Za-z0-9][A-Za-z0-9 \t.\-–/]*)?\s*》|\[POV\s*[:|]\s*([^\]\n]{1,60}?)\])\s*$/iu
const TIP_LINE_RE = /^\s*(?:>\s*\[!TIP\]\s*|\[TIP\]\s*|💡\s*TIP\s*[:：]?\s*)(.+)$/i
const HEADING_LINE_RE = /^\s*#{1,6}\s+/
const STORY_HEADING_RE = /^(?:\s|\\?#)*(?:볼륨|Volume|Vol\.?|챕터|Chapter)(?:\s+[^:：\r\n]+)?\s*[:：]/iu
// Standalone bot asset trigger keys (e.g. `gojo.cozy`, `satoru.smile`, `bg.school.day`) must NEVER be wrapped in
// `<span class="spark-edit-narration">`, otherwise line-anchored bot asset replacement regexes fail to match them!
const ASSET_KEY_LINE_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+$/
const LIST_OR_TABLE_RE = /^\s*(?:[-*+]\s+|\d+[.)]\s+|\|.*\|)/

function hexToRgbTuple(hex: string): { r: number; g: number; b: number; hue: number } {
    const clean = hex.replace('#', '')
    const r = parseInt(clean.slice(0, 2), 16) || 184
    const g = parseInt(clean.slice(2, 4), 16) || 207
    const b = parseInt(clean.slice(4, 6), 16) || 242
    const rn = r / 255, gn = g / 255, bn = b / 255
    const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn)
    const d = max - min
    let hue = 0
    if (d > 0) {
        if (max === rn) hue = 60 * (((gn - bn) / d) % 6)
        else if (max === gn) hue = 60 * ((bn - rn) / d + 2)
        else hue = 60 * ((rn - gn) / d + 4)
    }
    if (hue < 0) hue += 360
    return { r, g, b, hue }
}

function mixWithWhite(hex: string, whiteWeight = 0.5): string {
    const { r, g, b } = hexToRgbTuple(hex)
    const ch = (v: number) => Math.round(v * (1 - whiteWeight) + 255 * whiteWeight).toString(16).padStart(2, '0')
    return `#${ch(r)}${ch(g)}${ch(b)}`.toUpperCase()
}

// ------------------------------------------------------------------ Bilingual Dialogue Parser & Renderer (Exact r070!)

export function splitTrailingParenthetical(raw: string): { main: string; parenthetical: string } | null {
    const text = String(raw ?? '').trim()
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
    const s = String(value)
    return {
        hangul: (s.match(/[\p{Script=Hangul}]/gu) ?? []).length,
        foreign: (s.match(/[\p{Script=Latin}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/gu) ?? []).length,
    }
}

export function orderBilingual(main: string, parenthetical: string): { original: string; translation: string } | null {
    const mc = scriptCounts(main)
    const pc = scriptCounts(parenthetical)
    const firstLetter = String(main).match(/[\p{L}\p{N}]/u)?.[0] ?? ''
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

export interface ParsedBilingual {
    original: string
    translation: string
    pair: MatchedQuotePair | null
    leading: string
}

export function parseBilingualBody(body: string): ParsedBilingual | null {
    const outer = findOuterQuote(body)
    if (outer) {
        const { pair, openIndex, closeIndex } = outer
        const spoken = body.slice(openIndex + pair.open.length, closeIndex).trim()
        const tail = body.slice(closeIndex + pair.close.length)
        const outsideSplit = splitTrailingParenthetical(`x${tail}`)
        if (outsideSplit?.main === 'x') {
            const unquotedPar = stripWrappingQuotes(outsideSplit.parenthetical)
            const ordered = orderBilingual(spoken, unquotedPar)
            if (ordered) return { ...ordered, pair, leading: body.slice(0, openIndex) }
        }
        if (!tail.trim()) {
            const insideSplit = splitTrailingParenthetical(spoken)
            if (insideSplit) {
                const ordered = orderBilingual(insideSplit.main, stripWrappingQuotes(insideSplit.parenthetical))
                if (ordered) return { ...ordered, pair, leading: body.slice(0, openIndex) }
            }
        }
        return null
    }
    const split = splitTrailingParenthetical(body)
    if (!split) return null
    const ordered = orderBilingual(stripWrappingQuotes(split.main), stripWrappingQuotes(split.parenthetical))
    return ordered ? { ...ordered, pair: null, leading: '' } : null
}

function stripWrappingQuotes(text: string): string {
    const t = text.trim()
    for (const p of SPARK_QUOTE_PAIRS) {
        for (const c of [p.close, ...p.alternates]) {
            if (t.startsWith(p.open) && t.endsWith(c) && t.length > p.open.length + c.length) {
                return t.slice(p.open.length, -c.length).trim()
            }
        }
    }
    return t
}

function renderQuotedContent(text: string, pair: MatchedQuotePair | null, accentColor: string, hue: number): string {
    if (!pair) return renderNestedQuotes(text, null, hue)
    return renderQuoteShell(renderNestedQuotes(text, pair, hue), pair, `--spark-quote-color:${accentColor}`)
}

// Annotated quotes (`"..." <!--tooltip-->`, e.g. Homicipher hover-cheat regexes):
// Original 스파크 개인판.js r033/r070 preserves the literal quote characters + trailing HTML comment untouched
// inside the Spark cue box so downstream module regexes reading `"..." <!--...-->` match cleanly!
const ANNOTATION_GAP_RE = /[ \t\u00A0]/u

export interface AnnotatedQuoteMatch {
    pair: MatchedQuotePair
    openIndex: number
    closeIndex: number
    end: number
}

function annotatedQuoteBefore(text: string, floor: number, commentStart: number): AnnotatedQuoteMatch | null {
    let quoteEnd = commentStart
    while (quoteEnd > floor && ANNOTATION_GAP_RE.test(text[quoteEnd - 1])) quoteEnd -= 1
    if (quoteEnd <= floor) return null
    const commentClose = text.indexOf('-->', commentStart + 4)
    if (commentClose < 0) return null
    const lineStart = Math.max(floor, text.lastIndexOf('\n', quoteEnd - 1) + 1)
    let best: AnnotatedQuoteMatch | null = null
    for (const pair of SPARK_QUOTE_PAIRS) {
        for (const close of [pair.close, ...pair.alternates]) {
            const closeIndex = quoteEnd - close.length
            if (closeIndex <= lineStart || !text.startsWith(close, closeIndex)) continue
            if (text[closeIndex - 1] === '\\' || isApostropheInsideWord(text, closeIndex, close)) continue
            for (let openIndex = closeIndex - pair.open.length; openIndex >= lineStart; openIndex -= 1) {
                if (!text.startsWith(pair.open, openIndex)) continue
                if (text[openIndex - 1] === '\\' || isApostropheInsideWord(text, openIndex, pair.open)) continue
                const closing = findClosingQuote(text.slice(0, quoteEnd), pair, openIndex, false)
                if (
                    closing?.index === closeIndex &&
                    closeIndex > openIndex + pair.open.length &&
                    (best === null || openIndex > best.openIndex)
                ) {
                    best = {
                        pair: { open: pair.open, close, kind: pair.kind },
                        openIndex,
                        closeIndex,
                        end: commentClose + 3,
                    }
                }
                break
            }
        }
    }
    return best
}

export function findAnnotatedQuote(text: string, from = 0): AnnotatedQuoteMatch | null {
    for (let commentStart = text.indexOf('<!--', from); commentStart >= 0; commentStart = text.indexOf('<!--', commentStart + 4)) {
        if (text.startsWith('<!--GTN:', commentStart)) continue
        const annotated = annotatedQuoteBefore(text, from, commentStart)
        if (annotated) return annotated
    }
    return null
}

export function renderBilingualDialogueBody(
    body: string,
    bilingualMode: string,
    _isThoughtFallback = false,
    accentColor = '#B8CFF2',
    hue = 215,
): string {
    const bilingual = parseBilingualBody(body)
    if (bilingual) {
        const mode = bilingualMode === 'original' || bilingualMode === 'translation' ? bilingualMode : 'parallel'
        const origHtml = `<span class="spark-bilingual-original" x-risu-original="1">${renderQuotedContent(bilingual.original, bilingual.pair, accentColor, hue)}</span>`
        const transHtml = `<span class="spark-bilingual-translation" x-risu-translation="1">${renderNestedQuotes(bilingual.translation, null, hue)}</span>`
        const visible = mode === 'original' ? origHtml : mode === 'translation' ? transHtml : origHtml + transHtml
        return escapeText(bilingual.leading) + `<span class="spark-bilingual spark-bilingual-mode-${mode}" x-risu-bilingual="1" x-risu-bilingual-mode="${mode}">${visible}</span>`
    }

    const annotated = findAnnotatedQuote(body)
    if (annotated) {
        const after = body.slice(annotated.end)
        const afterHtml = after.trim()
            ? `<span class="spark-cue-tail" x-risu-cue-tail="1">${escapeText(after)}</span>`
            : escapeText(after)
        return escapeText(body.slice(0, annotated.openIndex)) + body.slice(annotated.openIndex, annotated.end) + afterHtml
    }

    const outer = findOuterQuote(body)
    if (!outer) return escapeText(body)
    const { pair, openIndex, closeIndex } = outer
    const leading = body.slice(0, openIndex)
    const inside = body.slice(openIndex + pair.open.length, closeIndex)
    const tail = body.slice(closeIndex + pair.close.length)
    const quoteHtml = renderQuotedContent(inside, pair, accentColor, hue)
    const tailHtml = tail.trim() ? `<span class="spark-cue-tail" x-risu-cue-tail="1">${escapeText(tail)}</span>` : escapeText(tail)
    return escapeText(leading) + quoteHtml + tailHtml
}

function orphanQuoteOf(line: string): { pair: MatchedQuotePair; openIndex: number; closeIndex: number } | null {
    if (!line || line.includes('x-risu-cue=')) return null
    if (POV_LINE_RE.test(line)) return null
    const annotated = findAnnotatedQuote(line)
    const leadingLen = line.length - line.trimStart().length
    if (annotated && annotated.openIndex === leadingLen) {
        const tail = line.slice(annotated.end)
        if (!tail.trim() && line.slice(annotated.openIndex + annotated.pair.open.length, annotated.closeIndex).trim()) {
            return annotated
        }
    }
    const outer = findOuterQuote(line)
    if (!outer) return null
    const { pair, openIndex, closeIndex } = outer
    const tail = line.slice(closeIndex + pair.close.length)
    if (tail.trim() && !parseBilingualBody(line)) return null
    if (!line.slice(openIndex + pair.open.length, closeIndex).trim()) return null
    return outer
}

function isStandaloneParentheticalLine(line: string): string | null {
    const t = line.trim()
    if (!t) return null
    if ((t.startsWith('(') && t.endsWith(')')) || (t.startsWith('（') && t.endsWith('）'))) {
        const sp = splitTrailingParenthetical(`x ${t}`)
        if (sp?.main === 'x') return sp.parenthetical
    }
    return null
}

function hasUnclosedTrailingParen(body: string, closeQuoteEnd: number): boolean {
    const tail = body.slice(closeQuoteEnd).trimStart()
    if (!tail.startsWith('(') && !tail.startsWith('（')) return false
    const open = tail[0]
    const close = open === '(' ? ')' : '）'
    let depth = 0
    for (const ch of tail) {
        if (ch === open) depth++
        else if (ch === close) {
            depth--
            if (depth <= 0) return false
        }
    }
    return depth > 0
}

function isRealSpeakerCueMatch(cueMatch: RegExpMatchArray, nextLine?: string): boolean {
    const hasEmoji = Boolean(cueMatch[2] && cueMatch[2].trim())
    const speaker = cueMatch[3]?.trim() ?? ''
    const body = cueMatch[4]?.trim() ?? ''
    if (!speaker) return false
    if (STORY_HEADING_RE.test(cueMatch[0])) return false
    if (!body) {
        // Handle `👨 独歩:\n“謝るくらいなら…”` where the LLM broke line right after the colon!
        if (!hasEmoji || !nextLine) return false
        const nextTrim = nextLine.trimStart()
        return SPARK_QUOTE_PAIRS.some((p) => nextTrim.startsWith(p.open)) || nextTrim.startsWith('(') || nextTrim.startsWith('（')
    }
    if (hasEmoji) return true
    // Without a leading speaker emoji, forbid quote/bracket characters inside speaker names and require
    // the body to start with a quote or parenthetical so `장소: 도쿄` or `"안녕: 반가워"` never misfire!
    if (speaker.length > 48 || /[{}"'“”‘’「」『』[\]]/u.test(speaker)) return false
    return SPARK_QUOTE_PAIRS.some((p) => body.startsWith(p.open)) || body.startsWith('(') || body.startsWith('（')
}

// ------------------------------------------------------------------ S2D.TTS Exact FNV-1a Fingerprint Contract (r047+ / S2D.TTS 4.3.0+)

export function ttsLineFingerprint(line: string): string {
    const value = String(line ?? '').replace(/\s+/gu, '')
    let hash = 2166136261
    for (let i = 0; i < value.length; i++) {
        hash ^= value.charCodeAt(i)
        hash = Math.imul(hash, 16777619)
    }
    return (hash >>> 0).toString(36)
}

const TTS_NAME_EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu

export function ttsSpeakerKey(name: string): string {
    return String(name ?? '')
        .replace(TTS_NAME_EMOJI, '')
        .replace(/[*_`~"'「」『』【】〔〕()（）[\]]/g, '')
        .trim()
        .replace(/\s{2,}/g, ' ')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\s._\-·・]+/g, '')
}

function makeTtsDotHtml(speakerName: string, sourceText: string, enabled: boolean): string {
    if (!enabled) return ''
    const speaker = ttsSpeakerKey(speakerName)
    if (!speaker) return ''
    const lines = String(sourceText ?? '').split('\n')
    const first = lines.find((l) => l.trim())
    if (!first) return ''
    return `<span class="spark-tts spark-tts-line-${ttsLineFingerprint(first)} spark-tts-rows-${lines.length} spark-tts-who-${ttsLineFingerprint(speaker)}" aria-hidden="true"></span>`
}

// ------------------------------------------------------------------ r069 Inline Dialogue Splitter (Bilingual-Safe!)

interface SplitSegment {
    kind: 'text' | 'quote'
    text: string
    pair?: MatchedQuotePair
}

function matchTrailingBilingualParen(
    raw: string,
    afterQuoteIndex: number,
    spokenInner: string,
): { end: number; translation: string } | null {
    if (!spokenInner) return null
    const restAfterQuote = raw.slice(afterQuoteIndex)
    const leadingParenMatch = restAfterQuote.match(/^[ \t]*([（(])/u)
    if (!leadingParenMatch) return null
    const openParen = leadingParenMatch[1]
    const closeParen = openParen === '(' ? ')' : '）'
    const parenStartInRest = restAfterQuote.indexOf(openParen)
    let depth = 0
    let parenEndInRest = -1
    for (let k = parenStartInRest; k < restAfterQuote.length; k++) {
        if (restAfterQuote[k] === openParen) depth++
        else if (restAfterQuote[k] === closeParen) {
            depth--
            if (depth === 0) {
                parenEndInRest = k
                break
            }
        }
    }
    if (parenEndInRest <= parenStartInRest) return null
    const parContent = restAfterQuote.slice(parenStartInRest + 1, parenEndInRest).trim()
    const ordered = orderBilingual(spokenInner, stripWrappingQuotes(parContent))
    if (!ordered) return null
    return { end: afterQuoteIndex + parenEndInRest + 1, translation: ordered.translation }
}

function splitInlineDialogueInLine(raw: string): SplitSegment[] | null {
    if (raw.includes('<') || raw.includes('<!--GTN:')) return null
    const parts: SplitSegment[] = []
    let cursor = 0
    for (let match = findInlineQuote(raw, cursor); match; match = findInlineQuote(raw, cursor)) {
        const { pair, openIndex, closeIndex } = match
        let end = closeIndex + pair.close.length
        const labelled = /[:：]$/u.test(raw.slice(0, openIndex).trimEnd())
        const spokenInner = raw.slice(openIndex + pair.open.length, closeIndex).trim()
        const trailingBilingual = !labelled ? matchTrailingBilingualParen(raw, end, spokenInner) : null

        if (!labelled && (SPOKEN_QUOTE_END.test(spokenInner) || trailingBilingual !== null)) {
            if (trailingBilingual) {
                end = trailingBilingual.end
            }

            parts.push({ kind: 'text', text: raw.slice(cursor, openIndex) })
            parts.push({ kind: 'quote', text: raw.slice(openIndex, end), pair })
            cursor = end
        } else {
            parts.push({ kind: 'text', text: raw.slice(cursor, end) })
            cursor = end
        }
    }
    if (!parts.some((p) => p.kind === 'quote')) return null
    parts.push({ kind: 'text', text: raw.slice(cursor) })

    const merged: SplitSegment[] = []
    for (const part of parts) {
        const last = merged[merged.length - 1]
        if (part.kind === 'text' && last?.kind === 'text') last.text += part.text
        else merged.push({ ...part })
    }
    return merged
}

// ------------------------------------------------------------------ GigaTrans Original-Text Star Toggle (r042/r070 exact!)

function gtChecksum(bytes: Uint8Array): string {
    let hash = 5381
    for (const byte of bytes) {
        hash = (hash * 33 + byte) % 2147483647
    }
    return String(hash)
}

const GTN_INLINE_BLOCK_RE = /^(\s*)(<!--GTN:(\d+):(\d+):(\d+)-->)([\s\S]*?)(<!--\/GTN-->)(\s*)$/u

function extractGigaTransArchiveBytes(text: string): { bytes: Uint8Array; archiveStart: number } | null {
    if (!text.includes('<!--GTN:')) return null
    const m = /<GigaTrans>\r?\n([\s\S]*?)\r?\n<\/GigaTrans>/u.exec(text)
    if (!m || m.index === undefined) return null
    return {
        bytes: new TextEncoder().encode(m[1]),
        archiveStart: m.index,
    }
}

function decodeGigaTransOriginal(
    fromStr: string,
    toStr: string,
    checksumStr: string,
    archiveBytes: Uint8Array | null,
): string | null {
    if (!archiveBytes) return null
    const from = Number(fromStr)
    const to = Number(toStr)
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from || to > archiveBytes.length) {
        return null
    }
    const slice = archiveBytes.slice(from - 1, to)
    if (gtChecksum(slice) !== checksumStr) return null
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(slice)
    } catch {
        return null
    }
}

function renderGigaTransStarHtml(original: string | null): string {
    if (original === null) return ''
    return `<label class="spark-gt-original" aria-label="원문 보기"><input type="checkbox" class="spark-gt-check"><span class="spark-gt-toggle">✦</span><span class="spark-gt-original-text">${escapeText(original)}</span></label>`
}

function buildLayoutClassTokens(cfg: ReturnType<typeof resolveSparkConfigForBot>): string[] {
    const extra: string[] = []
    if (!cfg.layout.showCharAvatar) extra.push('ssp-hide-char-avatar')
    if (!cfg.layout.showUserAvatar) extra.push('ssp-hide-user-avatar')
    if (cfg.layout.avatarFocus === 'center') extra.push('ssp-focus-center')
    else if (cfg.layout.avatarFocus === 'top') extra.push('ssp-focus-top')
    if (cfg.layout.pcViewRail) extra.push('ssp-rail-on')
    return extra
}

/**
 * Main Spark display decorator — runs inside `processScriptFull(..., 'editdisplay')` BEFORE
 * `risuChatParser` and BEFORE `editdisplay` regexes (including the 4 built-in Spark layout regexes).
 */
export function decorateSparkDisplay(text: string, ctx: SparkDisplayContext): string {
    if (!text) return text
    const cfg = resolveSparkConfigForBot(ctx.chaId, ctx.charName, ctx.charAltName)
    if (!cfg.enabled) return text

    const skinValue = [cfg.skinId, ...cfg.offClasses, ...buildLayoutClassTokens(cfg)].join(' ')
    const skinToken = `${SKIN_TOKEN_OPEN}${skinValue}${SKIN_TOKEN_CLOSE}\n`

    // If a still-loaded legacy Spark plugin already decorated the body, DO NOT bail out with stale skin!
    // Replace its leading `<!--ssp-skin...-->` token with the fresh built-in Spark skin & part classes!
    if (text.includes(SKIN_TOKEN_OPEN)) {
        const start = text.indexOf(SKIN_TOKEN_OPEN)
        const end = text.indexOf(SKIN_TOKEN_CLOSE, start + SKIN_TOKEN_OPEN.length)
        if (end >= 0) {
            const afterClose = text[end + SKIN_TOKEN_CLOSE.length] === '\n'
                ? end + SKIN_TOKEN_CLOSE.length + 1
                : end + SKIN_TOKEN_CLOSE.length
            return text.slice(0, start) + skinToken + text.slice(afterClose)
        }
        return text
    }
    if (text.includes('ssp-message')) return text

    // Normalize CRLF -> LF so line-end anchored patterns (`CUE_LINE_RE`, `TIP_LINE_RE`, quote boundary checks) never fail on `\r`
    text = text.replace(/\r\n?/g, '\n')

    const gtnArchive = extractGigaTransArchiveBytes(text)
    const foreignClaims = computeForeignDisplayClaims(text, ctx.foreignEditDisplayScripts)
    const lines = text.split('\n')
    const lineStarts: number[] = []
    {
        let pos = 0
        for (const l of lines) {
            lineStarts.push(pos)
            pos += l.length + 1
        }
    }

    const outLines: string[] = []
    let htmlBlockDepth = 0
    let htmlBlockTag = ''
    let bracketCloseTag = ''
    let inCodeFence = false
    let blockIndex = 0

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        const lineStart = lineStarts[i]
        const lineEnd = lineStart + line.length
        const trimmed = line.trim()

        // 1. Code fences (``` or ~~~)
        if (/^[ \t]{0,3}(`{3,}|~{3,})/.test(line)) {
            inCodeFence = !inCodeFence
            outLines.push(line)
            continue
        }
        if (inCodeFence) {
            outLines.push(line)
            continue
        }

        // 1.5. Bracket control blocks (e.g. `[SKIP_RECORD]...[/SKIP_RECORD]`, `[LBDATA START]...[LBDATA END]`)
        if (bracketCloseTag) {
            outLines.push(line)
            if (trimmed === bracketCloseTag || trimmed.includes(bracketCloseTag)) {
                bracketCloseTag = ''
            }
            continue
        }
        // Protect Lightboard `--- \n [LBDATA START] ... [LBDATA END] \n ---` including its leading & trailing `---` lines! (r049)
        if (
            SCENE_BREAK_RE.test(trimmed) &&
            i + 1 < lines.length &&
            lines[i + 1].trim() === '[LBDATA START]' &&
            lines.slice(i + 2).some((ahead) => ahead.trim() === '[LBDATA END]')
        ) {
            outLines.push(line)
            continue
        }
        if (trimmed === '[LBDATA START]' && lines.slice(i + 1).some((ahead) => ahead.trim() === '[LBDATA END]')) {
            let lbEndIdx = i + 1
            while (lbEndIdx < lines.length && lines[lbEndIdx].trim() !== '[LBDATA END]') lbEndIdx++
            for (let k = i; k <= Math.min(lbEndIdx, lines.length - 1); k++) {
                outLines.push(lines[k])
            }
            i = Math.min(lbEndIdx, lines.length - 1)
            if (i + 1 < lines.length && SCENE_BREAK_RE.test(lines[i + 1].trim())) {
                i += 1
                outLines.push(lines[i])
            }
            continue
        }
        const bracketOpen = stripMarkdownEmphasisWrap(trimmed).match(BRACKET_BLOCK_OPEN_RE)
        if (bracketOpen) {
            const closeMarker = `[/${bracketOpen[1].trim()}]`
            if (lines.slice(i + 1).some((ahead) => ahead.trim() === closeMarker || ahead.includes(closeMarker))) {
                bracketCloseTag = closeMarker
                outLines.push(line)
                continue
            }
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
                    // Guard against unclosed/void-like custom tags (e.g. `<imh-now ...>` or truncated tags):
                    // only enter multi-line HTML block protection if a matching `</tag>` actually exists ahead!
                    const aheadCloseRe = new RegExp(`</${tag}\\s*>`, 'i')
                    const hasCloseAhead = lines.slice(i + 1).some((ahead) => aheadCloseRe.test(ahead))
                    if (hasCloseAhead) {
                        htmlBlockTag = tag
                        htmlBlockDepth = delta
                    }
                }
            }
            outLines.push(line)
            continue
        }

        // 2.5. GigaTrans `<!--GTN:from:to:checksum-->...<!--/GTN-->` paragraph support (r042 + r044 + r070!):
        //      - Scene breaks & POV markers inside GTN render cleanly.
        //      - Narration inside GTN NEVER splits inline dialogue (r070) and attaches `✦` original-text star toggle when archive matches!
        if (trimmed.startsWith('<!--GTN:')) {
            let gtnChunk = line
            let gtnEndIdx = i
            if (!gtnChunk.includes('<!--/GTN-->')) {
                for (let probe = i + 1; probe < lines.length && probe <= i + 20; probe++) {
                    gtnChunk += `\n${lines[probe]}`
                    if (lines[probe].includes('<!--/GTN-->')) {
                        gtnEndIdx = probe
                        break
                    }
                }
            }
            const gtnMatch = (!gtnArchive || lineStart < gtnArchive.archiveStart)
                ? gtnChunk.match(GTN_INLINE_BLOCK_RE)
                : null
            if (gtnMatch) {
                i = gtnEndIdx
                const [, leadWs, openComment, fromStr, toStr, sumStr, innerRaw, closeComment, trailWs] = gtnMatch
                const innerTrim = innerRaw.trim()
                if (!innerTrim) {
                    outLines.push(gtnChunk)
                    continue
                }
                if (SCENE_BREAK_RE.test(innerTrim)) {
                    outLines.push(`${leadWs}${openComment}\n<div class="spark-scene-break" x-risu-cue="scene-break" aria-hidden="true"><span class="spark-scene-break-mark">✦</span></div>\n${closeComment}${trailWs}`)
                    continue
                }
                const gtnPov = innerTrim.match(POV_LINE_RE)
                if (gtnPov) {
                    const povName = (gtnPov[1] || gtnPov[2] || '').trim()
                    if (povName && povName.length <= 60) {
                        outLines.push(
                            `${leadWs}${openComment}\n<div class="spark-pov-marker" x-risu-cue="pov-marker">` +
                            `<span class="spark-pov-marker-mark" aria-hidden="true"></span>` +
                            `<span class="spark-pov-marker-name">${escapeText(povName)}</span>` +
                            `<span class="spark-pov-marker-stem" aria-hidden="true"></span>` +
                            `</div>\n${closeComment}${trailWs}`,
                        )
                        continue
                    }
                }
                // r070: GTN translated paragraphs are NEVER split by splitInlineDialogue!
                const originalText = decodeGigaTransOriginal(fromStr, toStr, sumStr, gtnArchive?.bytes ?? null)
                const starHtml = renderGigaTransStarHtml(originalText)
                const bIdx = blockIndex++
                const cleanInner = dropStrayClosingTags(innerTrim)
                const decoratedInner = cleanInner.includes('<') ? cleanInner : renderInlineQuotes(cleanInner, cfg.bilingualMode)
                outLines.push(
                    `${leadWs}${openComment}<span class="spark-edit-narration" data-spark-block="${bIdx}">${decoratedInner}</span>${starHtml}${closeComment}${trailWs}`,
                )
                continue
            }
        }

        // 3. Preserve blank lines, headings, markdown lists/tables, single-line HTML, CBS/Scene/bracket tags,
        //    or bracketed widget lines claimed by a structured foreign module (e.g. `[SMS] 카즈키: ...`)
        if (
            !trimmed ||
            HEADING_LINE_RE.test(line) ||
            STORY_HEADING_RE.test(trimmed) ||
            ASSET_KEY_LINE_RE.test(trimmed) ||
            LIST_OR_TABLE_RE.test(line) ||
            trimmed.startsWith('<!--') ||
            trimmed.startsWith('[Scene|') ||
            trimmed.startsWith('{{') ||
            (isBracketMarkerLine(trimmed) && !POV_LINE_RE.test(trimmed) && !TIP_LINE_RE.test(trimmed)) ||
            (trimmed.startsWith('<') && trimmed.endsWith('>')) ||
            (trimmed.startsWith('[') && overlapsRange(lineStart, lineEnd, foreignClaims))
        ) {
            outLines.push(line)
            continue
        }

        // 4. Scene break
        if (SCENE_BREAK_RE.test(trimmed)) {
            outLines.push(`\n<div class="spark-scene-break" x-risu-cue="scene-break" aria-hidden="true"><span class="spark-scene-break-mark">✦</span></div>\n`)
            continue
        }

        // 5. POV marker (`《시노자키's 3rd-Person ...》` or `[POV: ...]`)
        const povMatch = trimmed.match(POV_LINE_RE)
        if (povMatch) {
            const povName = (povMatch[1] || povMatch[2] || '').trim()
            if (povName && povName.length <= 60) {
                outLines.push(
                    `\n<div class="spark-pov-marker" x-risu-cue="pov-marker">` +
                    `<span class="spark-pov-marker-mark" aria-hidden="true"></span>` +
                    `<span class="spark-pov-marker-name">${escapeText(povName)}</span>` +
                    `<span class="spark-pov-marker-stem" aria-hidden="true"></span>` +
                    `</div>\n`
                )
                continue
            }
        }

        // 6. Theme-styled TIP box
        const tipMatch = trimmed.match(TIP_LINE_RE)
        if (tipMatch && cfg.parts.tipBox) {
            outLines.push(`<div class="spark-tip-box" data-spark-block="${blockIndex++}">${escapeText(tipMatch[1].trim())}</div>`)
            continue
        }

        // 7. Named speaker cue (`💬 이름: "대사"`, `👨 独歩:\n"대사"`, or `이름: '속마음'`, including multiline quotes & next-line `(번역)`)
        const cueMatch = line.match(CUE_LINE_RE)
        if (cueMatch && !trimmed.startsWith('http') && !trimmed.includes('://') && isRealSpeakerCueMatch(cueMatch, lines[i + 1])) {
            const indent = cueMatch[1] ?? ''
            const speaker = cueMatch[3].trim()
            let body = cueMatch[4]
            let endIdx = i
            if (!body.trim() && i + 1 < lines.length) {
                body = lines[i + 1]
                endIdx = i + 1
            }

            const bodyTrimStart = body.trimStart()
            const beginsWithQuote = SPARK_QUOTE_PAIRS.some((p) => bodyTrimStart.startsWith(p.open))
            if (beginsWithQuote) {
                let outerCheck = findOuterQuote(body)
                const needsMoreLines = () =>
                    !outerCheck || hasUnclosedTrailingParen(body, outerCheck.closeIndex + outerCheck.pair.close.length)

                if (needsMoreLines()) {
                    for (let probe = endIdx + 1; probe < lines.length && probe <= i + 14; probe++) {
                        if (!lines[probe].trim()) break
                        const probeCue = lines[probe].match(CUE_LINE_RE)
                        if (probeCue && isRealSpeakerCueMatch(probeCue, lines[probe + 1])) break
                        body = `${body}\n${lines[probe]}`
                        endIdx = probe
                        outerCheck = findOuterQuote(body)
                        if (!needsMoreLines()) break
                    }
                }
            }
            // Also merge an immediately following standalone `(한국어 번역)` line into the bilingual cue!
            if (endIdx + 1 < lines.length && !parseBilingualBody(body)) {
                const nextPar = isStandaloneParentheticalLine(lines[endIdx + 1])
                if (nextPar) {
                    const mergedTry = `${body} (${nextPar})`
                    if (parseBilingualBody(mergedTry)) {
                        body = mergedTry
                        endIdx += 1
                    }
                }
            }

            const fullRawBlock = lines.slice(i, endIdx + 1).join('\n')
            i = endIdx

            const color = resolveSpeakerColor(speaker, ctx.roomKey, ctx.userName)
            const { r, g, b, hue } = hexToRgbTuple(color)
            const labelText = mixWithWhite(color, 0.5)
            const outerQuote = findAnnotatedQuote(body) ?? findOuterQuote(body)
            const isThought = outerQuote ? outerQuote.pair.kind === 'single' : (bodyTrimStart.startsWith('(') || bodyTrimStart.startsWith('（'))
            const cueKind = isThought ? 'thought' : 'dialogue'
            const cueBg = `rgba(${r},${g},${b},${isThought ? 0.065 : 0.15})`
            const shownSpeaker = resolveSpeakerDisplayName(speaker)
            const isChar =
                isCharSpeakerName(speaker, ctx.charName) ||
                (ctx.charAltName ? isCharSpeakerName(speaker, ctx.charAltName) : false) ||
                (shownSpeaker !== speaker && isCharSpeakerName(shownSpeaker, ctx.charName))
            const isUser = !isChar && (isUserSpeakerName(speaker, ctx.userName) || (shownSpeaker !== speaker && isUserSpeakerName(shownSpeaker, ctx.userName)))
            const roleClass = isChar ? ' spark-speaker-char' : (isUser ? ' spark-speaker-user' : '')
            const bodyClass = isThought
                ? 'spark-edit-cue spark-edit-cue-dialogue spark-edit-thought'
                : 'spark-edit-cue spark-edit-cue-dialogue spark-edit-spoken'
            const displayBody = renderBilingualDialogueBody(dropStrayClosingTags(body), cfg.bilingualMode, isThought, color, hue)
            const tts = !isThought ? makeTtsDotHtml(speaker, fullRawBlock, cfg.ttsDots) : ''
            const bIdx = blockIndex++

            outLines.push(
                `${indent}<span class="spark-edit-cue-label${roleClass}" data-spark-block="${bIdx}" style="--spark-label-text:${labelText};--spark-accent:${color}"><span class="spark-cue-spark" x-risu-cue-spark="${cueKind}"></span><span x-risu-cue-name="1">${escapeText(shownSpeaker)}</span>${tts}</span>` +
                `<span class="${bodyClass}" x-risu-cue-dialogue="1" x-risu-cue-kind="${cueKind}" data-spark-block="${bIdx}" style="--spark-accent:${color};--spark-cue-background:${cueBg};--spark-cue-text:#F8FAFC">${displayBody}</span>`
            )
            continue
        }

        // 8. Orphan dialogue / thought (single-line, multiline quote, or quote + next-line `(한국어 번역)`)
        const startsWithQuote = SPARK_QUOTE_PAIRS.some((p) => trimmed.startsWith(p.open))
        if (startsWithQuote) {
            let rawOrphan = line
            let endIdx = i
            let outer = orphanQuoteOf(rawOrphan)
            if (!outer && !findOuterQuote(rawOrphan)) {
                for (let probe = i + 1; probe < lines.length && probe <= i + 12; probe++) {
                    if (!lines[probe].trim() || CUE_LINE_RE.test(lines[probe])) break
                    const candidate = `${rawOrphan}\n${lines[probe]}`
                    if (findOuterQuote(candidate)) {
                        rawOrphan = candidate
                        outer = orphanQuoteOf(rawOrphan)
                        if (outer) endIdx = probe
                        break
                    }
                    rawOrphan = candidate
                }
            }
            if (outer && endIdx + 1 < lines.length && !parseBilingualBody(rawOrphan)) {
                const nextPar = isStandaloneParentheticalLine(lines[endIdx + 1])
                if (nextPar) {
                    const mergedTry = `${rawOrphan} (${nextPar})`
                    const mergedOuter = orphanQuoteOf(mergedTry)
                    if (mergedOuter && parseBilingualBody(mergedTry)) {
                        rawOrphan = mergedTry
                        outer = mergedOuter
                        endIdx += 1
                    }
                }
            }
            if (outer) {
                i = endIdx
                const isThought = outer.pair.kind === 'single'
                const cueKind = isThought ? 'thought' : 'dialogue'
                const indent = rawOrphan.slice(0, outer.openIndex)
                const bIdx = blockIndex++

                // If Jeongmin configured a Default Speaker ("화자 없는 대사의 기본 주연 이름") for this bot,
                // promote the orphan quote into that speaker's named cue box with speaker color & role styling!
                if (cfg.defaultSpeaker) {
                    const speaker = cfg.defaultSpeaker
                    const shownSpeaker = resolveSpeakerDisplayName(speaker)
                    const color = resolveSpeakerColor(speaker, ctx.roomKey, ctx.userName)
                    const { r, g, b, hue } = hexToRgbTuple(color)
                    const labelText = mixWithWhite(color, 0.5)
                    const cueBg = `rgba(${r},${g},${b},${isThought ? 0.065 : 0.15})`
                    const isChar =
                        isCharSpeakerName(speaker, ctx.charName) ||
                        (ctx.charAltName ? isCharSpeakerName(speaker, ctx.charAltName) : false)
                    const isUser = !isChar && isUserSpeakerName(speaker, ctx.userName)
                    const roleClass = isChar ? ' spark-speaker-char' : (isUser ? ' spark-speaker-user' : '')
                    const bodyClass = isThought
                        ? 'spark-edit-cue spark-edit-cue-dialogue spark-edit-thought'
                        : 'spark-edit-cue spark-edit-cue-dialogue spark-edit-spoken'
                    const displayBody = renderBilingualDialogueBody(rawOrphan.slice(outer.openIndex), cfg.bilingualMode, isThought, color, hue)
                    const tts = !isThought ? makeTtsDotHtml(speaker, rawOrphan, cfg.ttsDots) : ''
                    outLines.push(
                        `${escapeText(indent)}<span class="spark-edit-cue-label${roleClass}" data-spark-block="${bIdx}" style="--spark-label-text:${labelText};--spark-accent:${color}"><span class="spark-cue-spark" x-risu-cue-spark="${cueKind}"></span><span x-risu-cue-name="1">${escapeText(shownSpeaker)}</span>${tts}</span>` +
                        `<span class="${bodyClass}" x-risu-cue-dialogue="1" x-risu-cue-kind="${cueKind}" data-spark-block="${bIdx}" style="--spark-accent:${color};--spark-cue-background:${cueBg};--spark-cue-text:#F8FAFC">${displayBody}</span>`
                    )
                    continue
                }

                const displayBody = renderBilingualDialogueBody(rawOrphan.slice(outer.openIndex), cfg.bilingualMode, isThought, '#B8CFF2', 215)
                outLines.push(
                    `${escapeText(indent)}<span class="spark-edit-cue spark-edit-cue-dialogue spark-edit-orphan ${isThought ? 'spark-edit-thought' : 'spark-edit-spoken'}" x-risu-cue-orphan="${cueKind}" x-risu-cue-dialogue="1" x-risu-cue-kind="${cueKind}" data-spark-block="${bIdx}">${displayBody}</span>`
                )
                continue
            }
        }

        // 9. Narration line — yield to structured foreign widget regexes ONLY on narration (matches 스파크 개인판.js annotateEditableNarrationParagraphs!)
        if (overlapsRange(lineStart, lineEnd, foreignClaims)) {
            outLines.push(line)
            continue
        }

        // Keep the whole line inside Spark's tappable span (see dropStrayClosingTags).
        const shownLine = dropStrayClosingTags(line)
        const splitParts = cfg.splitInlineDialogue ? splitInlineDialogueInLine(shownLine) : null
        if (!splitParts) {
            const breaths = ctx.breathSplit ? splitNarrationIntoBreaths(shownLine) : [shownLine]
            const renderedBreaths = breaths.map((br) => {
                const bIdx = blockIndex++
                const decorated = br.includes('<') ? br : renderInlineQuotes(br, cfg.bilingualMode)
                return `<span class="spark-edit-narration${breaths.length > 1 ? ' spark-breath-chunk' : ''}" data-spark-block="${bIdx}">${decorated}</span>`
            })
            outLines.push(renderedBreaths.join('\n\n'))
        } else {
            const pieces: string[] = []
            for (let pIdx = 0; pIdx < splitParts.length; pIdx++) {
                const part = splitParts[pIdx]
                if (part.kind === 'text') {
                    const t = part.text.trim()
                    const betweenQuotes = splitParts[pIdx - 1]?.kind === 'quote' && splitParts[pIdx + 1]?.kind === 'quote'
                    if (t && !(betweenQuotes && /^[,，、·]+$/u.test(t))) {
                        const subBreaths = ctx.breathSplit ? splitNarrationIntoBreaths(t) : [t]
                        for (const sb of subBreaths) {
                            const bIdx = blockIndex++
                            pieces.push(`<span class="spark-edit-narration spark-split-part" data-spark-block="${bIdx}">${renderInlineQuotes(sb, cfg.bilingualMode)}</span>`)
                        }
                    }
                } else {
                    const bIdx = blockIndex++
                    const isThought = part.pair?.kind === 'single'
                    const cueKind = isThought ? 'thought' : 'dialogue'
                    const displayBody = renderBilingualDialogueBody(part.text, cfg.bilingualMode, isThought, '#B8CFF2', 215)
                    pieces.push(
                        `<span class="spark-edit-cue spark-edit-cue-dialogue spark-edit-orphan ${isThought ? 'spark-edit-thought' : 'spark-edit-spoken'} spark-split-quote" x-risu-cue-orphan="${cueKind}" x-risu-cue-dialogue="1" x-risu-cue-kind="${cueKind}" data-spark-block="${bIdx}">${displayBody}</span>`
                    )
                }
            }
            outLines.push(pieces.join('\n\n'))
        }
    }

    const avatarToken = buildAvatarTokenForRoom(ctx.charName, ctx.userName)
    return `${skinToken}${avatarToken}${outLines.join('\n')}`
}

// ------------------------------------------------------------------ S1: Source-Accurate Raw Block Resolution (30k-char & HTML-Safe!)

export interface RawTapEditBlock {
    start: number
    end: number
    rawText: string
    kind?: 'line' | 'html-block' | 'substring'
}

const TAP_MATCH_STRIP_RE = /<!--[\s\S]*?-->|<[^>]+>|\*\*|__|~~|`|[*_“”"'「」『』《》〈〉‘’()（）]/g
const HTML_BLOCK_TAG_SET = new Set([
    'div', 'section', 'article', 'details', 'table', 'blockquote', 'aside', 'figure', 'p', 'li', 'tr', 'header', 'footer', 'main',
])
const HTML_VOID_TAG_SET = new Set([
    'br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'wbr', 'area', 'base', 'col', 'embed', 'param', 'track',
])
const TAP_IGNORED_CHAR_RE = /[\s*_~`“”"'「」『』《》〈〉‘’()（）]/u

function normalizeForTapMatch(text: string): string {
    return String(text ?? '')
        .replace(TAP_MATCH_STRIP_RE, '')
        .replace(/\s+/g, '')
        .trim()
}

/**
 * Finds all balanced AssetMaid inline illustration slots (`<span class="am-image"...>...</span>` or `<div class="am-image"...>...</div>`)
 * inside `rawMsgData` so tap-to-edit never swallows multi-kilobyte image slot HTML into a prose edit box,
 * and full-message edit mode can fold them cleanly into one-line tokens.
 */
export interface AssetSlotSpan {
    start: number
    end: number
    slotLabel: string
    rawHtml: string
}

export function findAssetImageSlotSpans(rawMsgData: string): AssetSlotSpan[] {
    const out: AssetSlotSpan[] = []
    const openRe = /<(span|div)\b[^<>]*\bclass\s*=\s*["'][^"']*\bam-image\b[^"']*["'][^<>]*>/gi
    const anyTagRe = /<\/?([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^<>]*?)?\/?>/g

    let m: RegExpExecArray | null
    while ((m = openRe.exec(rawMsgData)) !== null) {
        const rootTag = m[1].toLowerCase()
        const start = m.index
        const openHtml = m[0]
        const slotMatch = openHtml.match(/data-am-slot-id\s*=\s*["']([^"']+)["']/i)
        const rawSlotId = slotMatch?.[1] ?? ''
        const shortNum = rawSlotId.match(/slot:(\d+)/i)?.[1]
        const slotLabel = shortNum ? `#${shortNum}` : rawSlotId ? rawSlotId.slice(-10) : `#${out.length + 1}`

        anyTagRe.lastIndex = start
        let depth = 0
        let end = -1
        let tm: RegExpExecArray | null
        while ((tm = anyTagRe.exec(rawMsgData)) !== null) {
            const full = tm[0]
            const t = tm[1].toLowerCase()
            if (t !== rootTag) continue
            if (HTML_VOID_TAG_SET.has(t) || full.endsWith('/>')) continue
            if (full.startsWith('</')) {
                depth--
                if (depth <= 0) {
                    end = tm.index + full.length
                    break
                }
            } else {
                depth++
            }
        }
        if (end > start) {
            out.push({ start, end, slotLabel, rawHtml: rawMsgData.slice(start, end) })
            openRe.lastIndex = end
        }
    }
    return out
}

interface NormalizedStreamMap {
    chars: string
    starts: number[]
    ends: number[]
}

/**
 * Builds a character-by-character normalized visible-text stream of `rawMsgData` while recording exact
 * `[start, end]` byte/UTF-16 indices back into `rawMsgData`. Skips HTML comments, `<style>`/`<script>` blocks,
 * AssetMaid image slots, HTML tags, Markdown emphasis markers, quotes, and whitespace.
 */
function buildNormalizedStreamMap(rawMsgData: string, assetSpans: readonly AssetSlotSpan[]): NormalizedStreamMap {
    const chars: string[] = []
    const starts: number[] = []
    const ends: number[] = []
    const len = rawMsgData.length
    let assetIdx = 0
    let i = 0

    while (i < len) {
        while (assetIdx < assetSpans.length && assetSpans[assetIdx].end <= i) {
            assetIdx++
        }
        if (assetIdx < assetSpans.length && i >= assetSpans[assetIdx].start && i < assetSpans[assetIdx].end) {
            i = assetSpans[assetIdx].end
            continue
        }
        if (rawMsgData.startsWith('<!--', i)) {
            const close = rawMsgData.indexOf('-->', i + 4)
            i = close >= 0 ? close + 3 : len
            continue
        }
        if (rawMsgData[i] === '<') {
            const styleOrScript = rawMsgData.slice(i, i + 12).match(/^<(style|script)\b/i)
            if (styleOrScript) {
                const closeTag = `</${styleOrScript[1].toLowerCase()}>`
                const closeIdx = rawMsgData.toLowerCase().indexOf(closeTag, i + styleOrScript[0].length)
                if (closeIdx >= 0) {
                    i = closeIdx + closeTag.length
                    continue
                }
            }
            const tagClose = rawMsgData.indexOf('>', i + 1)
            if (tagClose >= 0 && tagClose - i <= 6000) {
                i = tagClose + 1
                continue
            }
        }
        const ch = rawMsgData[i]
        if (TAP_IGNORED_CHAR_RE.test(ch)) {
            i++
            continue
        }
        chars.push(ch)
        starts.push(i)
        ends.push(i + 1)
        i++
    }

    return { chars: chars.join(''), starts, ends }
}

/**
 * Locates `clickedVisibleText` inside `rawMsgData` even when Markdown `*emphasis*`, quotes, `<br>`,
 * inline CSS `<span>` tags, or adjacent AssetMaid `<span class="am-image">` blocks differ between raw & DOM!
 */
function findNormalizedRangeInRaw(
    rawMsgData: string,
    clickedVisibleText: string,
    contextVisibleText?: string,
    existingAssetSpans?: readonly AssetSlotSpan[],
): { start: number; end: number } | null {
    const normTarget = normalizeForTapMatch(clickedVisibleText)
    if (normTarget.length < 3) return null

    const assetSpans = existingAssetSpans ?? findAssetImageSlotSpans(rawMsgData)
    const map = buildNormalizedStreamMap(rawMsgData, assetSpans)
    if (!map.chars) return null

    // Collect all occurrences of normTarget (or a robust head+tail probe if regex inserted decoration inside)
    const hits: Array<{ normIdx: number; normEnd: number }> = []
    let pos = 0
    while (pos < map.chars.length) {
        const idx = map.chars.indexOf(normTarget, pos)
        if (idx < 0) break
        hits.push({ normIdx: idx, normEnd: idx + normTarget.length - 1 })
        pos = idx + Math.max(1, normTarget.length)
    }

    // If full normalized text didn't match (e.g., an editdisplay regex injected a label/prefix like `✦ 카즈키`
    // or duplicated ruby text inside the tapped DOM box), try matching meaningful sub-lines or head/tail anchors!
    if (hits.length === 0) {
        const subCandidates = clickedVisibleText
            .split('\n')
            .map((s) => normalizeForTapMatch(s))
            .filter((s) => s.length >= 6)
            .sort((a, b) => b.length - a.length)

        if (normTarget.length >= 16) {
            subCandidates.push(normTarget.slice(0, 22), normTarget.slice(-22))
        }

        for (const sub of subCandidates) {
            const first = map.chars.indexOf(sub)
            if (first >= 0 && map.chars.indexOf(sub, first + 1) < 0) {
                return { start: map.starts[first], end: map.ends[first + sub.length - 1] }
            }
        }
        return null
    }

    if (hits.length === 1) {
        return { start: map.starts[hits[0].normIdx], end: map.ends[hits[0].normEnd] }
    }

    // Disambiguate multiple identical short lines using enclosing DOM context if available
    if (contextVisibleText) {
        const normCtx = normalizeForTapMatch(contextVisibleText)
        if (normCtx.length > normTarget.length) {
            const ctxPos = map.chars.indexOf(normCtx)
            if (ctxPos >= 0) {
                const ctxEnd = ctxPos + normCtx.length
                const inside = hits.filter((h) => h.normIdx >= ctxPos && h.normEnd <= ctxEnd)
                if (inside.length === 1) {
                    return { start: map.starts[inside[0].normIdx], end: map.ends[inside[0].normEnd] }
                }
            }
        }
    }

    return null
}

const HTML_TAG_RE = /<\/?([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^<>]*?)?\/?>/g

/**
 * Removes closing tags that have no opener in `fragment`. Spark wraps every narration line and dialogue body in its
 * own tappable <span>; a stray `</span>` (or `</b>`, `</div>`) left in the bot's text used to close Spark's span
 * early, so everything after it fell outside the box and could not be tapped, edited or deleted. Without Spark the
 * browser ignores such a closer, so dropping it from the wrapped copy shows the line the way it looks anyway.
 * Only the drawn copy changes; msg.data keeps the fragment, so tap-to-edit still finds and can delete it.
 */
export function dropStrayClosingTags(fragment: string): string {
    if (!fragment.includes('</')) return fragment
    const open: string[] = []
    return fragment.replace(HTML_TAG_RE, (full, name: string) => {
        const tag = name.toLowerCase()
        if (HTML_VOID_TAG_SET.has(tag) || full.endsWith('/>')) return full
        if (!full.startsWith('</')) {
            open.push(tag)
            return full
        }
        const at = open.lastIndexOf(tag)
        if (at < 0) return ''
        open.splice(at)
        return full
    })
}

/** Which tags of the whole message pair up: index of a tag's start -> index of its partner's start. */
function pairMessageTags(raw: string): { tags: Array<{ start: number; end: number }>; partner: Map<number, number> } {
    const tags: Array<{ start: number; end: number }> = []
    const partner = new Map<number, number>()
    const stack: Array<{ tag: string; start: number }> = []
    const re = new RegExp(HTML_TAG_RE.source, 'g')
    let m: RegExpExecArray | null
    while ((m = re.exec(raw)) !== null) {
        const full = m[0]
        const tag = m[1].toLowerCase()
        if (HTML_VOID_TAG_SET.has(tag) || full.endsWith('/>')) continue
        tags.push({ start: m.index, end: m.index + full.length })
        if (!full.startsWith('</')) {
            stack.push({ tag, start: m.index })
            continue
        }
        for (let s = stack.length - 1; s >= 0; s--) {
            if (stack[s].tag === tag) {
                partner.set(stack[s].start, m.index)
                partner.set(m.index, stack[s].start)
                stack.splice(s)
                break
            }
        }
    }
    return { tags, partner }
}

/**
 * Whether `[start, end)` of the message can be replaced or deleted on its own without breaking HTML elsewhere:
 * every tag inside that pairs with something must pair with a tag inside too. Tags that pair with nothing in the
 * whole message (broken fragments) are fine to edit or delete; refusing them used to make broken fragments
 * impossible to fix. Replaces the old "the range alone must be balanced" check.
 */
function isSafeEditRange(raw: string, start: number, end: number, pairing = pairMessageTags(raw)): boolean {
    for (const t of pairing.tags) {
        if (t.start < start || t.end > end) continue
        const other = pairing.partner.get(t.start)
        if (other !== undefined && (other < start || other >= end)) return false
    }
    // A tag that straddles the edge (starts before, ends inside, or the reverse) would be cut in half.
    return !pairing.tags.some((t) => (t.start < start && t.end > start) || (t.start < end && t.end > end))
}

/**
 * Trims any leading/trailing AssetMaid `<span class="am-image">...</span>` slots off a candidate
 * line/paragraph range `[start, end]` so the user only sees and edits clean prose/dialogue!
 */
function trimAdjacentAssetSlots(
    rawMsgData: string,
    start: number,
    end: number,
    assetSpans: readonly AssetSlotSpan[],
): { start: number; end: number } {
    let s = start
    let e = end
    let changed = true
    while (changed) {
        changed = false
        while (s < e && (rawMsgData[s] === ' ' || rawMsgData[s] === '\t')) s++
        while (e > s && (rawMsgData[e - 1] === ' ' || rawMsgData[e - 1] === '\t')) e--
        for (const slot of assetSpans) {
            if (slot.start === s && slot.end < e) {
                s = slot.end
                changed = true
            } else if (slot.end === e && slot.start > s) {
                e = slot.start
                changed = true
            }
        }
    }
    return { start: s, end: e }
}

function findUniqueAnchorRange(rawMsgData: string, clickedVisibleText: string): { start: number; end: number } | null {
    const trimmed = clickedVisibleText.trim()
    if (!trimmed) return null

    // Try full text, then meaningful chunks (lines / first 28 chars / last 28 chars)
    const candidates: string[] = [trimmed]
    const subLines = trimmed.split('\n').map((s) => s.trim()).filter((s) => s.length >= 6)
    for (const sl of subLines) {
        if (!candidates.includes(sl)) candidates.push(sl)
    }
    if (trimmed.length > 24) {
        candidates.push(trimmed.slice(0, 28).trim())
        candidates.push(trimmed.slice(-28).trim())
    }
    // Also try stripping outer quotes/brackets
    const stripped = stripWrappingQuotes(trimmed)
    if (stripped && stripped.length >= 6 && !candidates.includes(stripped)) {
        candidates.push(stripped)
    }

    for (const cand of candidates) {
        if (cand.length < 4) continue
        const first = rawMsgData.indexOf(cand)
        if (first < 0) continue
        const second = rawMsgData.indexOf(cand, first + 1)
        if (second < 0) {
            return { start: first, end: first + cand.length }
        }
    }
    return null
}

/**
 * Given a range `[anchorStart, anchorEnd]` inside `rawMsgData`, finds the tightest enclosing
 * balanced HTML block element (e.g. `<div>...</div>`, `<details>...</details>`) so editing or
 * deleting it never leaves half-open tags behind. Returns null if not inside an HTML block or
 * if the enclosing block is too huge (> maxBlockChars, e.g. a full-message wrapper).
 */
export function expandToSafeHtmlBlock(
    rawMsgData: string,
    anchorStart: number,
    anchorEnd: number,
    maxBlockChars = 8000,
): RawTapEditBlock | null {
    const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^<>]*?)?\/?>/g
    const stack: Array<{ tag: string; start: number }> = []
    const enclosing: Array<{ tag: string; start: number; end: number }> = []

    let m: RegExpExecArray | null
    while ((m = tagRe.exec(rawMsgData)) !== null) {
        const full = m[0]
        const tag = m[1].toLowerCase()
        if (HTML_VOID_TAG_SET.has(tag) || full.endsWith('/>')) continue
        const isClosing = full.startsWith('</')
        if (!isClosing) {
            stack.push({ tag, start: m.index })
        } else {
            for (let s = stack.length - 1; s >= 0; s--) {
                if (stack[s].tag === tag) {
                    const opened = stack[s]
                    stack.splice(s)
                    const closeEnd = m.index + full.length
                    if (
                        HTML_BLOCK_TAG_SET.has(tag) &&
                        opened.start <= anchorStart &&
                        closeEnd >= anchorEnd
                    ) {
                        enclosing.push({ tag, start: opened.start, end: closeEnd })
                    }
                    break
                }
            }
        }
    }

    if (enclosing.length === 0) return null
    // Pick the tightest enclosing balanced HTML block within maxBlockChars
    enclosing.sort((a, b) => (a.end - a.start) - (b.end - b.start))
    const best = enclosing.find((b) => (b.end - b.start) <= maxBlockChars)
    if (!best) return null
    return {
        start: best.start,
        end: best.end,
        rawText: rawMsgData.slice(best.start, best.end),
        kind: 'html-block',
    }
}

export function findTapFocusRange(
    rawMsgData: string,
    clickedVisibleText: string,
    contextVisibleText?: string,
): { start: number; end: number } | null {
    const unique = findUniqueAnchorRange(rawMsgData, clickedVisibleText)
    if (unique) return unique
    const normRange = findNormalizedRangeInRaw(rawMsgData, clickedVisibleText, contextVisibleText)
    if (normRange) return normRange
    const trimmed = clickedVisibleText.trim()
    if (!trimmed) return null
    const snippet = trimmed.slice(0, 24).trim()
    if (snippet.length >= 3) {
        const idx = rawMsgData.indexOf(snippet)
        if (idx >= 0) return { start: idx, end: idx + snippet.length }
    }
    return null
}

export function resolveRawTapEditBlock(
    rawMsgData: string,
    clickedVisibleText: string,
    contextVisibleText?: string,
): RawTapEditBlock | null {
    const cleanTarget = clickedVisibleText.replace(/\s+/g, ' ').trim()
    if (!cleanTarget || cleanTarget.length < 2) return null
    const normTarget = normalizeForTapMatch(cleanTarget)
    const assetSpans = findAssetImageSlotSpans(rawMsgData)
    const tagPairing = pairMessageTags(rawMsgData)

    const lines = rawMsgData.split('\n')
    const lineOffsets: Array<{ start: number; end: number; text: string }> = []
    let pos = 0
    for (const line of lines) {
        const rawStart = pos
        const rawEnd = pos + line.length
        const trimmedBounds = assetSpans.length > 0
            ? trimAdjacentAssetSlots(rawMsgData, rawStart, rawEnd, assetSpans)
            : { start: rawStart, end: rawEnd }
        lineOffsets.push({
            start: trimmedBounds.start,
            end: trimmedBounds.end,
            text: rawMsgData.slice(trimmedBounds.start, trimmedBounds.end),
        })
        pos = rawEnd + 1
    }

    const exactMatches: RawTapEditBlock[] = []
    const normMatches: RawTapEditBlock[] = []

    for (let i = 0; i < lineOffsets.length; i++) {
        const { start, end, text: line } = lineOffsets[i]
        const normLine = line.replace(/\s+/g, ' ').trim()
        if (!normLine) continue

        // 1a. Exact / quote-stripped match on single line
        if (normLine === cleanTarget || stripWrappingQuotes(normLine) === cleanTarget) {
            exactMatches.push({ start, end, rawText: line, kind: 'line' })
            continue
        }
        const cue = line.match(CUE_LINE_RE)
        if (cue) {
            const bodyNorm = cue[4].replace(/\s+/g, ' ').trim()
            const rawSpeaker = cue[3].trim()
            const remappedSpeaker = resolveSpeakerDisplayName(rawSpeaker)
            if (
                bodyNorm === cleanTarget ||
                stripWrappingQuotes(bodyNorm) === cleanTarget ||
                rawSpeaker === cleanTarget ||
                remappedSpeaker === cleanTarget
            ) {
                exactMatches.push({ start, end, rawText: line, kind: 'line' })
                continue
            }
        }

        // 1b. Normalized match (handles Spark bilingual dialogue, nested quotes, markdown *emphasis*, etc.)
        if (normTarget.length >= 4) {
            const lineNormClean = normalizeForTapMatch(line)
            const cueBodyClean = cue ? normalizeForTapMatch(cue[4]) : ''
            if (lineNormClean === normTarget || (cueBodyClean && cueBodyClean === normTarget)) {
                normMatches.push({ start, end, rawText: line, kind: 'line' })
                continue
            }
            // Also check multi-line speaker cue or bilingual block (2..8 lines, e.g. mid-quote newline,
            // newline after colon `👨 独歩:\n“...”`, or standalone next-line `(한국어 번역)`)
            if (cue && i + 1 < lineOffsets.length) {
                let combinedBody = cue[4]
                for (let probe = i + 1; probe < lineOffsets.length && probe <= i + 8; probe++) {
                    const nextText = lineOffsets[probe].text
                    if (!nextText.trim()) break
                    const nextCue = nextText.match(CUE_LINE_RE)
                    if (nextCue && isRealSpeakerCueMatch(nextCue, lineOffsets[probe + 1]?.text)) break
                    combinedBody = combinedBody.trim() ? `${combinedBody}\n${nextText}` : nextText
                    const combinedRaw = rawMsgData.slice(start, lineOffsets[probe].end)
                    if (
                        normalizeForTapMatch(combinedRaw) === normTarget ||
                        normalizeForTapMatch(combinedBody) === normTarget
                    ) {
                        normMatches.push({ start, end: lineOffsets[probe].end, rawText: combinedRaw, kind: 'line' })
                        break
                    }
                }
                if (normMatches[normMatches.length - 1]?.start === start) continue
            } else if (i + 1 < lineOffsets.length && isStandaloneParentheticalLine(lineOffsets[i + 1].text)) {
                const combinedRaw = rawMsgData.slice(start, lineOffsets[i + 1].end)
                if (normalizeForTapMatch(combinedRaw) === normTarget) {
                    normMatches.push({ start, end: lineOffsets[i + 1].end, rawText: combinedRaw, kind: 'line' })
                    continue
                }
            }
        }
    }

    if (exactMatches.length === 1) {
        const m = exactMatches[0]
        if (rawMsgData.slice(m.start, m.end) === m.rawText) return m
    }
    if (normMatches.length === 1) {
        const m = normMatches[0]
        if (rawMsgData.slice(m.start, m.end) === m.rawText) {
            if (m.rawText.includes('<') && m.rawText.includes('>')) {
                const htmlBlock = expandToSafeHtmlBlock(rawMsgData, m.start, m.end, 2600)
                if (htmlBlock && !assetSpans.some((a) => a.start < htmlBlock.end && a.end > htmlBlock.start)) {
                    return htmlBlock
                }
                if (!isSafeEditRange(rawMsgData, m.start, m.end, tagPairing)) return null
            }
            return m
        }
    }

    // 2. Tag- & Markdown-transparent anchor search (handles CSS-wrapped dialogue/narration, *emphasis*,
    //    bilingual sub-spans, and paragraphs sitting right next to giant AssetMaid `<span class="am-image">` blocks!)
    const anchor =
        findUniqueAnchorRange(rawMsgData, clickedVisibleText) ??
        findNormalizedRangeInRaw(rawMsgData, clickedVisibleText, contextVisibleText, assetSpans)

    if (anchor) {
        // 2a. Compact balanced HTML card (e.g. `<div class="status-card">...</div>`) that does NOT swallow AssetMaid slots
        const htmlBlock = expandToSafeHtmlBlock(rawMsgData, anchor.start, anchor.end, 2600)
        if (htmlBlock && !assetSpans.some((a) => a.start < htmlBlock.end && a.end > htmlBlock.start)) {
            return htmlBlock
        }

        // 2b. Expand to the containing line (stripping any adjacent AssetMaid slot on the same line)
        const rawLineStart = rawMsgData.lastIndexOf('\n', anchor.start - 1) + 1
        const nextNl = rawMsgData.indexOf('\n', anchor.end)
        const rawLineEnd = nextNl < 0 ? rawMsgData.length : nextNl
        const cleanLine = trimAdjacentAssetSlots(rawMsgData, rawLineStart, rawLineEnd, assetSpans)
        const lineText = rawMsgData.slice(cleanLine.start, cleanLine.end)

        if (
            cleanLine.start <= anchor.start &&
            cleanLine.end >= anchor.end &&
            lineText.length > 0 &&
            lineText.length <= 3200 &&
            !assetSpans.some((a) => a.start < cleanLine.end && a.end > cleanLine.start) &&
            isSafeEditRange(rawMsgData, cleanLine.start, cleanLine.end, tagPairing)
        ) {
            // Also include an immediate next-line standalone `(한국어 번역)` if this line is a speaker cue!
            if (nextNl >= 0) {
                const afterNlEnd = rawMsgData.indexOf('\n', rawLineEnd + 1)
                const nextLineEnd = afterNlEnd < 0 ? rawMsgData.length : afterNlEnd
                const nextLineClean = trimAdjacentAssetSlots(rawMsgData, rawLineEnd + 1, nextLineEnd, assetSpans)
                const nextLineStr = rawMsgData.slice(nextLineClean.start, nextLineClean.end)
                if (CUE_LINE_RE.test(lineText) && isStandaloneParentheticalLine(nextLineStr) && isSafeEditRange(rawMsgData, nextLineClean.start, nextLineClean.end, tagPairing)) {
                    const combined = rawMsgData.slice(cleanLine.start, nextLineClean.end)
                    return { start: cleanLine.start, end: nextLineClean.end, rawText: combined, kind: 'line' }
                }
            }
            return { start: cleanLine.start, end: cleanLine.end, rawText: lineText, kind: 'line' }
        }

        // 2c. Exact matched span itself if tag-balanced (e.g. a prose paragraph inside a 26k-char outer `<div>` wrapper)
        const spanText = rawMsgData.slice(anchor.start, anchor.end)
        if (
            spanText.length >= 2 &&
            spanText.length <= 3200 &&
            !assetSpans.some((a) => a.start < anchor.end && a.end > anchor.start) &&
            isSafeEditRange(rawMsgData, anchor.start, anchor.end, tagPairing)
        ) {
            return {
                start: anchor.start,
                end: anchor.end,
                rawText: spanText,
                kind: 'substring',
            }
        }
    }

    return null
}

export function extractSpeakerFromRawBlock(rawText: string): string | null {
    const lines = String(rawText ?? '').replace(/\r\n?/g, '\n').split('\n')
    const first = lines[0] ?? ''
    const cue = first.match(CUE_LINE_RE)
    if (!cue || !isRealSpeakerCueMatch(cue, lines[1])) return null
    const speaker = cue[3]?.trim() ?? ''
    return speaker || null
}

export function applyVerifiedRawPatch(
    rawMsgData: string,
    block: RawTapEditBlock,
    replacement: string | null,
): string | null {
    if (rawMsgData.slice(block.start, block.end) !== block.rawText) {
        return null
    }
    const before = rawMsgData.slice(0, block.start)
    const after = rawMsgData.slice(block.end)
    if (replacement === null) {
        return (before.replace(/\n$/, '') + (after.startsWith('\n') ? after : '\n' + after)).replace(/^\n+/, '')
    }
    return before + replacement + after
}
