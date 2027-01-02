/**
 * MINIRisu Reading Modes Store & Breath-Splitting Engine
 *
 * Modes (configured from the Left Sidebar & Spark Settings — zero floating chat clutter):
 *  - `mode`:
 *      1) `'normal'` — Standard chat scroll
 *      2) `'blur'`   — Focus Blur (Unlock-as-you-read): unread bot responses start blurred block-by-block;
 *                      tapping a blurred block reveals it permanently; tapping an already-revealed block
 *                      opens paragraph tap-to-edit as usual. Once all blocks are revealed, the message is
 *                      permanently marked read.
 *      3) `'vn'`     — Fullscreen Visual Novel (Otome/VN game view): unread bot responses can be read in a
 *                      dedicated game stage with the response's illustration / Spark portrait card on top,
 *                      Spark-themed speaker box + typewriter text at the bottom, backlog, auto-advance,
 *                      speed toggle, and skip-to-end.
 *  - `breathSplit`: Independent toggle that breaks dense multi-sentence wall-of-text narration paragraphs
 *                   into comfortable 1–2 sentence reading breaths across ALL modes without mutating `msg.data`.
 */

const READING_SETTINGS_KEY = 'minirisu_reading_mode_settings_v1'
const READING_PROGRESS_KEY = 'minirisu_reading_mode_progress_v1'

export type SparkReadingModeId = 'normal' | 'blur' | 'vn'
export type VnTypewriterSpeed = 'fast' | 'normal' | 'instant'

export interface ReadingModeSettings {
    mode: SparkReadingModeId
    breathSplit: boolean
    vnSpeed: VnTypewriterSpeed
}

interface RoomReadingProgress {
    /** Messages strictly before `baselineIndex` were already in the room before tracking began and count as read. */
    baselineIndex: number
    /** Message keys (`chatId` or fallback fingerprint) permanently completed by the user. */
    completed: string[]
    /** Map of message key -> sorted list of revealed block indices in `'blur'` mode. */
    revealed: Record<string, number[]>
    /** Map of message key -> last reached step index in `'vn'` mode so closing mid-way resumes cleanly. */
    vnStep: Record<string, number>
}

function loadInitialSettings(): ReadingModeSettings {
    try {
        const raw = localStorage.getItem(READING_SETTINGS_KEY)
        if (raw) {
            const p = JSON.parse(raw)
            return {
                mode: p?.mode === 'blur' || p?.mode === 'vn' ? p.mode : 'normal',
                breathSplit: Boolean(p?.breathSplit),
                vnSpeed: p?.vnSpeed === 'normal' || p?.vnSpeed === 'instant' ? p.vnSpeed : 'fast',
            }
        }
    } catch {
        // Ignore storage errors
    }
    return {
        mode: 'normal',
        breathSplit: false,
        vnSpeed: 'fast',
    }
}

function loadInitialProgress(): Record<string, RoomReadingProgress> {
    try {
        const raw = localStorage.getItem(READING_PROGRESS_KEY)
        if (raw) {
            const parsed = JSON.parse(raw)
            if (parsed && typeof parsed === 'object') return parsed
        }
    } catch {
        // Ignore storage errors
    }
    return {}
}

export interface ActiveVnSession {
    roomKey: string
    msgIndex: number
    msgKey: string
    renderedHtml: string
    /** Raw message data (`msg.data`) so hidden `<!--VN:...-->` directives, `[Scene|...]`, and `[Choices]` survive HTML sanitization */
    rawData?: string
    charName: string
    userName: string
    skinId: string
    chaId?: string
    /** True when the modal was manually opened to replay an older message */
    isReplay?: boolean
}

export const readingModeState = $state({
    settings: loadInitialSettings(),
    progressByRoom: loadInitialProgress(),
    revision: 0,
    /** Currently open fullscreen Visual Novel session (null when closed). */
    activeVn: null as ActiveVnSession | null,
    /** Message keys that the user explicitly dismissed from auto-opening VN during this session. */
    vnDismissedAutoOpen: {} as Record<string, boolean>,
})

function persistSettings(): void {
    try {
        localStorage.setItem(READING_SETTINGS_KEY, JSON.stringify(readingModeState.settings))
    } catch {
        // Ignore quota errors
    }
}

function persistProgress(): void {
    try {
        // Keep at most 40 rooms in storage so localStorage stays tiny
        const entries = Object.entries(readingModeState.progressByRoom)
        if (entries.length > 40) {
            readingModeState.progressByRoom = Object.fromEntries(entries.slice(-40))
        }
        localStorage.setItem(READING_PROGRESS_KEY, JSON.stringify(readingModeState.progressByRoom))
    } catch {
        // Ignore quota errors
    }
}

export function setSparkReadingMode(next: SparkReadingModeId): void {
    if (readingModeState.settings.mode === next) return
    readingModeState.settings.mode = next
    if (next !== 'vn') {
        readingModeState.activeVn = null
    }
    readingModeState.revision += 1
    persistSettings()
}

export function setBreathSplitEnabled(enabled: boolean): void {
    if (readingModeState.settings.breathSplit === enabled) return
    readingModeState.settings.breathSplit = enabled
    readingModeState.revision += 1
    persistSettings()
}

export function setVnTypewriterSpeed(speed: VnTypewriterSpeed): void {
    readingModeState.settings.vnSpeed = speed
    persistSettings()
}

export function buildReadingMsgKey(
    msg: { chatId?: string; role?: string; data?: string } | undefined | null,
    msgIndex: number,
): string {
    if (!msg) return `idx:${msgIndex}`
    if (msg.chatId && typeof msg.chatId === 'string') return `id:${msg.chatId}`
    const d = typeof msg.data === 'string' ? msg.data : ''
    let hash = 2166136261
    const sample = `${d.slice(0, 80)}|${d.length}`
    for (let i = 0; i < sample.length; i++) {
        hash ^= sample.charCodeAt(i)
        hash = Math.imul(hash, 16777619)
    }
    return `fp:${msgIndex}:${(hash >>> 0).toString(36)}`
}

/**
 * Pure read-only baseline computation (safe inside Svelte 5 `$derived` — NEVER mutates `$state`).
 */
function computeBaselineIndex(
    messages: ReadonlyArray<{ role?: string; chatId?: string; data?: string }> | undefined,
): number {
    const total = messages?.length ?? 0
    const lastIsChar = total > 0 && messages?.[total - 1]?.role === 'char'
    return lastIsChar ? Math.max(0, total - 1) : total
}

/**
 * Ensures a room has a persisted baseline in `readingModeState.progressByRoom`.
 * ONLY call this from event handlers / actions (never inside `$derived`!).
 */
export function ensureRoomReadingBaseline(
    roomKey: string,
    messages: ReadonlyArray<{ role?: string; chatId?: string; data?: string }> | undefined,
): RoomReadingProgress {
    const existing = readingModeState.progressByRoom[roomKey]
    const total = messages?.length ?? 0
    if (existing) {
        if (total < existing.baselineIndex) {
            existing.baselineIndex = Math.max(0, total - 1)
            persistProgress()
        }
        return existing
    }
    const created: RoomReadingProgress = {
        baselineIndex: computeBaselineIndex(messages),
        completed: [],
        revealed: {},
        vnStep: {},
    }
    readingModeState.progressByRoom[roomKey] = created
    persistProgress()
    return created
}

/**
 * Pure read-only check — safe to call inside `$derived` without triggering `state_unsafe_mutation`.
 */
export function isMessageUnreadForReadingMode(
    roomKey: string | undefined,
    msgIndex: number,
    msgKey: string,
    role: string | undefined,
    messages: ReadonlyArray<{ role?: string; chatId?: string; data?: string }> | undefined,
): boolean {
    if (!roomKey || role !== 'char' || msgIndex < 0) return false
    const existing = readingModeState.progressByRoom[roomKey]
    if (!existing) {
        const baseline = computeBaselineIndex(messages)
        return msgIndex >= baseline
    }
    const total = messages?.length ?? 0
    const effectiveBaseline = total < existing.baselineIndex ? Math.max(0, total - 1) : existing.baselineIndex
    if (msgIndex < effectiveBaseline) return false
    return !existing.completed.includes(msgKey)
}

export function getRevealedBlockSet(roomKey: string | undefined, msgKey: string): Set<number> {
    if (!roomKey) return new Set()
    const arr = readingModeState.progressByRoom[roomKey]?.revealed?.[msgKey]
    return new Set(Array.isArray(arr) ? arr : [])
}

export function revealBlurBlock(
    roomKey: string,
    msgKey: string,
    blockIdx: number,
    totalBlocks: number,
    messages?: ReadonlyArray<{ role?: string; chatId?: string; data?: string }>,
): void {
    const prog = ensureRoomReadingBaseline(roomKey, messages)
    const cur = new Set(prog.revealed[msgKey] ?? [])
    cur.add(blockIdx)
    if (totalBlocks > 0 && cur.size >= totalBlocks) {
        markMessageCompleted(roomKey, msgKey, messages)
        return
    }
    prog.revealed[msgKey] = Array.from(cur).sort((a, b) => a - b)
    readingModeState.revision += 1
    persistProgress()
}

export function markMessageCompleted(
    roomKey: string,
    msgKey: string,
    messages?: ReadonlyArray<{ role?: string; chatId?: string; data?: string }>,
): void {
    const prog = ensureRoomReadingBaseline(roomKey, messages)
    if (!prog.completed.includes(msgKey)) {
        prog.completed = [...prog.completed.slice(-120), msgKey]
    }
    delete prog.revealed[msgKey]
    delete prog.vnStep[msgKey]
    readingModeState.revision += 1
    persistProgress()
}

export function reLockMessageForReading(
    roomKey: string,
    msgIndex: number,
    msgKey: string,
    messages?: ReadonlyArray<{ role?: string; chatId?: string; data?: string }>,
): void {
    const prog = ensureRoomReadingBaseline(roomKey, messages)
    if (msgIndex < prog.baselineIndex) {
        prog.baselineIndex = msgIndex
    }
    prog.completed = prog.completed.filter((k) => k !== msgKey)
    delete prog.revealed[msgKey]
    delete prog.vnStep[msgKey]
    delete readingModeState.vnDismissedAutoOpen[msgKey]
    readingModeState.revision += 1
    persistProgress()
}

export function getSavedVnStep(roomKey: string, msgKey: string): number {
    return readingModeState.progressByRoom[roomKey]?.vnStep?.[msgKey] ?? 0
}

export function saveVnStep(
    roomKey: string,
    msgKey: string,
    stepIdx: number,
    messages?: ReadonlyArray<{ role?: string; chatId?: string; data?: string }>,
): void {
    const prog = ensureRoomReadingBaseline(roomKey, messages)
    prog.vnStep[msgKey] = Math.max(0, stepIdx)
    persistProgress()
}

export function openVnSession(session: ActiveVnSession): void {
    readingModeState.activeVn = session
}

/** Smoothly advances an already-open VN stage to the newly arrived bot message without closing the modal. */
export function advanceActiveVnSession(session: ActiveVnSession): void {
    if (!readingModeState.activeVn) {
        readingModeState.activeVn = session
        return
    }
    readingModeState.activeVn = session
}

export function closeVnSession(dismissAutoForMsgKey?: string): void {
    if (dismissAutoForMsgKey) {
        readingModeState.vnDismissedAutoOpen[dismissAutoForMsgKey] = true
    }
    readingModeState.activeVn = null
}

// ------------------------------------------------------------------ Breath-Splitting Engine (Wall-of-Text -> 1~2 Sentence Breaths)

const ABBREV_TAIL_RE = /(?:Mr|Mrs|Ms|Dr|Prof|St|Vol|Ch|No|vs|etc|Jr|Sr)$/i
const QUOTE_OPEN_TO_CLOSE: Record<string, string> = {
    '"': '"',
    '“': '”',
    '‘': '’',
    '「': '」',
    '『': '』',
    '《': '》',
    '〈': '〉',
    '(': ')',
    '（': '）',
    '[': ']',
}
const CLOSERS_SET = new Set(['”', '’', '」', '』', '》', '〉', ')', '）', ']'])

/**
 * Splits a dense narration paragraph into comfortable 1–2 sentence reading breaths without ever breaking
 * inside quotes, parentheses, inline HTML tags, ellipses (`...` / `…`), decimal numbers (`1.5`), or abbreviations.
 * Short paragraphs (< 120 chars or < 3 sentences) are returned unchanged as `[line]`.
 */
export function splitNarrationIntoBreaths(line: string): string[] {
    const trimmed = String(line ?? '').trim()
    if (trimmed.length < 120) return [line]

    const sentences: string[] = []
    const stack: string[] = []
    let inHtmlTag = false
    let segStart = 0

    for (let i = 0; i < trimmed.length; i++) {
        const ch = trimmed[i]

        if (inHtmlTag) {
            if (ch === '>') inHtmlTag = false
            continue
        }
        if (ch === '<' && /^<\/?[a-zA-Z]/.test(trimmed.slice(i, i + 4))) {
            inHtmlTag = true
            continue
        }

        // Straight quotes toggle on/off when not nested inside same quote
        if (ch === '"') {
            if (stack[stack.length - 1] === '"') stack.pop()
            else stack.push('"')
            continue
        }
        if (stack.length > 0 && ch === stack[stack.length - 1]) {
            stack.pop()
            continue
        }
        if (ch in QUOTE_OPEN_TO_CLOSE && ch !== '"') {
            stack.push(QUOTE_OPEN_TO_CLOSE[ch])
            continue
        }
        if (CLOSERS_SET.has(ch)) {
            const idx = stack.lastIndexOf(ch)
            if (idx >= 0) stack.splice(idx, 1)
            continue
        }

        // Only split at top-level sentence terminators
        if (stack.length > 0) continue

        if (ch === '.' || ch === '?' || ch === '!' || ch === '。' || ch === '？' || ch === '！') {
            // Skip repeated punctuation (`...`, `?!`, `!!`) until the last char of the run
            const next = trimmed[i + 1] ?? ''
            if (next === '.' || next === '?' || next === '!' || next === '…' || next === '。' || next === '？' || next === '！') {
                continue
            }
            // Skip decimal numbers like `3.2` or dates `1998.05`
            if (ch === '.' && /\d/.test(trimmed[i - 1] ?? '') && /\d/.test(next)) {
                continue
            }
            // Skip common English abbreviations like `Vol. 2` or `Mr. Kim`
            const beforeWord = trimmed.slice(Math.max(0, i - 6), i)
            if (ch === '.' && ABBREV_TAIL_RE.test(beforeWord)) {
                continue
            }

            // Require whitespace (or end of line) after the sentence terminator (and any trailing emphasis `*`)
            let endIdx = i + 1
            while (endIdx < trimmed.length && (trimmed[endIdx] === '*' || trimmed[endIdx] === '_')) {
                endIdx++
            }
            if (endIdx < trimmed.length && !/\s/.test(trimmed[endIdx])) {
                continue
            }

            const piece = trimmed.slice(segStart, endIdx).trim()
            if (piece) sentences.push(piece)
            segStart = endIdx
            while (segStart < trimmed.length && /\s/.test(trimmed[segStart])) {
                segStart++
            }
            i = segStart - 1
        }
    }

    if (segStart < trimmed.length) {
        const tail = trimmed.slice(segStart).trim()
        if (tail) sentences.push(tail)
    }

    if (sentences.length <= 1) return [line]
    // Even 2 sentences should split if the combined paragraph is long (>= 135 chars)
    if (sentences.length === 2 && trimmed.length < 135) return [line]

    // Group sentences into natural 1–2 sentence breaths (~65–135 chars per breath)
    const breaths: string[] = []
    let buffer = ''
    let countInBuffer = 0

    for (const sent of sentences) {
        if (!buffer) {
            buffer = sent
            countInBuffer = 1
            continue
        }
        // Merge a short sentence with the next if combined length stays comfortable (<= 125 chars) and <= 2 sentences
        if (countInBuffer < 2 && buffer.length < 68 && buffer.length + 1 + sent.length <= 130) {
            buffer = `${buffer} ${sent}`
            countInBuffer += 1
        } else {
            breaths.push(buffer)
            buffer = sent
            countInBuffer = 1
        }
    }
    if (buffer) {
        // Avoid leaving a tiny 1-word orphan tail (< 18 chars) alone at the end
        if (breaths.length > 0 && buffer.length < 18) {
            breaths[breaths.length - 1] = `${breaths[breaths.length - 1]} ${buffer}`
        } else {
            breaths.push(buffer)
        }
    }

    return breaths.length > 1 ? breaths : [line]
}
