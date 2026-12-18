// MINIRisu Built-in OrganizeGod Core Engine (r011 complete restoration + Preset/Global scopes + Bulk tools)
import { v4 } from 'uuid'
import { safeStructuredClone } from '../polyfill'
import type { customscript, loreBook } from '../storage/database.svelte'
import type { RisuModule } from '../process/modules'

export type LoreScopeKind = 'charLore' | 'chatLore' | 'moduleLore' | 'globalLore'
export type RegexScopeKind = 'charRegex' | 'moduleRegex' | 'presetRegex' | 'globalRegex'

export interface LoreSearchHit {
    scope: LoreScopeKind
    targetId: string
    targetName: string
    chatIndex?: number
    lorePage?: number
    index: number
    entry: loreBook
    moduleEnabled?: boolean
}

export interface RegexSearchHit {
    scope: RegexScopeKind
    targetId: string
    targetName: string
    index: number
    script: customscript
    moduleEnabled?: boolean
}

export interface RegexTraceStep {
    index: number
    comment: string
    type: string
    matched: boolean
    before: string
    after: string
    error?: string
}

/** Compat type accepting OrganizeGod.js legacy `_prevType` alongside MINIRisu `disabledFrom`. */
type CustomScriptWithCompat = customscript & { _prevType?: string }

export const ACTIVE_REGEX_TYPES = new Set(['editinput', 'editoutput', 'editprocess', 'editdisplay', 'edittrans'])

export const REGEX_TYPE_LABELS: Record<string, string> = {
    editinput: '입력문 수정',
    editoutput: '출력문 수정',
    editprocess: '요청문 수정',
    editdisplay: '화면 표시 수정',
    edittrans: '번역 표시 수정',
    disabled: '비활성',
}

export const REGEX_TYPE_SHORT_LABELS: Record<string, string> = {
    editinput: '입력',
    editoutput: '출력',
    editprocess: '요청',
    editdisplay: '표시',
    edittrans: '번역',
    disabled: '꺼짐',
}

function deepClone<T>(v: T): T {
    try {
        return safeStructuredClone(v)
    } catch {
        return JSON.parse(JSON.stringify(v))
    }
}

export function createNewLoreEntry(folderId?: string): loreBook {
    return {
        key: '',
        secondkey: '',
        insertorder: 100,
        comment: '새 로어북',
        content: '',
        mode: 'normal',
        alwaysActive: false,
        selective: false,
        useRegex: false,
        activationPercent: undefined,
        extentions: { risu_case_sensitive: false },
        ...(folderId ? { folder: folderId } : {}),
    }
}

export function createNewLoreFolder(name = '새 폴더', parentFolderId?: string): loreBook {
    return {
        key: `\uf000folder:${v4()}`,
        secondkey: '',
        insertorder: 100,
        comment: name,
        content: '',
        mode: 'folder',
        alwaysActive: false,
        selective: false,
        ...(parentFolderId ? { folder: parentFolderId } : {}),
    }
}

export function createNewRegexScript(type = 'editdisplay'): customscript {
    const validType = ACTIVE_REGEX_TYPES.has(type) || type === 'disabled' ? type : 'editdisplay'
    return {
        comment: '새 정규식',
        in: '',
        out: '',
        type: validType,
        ableFlag: false,
        flag: 'g',
    }
}

export function isLoreFolder(entry: loreBook | undefined | null): boolean {
    return entry?.mode === 'folder'
}

/**
 * Checks whether a lorebook entry has `alwaysActive === false` AND empty `key` (and is not force-activated via `@@activate`),
 * which means Risu's `loadLoreBookV3Prompt` will never activate it.
 */
export function isLoreUnreachableNoKey(entry: loreBook | undefined | null): boolean {
    if (!entry || isLoreFolder(entry)) return false
    if (entry.alwaysActive || entry.mode === 'constant' || entry.mode === 'child') return false
    if ((entry.key ?? '').trim().length > 0) return false
    if (/^\s*@@activate\b/m.test(entry.content ?? '')) return false
    return true
}

/**
 * Finds duplicate lore entries either across the entire `list` or restricted to `candidateIndices` when provided.
 */
export function findDuplicateLoreIndices(list: readonly loreBook[], candidateIndices?: ReadonlySet<number>): number[] {
    const seen = new Set<string>()
    const dupes: number[] = []
    for (let i = 0; i < list.length; i++) {
        if (candidateIndices && candidateIndices.size > 0 && !candidateIndices.has(i)) continue
        const item = list[i]
        if (!item || isLoreFolder(item)) continue
        const sig = `${(item.comment ?? '').trim().toLowerCase()}\0${(item.key ?? '').trim().toLowerCase()}\0${(item.content ?? '').trim()}`
        if (seen.has(sig)) {
            dupes.push(i)
        } else {
            seen.add(sig)
        }
    }
    return dupes
}

export function applyBulkLorePatch(
    list: loreBook[],
    indices: readonly number[],
    patch: { alwaysActive?: boolean; insertorder?: number; folder?: string | null }
): number {
    let changed = 0
    for (const idx of indices) {
        const item = list[idx]
        if (!item || isLoreFolder(item)) continue
        if (patch.alwaysActive !== undefined) item.alwaysActive = patch.alwaysActive
        if (patch.insertorder !== undefined && Number.isFinite(patch.insertorder)) {
            item.insertorder = Math.trunc(patch.insertorder)
        }
        if (patch.folder !== undefined) {
            if (patch.folder === null) delete item.folder
            else item.folder = patch.folder
        }
        changed++
    }
    return changed
}

// ------------------------------------------------------------------ Nested Folder Tree & Reordering

export interface LoreTreeFolderNode {
    index: number
    key: string
    name: string
    alwaysActive: boolean
    parentKey: string | null
    depth: number
    subFolders: LoreTreeFolderNode[]
    items: Array<{ index: number; item: loreBook }>
}

export interface LoreFolderTree {
    rootFolders: LoreTreeFolderNode[]
    unfiledItems: Array<{ index: number; item: loreBook }>
    flatFolders: Array<{ index: number; key: string; name: string; alwaysActive: boolean; parentKey: string | null; depth: number }>
    folderByKey: Map<string, LoreTreeFolderNode>
}

/**
 * Builds a cycle-safe hierarchical folder tree from flat Risu `loreBook[]` entries.
 */
export function buildLoreFolderTree(
    fullList: readonly loreBook[],
    visibleLoreEntries?: ReadonlyArray<{ index: number; item: loreBook }>
): LoreFolderTree {
    const folderNodes = new Map<string, LoreTreeFolderNode>()
    const rawFolders: Array<{ index: number; item: loreBook }> = []

    fullList.forEach((item, index) => {
        if (item && isLoreFolder(item) && item.key) {
            rawFolders.push({ index, item })
            folderNodes.set(item.key, {
                index,
                key: item.key,
                name: item.comment || '이름 없는 폴더',
                alwaysActive: Boolean(item.alwaysActive),
                parentKey: null,
                depth: 0,
                subFolders: [],
                items: [],
            })
        }
    })

    // Resolve parent pointers safely (prevent self-parenting and cycles)
    for (const { item } of rawFolders) {
        const node = folderNodes.get(item.key)!
        const candidateParent = item.folder
        if (candidateParent && candidateParent !== item.key && folderNodes.has(candidateParent)) {
            let cursor: string | undefined = candidateParent
            const visited = new Set<string>([item.key])
            let cycle = false
            while (cursor) {
                if (visited.has(cursor)) {
                    cycle = true
                    break
                }
                visited.add(cursor)
                const parentEntry = rawFolders.find((f) => f.item.key === cursor)?.item
                cursor = parentEntry?.folder
            }
            if (!cycle) {
                node.parentKey = candidateParent
            }
        }
    }

    const rootFolders: LoreTreeFolderNode[] = []
    for (const { item } of rawFolders) {
        const node = folderNodes.get(item.key)!
        if (node.parentKey && folderNodes.has(node.parentKey)) {
            folderNodes.get(node.parentKey)!.subFolders.push(node)
        } else {
            rootFolders.push(node)
        }
    }

    const flatFolders: LoreFolderTree['flatFolders'] = []
    const assignDepth = (nodes: LoreTreeFolderNode[], depth: number) => {
        for (const n of nodes) {
            n.depth = depth
            flatFolders.push({
                index: n.index,
                key: n.key,
                name: n.name,
                alwaysActive: n.alwaysActive,
                parentKey: n.parentKey,
                depth,
            })
            assignDepth(n.subFolders, depth + 1)
        }
    }
    assignDepth(rootFolders, 0)

    const entriesToPlace = visibleLoreEntries ?? fullList
        .map((item, index) => ({ index, item }))
        .filter((x) => x.item && !isLoreFolder(x.item))

    const unfiledItems: Array<{ index: number; item: loreBook }> = []
    for (const entry of entriesToPlace) {
        if (!entry.item || isLoreFolder(entry.item)) continue
        const fk = entry.item.folder
        if (fk && folderNodes.has(fk)) {
            folderNodes.get(fk)!.items.push(entry)
        } else {
            unfiledItems.push(entry)
        }
    }

    return {
        rootFolders,
        unfiledItems,
        flatFolders,
        folderByKey: folderNodes,
    }
}

/**
 * Collects all lore item indices inside `folderKey` and any nested descendant folders.
 */
export function collectDescendantLoreIndices(tree: LoreFolderTree, folderKey: string, includeFolderEntries = false): number[] {
    const out: number[] = []
    const visit = (node: LoreTreeFolderNode | undefined) => {
        if (!node) return
        if (includeFolderEntries) out.push(node.index)
        for (const item of node.items) out.push(item.index)
        for (const sub of node.subFolders) visit(sub)
    }
    visit(tree.folderByKey.get(folderKey))
    return out
}

/**
 * Moves a folder up/down among its sibling folders (same `parentKey`).
 */
export function moveLoreFolderAmongSiblings(list: loreBook[], folderIndex: number, direction: -1 | 1): boolean {
    const target = list[folderIndex]
    if (!target || !isLoreFolder(target)) return false
    const tree = buildLoreFolderTree(list)
    const node = tree.folderByKey.get(target.key)
    if (!node) return false
    const siblings = node.parentKey
        ? (tree.folderByKey.get(node.parentKey)?.subFolders ?? [])
        : tree.rootFolders
    const pos = siblings.findIndex((s) => s.index === folderIndex)
    if (pos < 0) return false
    const swapPos = pos + direction
    if (swapPos < 0 || swapPos >= siblings.length) return false
    const swapIdx = siblings[swapPos].index
    const tmp = list[folderIndex]
    list[folderIndex] = list[swapIdx]
    list[swapIdx] = tmp
    return true
}

// ------------------------------------------------------------------ Visible-aware Reordering & Block Move

/**
 * Moves an item up or down relative to the currently visible (filtered) index list so
 * hidden items in other folders or types are never silently swapped (fixes O6).
 */
export function moveItemInVisibleOrder<T>(
    list: T[],
    visibleIndices: readonly number[],
    targetRawIndex: number,
    direction: -1 | 1
): boolean {
    const visPos = visibleIndices.indexOf(targetRawIndex)
    if (visPos < 0) return false
    const swapVisPos = visPos + direction
    if (swapVisPos < 0 || swapVisPos >= visibleIndices.length) return false
    const swapRawIndex = visibleIndices[swapVisPos]
    if (swapRawIndex < 0 || swapRawIndex >= list.length) return false
    const tmp = list[targetRawIndex]
    list[targetRawIndex] = list[swapRawIndex]
    list[swapRawIndex] = tmp
    return true
}

export function moveItemToPosition<T>(list: T[], fromIndex: number, toIndex: number): boolean {
    if (fromIndex < 0 || fromIndex >= list.length) return false
    const clamped = Math.max(0, Math.min(list.length - 1, Math.floor(toIndex)))
    if (clamped === fromIndex) return false
    const [item] = list.splice(fromIndex, 1)
    list.splice(clamped, 0, item)
    return true
}

/**
 * Computes the final array index when dragging `fromIndex` before or after `overIndex`.
 */
export function computeDragReorderTargetIndex(
    fromIndex: number,
    overIndex: number,
    placement: 'before' | 'after',
    listLength: number
): number {
    if (listLength <= 0 || fromIndex < 0 || fromIndex >= listLength) return fromIndex
    const clampedOver = Math.max(0, Math.min(listLength - 1, Math.floor(overIndex)))
    const rawInsert = placement === 'before' ? clampedOver : clampedOver + 1
    const adjusted = fromIndex < rawInsert ? rawInsert - 1 : rawInsert
    return Math.max(0, Math.min(listLength - 1, adjusted))
}

/**
 * Applies a drag-and-drop reorder in place and returns `{ moved, finalIndex }`.
 */
export function applyDragReorder<T>(
    list: T[],
    fromIndex: number,
    overIndex: number,
    placement: 'before' | 'after'
): { moved: boolean; finalIndex: number } {
    const finalIndex = computeDragReorderTargetIndex(fromIndex, overIndex, placement, list.length)
    const moved = moveItemToPosition(list, fromIndex, finalIndex)
    return { moved, finalIndex }
}

/**
 * Moves a multi-selected group of indices up or down together within `visibleIndices`,
 * returning the updated selected index set so selection follows the moved items cleanly!
 */
export function moveSelectedBlockInVisibleOrder<T>(
    list: T[],
    visibleIndices: readonly number[],
    selectedIndices: ReadonlySet<number>,
    direction: -1 | 1
): Set<number> | null {
    const selectedVisPositions = visibleIndices
        .map((rawIdx, visPos) => ({ rawIdx, visPos }))
        .filter((x) => selectedIndices.has(x.rawIdx))

    if (selectedVisPositions.length === 0) return null

    if (direction === -1) {
        if (selectedVisPositions[0].visPos === 0) return null
    } else {
        if (selectedVisPositions[selectedVisPositions.length - 1].visPos === visibleIndices.length - 1) return null
    }

    const ordered = direction === -1 ? selectedVisPositions : [...selectedVisPositions].reverse()
    const nextSelected = new Set<number>(selectedIndices)

    for (const { visPos } of ordered) {
        const fromRaw = visibleIndices[visPos]
        const toRaw = visibleIndices[visPos + direction]
        const tmp = list[fromRaw]
        list[fromRaw] = list[toRaw]
        list[toRaw] = tmp
        nextSelected.delete(fromRaw)
        nextSelected.add(toRaw)
    }

    // Preserve any selected indices that were outside visibleIndices
    for (const idx of selectedIndices) {
        if (!visibleIndices.includes(idx)) nextSelected.add(idx)
    }

    return nextSelected
}

/**
 * Expands selection between the first and last currently selected items in `visibleIndices`.
 */
export function computeRangeSelection(
    visibleIndices: readonly number[],
    selectedIndices: ReadonlySet<number>
): Set<number> {
    let firstVis = -1
    let lastVis = -1
    for (let i = 0; i < visibleIndices.length; i++) {
        if (selectedIndices.has(visibleIndices[i])) {
            if (firstVis < 0) firstVis = i
            lastVis = i
        }
    }
    const next = new Set<number>(selectedIndices)
    if (firstVis >= 0 && lastVis > firstVis) {
        for (let i = firstVis; i <= lastVis; i++) {
            next.add(visibleIndices[i])
        }
    }
    return next
}

/**
 * Inverts selection across `visibleIndices` (preserving any off-filter selections).
 */
export function computeInvertedSelection(
    visibleIndices: readonly number[],
    selectedIndices: ReadonlySet<number>
): Set<number> {
    const next = new Set<number>(selectedIndices)
    for (const idx of visibleIndices) {
        if (next.has(idx)) next.delete(idx)
        else next.add(idx)
    }
    return next
}

// ------------------------------------------------------------------ Risu-Compatible Import / Export + Bidirectional Regex Disabled Compat

/**
 * Risu standard lorebook export format: `{ type: 'risu', ver: 1, data: exportItems }`.
 * Accepted by `importLoreBook`, `ModuleMenu`, and OrganizeGod!
 */
export function serializeLoreExport(entries: readonly loreBook[]): { type: 'risu'; ver: 1; data: loreBook[] } {
    return {
        type: 'risu',
        ver: 1,
        data: deepClone([...entries]),
    }
}

/**
 * Selects lore entries for export. When `selectedIndices` is non-empty, exports only those entries
 * plus any parent folder definitions referenced by them so folder structure stays intact on re-import!
 */
export function pickLoreEntriesForExport(
    list: readonly loreBook[],
    selectedIndices?: ReadonlySet<number>
): loreBook[] {
    if (!selectedIndices || selectedIndices.size === 0) {
        return deepClone([...list])
    }
    const includeIndices = new Set<number>()
    const folderIndexByKey = new Map<string, number>()
    list.forEach((item, idx) => {
        if (item && isLoreFolder(item) && item.key) {
            folderIndexByKey.set(item.key, idx)
        }
    })

    const addFolderAncestors = (folderKey: string | undefined) => {
        let cur = folderKey
        const seen = new Set<string>()
        while (cur && !seen.has(cur)) {
            seen.add(cur)
            const fIdx = folderIndexByKey.get(cur)
            if (fIdx === undefined) break
            includeIndices.add(fIdx)
            cur = list[fIdx]?.folder
        }
    }

    for (const idx of selectedIndices) {
        const item = list[idx]
        if (!item) continue
        includeIndices.add(idx)
        if (item.folder) addFolderAncestors(item.folder)
    }

    return Array.from(includeIndices)
        .sort((a, b) => a - b)
        .map((i) => deepClone(list[i]))
}

export function serializeRegexExport(scripts: readonly customscript[]): { type: 'regex'; data: customscript[] } {
    return {
        type: 'regex',
        data: deepClone([...scripts]),
    }
}

/**
 * Returns the original execution stage of a regex script, recognizing BOTH MINIRisu's `disabledFrom`
 * and OrganizeGod.js's `_prevType` seamlessly!
 */
export function getRegexOriginalStage(script: customscript | undefined | null): string {
    if (!script) return 'editdisplay'
    if (script.type !== 'disabled') return script.type
    const compat = script as CustomScriptWithCompat
    const from = compat.disabledFrom || compat._prevType
    return from && ACTIVE_REGEX_TYPES.has(from) ? from : 'editdisplay'
}

/**
 * Returns human-friendly badge label for a regex script:
 * - Enabled: e.g. `"화면 표시 수정"`
 * - Disabled: `"꺼짐 · 화면 표시 수정"` (shows original stage clearly!)
 */
export function getRegexStageBadgeLabel(script: customscript | undefined | null, short = false): string {
    if (!script) return ''
    const map = short ? REGEX_TYPE_SHORT_LABELS : REGEX_TYPE_LABELS
    if (script.type !== 'disabled') {
        return map[script.type] ?? script.type
    }
    const orig = getRegexOriginalStage(script)
    const origLabel = map[orig] ?? orig
    return `꺼짐 · ${origLabel}`
}

/**
 * Disable / re-enable a regex script without losing its original type.
 * Writes BOTH `disabledFrom` (MINIRisu) and `_prevType` (OrganizeGod.js r011) while disabled,
 * and cleans up both when re-enabled for 100% bidirectional compatibility!
 */
export function setRegexScriptEnabled(script: customscript, enabled: boolean): void {
    const compat = script as CustomScriptWithCompat
    if (!enabled) {
        if (compat.type === 'disabled') {
            const orig = getRegexOriginalStage(compat)
            compat.disabledFrom = orig
            compat._prevType = orig
            return
        }
        const orig = ACTIVE_REGEX_TYPES.has(compat.type) ? compat.type : 'editdisplay'
        compat.disabledFrom = orig
        compat._prevType = orig
        compat.type = 'disabled'
        return
    }
    if (compat.type !== 'disabled') return
    const restored = getRegexOriginalStage(compat)
    compat.type = restored
    delete compat.disabledFrom
    delete compat._prevType
}

/**
 * Changes the execution stage of a regex script. If the script is currently `disabled`,
 * updates its remembered original stage (`disabledFrom` & `_prevType`) while keeping it disabled
 * unless `nextStage` itself is `'disabled'`.
 */
export function setRegexScriptStage(script: customscript, nextStage: string): void {
    if (nextStage === 'disabled') {
        setRegexScriptEnabled(script, false)
        return
    }
    if (!ACTIVE_REGEX_TYPES.has(nextStage)) return
    const compat = script as CustomScriptWithCompat
    if (compat.type === 'disabled') {
        compat.disabledFrom = nextStage
        compat._prevType = nextStage
    } else {
        compat.type = nextStage
    }
}

export function applyBulkRegexPatch(
    list: customscript[],
    indices: readonly number[],
    patch: { enabled?: boolean; stage?: string }
): number {
    let changed = 0
    for (const idx of indices) {
        const s = list[idx]
        if (!s) continue
        if (patch.enabled !== undefined) {
            setRegexScriptEnabled(s, patch.enabled)
        }
        if (patch.stage !== undefined) {
            if (patch.stage === 'disabled') {
                setRegexScriptEnabled(s, false)
            } else if (ACTIVE_REGEX_TYPES.has(patch.stage)) {
                if (s.type === 'disabled') {
                    // When user explicitly bulk-assigns an active stage, switch to that stage directly
                    const compat = s as CustomScriptWithCompat
                    s.type = patch.stage
                    delete compat.disabledFrom
                    delete compat._prevType
                } else {
                    s.type = patch.stage
                }
            }
        }
        changed++
    }
    return changed
}

export function parseRegexImport(raw: unknown): customscript[] | null {
    let arr: unknown[] | null = null
    if (Array.isArray(raw)) {
        arr = raw
    } else if (raw && typeof raw === 'object' && Array.isArray((raw as any).data)) {
        arr = (raw as any).data
    } else if (raw && typeof raw === 'object' && Array.isArray((raw as any).regex)) {
        arr = (raw as any).regex
    }
    if (!arr) return null

    const validTypes = new Set(['editinput', 'editoutput', 'editprocess', 'editdisplay', 'edittrans', 'disabled'])
    const out: customscript[] = []
    for (const item of arr) {
        if (!item || typeof item !== 'object') continue
        const s = item as Record<string, unknown>
        if (typeof s.in !== 'string' && typeof s.out !== 'string' && typeof s.comment !== 'string') continue
        const type = typeof s.type === 'string' && validTypes.has(s.type) ? s.type : 'editdisplay'
        const rawFrom = typeof s.disabledFrom === 'string'
            ? s.disabledFrom
            : typeof s._prevType === 'string'
                ? s._prevType
                : undefined
        const validFrom = rawFrom && ACTIVE_REGEX_TYPES.has(rawFrom) ? rawFrom : undefined

        const entry: CustomScriptWithCompat = {
            comment: typeof s.comment === 'string' ? s.comment : '',
            in: typeof s.in === 'string' ? s.in : '',
            out: typeof s.out === 'string' ? s.out : '',
            type,
            ableFlag: Boolean(s.ableFlag),
            flag: typeof s.flag === 'string' ? s.flag : 'g',
        }
        if (type === 'disabled' && validFrom) {
            entry.disabledFrom = validFrom
            entry._prevType = validFrom
        }
        out.push(entry)
    }
    return out
}

export function validateAndSanitizeLoreImport(raw: unknown): loreBook[] | null {
    let arr: unknown[] | null = null
    if (Array.isArray(raw)) {
        arr = raw
    } else if (raw && typeof raw === 'object' && Array.isArray((raw as any).data)) {
        arr = (raw as any).data
    } else if (raw && typeof raw === 'object' && Array.isArray((raw as any).lorebook)) {
        arr = (raw as any).lorebook
    }
    if (!arr) return null

    const sanitized: loreBook[] = []
    for (const item of arr) {
        if (!item || typeof item !== 'object') continue
        const l = item as Record<string, unknown>
        const entry: loreBook = {
            key: typeof l.key === 'string' ? l.key : '',
            secondkey: typeof l.secondkey === 'string' ? l.secondkey : '',
            insertorder: Number.isFinite(Number(l.insertorder)) ? Number(l.insertorder) : 100,
            comment: typeof l.comment === 'string' ? l.comment : '',
            content: typeof l.content === 'string' ? l.content : '',
            mode: (typeof l.mode === 'string' ? l.mode : 'normal') as loreBook['mode'],
            alwaysActive: Boolean(l.alwaysActive),
            selective: Boolean(l.selective),
            useRegex: Boolean(l.useRegex),
            ...(l.activationPercent !== undefined && l.activationPercent !== null && l.activationPercent !== '' && Number.isFinite(Number(l.activationPercent))
                ? { activationPercent: Number(l.activationPercent) }
                : {}),
            ...(typeof l.folder === 'string' && l.folder ? { folder: l.folder } : {}),
            ...(l.extentions && typeof l.extentions === 'object' ? { extentions: deepClone(l.extentions as any) } : {}),
            ...(typeof l.id === 'string' ? { id: l.id } : {}),
        }
        sanitized.push(entry)
    }

    // Clear dangling folder references (including folder->folder parent links) that do not exist in the imported batch
    const validFolderKeys = new Set(sanitized.filter(isLoreFolder).map((f) => f.key))
    for (const item of sanitized) {
        if (item.folder && (!validFolderKeys.has(item.folder) || (isLoreFolder(item) && item.folder === item.key))) {
            delete item.folder
        }
    }
    return sanitized
}

// ------------------------------------------------------------------ Bulk Search & Replace (Lorebook & Regex)

export type LoreReplaceField = 'comment' | 'key' | 'secondkey' | 'content'
export type RegexReplaceField = 'comment' | 'in' | 'out'

export interface SearchReplaceMatch<F extends string> {
    id: string
    itemIndex: number
    itemTitle: string
    field: F
    count: number
    before: string
    after: string
}

export function buildSearchReplaceRegex(
    findText: string,
    options: { caseSensitive?: boolean; useRegex?: boolean }
): { regex: RegExp | null; error?: string } {
    if (!findText) return { regex: null }
    const flags = options.caseSensitive ? 'g' : 'gi'
    try {
        const pattern = options.useRegex
            ? findText
            : findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        return { regex: new RegExp(pattern, flags) }
    } catch (err) {
        return {
            regex: null,
            error: err instanceof Error ? err.message : String(err),
        }
    }
}

function countSafeRegexMatches(text: string, regex: RegExp): number {
    const re = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`)
    let count = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null && count < 5000) {
        if (m[0].length === 0) {
            re.lastIndex++
            continue
        }
        count++
    }
    return count
}

export function previewLoreSearchReplace(
    list: readonly loreBook[],
    findText: string,
    replaceText: string,
    options: {
        fields: readonly LoreReplaceField[]
        caseSensitive?: boolean
        useRegex?: boolean
        onlyIndices?: ReadonlySet<number>
    }
): { matches: SearchReplaceMatch<LoreReplaceField>[]; error?: string } {
    const { regex, error } = buildSearchReplaceRegex(findText, options)
    if (error || !regex) return { matches: [], error }
    const matches: SearchReplaceMatch<LoreReplaceField>[] = []

    for (let idx = 0; idx < list.length; idx++) {
        if (options.onlyIndices && !options.onlyIndices.has(idx)) continue
        const entry = list[idx]
        if (!entry || isLoreFolder(entry)) continue
        for (const field of options.fields) {
            const before = String(entry[field] ?? '')
            if (!before) continue
            const count = countSafeRegexMatches(before, regex)
            if (count > 0) {
                const after = before.replace(new RegExp(regex.source, regex.flags), replaceText)
                if (after !== before) {
                    matches.push({
                        id: `${idx}:${field}`,
                        itemIndex: idx,
                        itemTitle: entry.comment || entry.key || `로어 #${idx + 1}`,
                        field,
                        count,
                        before,
                        after,
                    })
                }
            }
        }
    }

    return { matches }
}

export function previewRegexSearchReplace(
    list: readonly customscript[],
    findText: string,
    replaceText: string,
    options: {
        fields: readonly RegexReplaceField[]
        caseSensitive?: boolean
        useRegex?: boolean
        onlyIndices?: ReadonlySet<number>
    }
): { matches: SearchReplaceMatch<RegexReplaceField>[]; error?: string } {
    const { regex, error } = buildSearchReplaceRegex(findText, options)
    if (error || !regex) return { matches: [], error }
    const matches: SearchReplaceMatch<RegexReplaceField>[] = []

    for (let idx = 0; idx < list.length; idx++) {
        if (options.onlyIndices && !options.onlyIndices.has(idx)) continue
        const script = list[idx]
        if (!script) continue
        for (const field of options.fields) {
            const before = String(script[field] ?? '')
            if (!before) continue
            const count = countSafeRegexMatches(before, regex)
            if (count > 0) {
                const after = before.replace(new RegExp(regex.source, regex.flags), replaceText)
                if (after !== before) {
                    matches.push({
                        id: `${idx}:${field}`,
                        itemIndex: idx,
                        itemTitle: script.comment || script.in || `정규식 #${idx + 1}`,
                        field,
                        count,
                        before,
                        after,
                    })
                }
            }
        }
    }

    return { matches }
}

// ------------------------------------------------------------------ O7: Folder-Preserving Clipboards & Cross-Target Transfer

let loreClipboard: loreBook[] = []
let regexClipboard: customscript[] = []

/**
 * Expands a selection of lore indices to include any selected folders' descendant folders & items,
 * AND (optionally) ancestor folder definitions so nested hierarchies transfer cleanly!
 */
export function collectLoreWithFolderContext(
    list: readonly loreBook[],
    indices: readonly number[],
    includeAncestorFolders = false
): loreBook[] {
    const tree = buildLoreFolderTree(list)
    const indexSet = new Set(indices)

    for (const idx of indices) {
        const item = list[idx]
        if (item && isLoreFolder(item) && item.key) {
            for (const descIdx of collectDescendantLoreIndices(tree, item.key, true)) {
                indexSet.add(descIdx)
            }
        }
    }

    if (includeAncestorFolders) {
        for (const idx of Array.from(indexSet)) {
            const item = list[idx]
            let parentKey = item?.folder
            const seen = new Set<string>()
            while (parentKey && !seen.has(parentKey)) {
                seen.add(parentKey)
                const fNode = tree.folderByKey.get(parentKey)
                if (!fNode) break
                indexSet.add(fNode.index)
                parentKey = fNode.parentKey ?? undefined
            }
        }
    }

    // Order folders parent-first (by depth), then preserve original relative order for items
    return Array.from(indexSet)
        .sort((a, b) => {
            const itemA = list[a]
            const itemB = list[b]
            const isFA = isLoreFolder(itemA)
            const isFB = isLoreFolder(itemB)
            if (isFA && isFB) {
                const dA = (itemA?.key && tree.folderByKey.get(itemA.key)?.depth) ?? 0
                const dB = (itemB?.key && tree.folderByKey.get(itemB.key)?.depth) ?? 0
                if (dA !== dB) return dA - dB
            }
            return a - b
        })
        .map((i) => list[i])
        .filter((x): x is loreBook => Boolean(x))
        .map((x) => deepClone(x))
}

export function copyLoreEntries(list: readonly loreBook[], indices: readonly number[]): number {
    loreClipboard = collectLoreWithFolderContext(list, indices, false)
    return loreClipboard.length
}

export function getLoreClipboardCount(): number {
    return loreClipboard.length
}

/**
 * Appends lore entries into `target` while generating fresh folder keys for copied/imported
 * folder entries and remapping child (and nested subfolder!) `folder` pointers to those new keys.
 */
export function appendLoreEntriesPreservingFolders(
    target: loreBook[],
    sourceItems: readonly loreBook[],
    fallbackFolderId?: string
): number {
    const folderKeyMap = new Map<string, string>()
    const clones = sourceItems.map((item) => deepClone(item))

    // 1) Assign fresh unique folder keys to all folder entries in the batch
    for (const item of clones) {
        if (isLoreFolder(item)) {
            const oldKey = item.key
            const freshKey = `\uf000folder:${v4()}`
            if (oldKey) folderKeyMap.set(oldKey, freshKey)
            item.key = freshKey
        }
    }

    // 2) Remap children AND nested subfolders whose parent folder was copied/imported together
    const existingTargetFolders = new Set(target.filter(isLoreFolder).map((f) => f.key))
    for (const item of clones) {
        if (item.folder && folderKeyMap.has(item.folder)) {
            item.folder = folderKeyMap.get(item.folder)
        } else if (!isLoreFolder(item) && fallbackFolderId) {
            item.folder = fallbackFolderId
        } else if (item.folder && !existingTargetFolders.has(item.folder)) {
            delete item.folder
        }
        target.push(item)
    }

    return clones.length
}

export function pasteLoreEntries(target: loreBook[], targetFolderId?: string): number {
    return appendLoreEntriesPreservingFolders(target, loreClipboard, targetFolderId)
}

export function copyRegexScripts(list: readonly customscript[], indices: readonly number[]): number {
    regexClipboard = []
    for (const idx of [...indices].sort((a, b) => a - b)) {
        const item = list[idx]
        if (item) regexClipboard.push(deepClone(item))
    }
    return regexClipboard.length
}

export function getRegexClipboardCount(): number {
    return regexClipboard.length
}

export function pasteRegexScripts(target: customscript[]): number {
    let added = 0
    for (const item of regexClipboard) {
        target.push(deepClone(item))
        added++
    }
    return added
}

// ------------------------------------------------------------------ O4: Module Conflict Inspector

export interface ModuleConflictItem {
    kind: 'loreKeyOverlap' | 'regexDuplicatePattern'
    signature: string
    sources: Array<{ moduleId: string; moduleName: string; entryName: string }>
}

export function detectModuleConflicts(
    modules: readonly RisuModule[],
    enabledIds: ReadonlySet<string>
): ModuleConflictItem[] {
    const activeMods = modules.filter((m) => enabledIds.has(m.id))
    const loreKeyMap = new Map<string, Array<{ moduleId: string; moduleName: string; entryName: string }>>()
    const regexPatMap = new Map<string, Array<{ moduleId: string; moduleName: string; entryName: string }>>()

    for (const mod of activeMods) {
        for (const lore of mod.lorebook ?? []) {
            if (!lore || isLoreFolder(lore) || lore.alwaysActive) continue
            const keys = (lore.key ?? '')
                .split(',')
                .map((k) => k.trim().toLowerCase())
                .filter((k) => k.length >= 2)
            for (const k of keys) {
                const arr = loreKeyMap.get(k) ?? []
                arr.push({ moduleId: mod.id, moduleName: mod.name || '모듈', entryName: lore.comment || k })
                loreKeyMap.set(k, arr)
            }
        }
        for (const rx of mod.regex ?? []) {
            if (!rx || !rx.in || rx.type === 'disabled') continue
            const sig = `${rx.type}::${rx.in}`
            const arr = regexPatMap.get(sig) ?? []
            arr.push({ moduleId: mod.id, moduleName: mod.name || '모듈', entryName: rx.comment || rx.in.slice(0, 24) })
            regexPatMap.set(sig, arr)
        }
    }

    const conflicts: ModuleConflictItem[] = []
    for (const [k, sources] of loreKeyMap.entries()) {
        const distinctMods = new Set(sources.map((s) => s.moduleId))
        if (distinctMods.size >= 2) {
            conflicts.push({ kind: 'loreKeyOverlap', signature: k, sources })
        }
    }
    for (const [sig, sources] of regexPatMap.entries()) {
        const distinctMods = new Set(sources.map((s) => s.moduleId))
        if (distinctMods.size >= 2) {
            conflicts.push({ kind: 'regexDuplicatePattern', signature: sig, sources })
        }
    }
    return conflicts
}

// ------------------------------------------------------------------ Global Search (All Bots + Loaded Chats + Modules + Preset + Global)

export interface GlobalLoreSearchExtras {
    globalLoreBooks?: ReadonlyArray<{ name?: string; data?: loreBook[] }>
    activeLoreBookPage?: number
}

export function searchGlobalLore(
    query: string,
    characters: Array<{
        chaId?: string
        name?: string
        globalLore?: loreBook[]
        chats?: Array<{ id?: string; name?: string; localLore?: loreBook[] }>
        chatPage?: number
    }>,
    modules: readonly RisuModule[],
    enabledModuleIds: ReadonlySet<string>,
    activeCharIndex: number,
    maxResults = 150,
    extras?: GlobalLoreSearchExtras
): LoreSearchHit[] {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const hits: LoreSearchHit[] = []

    const matches = (entry: loreBook | undefined) => {
        if (!entry || isLoreFolder(entry)) return false
        return (
            (entry.comment ?? '').toLowerCase().includes(q) ||
            (entry.key ?? '').toLowerCase().includes(q) ||
            (entry.secondkey ?? '').toLowerCase().includes(q) ||
            (entry.content ?? '').toLowerCase().includes(q)
        )
    }

    const scanCharChats = (char: typeof characters[number], ci: number, charLabel: string) => {
        const chats = char.chats ?? []
        const activeChatIdx = char.chatPage ?? 0
        // Scan active chat first, then other loaded chats
        const order = [activeChatIdx, ...chats.map((_, i) => i).filter((i) => i !== activeChatIdx)]
        for (const chatIdx of order) {
            if (hits.length >= maxResults) break
            const chat = chats[chatIdx]
            if (!chat?.localLore?.length) continue
            const chatLabel = chat.name || `채팅 #${chatIdx + 1}`
            for (let index = 0; index < chat.localLore.length && hits.length < maxResults; index++) {
                const entry = chat.localLore[index]
                if (matches(entry)) {
                    hits.push({
                        scope: 'chatLore',
                        targetId: String(ci),
                        targetName: `${charLabel} · ${chatLabel}`,
                        chatIndex: chatIdx,
                        index,
                        entry,
                    })
                }
            }
        }
    }

    // 1) Active character (bot lore + all loaded chats' localLore)
    const activeChar = characters[activeCharIndex]
    if (activeChar) {
        const charLabel = activeChar.name || '현재 캐릭터'
        for (let index = 0; index < (activeChar.globalLore ?? []).length && hits.length < maxResults; index++) {
            const entry = activeChar.globalLore![index]
            if (matches(entry)) {
                hits.push({ scope: 'charLore', targetId: String(activeCharIndex), targetName: charLabel, index, entry })
            }
        }
        scanCharChats(activeChar, activeCharIndex, charLabel)
    }

    // 2) Global Lorebook (`DBState.db.loreBook`)
    const globalBooks = extras?.globalLoreBooks ?? []
    for (let page = 0; page < globalBooks.length && hits.length < maxResults; page++) {
        const book = globalBooks[page]
        const data = book?.data ?? []
        const bookName = book?.name ? `전역 로어북 (${book.name})` : '전역 로어북'
        for (let index = 0; index < data.length && hits.length < maxResults; index++) {
            const entry = data[index]
            if (matches(entry)) {
                hits.push({
                    scope: 'globalLore',
                    targetId: String(page),
                    targetName: bookName,
                    lorePage: page,
                    index,
                    entry,
                })
            }
        }
    }

    // 3) All Modules (enabled modules first)
    const sortedMods = [...modules].sort((a, b) => Number(enabledModuleIds.has(b.id)) - Number(enabledModuleIds.has(a.id)))
    for (const mod of sortedMods) {
        if (hits.length >= maxResults) break
        const modOn = enabledModuleIds.has(mod.id)
        for (let index = 0; index < (mod.lorebook ?? []).length && hits.length < maxResults; index++) {
            const entry = mod.lorebook![index]
            if (matches(entry)) {
                hits.push({
                    scope: 'moduleLore',
                    targetId: mod.id,
                    targetName: mod.name || '이름 없는 모듈',
                    index,
                    entry,
                    moduleEnabled: modOn,
                })
            }
        }
    }

    // 4) Other characters (bot lore + any already-hydrated chat localLore, zero disk hydration!)
    for (let ci = 0; ci < characters.length && hits.length < maxResults; ci++) {
        if (ci === activeCharIndex) continue
        const char = characters[ci]
        if (!char) continue
        const charLabel = char.name || `캐릭터 #${ci + 1}`
        for (let index = 0; index < (char.globalLore ?? []).length && hits.length < maxResults; index++) {
            const entry = char.globalLore![index]
            if (matches(entry)) {
                hits.push({ scope: 'charLore', targetId: String(ci), targetName: charLabel, index, entry })
            }
        }
        scanCharChats(char, ci, charLabel)
    }

    return hits
}

export interface GlobalRegexSearchExtras {
    presetRegex?: readonly customscript[]
    presetName?: string
    globalRegex?: readonly customscript[]
}

export function searchGlobalRegex(
    query: string,
    characters: Array<{ name?: string; customscript?: customscript[] }>,
    modules: readonly RisuModule[],
    enabledModuleIds: ReadonlySet<string>,
    activeCharIndex: number,
    maxResults = 150,
    extras?: GlobalRegexSearchExtras
): RegexSearchHit[] {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const hits: RegexSearchHit[] = []

    const matches = (s: customscript | undefined) => {
        if (!s) return false
        return (
            (s.comment ?? '').toLowerCase().includes(q) ||
            (s.in ?? '').toLowerCase().includes(q) ||
            (s.out ?? '').toLowerCase().includes(q)
        )
    }

    // 1) Active character
    const activeChar = characters[activeCharIndex]
    if (activeChar) {
        for (let index = 0; index < (activeChar.customscript ?? []).length && hits.length < maxResults; index++) {
            const script = activeChar.customscript![index]
            if (matches(script)) {
                hits.push({ scope: 'charRegex', targetId: String(activeCharIndex), targetName: activeChar.name || '현재 캐릭터', index, script })
            }
        }
    }

    // 2) Preset Regex (`DBState.db.presetRegex`)
    const presetList = extras?.presetRegex ?? []
    const presetLabel = extras?.presetName ? `프리셋 정규식 (${extras.presetName})` : '프리셋 정규식'
    for (let index = 0; index < presetList.length && hits.length < maxResults; index++) {
        const script = presetList[index]
        if (matches(script)) {
            hits.push({ scope: 'presetRegex', targetId: 'preset', targetName: presetLabel, index, script })
        }
    }

    // 3) Global Regex (`DBState.db.globalscript`)
    const globalList = extras?.globalRegex ?? []
    for (let index = 0; index < globalList.length && hits.length < maxResults; index++) {
        const script = globalList[index]
        if (matches(script)) {
            hits.push({ scope: 'globalRegex', targetId: 'global', targetName: '전역 정규식', index, script })
        }
    }

    // 4) All Modules (enabled modules first)
    const sortedMods = [...modules].sort((a, b) => Number(enabledModuleIds.has(b.id)) - Number(enabledModuleIds.has(a.id)))
    for (const mod of sortedMods) {
        if (hits.length >= maxResults) break
        const modOn = enabledModuleIds.has(mod.id)
        for (let index = 0; index < (mod.regex ?? []).length && hits.length < maxResults; index++) {
            const script = mod.regex![index]
            if (matches(script)) {
                hits.push({
                    scope: 'moduleRegex',
                    targetId: mod.id,
                    targetName: mod.name || '이름 없는 모듈',
                    index,
                    script,
                    moduleEnabled: modOn,
                })
            }
        }
    }

    // 5) Other characters
    for (let ci = 0; ci < characters.length && hits.length < maxResults; ci++) {
        if (ci === activeCharIndex) continue
        const char = characters[ci]
        if (!char) continue
        for (let index = 0; index < (char.customscript ?? []).length && hits.length < maxResults; index++) {
            const script = char.customscript![index]
            if (matches(script)) {
                hits.push({
                    scope: 'charRegex',
                    targetId: String(ci),
                    targetName: char.name || `캐릭터 #${ci + 1}`,
                    index,
                    script,
                })
            }
        }
    }

    return hits
}

export function resetOrganizeGodClipboardsForTest(): void {
    loreClipboard = []
    regexClipboard = []
}
