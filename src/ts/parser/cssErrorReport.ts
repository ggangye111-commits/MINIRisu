// MINIRisu: what the "CSS ERROR" text in a chat says.
// Jeongmin keeps chat CSS errors visible on purpose (she finds mistakes in her bots by them; see MINIRISU.md).
// The raw parser message ("Unexpected '/'. Escaping special characters with \ may help.") did not say where the
// mistake was, so the report adds the line inside the <style>, that line's text, the rule's selector and, for the
// two mistakes seen most, a hint.

/** Thrown while scoping a rule whose selector the selector parser cannot read. */
export class CssSelectorError extends Error {
    constructor(readonly selector: string, readonly cause: unknown) {
        super(cause instanceof Error ? cause.message : String(cause))
        this.name = 'CssSelectorError'
    }
}

export interface CssErrorReport {
    /** The parser's own message. */
    reason: string
    /** 1-based line inside the <style> body, when it can be told. */
    line?: number
    /** That line's text, trimmed and shortened. */
    lineText?: string
    /** The rule's selector, for selector errors. */
    selector?: string
    hint?: string
}

function shorten(text: string, max = 80): string {
    const t = text.trim().replace(/\s+/g, ' ')
    return t.length > max ? t.slice(0, max - 1) + '…' : t
}

/** The line where `needle` (the selector's first non-empty line) starts in `css`. */
function lineOf(css: string, needle: string): number | undefined {
    const first = needle.split('\n').map((l) => l.trim()).find(Boolean)
    if (!first) return undefined
    const lines = css.split('\n')
    const index = lines.findIndex((l) => l.includes(first))
    return index >= 0 ? index + 1 : undefined
}

function hintFor(selector: string | undefined, reason: string): string | undefined {
    if (selector && /(^|\n)\s*\/\//.test(selector)) {
        return 'CSS 메모는 // 가 아니라 /* 메모 */ 로 써야 해요.'
    }
    if (selector && /\.[\w-]*\/[\w-]*/.test(selector)) {
        return '클래스 이름에 / 를 쓰려면 \\/ 로 적어야 해요 (예: .w-1\\/2).'
    }
    if (/missing '}'/.test(reason)) return '여는 { 와 닫는 } 개수가 맞는지 봐 주세요.'
    return undefined
}

export function describeCssError(error: unknown, css: string): CssErrorReport {
    if (error instanceof CssSelectorError) {
        const line = lineOf(css, error.selector)
        return {
            reason: error.message,
            line,
            lineText: line ? shorten(css.split('\n')[line - 1]) : undefined,
            selector: shorten(error.selector),
            hint: hintFor(error.selector, error.message),
        }
    }
    const e = error as { reason?: string; message?: string; line?: number }
    const reason = e?.reason ?? e?.message ?? String(error)
    const line = typeof e?.line === 'number' && e.line > 0 ? e.line : undefined
    return {
        reason,
        line,
        lineText: line ? shorten(css.split('\n')[line - 1] ?? '') : undefined,
        hint: hintFor(undefined, reason),
    }
}

/** Plain text, one fact per line (shown with white-space: pre-wrap). */
export function formatCssErrorReport(report: CssErrorReport): string {
    const lines = [`CSS ERROR: ${report.reason}`]
    if (report.line) {
        lines.push(`→ <style> 안 ${report.line}번째 줄${report.lineText ? `: ${report.lineText}` : ''}`)
    }
    if (report.selector && report.selector !== report.lineText) {
        lines.push(`→ 문제 규칙: ${report.selector}`)
    }
    if (report.hint) lines.push(`💡 ${report.hint}`)
    return lines.join('\n')
}
