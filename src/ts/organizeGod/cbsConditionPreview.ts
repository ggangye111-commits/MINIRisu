/**
 * Live CBS Conditional Preview Engine (`{{#when}}`, `{{#if}}`, `{{#if_pure}}`, `{{:else}}`)
 *
 * Parses nested CBS conditional blocks with proper `{{ ... }}` brace-depth scanning and evaluates
 * each condition through MINIRisu's real `risuChatParser` (`runVar: false`, side-effect free) so
 * toggle values (`globalChatVariables`), chat variables (`scriptstate`), and `firstmsgindex` match
 * actual chat evaluation 100%.
 */

import { risuChatParser } from '../parser/parser.svelte'
import type { character, groupChat } from '../storage/database.svelte'
import { DBState, selectedCharID } from '../stores.svelte'
import { get } from 'svelte/store'

export type CbsPreviewNode =
    | {
        kind: 'text'
        text: string
        active: boolean
    }
    | {
        kind: 'branch'
        branchType: 'when' | 'if' | 'if_pure' | 'else'
        /** Raw tag text without outer `{{` / `}}`, e.g. `#when::{{firstmsgindex}}::<::2` or `:else` */
        headerExpr: string
        /** Resolved runtime values of any nested `{{...}}` expressions inside the condition header */
        resolvedHints: Array<{ expr: string; value: string }>
        /** Result of this branch's own condition */
        ownActive: boolean
        /** Effective active state (false if any ancestor branch is inactive) */
        active: boolean
        children: CbsPreviewNode[]
    }

export interface CbsPreviewResult {
    hasConditionals: boolean
    nodes: CbsPreviewNode[]
    activeBranchCount: number
    inactiveBranchCount: number
    /** True when the entire prompt produces non-empty active content (or has at least one active branch) */
    hasAnyActiveContent: boolean
}

const CBS_COND_QUICK_RE = /\{\{\s*#(?:when|if_pure|if)(?:\b|::|\s)/i

export function hasCbsConditional(text: string | undefined | null): boolean {
    if (!text) return false
    return CBS_COND_QUICK_RE.test(text)
}

interface CbsTagToken {
    kind: 'open' | 'else' | 'close'
    branchType?: 'when' | 'if' | 'if_pure'
    rawTag: string
    inner: string
    start: number
    end: number
}

/**
 * Finds the matching closing `}}` for a `{{` starting at `openStart`, respecting nested `{{...}}`.
 */
function findMatchingDoubleBraceEnd(src: string, openStart: number): number {
    let depth = 0
    let i = openStart
    while (i < src.length - 1) {
        if (src[i] === '{' && src[i + 1] === '{') {
            depth++
            i += 2
            continue
        }
        if (src[i] === '}' && src[i + 1] === '}') {
            depth--
            i += 2
            if (depth === 0) return i
            continue
        }
        i++
    }
    return -1
}

function scanCbsConditionalTags(src: string): CbsTagToken[] {
    const tokens: CbsTagToken[] = []
    let i = 0
    while (i < src.length - 1) {
        if (src[i] === '{' && src[i + 1] === '{') {
            const end = findMatchingDoubleBraceEnd(src, i)
            if (end < 0) break
            const rawTag = src.slice(i, end)
            const inner = rawTag.slice(2, -2).trim()

            if (/^#when(?:::|\s|$)/i.test(inner)) {
                tokens.push({ kind: 'open', branchType: 'when', rawTag, inner, start: i, end })
                i = end
                continue
            }
            if (/^#if_pure(?:\s|$)/i.test(inner)) {
                tokens.push({ kind: 'open', branchType: 'if_pure', rawTag, inner, start: i, end })
                i = end
                continue
            }
            if (/^#if(?:\s|$)/i.test(inner)) {
                tokens.push({ kind: 'open', branchType: 'if', rawTag, inner, start: i, end })
                i = end
                continue
            }
            if (/^:else$/i.test(inner)) {
                tokens.push({ kind: 'else', rawTag, inner, start: i, end })
                i = end
                continue
            }
            if (/^\/(?:when|if_pure|if)?$/i.test(inner)) {
                tokens.push({ kind: 'close', rawTag, inner, start: i, end })
                i = end
                continue
            }
            // Regular CBS macro (e.g. `{{user}}`, `{{getvar::x}}`): skip past it
            i = end
            continue
        }
        i++
    }
    return tokens
}

/**
 * Extracts nested `{{...}}` sub-expressions inside a condition header (e.g. `{{firstmsgindex}}`,
 * `{{getglobalvar::toggle_x}}`) and resolves their current live values for human-friendly display.
 */
function resolveHeaderValueHints(
    headerInner: string,
    evalRaw: (cbs: string) => string,
): Array<{ expr: string; value: string }> {
    const hints: Array<{ expr: string; value: string }> = []
    const seen = new Set<string>()
    let i = 0
    while (i < headerInner.length - 1) {
        if (headerInner[i] === '{' && headerInner[i + 1] === '{') {
            const end = findMatchingDoubleBraceEnd(headerInner, i)
            if (end < 0) break
            const macro = headerInner.slice(i, end)
            if (!seen.has(macro)) {
                seen.add(macro)
                const shortExpr = macro
                    .slice(2, -2)
                    .trim()
                    .replace(/^getglobalvar::/i, '')
                    .replace(/^getvar::/i, '')
                const resolved = evalRaw(macro).trim()
                hints.push({
                    expr: shortExpr.length > 26 ? `${shortExpr.slice(0, 24)}…` : shortExpr,
                    value: resolved === '' ? '(비어 있음)' : resolved.length > 20 ? `${resolved.slice(0, 18)}…` : resolved,
                })
            }
            i = end
            continue
        }
        i++
    }

    // Also handle `#when::toggle::name` / `#when::var::name` shorthand syntax
    if (hints.length === 0 && /^#when::/i.test(headerInner)) {
        const parts = headerInner.split('::').slice(1)
        for (let idx = 0; idx < parts.length - 1; idx++) {
            const op = parts[idx].toLowerCase()
            const target = parts[idx + 1]
            if (!target) continue
            if (op === 'toggle' || op === 'tis') {
                const val = evalRaw(`{{getglobalvar::toggle_${target}}}`).trim()
                hints.push({ expr: target, value: val === '' ? '(비어 있음)' : val })
            } else if (op === 'var' || op === 'vis') {
                const val = evalRaw(`{{getvar::${target}}}`).trim()
                hints.push({ expr: target, value: val === '' ? '(비어 있음)' : val })
            }
        }
    }

    return hints.slice(0, 3)
}

const SENTINEL_TRUE = '__MINIRISU_CBS_PREVIEW_TRUE__'
const SENTINEL_FALSE = '__MINIRISU_CBS_PREVIEW_FALSE__'

function evaluateOpenCondition(
    token: CbsTagToken,
    evalRaw: (cbs: string) => string,
): boolean {
    const closeTag =
        token.branchType === 'when'
            ? '{{/when}}'
            : token.branchType === 'if_pure'
                ? '{{/if_pure}}'
                : '{{/if}}'

    const probe = token.branchType === 'when'
        ? `${token.rawTag}${SENTINEL_TRUE}{{:else}}${SENTINEL_FALSE}${closeTag}`
        : `${token.rawTag}${SENTINEL_TRUE}${closeTag}`

    try {
        const out = evalRaw(probe)
        if (out.includes(SENTINEL_TRUE)) return true
        if (out.includes(SENTINEL_FALSE)) return false
        return false
    } catch {
        return false
    }
}

export function evaluateCbsConditionPreview(
    content: string | undefined | null,
    options?: {
        chara?: character | groupChat | null
        evaluator?: (cbs: string) => string
    },
): CbsPreviewResult {
    const src = String(content ?? '')
    if (!hasCbsConditional(src)) {
        return {
            hasConditionals: false,
            nodes: src ? [{ kind: 'text', text: src, active: true }] : [],
            activeBranchCount: 0,
            inactiveBranchCount: 0,
            hasAnyActiveContent: src.trim().length > 0,
        }
    }

    const activeChara = options?.chara ?? (() => {
        const idx = get(selectedCharID)
        return idx >= 0 ? DBState.db?.characters?.[idx] ?? null : null
    })()

    const evalRaw = options?.evaluator ?? ((cbs: string) =>
        risuChatParser(cbs, {
            chara: activeChara ?? undefined,
            db: DBState.db,
            runVar: false,
        })
    )

    const tokens = scanCbsConditionalTags(src)
    if (tokens.length === 0) {
        return {
            hasConditionals: false,
            nodes: src ? [{ kind: 'text', text: src, active: true }] : [],
            activeBranchCount: 0,
            inactiveBranchCount: 0,
            hasAnyActiveContent: src.trim().length > 0,
        }
    }

    const rootChildren: CbsPreviewNode[] = []
    interface Frame {
        branch: Extract<CbsPreviewNode, { kind: 'branch' }>
        parentChildren: CbsPreviewNode[]
        parentActive: boolean
        ifConditionResult: boolean
    }
    const stack: Frame[] = []

    const pushText = (slice: string) => {
        if (!slice) return
        const target = stack.length > 0 ? stack[stack.length - 1].branch.children : rootChildren
        const isActive = stack.length > 0 ? stack[stack.length - 1].branch.active : true
        target.push({ kind: 'text', text: slice, active: isActive })
    }

    let cursor = 0
    let activeBranchCount = 0
    let inactiveBranchCount = 0

    for (const tok of tokens) {
        if (tok.start > cursor) {
            pushText(src.slice(cursor, tok.start))
        }

        if (tok.kind === 'open') {
            const parentChildren = stack.length > 0 ? stack[stack.length - 1].branch.children : rootChildren
            const parentActive = stack.length > 0 ? stack[stack.length - 1].branch.active : true
            const ownActive = evaluateOpenCondition(tok, evalRaw)
            const effectiveActive = parentActive && ownActive
            if (effectiveActive) activeBranchCount++
            else inactiveBranchCount++

            const node: Extract<CbsPreviewNode, { kind: 'branch' }> = {
                kind: 'branch',
                branchType: tok.branchType ?? 'when',
                headerExpr: tok.inner,
                resolvedHints: resolveHeaderValueHints(tok.inner, evalRaw),
                ownActive,
                active: effectiveActive,
                children: [],
            }
            parentChildren.push(node)
            stack.push({
                branch: node,
                parentChildren,
                parentActive,
                ifConditionResult: ownActive,
            })
        } else if (tok.kind === 'else') {
            if (stack.length > 0) {
                const top = stack.pop()!
                const ownActive = !top.ifConditionResult
                const effectiveActive = top.parentActive && ownActive
                if (effectiveActive) activeBranchCount++
                else inactiveBranchCount++

                const elseNode: Extract<CbsPreviewNode, { kind: 'branch' }> = {
                    kind: 'branch',
                    branchType: 'else',
                    headerExpr: ':else',
                    resolvedHints: [],
                    ownActive,
                    active: effectiveActive,
                    children: [],
                }
                top.parentChildren.push(elseNode)
                stack.push({
                    branch: elseNode,
                    parentChildren: top.parentChildren,
                    parentActive: top.parentActive,
                    ifConditionResult: true,
                })
            } else {
                pushText(tok.rawTag)
            }
        } else if (tok.kind === 'close') {
            if (stack.length > 0) {
                stack.pop()
            } else {
                pushText(tok.rawTag)
            }
        }

        cursor = tok.end
    }

    if (cursor < src.length) {
        pushText(src.slice(cursor))
    }

    const hasActiveText = (nodes: CbsPreviewNode[]): boolean => {
        for (const n of nodes) {
            if (n.kind === 'text') {
                if (n.active && n.text.trim().length > 0) return true
            } else if (n.active && hasActiveText(n.children)) {
                return true
            }
        }
        return false
    }

    return {
        hasConditionals: true,
        nodes: rootChildren,
        activeBranchCount,
        inactiveBranchCount,
        hasAnyActiveContent: hasActiveText(rootChildren),
    }
}
