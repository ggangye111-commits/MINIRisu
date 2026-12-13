// MINIRisu: how chat rooms that carry on the same story are named.
//
// Jeongmin's rule (2026-12-12): parts are linked with an arrow — "도쿄 생활", "도쿄 생활 ▸ 2", "도쿄 생활 ▸ 3".
// Before that, every tool added its own tail and names piled up: Risu's chat copy "(Copy)", "(Copy 2)",
// the memory_note plugin's "(이어서)", "(이어서 2)", OrganizeGod's pasted "📋". Everything that makes a new part
// asks this file for the name, and the chat-room tab can turn old tails into the arrow form in one go.
//
// The memory_note plugin (repo ggangye111-commits/memory_notes, `movedName`) follows the same rule in its own code;
// change both together.

export const PART_ARROW = '▸'

/** Old tails at the end of a chat name, removed when tidying. "(Branch)" is not one: a branch is a different path. */
const OLD_TAIL_RE = /\s*(?:\((?:이어서|copy|복사본|사본)(?:\s*\d+)?\)|📋)\s*$/iu
const PART_RE = new RegExp(`\\s*${PART_ARROW}\\s*(\\d+)\\s*$`, 'u')

export interface ParsedChatName {
    /** The story's name without any tail or part number. */
    base: string
    /** Part number written with the arrow (1 when there is none). */
    part: number
    /** Whether old tails were found. */
    hadOldTail: boolean
}

export function parseChatName(name: string | undefined | null): ParsedChatName {
    let rest = String(name ?? '').trim()
    let hadOldTail = false
    let part = 1
    // Tails can repeat and mix ("X (이어서) (이어서)", "X ▸ 2 (copy)"), so peel until nothing changes.
    for (;;) {
        const before = rest
        const old = rest.match(OLD_TAIL_RE)
        if (old) {
            rest = rest.slice(0, rest.length - old[0].length)
            hadOldTail = true
        }
        const arrow = rest.match(PART_RE)
        if (arrow) {
            rest = rest.slice(0, rest.length - arrow[0].length)
            if (part === 1) part = Number(arrow[1])
        }
        if (rest === before) break
    }
    return { base: rest.trim(), part, hadOldTail }
}

export function partName(base: string, part: number): string {
    return part <= 1 ? base : `${base} ${PART_ARROW} ${part}`
}

/**
 * The name for a new part that follows `original`, among `existingNames` (the bot's other chats): the next part number
 * no chat of the same story uses yet. "도쿄 생활 ▸ 2" → "도쿄 생활 ▸ 3" (or ▸ 4 if 3 exists).
 */
export function nextPartName(original: string, existingNames: Iterable<string | undefined>, fallbackBase = 'Chat'): string {
    const base = parseChatName(original).base || fallbackBase
    const taken = new Set<string>()
    // Start after both the number of chats of this story and its highest arrow part: a chat still named the old way
    // ("도쿄 (이어서)") is a part too, so the next one is ▸ 3, and tidying later gives the old one ▸ 2.
    let count = 0
    let highest = 1
    for (const n of existingNames) {
        if (!n) continue
        const name = String(n).trim()
        taken.add(name)
        const parsed = parseChatName(name)
        if (parsed.base !== base) continue
        count++
        if (!parsed.hadOldTail) highest = Math.max(highest, parsed.part)
    }
    for (let part = Math.max(count, highest) + 1; ; part++) {
        const name = partName(base, part)
        if (!taken.has(name)) return name
    }
}

export interface ChatRename {
    index: number
    from: string
    to: string
}

/**
 * Plan for the chat-room tab's "꼬리표 정리": every chat whose name has an old tail gets the arrow form.
 * Names already in arrow form (and the plain story name, which is part 1) keep their number; tailed chats take the
 * lowest free part numbers of their story, in chat-list order. Nothing else is renamed.
 */
export function planChatNameTidy(names: Array<string | undefined>): ChatRename[] {
    const parsed = names.map((n) => parseChatName(n))
    const usedParts = new Map<string, Set<number>>()
    for (const p of parsed) {
        if (p.hadOldTail || !p.base) continue
        const used = usedParts.get(p.base) ?? new Set<number>()
        used.add(p.part)
        usedParts.set(p.base, used)
    }
    const renames: ChatRename[] = []
    parsed.forEach((p, index) => {
        if (!p.hadOldTail || !p.base) return
        const used = usedParts.get(p.base) ?? new Set<number>()
        let part = 1
        while (used.has(part)) part++
        used.add(part)
        usedParts.set(p.base, used)
        const to = partName(p.base, part)
        const from = String(names[index] ?? '')
        if (to !== from) renames.push({ index, from, to })
    })
    return renames
}
