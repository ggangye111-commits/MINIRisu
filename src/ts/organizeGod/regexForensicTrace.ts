// MINIRisu Built-in OrganizeGod — Regex Flags, Live Syntax/CBS Validation, Single-Script Lab & Disappearing-Word Forensic Tracer
import type { customscript } from '../storage/database.svelte'
import type { RisuModule } from '../process/modules'

export const REGEX_VISUAL_FLAGS = ['g', 'i', 'm', 's', 'u'] as const
const ALL_REGEX_FLAG_CHARS = 'dgimsuvy'

export interface ParsedRegexFlags {
    /** Active JS regex flag letters (`g`, `i`, `m`, `s`, `u`, ...) */
    letters: string[]
    /** Meta tags without order, e.g. `['cbs', 'move_top']` */
    metaTags: string[]
    /** `<order N>` numeric order if present, otherwise `null` */
    order: number | null
    /** Raw `<...>` chunks preserved in original form for unknown tags */
    extraMetaRaw: string[]
}

/**
 * Parses RisuAI `customscript.flag` + `ableFlag` accurately.
 * Remember: in RisuAI `scripts.ts`, when `ableFlag` is false, Risu executes with `'g'` regardless of `script.flag`!
 */
export function parseRegexScriptFlags(script: Pick<customscript, 'flag' | 'ableFlag'> | undefined | null): ParsedRegexFlags {
    if (!script?.ableFlag) {
        return {
            letters: ['g'],
            metaTags: [],
            order: null,
            extraMetaRaw: [],
        }
    }
    const raw = String(script.flag ?? '')
    const metaTags: string[] = []
    const extraMetaRaw: string[] = []
    let order: number | null = null

    const stripped = raw.replace(/<([^>]*)>/g, (_full, inner: string) => {
        const parts = inner.split(',').map((s) => s.trim()).filter(Boolean)
        for (const p of parts) {
            if (/^order\s+(-?\d+)$/i.test(p)) {
                const m = p.match(/^order\s+(-?\d+)$/i)
                if (m) order = parseInt(m[1], 10)
            } else if (['cbs', 'move_top', 'move_bottom', 'no_end_nl', 'inject', 'repeat_back'].includes(p)) {
                if (!metaTags.includes(p)) metaTags.push(p)
            } else {
                extraMetaRaw.push(p)
            }
        }
        return ''
    })

    const letters: string[] = []
    for (const ch of stripped) {
        if (ALL_REGEX_FLAG_CHARS.includes(ch) && !letters.includes(ch)) {
            letters.push(ch)
        }
    }

    return { letters, metaTags, order, extraMetaRaw }
}

export function buildRegexFlagString(parsed: ParsedRegexFlags): string {
    const letterPart = parsed.letters.filter((c, i, a) => ALL_REGEX_FLAG_CHARS.includes(c) && a.indexOf(c) === i).join('')
    const bracketItems: string[] = []
    for (const tag of parsed.metaTags) {
        bracketItems.push(`<${tag}>`)
    }
    if (parsed.order !== null && Number.isFinite(parsed.order)) {
        bracketItems.push(`<order ${Math.trunc(parsed.order)}>`)
    }
    for (const extra of parsed.extraMetaRaw) {
        bracketItems.push(`<${extra}>`)
    }
    return `${letterPart}${bracketItems.join('')}`
}

/**
 * Returns the exact JS RegExp flags Risu's `executeScript` uses at runtime.
 */
export function getEffectiveJsRegexFlags(script: Pick<customscript, 'flag' | 'ableFlag' | 'out'> | undefined | null): string {
    let flag = script?.ableFlag ? String(script.flag ?? 'g') : 'g'
    const parsed = parseRegexScriptFlags(script)
    flag = flag.replace(/<[^>]*>/g, '')
    const out = String(script?.out ?? '')
    if (
        out.startsWith('@@move_top') ||
        out.startsWith('@@move_bottom') ||
        parsed.metaTags.includes('move_top') ||
        parsed.metaTags.includes('move_bottom')
    ) {
        flag = flag.replace('g', '')
    }
    flag = flag.trim().replace(/[^dgimsuvy]/g, '')
    flag = flag.split('').filter((v, i, a) => a.indexOf(v) === i).join('')
    return flag.length === 0 ? 'u' : flag
}

export function toggleRegexVisualFlag(script: customscript, letter: string): void {
    const parsed = parseRegexScriptFlags(script)
    const idx = parsed.letters.indexOf(letter)
    if (idx >= 0) parsed.letters.splice(idx, 1)
    else parsed.letters.push(letter)
    script.flag = buildRegexFlagString(parsed)
    script.ableFlag = true
}

export function toggleRegexMetaOption(script: customscript, metaTag: 'cbs' | 'move_top' | 'move_bottom' | 'no_end_nl'): void {
    const parsed = parseRegexScriptFlags(script)
    const idx = parsed.metaTags.indexOf(metaTag)
    if (idx >= 0) {
        parsed.metaTags.splice(idx, 1)
    } else {
        if (metaTag === 'move_top') parsed.metaTags = parsed.metaTags.filter((t) => t !== 'move_bottom')
        if (metaTag === 'move_bottom') parsed.metaTags = parsed.metaTags.filter((t) => t !== 'move_top')
        parsed.metaTags.push(metaTag)
    }
    script.flag = buildRegexFlagString(parsed)
    script.ableFlag = true
}

export function setRegexOrderOption(script: customscript, orderValue: number | null): void {
    const parsed = parseRegexScriptFlags(script)
    parsed.order = orderValue !== null && Number.isFinite(orderValue) ? Math.trunc(orderValue) : null
    script.flag = buildRegexFlagString(parsed)
    script.ableFlag = true
}

// ------------------------------------------------------------------ Live Regex & CBS Pair Validation

export function validateRegexPatternSyntax(
    pattern: string | undefined | null,
    script?: Pick<customscript, 'flag' | 'ableFlag' | 'out'> | null
): string | null {
    const src = String(pattern ?? '')
    if (!src) return null
    const flags = getEffectiveJsRegexFlags(script)
    try {
        new RegExp(src, flags)
        return null
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        return msg.replace(/^Invalid regular expression:\s*/i, '정규식 문법 오류: ')
    }
}

/**
 * Checks CBS block balance (`{{#if}}`~`{{/if}}`, `{{#if_pure}}`~`{{/if_pure}}`, `{{#when}}`~`{{/when}}`,
 * `{{#each}}`~`{{/each}}`) and `{{` ~ `}}` double-brace pairing in `IN` or `OUT`.
 */
export function validateCbsTemplatePairs(text: string | undefined | null): string | null {
    const src = String(text ?? '')
    if (!src || (!src.includes('{{') && !src.includes('}}'))) return null

    const errors: string[] = []
    let braceDepth = 0
    let i = 0
    while (i < src.length) {
        if (src[i] === '{' && src[i + 1] === '{') {
            braceDepth++
            i += 2
            continue
        }
        if (src[i] === '}' && src[i + 1] === '}') {
            braceDepth--
            i += 2
            if (braceDepth < 0) {
                errors.push('닫는 `}}`가 열린 `{{`보다 많아요')
                braceDepth = 0
            }
            continue
        }
        i++
    }
    if (braceDepth > 0) {
        errors.push(`열린 \`{{\` ${braceDepth}개가 닫히지 않았어요`)
    }

    const countRe = (re: RegExp) => (src.match(re) ?? []).length
    const ifOpens = countRe(/\{\{\s*#if(?:\s|::)/gi)
    const ifPureOpens = countRe(/\{\{\s*#if_pure(?:\s|::)/gi)
    const whenOpens = countRe(/\{\{\s*#when(?:\s|::|$)/gi)
    const eachOpens = countRe(/\{\{\s*#each(?:\s|::)/gi)

    const ifCloses = countRe(/\{\{\s*\/if\s*\}\}/gi)
    const ifPureCloses = countRe(/\{\{\s*\/if_pure\s*\}\}/gi)
    const whenCloses = countRe(/\{\{\s*\/when\s*\}\}/gi)
    const eachCloses = countRe(/\{\{\s*\/each\s*\}\}/gi)
    const genericCloses = countRe(/\{\{\s*\/\s*\}\}/g)

    const totalCondOpens = ifOpens + ifPureOpens + whenOpens
    const totalCondCloses = ifCloses + ifPureCloses + whenCloses + genericCloses

    if (genericCloses === 0) {
        if (ifOpens !== ifCloses) errors.push(`{{#if}} ${ifOpens}개 ↔ {{/if}} ${ifCloses}개 불일치`)
        if (ifPureOpens !== ifPureCloses) errors.push(`{{#if_pure}} ${ifPureOpens}개 ↔ {{/if_pure}} ${ifPureCloses}개 불일치`)
        if (whenOpens !== whenCloses) errors.push(`{{#when}} ${whenOpens}개 ↔ {{/when}} ${whenCloses}개 불일치`)
    } else if (totalCondOpens !== totalCondCloses) {
        errors.push(`조건문 열림(${totalCondOpens}개) ↔ 닫힘(${totalCondCloses}개) 불일치`)
    }

    if (eachOpens !== eachCloses) {
        errors.push(`{{#each}} ${eachOpens}개 ↔ {{/each}} ${eachCloses}개 불일치`)
    }

    return errors.length > 0 ? errors.join(' · ') : null
}

// ------------------------------------------------------------------ Single-Script Instant Lab Tester

export interface SingleRegexTestResult {
    matched: boolean
    matchCount: number
    effectiveFlags: string
    output: string
    matches: Array<{ text: string; index: number }>
    error?: string
}

export function testSingleRegexScript(script: customscript, sampleInput: string): SingleRegexTestResult {
    const effectiveFlags = getEffectiveJsRegexFlags(script)
    if (!script.in) {
        return {
            matched: false,
            matchCount: 0,
            effectiveFlags,
            output: sampleInput,
            matches: [],
        }
    }
    try {
        const scanFlags = effectiveFlags.includes('g') ? effectiveFlags : `${effectiveFlags}g`
        const scanRe = new RegExp(script.in, scanFlags)
        const matches: Array<{ text: string; index: number }> = []
        let m: RegExpExecArray | null
        let guard = 0
        while ((m = scanRe.exec(sampleInput)) !== null && guard++ < 500) {
            matches.push({ text: m[0], index: m.index })
            if (m[0].length === 0) scanRe.lastIndex++
            if (!effectiveFlags.includes('g')) break
        }

        const execRe = new RegExp(script.in, effectiveFlags)
        const outReplacement = String(script.out ?? '')
            .replaceAll('$n', '\n')
            .replace(/\{\{data\}\}/g, '$&')
            .replace(/\{\{match\}\}/g, '$&')
        const output = sampleInput.replace(execRe, outReplacement)

        return {
            matched: matches.length > 0,
            matchCount: matches.length,
            effectiveFlags,
            output,
            matches,
        }
    } catch (err) {
        return {
            matched: false,
            matchCount: 0,
            effectiveFlags,
            output: sampleInput,
            matches: [],
            error: err instanceof Error ? err.message : String(err),
        }
    }
}

// ------------------------------------------------------------------ Disappearing-Word Forensic Tracer (Ported & Upgraded from OrganizeGod.js r011)

export type ForensicRegexScope = 'presetRegex' | 'globalRegex' | 'charRegex' | 'moduleRegex'

export interface ForensicTraceReason {
    kind: 'danger' | 'match' | 'similar'
    text: string
}

export interface ForensicBehaviorProbe {
    removedOrChanged: boolean
    context: string
    matched: string
    before: string
    after: string
    error?: string
}

export interface ForensicRegexSuspect {
    scope: ForensicRegexScope
    targetId: string
    targetName: string
    index: number
    script: customscript
    moduleEnabled: boolean
    scriptEnabled: boolean
    effectiveEnabled: boolean
    score: number
    reasons: ForensicTraceReason[]
    behavior: ForensicBehaviorProbe | null
    similarDetail?: string
}

function normalizeForensicText(value: string | undefined | null): string {
    return String(value ?? '').normalize('NFKC').toLocaleLowerCase()
}

function decodeForensicEscapes(value: string | undefined | null): string {
    return String(value ?? '')
        .replace(/\\u\{([0-9a-fA-F]+)\}/g, (m, hex) => {
            try { return String.fromCodePoint(parseInt(hex, 16)) } catch { return m }
        })
        .replace(/\\u([0-9a-fA-F]{4})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/\\x([0-9a-fA-F]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/\\([\\/.*+?^${}()|[\]])/g, '$1')
}

function forensicSimilarity(a: string, b: string): number {
    const x = normalizeForensicText(a).normalize('NFD').replace(/\s+/g, '')
    const y = normalizeForensicText(b).normalize('NFD').replace(/\s+/g, '')
    if (!x || !y) return 0
    if (x === y) return 1
    const prev = Array.from({ length: y.length + 1 }, (_, i) => i)
    for (let i = 1; i <= x.length; i++) {
        let diagonal = prev[0]
        prev[0] = i
        for (let j = 1; j <= y.length; j++) {
            const old = prev[j]
            prev[j] = Math.min(
                prev[j] + 1,
                prev[j - 1] + 1,
                diagonal + (x[i - 1] === y[j - 1] ? 0 : 1)
            )
            diagonal = old
        }
    }
    return 1 - prev[y.length] / Math.max(x.length, y.length)
}

function extractForensicTokens(value: string | undefined | null): string[] {
    const decoded = decodeForensicEscapes(value)
        .replace(/\\[dDsSwWbBAZzGkKpP]/g, ' ')
        .replace(/[\\^$.*+?()[\]{}|,:;=!<>"'`~@#%&/\-]+/g, ' ')
    return Array.from(new Set(decoded.match(/[가-힣ㄱ-ㅎㅏ-ㅣA-Za-z0-9_]{2,}/g) ?? []))
}

export function probeScriptAgainstWord(script: customscript, query: string): ForensicBehaviorProbe | null {
    const pattern = String(script?.in ?? '')
    if (!pattern || !query) return null

    const flags = getEffectiveJsRegexFlags(script)
    const contexts = [
        { label: '검색어 단독', text: query, start: 0 },
        { label: '띄어쓰기 문맥', text: ` ${query} `, start: 1 },
        { label: '문장 안', text: `문장 앞 ${query} 문장 뒤`, start: 5 },
        { label: '붙어 있는 글자', text: `앞${query}뒤`, start: 1 },
        { label: '줄바꿈 문맥', text: `\n${query}\n`, start: 1 },
        { label: '따옴표 문맥', text: `"${query}"`, start: 1 },
        { label: '대사/강조 문맥', text: `“${query}” *${query}*`, start: 1 },
    ]

    try {
        const scanFlags = flags.includes('g') ? flags : `${flags}g`
        for (const ctx of contexts) {
            const re = new RegExp(pattern, scanFlags)
            const queryEnd = ctx.start + query.length
            let match: RegExpExecArray | null
            let guard = 0
            while ((match = re.exec(ctx.text)) !== null && guard++ < 500) {
                const matchEnd = match.index + match[0].length
                const overlaps = match[0].length === 0
                    ? match.index >= ctx.start && match.index <= queryEnd
                    : match.index < queryEnd && matchEnd > ctx.start
                if (overlaps) {
                    const replaceRegex = new RegExp(pattern, flags || 'g')
                    const outPattern = String(script.out ?? '')
                        .replaceAll('$n', '\n')
                        .replace(/\{\{data\}\}/g, () => '$&')
                        .replace(/\{\{match\}\}/g, () => '$&')
                    const replaced = ctx.text.replace(replaceRegex, outPattern)
                    const queryStillVisible = normalizeForensicText(replaced).includes(normalizeForensicText(query))
                    return {
                        removedOrChanged: !queryStillVisible,
                        context: ctx.label,
                        matched: match[0],
                        before: ctx.text,
                        after: replaced,
                    }
                }
                if (match[0].length === 0) re.lastIndex++
            }
        }
    } catch (err) {
        return {
            removedOrChanged: false,
            context: '문법 검사',
            matched: '',
            before: query,
            after: query,
            error: err instanceof Error ? err.message : String(err),
        }
    }
    return null
}

export interface RunForensicTraceParams {
    query: string
    presetRegex?: readonly customscript[]
    globalRegex?: readonly customscript[]
    charRegex?: readonly customscript[]
    charIndex?: number
    charName?: string
    modules?: readonly RisuModule[]
    enabledModuleIds?: ReadonlySet<string>
    activeOnly?: boolean
    includeSimilar?: boolean
}

/**
 * Finds culprit regex scripts across Preset + Global + Active Bot + Modules that delete, transform,
 * or match a disappearing word/phrase, ranked by danger score.
 */
export function traceDisappearingWordSuspects(params: RunForensicTraceParams): ForensicRegexSuspect[] {
    const query = params.query.trim()
    if (!query) return []

    const normalizedQuery = normalizeForensicText(query)
    const activeOnly = params.activeOnly ?? true
    const includeSimilar = params.includeSimilar ?? true
    const enabledIds = params.enabledModuleIds ?? new Set<string>()

    const candidates: Array<{
        scope: ForensicRegexScope
        targetId: string
        targetName: string
        index: number
        script: customscript
        moduleEnabled: boolean
    }> = []

    ;(params.presetRegex ?? []).forEach((script, index) => {
        if (script) candidates.push({ scope: 'presetRegex', targetId: 'preset', targetName: '프리셋 정규식', index, script, moduleEnabled: true })
    })
    ;(params.globalRegex ?? []).forEach((script, index) => {
        if (script) candidates.push({ scope: 'globalRegex', targetId: 'global', targetName: '전역 정규식', index, script, moduleEnabled: true })
    })
    ;(params.charRegex ?? []).forEach((script, index) => {
        if (script) {
            candidates.push({
                scope: 'charRegex',
                targetId: String(params.charIndex ?? 0),
                targetName: params.charName || '현재 봇',
                index,
                script,
                moduleEnabled: true,
            })
        }
    })
    ;(params.modules ?? []).forEach((mod) => {
        const modOn = enabledIds.has(mod.id)
        ;(mod.regex ?? []).forEach((script, index) => {
            if (script) {
                candidates.push({
                    scope: 'moduleRegex',
                    targetId: mod.id,
                    targetName: mod.name || '이름 없는 모듈',
                    index,
                    script,
                    moduleEnabled: modOn,
                })
            }
        })
    })

    const suspects: ForensicRegexSuspect[] = []

    for (const item of candidates) {
        const scriptEnabled = item.script.type !== 'disabled'
        const effectiveEnabled = item.moduleEnabled && scriptEnabled
        if (activeOnly && !effectiveEnabled) continue

        const reasons: ForensicTraceReason[] = []
        let score = 0
        let similarDetail: string | undefined

        const fields = [
            { key: 'comment', label: '이름', value: String(item.script.comment ?? '') },
            { key: 'in', label: 'IN', value: String(item.script.in ?? '') },
            { key: 'out', label: 'OUT', value: String(item.script.out ?? '') },
        ]

        for (const field of fields) {
            const rawNorm = normalizeForensicText(field.value)
            const decodedNorm = normalizeForensicText(decodeForensicEscapes(field.value))
            if (rawNorm === normalizedQuery || decodedNorm === normalizedQuery) {
                reasons.push({ kind: 'match', text: `${field.label} 정확히 일치` })
                score = Math.max(score, 100)
            } else if (rawNorm.includes(normalizedQuery) || decodedNorm.includes(normalizedQuery)) {
                reasons.push({ kind: 'match', text: `${field.label}에 단어 포함` })
                score = Math.max(score, 82)
            } else if (includeSimilar && normalizedQuery.length >= 2) {
                let bestToken = ''
                let bestSim = 0
                for (const tok of extractForensicTokens(field.value)) {
                    const sim = forensicSimilarity(query, tok)
                    if (sim > bestSim) {
                        bestSim = sim
                        bestToken = tok
                    }
                }
                if (bestToken && bestSim >= 0.7) {
                    reasons.push({ kind: 'similar', text: `${field.label} 유사어 ${Math.round(bestSim * 100)}%` })
                    similarDetail = `${field.label}: ${bestToken}`
                    score = Math.max(score, 60 + Math.round(bestSim * 20))
                }
            }
        }

        const behavior = probeScriptAgainstWord(item.script, query)
        if (behavior?.removedOrChanged) {
            reasons.unshift({ kind: 'danger', text: '단어 삭제/변형 유력' })
            score = Math.max(score, 99)
        } else if (behavior && !behavior.error) {
            reasons.unshift({ kind: 'match', text: 'IN 패턴이 단어를 포착함' })
            score = Math.max(score, 92)
        } else if (behavior?.error && normalizeForensicText(item.script.in).includes(normalizedQuery)) {
            reasons.push({ kind: 'danger', text: '정규식 문법 오류' })
            score = Math.max(score, 85)
        }

        if (reasons.length > 0) {
            suspects.push({
                ...item,
                scriptEnabled,
                effectiveEnabled,
                score,
                reasons,
                behavior,
                ...(similarDetail ? { similarDetail } : {}),
            })
        }
    }

    suspects.sort((a, b) =>
        (Number(b.effectiveEnabled) - Number(a.effectiveEnabled)) ||
        (Number(Boolean(b.behavior?.removedOrChanged)) - Number(Boolean(a.behavior?.removedOrChanged))) ||
        (b.score - a.score) ||
        a.targetName.localeCompare(b.targetName) ||
        (a.index - b.index)
    )

    return suspects
}
