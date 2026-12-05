// MINIRisu Built-in OrganizeGod Core Engine (정리의 신)
// Provides unified, zero-copy management for:
// - Bot global lorebooks, Chat local lorebooks, and Module lorebooks
// - Bot & Module regex scripts (filtering, ordering, cross-target copy/paste, live step-by-step trace tester)
// - Global search across all characters and modules (enabled modules prioritized)

import { v4 } from 'uuid'
import type { customscript, loreBook, RisuModule } from '../storage/database.svelte'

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

// ------------------------------------------------------------------ Cross-Target Clipboards

let loreClipboard: loreBook[] = []
let regexClipboard: customscript[] = []

function deepClone<T>(v: T): T {
    return typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v))
}

export function copyLoreEntries(list: readonly loreBook[], indices: readonly number[]): number {
    loreClipboard = []
    for (const idx of indices) {
        const item = list[idx]
        if (item) loreClipboard.push(deepClone(item))
    }
    return loreClipboard.length
}

export function getLoreClipboardCount(): number {
    return loreClipboard.length
}

export function pasteLoreEntries(target: loreBook[], targetFolderId?: string): number {
    let added = 0
    for (const item of loreClipboard) {
        const copy = deepClone(item)
        if (!isLoreFolder(copy)) {
            if (targetFolderId) copy.folder = targetFolderId
            else delete copy.folder
        }
        target.push(copy)
        added++
    }
    return added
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

// ------------------------------------------------------------------ Global Search (Bots + Modules)

export function searchGlobalLore(
    query: string,
    characters: Array<{ chaId?: string; name?: string; globalLore?: loreBook[]; chats?: Array<{ id?: string; name?: string; localLore?: loreBook[] }>; chatPage?: number }>,
    modules: readonly RisuModule[],
    enabledModuleIds: ReadonlySet<string>,
    activeCharIndex: number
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

    // 1. Active character's global & current chat lore first
    const activeChar = characters[activeCharIndex]
    if (activeChar) {
        (activeChar.globalLore ?? []).forEach((entry, index) => {
            if (matches(entry)) {
                hits.push({ scope: 'charLore', targetId: String(activeCharIndex), targetName: activeChar.name || '현재 캐릭터', index, entry })
            }
        })
        const chat = activeChar.chats?.[activeChar.chatPage ?? 0]
        ;(chat?.localLore ?? []).forEach((entry, index) => {
            if (matches(entry)) {
                hits.push({ scope: 'chatLore', targetId: String(activeCharIndex), targetName: `${activeChar.name || '현재 캐릭터'} · 현재 채팅`, index, entry })
            }
        })
    }

    // 2. Enabled modules first, then disabled modules
    const sortedMods = [...modules].sort((a, b) => Number(enabledModuleIds.has(b.id)) - Number(enabledModuleIds.has(a.id)))
    for (const mod of sortedMods) {
        const modOn = enabledModuleIds.has(mod.id)
        ;(mod.lorebook ?? []).forEach((entry, index) => {
            if (matches(entry)) {
                hits.push({ scope: 'moduleLore', targetId: mod.id, targetName: mod.name || '이름 없는 모듈', index, entry, moduleEnabled: modOn })
            }
        })
    }

    // 3. Other characters' global lore
    characters.forEach((char, ci) => {
        if (!char || ci === activeCharIndex) return
        ;(char.globalLore ?? []).forEach((entry, index) => {
            if (matches(entry)) {
                hits.push({ scope: 'charLore', targetId: String(ci), targetName: char.name || `캐릭터 #${ci + 1}`, index, entry })
            }
        })
    })

    return hits
}

export function searchGlobalRegex(
    query: string,
    characters: Array<{ name?: string; customscript?: customscript[] }>,
    modules: readonly RisuModule[],
    enabledModuleIds: ReadonlySet<string>,
    activeCharIndex: number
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
        ;(activeChar.customscript ?? []).forEach((script, index) => {
            if (matches(script)) {
                hits.push({ scope: 'charRegex', targetId: String(activeCharIndex), targetName: activeChar.name || '현재 캐릭터', index, script })
            }
        })
    }

    const sortedMods = [...modules].sort((a, b) => Number(enabledModuleIds.has(b.id)) - Number(enabledModuleIds.has(a.id)))
    for (const mod of sortedMods) {
        const modOn = enabledModuleIds.has(mod.id)
        ;(mod.regex ?? []).forEach((script, index) => {
            if (matches(script)) {
                hits.push({ scope: 'moduleRegex', targetId: mod.id, targetName: mod.name || '이름 없는 모듈', index, script, moduleEnabled: modOn })
            }
        })
    }

    return hits
}

// ------------------------------------------------------------------ Live Regex Step-by-Step Trace Tester

export const REGEX_TYPE_LABELS: Record<string, string> = {
    editinput: '입력문 수정',
    editoutput: '출력문 수정',
    editprocess: '요청문 수정',
    editdisplay: '화면 표시 수정',
    edittrans: '번역 표시 수정',
    disabled: '비활성',
}

export function traceRegexScripts(
    scripts: readonly customscript[],
    sampleText: string,
    filterType: string = 'all'
): { finalText: string; steps: RegexTraceStep[] } {
    let current = sampleText
    const steps: RegexTraceStep[] = []

    for (let i = 0; i < scripts.length; i++) {
        const s = scripts[i]
        if (!s || !s.in || s.type === 'disabled') continue
        if (filterType !== 'all' && s.type !== filterType) continue
        const before = current
        try {
            const rawFlag = s.ableFlag && s.flag ? s.flag : 'g'
            // Sanitize flags so invalid Risu-specific custom flags don't crash RegExp
            const safeFlags = rawFlag.replace(/[^dgimsuvy]/g, '') || 'g'
            const re = new RegExp(s.in, safeFlags)
            const after = current.replace(re, s.out ?? '')
            const matched = after !== before || re.test(before)
            current = after
            steps.push({
                index: i,
                comment: s.comment || `정규식 #${i + 1}`,
                type: s.type,
                matched,
                before,
                after,
            })
        } catch (err) {
            steps.push({
                index: i,
                comment: s.comment || `정규식 #${i + 1}`,
                type: s.type,
                matched: false,
                before,
                after: before,
                error: err instanceof Error ? err.message : String(err),
            })
        }
    }

    return { finalText: current, steps }
}

export function resetOrganizeGodClipboardsForTest(): void {
    loreClipboard = []
    regexClipboard = []
}
