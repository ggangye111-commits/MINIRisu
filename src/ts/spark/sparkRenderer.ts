// MINIRisu Built-in Spark Theme Native Renderer & Source-Offset Editor
//
// Core architectural upgrade over the legacy plugin (see docs/SPARK_INTEGRATION.md):
// Every rendered narration, dialogue, thought, scene stamp, and raw fragment carries
// exact character offsets (`data-src-start`, `data-src-end`) into `message.data`.
// Tapping a block edits or deletes that exact slice directly — zero fragile text matching!

export interface SparkRenderOptions {
    charName?: string
    userName?: string
    splitInlineDialogue?: boolean
    getSpeakerColor?: (name: string, isUser: boolean) => string
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

function formatInlineMarkdown(raw: string): string {
    let s = escapeHtml(raw)
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    s = s.replace(/\*(.+?)\*/g, '<em>$1</em>')
    return s
}

const SCENE_RE = /^\[Scene\|([^|\]]*)\|([^|\]]*)\|([^\]]*)\]$/i
const TIP_RE = /^\[TIP\|(.+)\]$/i
const POV_RE = /^(?:\[POV[:|]\s*([^\]]+)\]|◈\s*(.+?)\s*◈?)$/i
const SCENE_BREAK_RE = /^(?:---+|\*\*\*+|✦+|◆+|◇+)$/
const NAMED_DIALOGUE_RE = /^([^\n:：|]{1,28}?)\s*[:：|]\s*(["“「『].+["”」』])$/
const THOUGHT_ONLY_RE = /^(?:['‘]([^'’\n]+)['’]|（([^）\n]+)）)$/
const QUOTE_ONLY_RE = /^(["“「]([^"”」\n]+)["”」])$/

/**
 * Splits inline quoted dialogue out of a narration paragraph (r069 rule):
 * Only quotes ending with sentence punctuation (. ! ? … ~ 。 ！ ？) are split into
 * standalone dialogue boxes, while titles/contractions/emphasis stay inline.
 */
function splitNarrationWithInlineDialogue(text: string): Array<{ kind: 'narration' | 'dialogue'; text: string }> {
    const parts: Array<{ kind: 'narration' | 'dialogue'; text: string }> = []
    const re = /(["“「][^"”」\n]{2,}?[.!?…~。！？]["”」])/g
    let last = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
        if (m.index > last) {
            const before = text.slice(last, m.index).trim()
            if (before) parts.push({ kind: 'narration', text: before })
        }
        parts.push({ kind: 'dialogue', text: m[1] })
        last = m.index + m[0].length
    }
    if (last < text.length) {
        const tail = text.slice(last).trim()
        if (tail) parts.push({ kind: 'narration', text: tail })
    }
    return parts.length > 0 ? parts : [{ kind: 'narration', text }]
}

/**
 * Checks whether a line belongs to foreign HTML/blocks (e.g. Ipari status bar, AssetMaid <img>,
 * GTN translation comment, or custom module HTML) that Spark must leave untouched.
 */
function isForeignHtmlLine(trimmed: string): boolean {
    if (trimmed.startsWith('<!--')) return true
    // Complete HTML tag block (e.g. <div...>, <img...>, <style...>, <details...>)
    // Note: unfinished tag fragments like `<img src="gojo` (no closing `>`) are NOT foreign HTML
    // so they remain tappable and editable (r068 fix)!
    if (/^<\/?[a-zA-Z][a-zA-Z0-9-]*(\s[^>]*)?>/.test(trimmed)) return true
    return false
}

export function renderSparkMessageHtml(rawData: string, options: SparkRenderOptions = {}): string {
    if (typeof rawData !== 'string' || !rawData) return ''
    const charName = (options.charName || '').trim().toLowerCase()
    const userName = (options.userName || '').trim().toLowerCase()
    const splitInline = options.splitInlineDialogue !== false
    const colorOf = options.getSpeakerColor ?? ((_n, isU) => (isU ? '#f4a8b8' : '#7dd3fc'))

    const lines = rawData.split('\n')
    const out: string[] = []
    let offset = 0

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        const start = offset
        const end = offset + line.length
        offset = end + 1 // +1 for '\n'

        const trimmed = line.trim()
        if (!trimmed) continue

        // Foreign HTML / GTN / Status bar / Asset Maid image tags: preserve untouched
        if (isForeignHtmlLine(trimmed)) {
            out.push(line)
            continue
        }

        // [Scene|날짜|시간|장소]
        const sceneMatch = SCENE_RE.exec(trimmed)
        if (sceneMatch) {
            const [, date, time, place] = sceneMatch
            out.push(
                `<div class="ip-scene" data-src-start="${start}" data-src-end="${end}">` +
                `<span class="ip-scene-date">${escapeHtml(date.trim())}</span>` +
                `<span class="ip-scene-time">${escapeHtml(time.trim())}</span>` +
                (place.trim() ? `<span class="ip-scene-place">${escapeHtml(place.trim())}</span>` : '') +
                `</div>`
            )
            continue
        }

        // [TIP|...] (Aftertone TIP box)
        const tipMatch = TIP_RE.exec(trimmed)
        if (tipMatch) {
            out.push(
                `<div class="spark-tip-box" data-src-start="${start}" data-src-end="${end}">` +
                `<span class="spark-tip-label">TIP</span>${formatInlineMarkdown(tipMatch[1].trim())}</div>`
            )
            continue
        }

        // Scene Break (--- / *** / ✦)
        if (SCENE_BREAK_RE.test(trimmed)) {
            out.push(
                `<div class="spark-scene-break" data-src-start="${start}" data-src-end="${end}">` +
                `<span class="spark-scene-break-mark">✦</span></div>`
            )
            continue
        }

        // POV Marker ([POV: 이름] or ◈ 이름 ◈)
        const povMatch = POV_RE.exec(trimmed)
        if (povMatch) {
            const who = (povMatch[1] || povMatch[2] || '').trim()
            out.push(
                `<div class="spark-pov-marker" data-src-start="${start}" data-src-end="${end}">` +
                `<span class="spark-pov-marker-mark"></span>` +
                `<span class="spark-pov-marker-name">${escapeHtml(who)}</span></div>`
            )
            continue
        }

        // Named Dialogue (이름: "대사")
        const cueMatch = NAMED_DIALOGUE_RE.exec(trimmed)
        if (cueMatch) {
            const speaker = cueMatch[1].trim()
            const dialogue = cueMatch[2].trim()
            const lower = speaker.toLowerCase()
            const isUser = Boolean(userName && lower === userName)
            const isChar = !isUser && Boolean(charName && (lower === charName || charName.includes(lower)))
            const roleClass = isUser ? 'spark-speaker-user' : isChar ? 'spark-speaker-char' : 'spark-speaker-other'
            const color = colorOf(speaker, isUser)
            out.push(
                `<div class="spark-edit-cue-label ${roleClass}" style="--ssp-speaker-color:${color}" data-src-start="${start}" data-src-end="${end}">` +
                `<span class="spark-cue-spark"></span><span>${escapeHtml(speaker)}</span></div>` +
                `<div class="spark-edit-cue-dialogue" data-src-start="${start}" data-src-end="${end}">` +
                `${formatInlineMarkdown(dialogue)}<span class="x-risu-spark-tts"></span></div>`
            )
            continue
        }

        // Thought-only line ('속마음' / ‘속마음’)
        if (THOUGHT_ONLY_RE.test(trimmed)) {
            out.push(
                `<div class="spark-edit-thought" data-src-start="${start}" data-src-end="${end}">` +
                `${formatInlineMarkdown(trimmed)}</div>`
            )
            continue
        }

        // Orphan quote-only line ("대사")
        if (QUOTE_ONLY_RE.test(trimmed)) {
            out.push(
                `<div class="spark-edit-orphan" data-src-start="${start}" data-src-end="${end}">` +
                `${formatInlineMarkdown(trimmed)}<span class="x-risu-spark-tts"></span></div>`
            )
            continue
        }

        // Narration (with optional r069 inline dialogue split; unfinished tag fragments stay editable!)
        if (splitInline && !trimmed.includes('<')) {
            const pieces = splitNarrationWithInlineDialogue(trimmed)
            if (pieces.length > 1) {
                for (const piece of pieces) {
                    if (piece.kind === 'dialogue') {
                        out.push(
                            `<div class="spark-edit-orphan" data-src-start="${start}" data-src-end="${end}">` +
                            `${formatInlineMarkdown(piece.text)}<span class="x-risu-spark-tts"></span></div>`
                        )
                    } else {
                        out.push(
                            `<p class="spark-narration-block" data-src-start="${start}" data-src-end="${end}">` +
                            `${formatInlineMarkdown(piece.text)}</p>`
                        )
                    }
                }
                continue
            }
        }

        out.push(
            `<p class="spark-narration-block" data-src-start="${start}" data-src-end="${end}">` +
            `${formatInlineMarkdown(trimmed)}</p>`
        )
    }

    return `<div class="ssp-message"><div class="ssp-copy">${out.join('')}</div></div>`
}

/** Surgically replaces [start, end) in raw message data. */
export function replaceSourceRange(rawData: string, start: number, end: number, replacement: string): string | null {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > rawData.length) {
        return null
    }
    return rawData.slice(0, start) + replacement + rawData.slice(end)
}

/** Surgically deletes [start, end) (and one adjacent newline if clean) in raw message data. */
export function deleteSourceRange(rawData: string, start: number, end: number): string | null {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > rawData.length) {
        return null
    }
    let delStart = start
    let delEnd = end
    if (rawData[delEnd] === '\n') delEnd++
    else if (delStart > 0 && rawData[delStart - 1] === '\n') delStart--
    return rawData.slice(0, delStart) + rawData.slice(delEnd)
}
