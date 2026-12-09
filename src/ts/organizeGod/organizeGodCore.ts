// MINIRisu Built-in OrganizeGod Core Engine (r011 lossless port + upgraded module tools)
// Fixes O1~O7:
// - O1: Single-chat hydrateChat before reading/editing lazy chat lore (in panel)
// - O2: Full Risu loreBook schema support (secondkey, selective, useRegex, activationPercent, case_sensitive, mode, folder rename/delete)
// - O3: Risu-compatible `{ type: 'regex', data }` import/export + validation + dangling folder cleanup
// - O4: Bot regex (`charRegex`) + module conflict checker (duplicate lore keys & regex overlap)
// - O5: Real `processScriptFull` step-hook trace tester (dryRun)
// - O6: Visible-list-aware ↑/↓ movement + jump-to-position
// - O7: Folder-preserving copy/paste/import with fresh folder key generation & child remapping

import { v4 } from 'uuid'
import type { customscript, loreBook } from '../storage/database.svelte'
import type { RisuModule } from '../process/modules'

export interface LoreSearchHit {
    scope: 'charLore' | 'chatLore' | 'moduleLore'
    targetId: string
    targetName: string
    index: number
    entry: loreBook
    moduleEnabled?: boolean
}

export interface RegexSearchHit {
    scope: 'charRegex' | 'moduleRegex'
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

export function createNewLoreFolder(name = '새 폴더'): loreBook {
    return {
        key: `\uf000folder:${v4()}`,
        secondkey: '',
        insertorder: 100,
        comment: name,
        content: '',
        mode: 'folder',
        alwaysActive: false,
        selective: false,
    }
}

export function createNewRegexScript(type = 'editdisplay'): customscript {
    return {
        comment: '새 정규식',
        in: '',
        out: '',
        type,
        ableFlag: false,
        flag: 'g',
    }
}

export function isLoreFolder(entry: loreBook | undefined | null): boolean {
    return entry?.mode === 'folder'
}

export function findDuplicateLoreIndices(list: readonly loreBook[]): number[] {
    const seen = new Set<string>()
    const dupes: number[] = []
    for (let i = 0; i < list.length; i++) {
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
            item.insertorder = patch.insertorder
        }
        if (patch.folder !== undefined) {
            if (patch.folder === null) delete item.folder
            else item.folder = patch.folder
        }
        changed++
    }
    return changed
}

// ------------------------------------------------------------------ O6: Visible-aware Reordering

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

// ------------------------------------------------------------------ O3: Risu-Compatible Import / Export + Validation

export function serializeRegexExport(scripts: readonly customscript[]): { type: 'regex'; data: customscript[] } {
    return {
        type: 'regex',
        data: deepClone([...scripts]),
    }
}

const ACTIVE_REGEX_TYPES = new Set(['editinput', 'editoutput', 'editprocess', 'editdisplay', 'edittrans'])

/**
 * Disable / re-enable a regex script without losing its original type.
 * The original type is persisted in `disabledFrom` (saved with the character), so re-enabling after an
 * app restart still restores `editinput` / `editoutput` / `editprocess` instead of guessing `editdisplay`.
 */
export function setRegexScriptEnabled(script: customscript, enabled: boolean): void {
    if (!enabled) {
        if (script.type === 'disabled') return
        script.disabledFrom = script.type
        script.type = 'disabled'
        return
    }
    if (script.type !== 'disabled') return
    const from = script.disabledFrom
    script.type = from && ACTIVE_REGEX_TYPES.has(from) ? from : 'editdisplay'
    delete script.disabledFrom
}

export function parseRegexImport(raw: unknown): customscript[] | null {
    let arr: unknown[] | null = null
    if (Array.isArray(raw)) {
        arr = raw
    } else if (raw && typeof raw === 'object' && Array.isArray((raw as any).data)) {
        arr = (raw as any).data
    }
    if (!arr) return null

    const validTypes = new Set(['editinput', 'editoutput', 'editprocess', 'editdisplay', 'edittrans', 'disabled'])
    const out: customscript[] = []
    for (const item of arr) {
        if (!item || typeof item !== 'object') continue
        const s = item as Record<string, unknown>
        if (typeof s.in !== 'string' && typeof s.out !== 'string' && typeof s.comment !== 'string') continue
        const type = typeof s.type === 'string' && validTypes.has(s.type) ? s.type : 'editdisplay'
        out.push({
            comment: typeof s.comment === 'string' ? s.comment : '',
            in: typeof s.in === 'string' ? s.in : '',
            out: typeof s.out === 'string' ? s.out : '',
            type,
            ableFlag: Boolean(s.ableFlag),
            flag: typeof s.flag === 'string' ? s.flag : 'g',
            ...(type === 'disabled' && typeof s.disabledFrom === 'string' && ACTIVE_REGEX_TYPES.has(s.disabledFrom)
                ? { disabledFrom: s.disabledFrom }
                : {}),
        })
    }
    return out
}

export function validateAndSanitizeLoreImport(raw: unknown): loreBook[] | null {
    let arr: unknown[] | null = null
    if (Array.isArray(raw)) {
        arr = raw
    } else if (raw && typeof raw === 'object' && Array.isArray((raw as any).data)) {
        arr = (raw as any).data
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
            ...(Number.isFinite(Number(l.activationPercent)) ? { activationPercent: Number(l.activationPercent) } : {}),
            ...(typeof l.folder === 'string' && l.folder ? { folder: l.folder } : {}),
            ...(l.extentions && typeof l.extentions === 'object' ? { extentions: deepClone(l.extentions as any) } : {}),
            ...(typeof l.id === 'string' ? { id: l.id } : {}),
        }
        sanitized.push(entry)
    }

    // Clear dangling folder references that do not exist in the imported batch
    const validFolderKeys = new Set(sanitized.filter(isLoreFolder).map((f) => f.key))
    for (const item of sanitized) {
        if (!isLoreFolder(item) && item.folder && !validFolderKeys.has(item.folder)) {
            delete item.folder
        }
    }
    return sanitized
}

// ------------------------------------------------------------------ O7: Folder-Preserving Clipboards & Import

let loreClipboard: loreBook[] = []
let regexClipboard: customscript[] = []

function deepClone<T>(v: T): T {
    return typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v))
}

export function copyLoreEntries(list: readonly loreBook[], indices: readonly number[]): number {
    const indexSet = new Set(indices)
    // If a folder is selected, automatically include its child entries too so folder structure stays intact!
    const selectedFolderKeys = new Set<string>()
    for (const idx of indices) {
        const item = list[idx]
        if (item && isLoreFolder(item) && item.key) {
            selectedFolderKeys.add(item.key)
        }
    }
    if (selectedFolderKeys.size > 0) {
        for (let i = 0; i < list.length; i++) {
            const item = list[i]
            if (item && !isLoreFolder(item) && item.folder && selectedFolderKeys.has(item.folder)) {
                indexSet.add(i)
            }
        }
    }
    const ordered = Array.from(indexSet).sort((a, b) => a - b)
    loreClipboard = []
    for (const idx of ordered) {
        const item = list[idx]
        if (item) loreClipboard.push(deepClone(item))
    }
    return loreClipboard.length
}

export function getLoreClipboardCount(): number {
    return loreClipboard.length
}

/**
 * Appends lore entries into `target` while generating fresh folder keys for copied/imported
 * folder entries and remapping child `folder` pointers to those new keys (fixes O7).
 */
export function appendLoreEntriesPreservingFolders(
    target: loreBook[],
    sourceItems: readonly loreBook[],
    fallbackFolderId?: string
): number {
    const folderKeyMap = new Map<string, string>()
    const clones = sourceItems.map((item) => deepClone(item))

    // 1) Assign fresh unique folder keys to any folder entries in the batch
    for (const item of clones) {
        if (isLoreFolder(item)) {
            const oldKey = item.key
            const freshKey = `\uf000folder:${v4()}`
            if (oldKey) folderKeyMap.set(oldKey, freshKey)
            item.key = freshKey
        }
    }

    // 2) Remap children whose parent folder was copied/imported together
    const existingTargetFolders = new Set(target.filter(isLoreFolder).map((f) => f.key))
    for (const item of clones) {
        if (!isLoreFolder(item)) {
            if (item.folder && folderKeyMap.has(item.folder)) {
                item.folder = folderKeyMap.get(item.folder)
            } else if (fallbackFolderId) {
                item.folder = fallbackFolderId
            } else if (item.folder && !existingTargetFolders.has(item.folder)) {
                delete item.folder
            }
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
    for (const idx of indices) {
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

// ------------------------------------------------------------------ Global Search (Bots + Modules)

export function searchGlobalLore(
    query: string,
    characters: Array<{ chaId?: string; name?: string; globalLore?: loreBook[]; chats?: Array<{ id?: string; name?: string; localLore?: loreBook[] }>; chatPage?: number }>,
    modules: readonly RisuModule[],
    enabledModuleIds: ReadonlySet<string>,
    activeCharIndex: number,
    maxResults = 120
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

    const activeChar = characters[activeCharIndex]
    if (activeChar) {
        for (let index = 0; index < (activeChar.globalLore ?? []).length && hits.length < maxResults; index++) {
            const entry = activeChar.globalLore![index]
            if (matches(entry)) {
                hits.push({ scope: 'charLore', targetId: String(activeCharIndex), targetName: activeChar.name || '현재 캐릭터', index, entry })
            }
        }
        const chat = activeChar.chats?.[activeChar.chatPage ?? 0]
        for (let index = 0; index < (chat?.localLore ?? []).length && hits.length < maxResults; index++) {
            const entry = chat!.localLore![index]
            if (matches(entry)) {
                hits.push({ scope: 'chatLore', targetId: String(activeCharIndex), targetName: `${activeChar.name || '현재 캐릭터'} · 현재 채팅`, index, entry })
            }
        }
    }

    const sortedMods = [...modules].sort((a, b) => Number(enabledModuleIds.has(b.id)) - Number(enabledModuleIds.has(a.id)))
    for (const mod of sortedMods) {
        if (hits.length >= maxResults) break
        const modOn = enabledModuleIds.has(mod.id)
        for (let index = 0; index < (mod.lorebook ?? []).length && hits.length < maxResults; index++) {
            const entry = mod.lorebook![index]
            if (matches(entry)) {
                hits.push({ scope: 'moduleLore', targetId: mod.id, targetName: mod.name || '이름 없는 모듈', index, entry, moduleEnabled: modOn })
            }
        }
    }

    for (let ci = 0; ci < characters.length && hits.length < maxResults; ci++) {
        if (ci === activeCharIndex) continue
        const char = characters[ci]
        if (!char) continue
        for (let index = 0; index < (char.globalLore ?? []).length && hits.length < maxResults; index++) {
            const entry = char.globalLore![index]
            if (matches(entry)) {
                hits.push({ scope: 'charLore', targetId: String(ci), targetName: char.name || `캐릭터 #${ci + 1}`, index, entry })
            }
        }
    }

    return hits
}

export function searchGlobalRegex(
    query: string,
    characters: Array<{ name?: string; customscript?: customscript[] }>,
    modules: readonly RisuModule[],
    enabledModuleIds: ReadonlySet<string>,
    activeCharIndex: number,
    maxResults = 120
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

    const activeChar = characters[activeCharIndex]
    if (activeChar) {
        for (let index = 0; index < (activeChar.customscript ?? []).length && hits.length < maxResults; index++) {
            const script = activeChar.customscript![index]
            if (matches(script)) {
                hits.push({ scope: 'charRegex', targetId: String(activeCharIndex), targetName: activeChar.name || '현재 캐릭터', index, script })
            }
        }
    }

    const sortedMods = [...modules].sort((a, b) => Number(enabledModuleIds.has(b.id)) - Number(enabledModuleIds.has(a.id)))
    for (const mod of sortedMods) {
        if (hits.length >= maxResults) break
        const modOn = enabledModuleIds.has(mod.id)
        for (let index = 0; index < (mod.regex ?? []).length && hits.length < maxResults; index++) {
            const script = mod.regex![index]
            if (matches(script)) {
                hits.push({ scope: 'moduleRegex', targetId: mod.id, targetName: mod.name || '이름 없는 모듈', index, script, moduleEnabled: modOn })
            }
        }
    }

    return hits
}

export const REGEX_TYPE_LABELS: Record<string, string> = {
    editinput: '입력문 수정',
    editoutput: '출력문 수정',
    editprocess: '요청문 수정',
    editdisplay: '화면 표시 수정',
    edittrans: '번역 표시 수정',
    disabled: '비활성',
}

export function resetOrganizeGodClipboardsForTest(): void {
    loreClipboard = []
    regexClipboard = []
}
