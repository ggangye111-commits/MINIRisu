// Text helpers for the big text editor (src/lib/Others/BigTextEditor.svelte).
// Kept free of DOM and Svelte so they can be unit tested.

export interface TextRange {
    start: number
    end: number
}

/** A marked piece of text. `text` is kept so the mark can find its place again after edits elsewhere. */
export interface Highlight extends TextRange {
    text: string
}

export function escapeHtml(text: string): string {
    return text.replace(/[&<>"]/g, ch => ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : '&quot;')
}

/** Every case-insensitive match of `query` in `text`. */
export function findAll(text: string, query: string): TextRange[] {
    if (!query) return []
    const results: TextRange[] = []
    const haystack = text.toLowerCase()
    const needle = query.toLowerCase()
    let index = haystack.indexOf(needle)
    while (index !== -1) {
        results.push({ start: index, end: index + needle.length })
        index = haystack.indexOf(needle, index + needle.length)
    }
    return results
}

export function replaceRange(text: string, range: TextRange, replacement: string): string {
    return text.slice(0, range.start) + replacement + text.slice(range.end)
}

export function replaceAllMatches(text: string, query: string, replacement: string): { text: string, count: number } {
    const matches = findAll(text, query)
    if (matches.length === 0) return { text, count: 0 }
    let out = ''
    let last = 0
    for (const m of matches) {
        out += text.slice(last, m.start) + replacement
        last = m.end
    }
    return { text: out + text.slice(last), count: matches.length }
}

/** Removes markdown bold markers (**text** -> text), like canvus' "MD정리". */
export function cleanMarkdown(text: string): string {
    return text.replace(/\*\*([^*]+)\*\*/g, '$1')
}

/** Joins overlapping or touching ranges. */
export function mergeRanges<T extends TextRange>(ranges: T[], text: string): Highlight[] {
    const sorted = [...ranges].sort((a, b) => a.start - b.start)
    const merged: TextRange[] = []
    for (const r of sorted) {
        const last = merged[merged.length - 1]
        if (last && r.start <= last.end) last.end = Math.max(last.end, r.end)
        else merged.push({ start: r.start, end: r.end })
    }
    return merged.map(r => ({ ...r, text: text.slice(r.start, r.end) }))
}

/**
 * Puts saved marks back on the text. A mark whose words are still at the same place stays;
 * one whose words moved goes to the nearest place they appear now; one whose words are gone is dropped.
 */
export function relocateHighlights(highlights: Highlight[], text: string): Highlight[] {
    const placed: Highlight[] = []
    for (const h of highlights) {
        if (!h.text) continue
        if (text.slice(h.start, h.end) === h.text) { placed.push({ ...h }); continue }
        let best = -1
        let index = text.indexOf(h.text)
        while (index !== -1) {
            if (best === -1 || Math.abs(index - h.start) < Math.abs(best - h.start)) best = index
            index = text.indexOf(h.text, index + 1)
        }
        if (best !== -1) placed.push({ start: best, end: best + h.text.length, text: h.text })
    }
    return mergeRanges(placed, text)
}

/** Text as HTML with <mark> around the ranges. `currentIndex` gets the "current" class. */
export function markRanges(text: string, ranges: TextRange[], currentIndex = -1): string {
    let out = ''
    let last = 0
    ranges.forEach((r, i) => {
        const start = Math.max(r.start, last)
        if (start > last) out += escapeHtml(text.slice(last, start))
        if (r.end > start) out += `<mark${i === currentIndex ? ' class="current"' : ''}>${escapeHtml(text.slice(start, r.end))}</mark>`
        last = Math.max(last, r.end)
    })
    return out + escapeHtml(text.slice(last))
}

// Code view colors. Earlier rules win where pieces overlap (a {{macro}} inside a string stays a string).
const SYNTAX_RULES: { type: string, regex: RegExp }[] = [
    { type: 'code-block', regex: /```[\s\S]*?```/g },
    { type: 'comment', regex: /<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|(?<![:"'])\/\/.*$/gm },
    { type: 'macro', regex: /\{\{[\s\S]*?\}\}/g },
    { type: 'tag', regex: /<\/?[a-zA-Z][\w-]*(?:\s[^<>]*)?>/g },
    { type: 'string', regex: /"(?:[^"\\\n]|\\.)*"/g },
    { type: 'title', regex: /^#{1,6}\s.*$/gm },
    { type: 'bold', regex: /\*\*[^*\n]+\*\*/g },
    { type: 'italic', regex: /(?<!\*)\*[^*\n]+\*(?!\*)/g },
    { type: 'quote', regex: /^>.*$/gm },
    { type: 'number', regex: /\b\d+(?:\.\d+)?\b/g },
]

/** Code view: text as HTML with <span class="tok-..."> around recognised pieces. */
export function highlightSyntax(text: string): string {
    const pieces: (TextRange & { type: string, rank: number })[] = []
    SYNTAX_RULES.forEach((rule, rank) => {
        rule.regex.lastIndex = 0
        let m: RegExpExecArray | null
        while ((m = rule.regex.exec(text)) !== null) {
            if (m[0].length === 0) { rule.regex.lastIndex++; continue }
            pieces.push({ start: m.index, end: m.index + m[0].length, type: rule.type, rank })
        }
    })
    pieces.sort((a, b) => a.start - b.start || a.rank - b.rank)
    let out = ''
    let last = 0
    for (const p of pieces) {
        if (p.start < last) continue
        out += escapeHtml(text.slice(last, p.start)) + `<span class="tok-${p.type}">${escapeHtml(text.slice(p.start, p.end))}</span>`
        last = p.end
    }
    return out + escapeHtml(text.slice(last))
}

/** Keeps the last `limit` versions of the text for undo/redo. */
export class EditHistory {
    private stack: string[]
    private index = 0
    constructor(initial: string, private limit = 100) {
        this.stack = [initial]
    }
    push(text: string) {
        if (text === this.stack[this.index]) return
        this.stack = this.stack.slice(0, this.index + 1)
        this.stack.push(text)
        if (this.stack.length > this.limit) this.stack.shift()
        this.index = this.stack.length - 1
    }
    undo(): string | null {
        if (this.index === 0) return null
        return this.stack[--this.index]
    }
    redo(): string | null {
        if (this.index >= this.stack.length - 1) return null
        return this.stack[++this.index]
    }
    get canUndo() { return this.index > 0 }
    get canRedo() { return this.index < this.stack.length - 1 }
}
