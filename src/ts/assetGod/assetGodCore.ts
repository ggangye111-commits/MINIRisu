// MINIRisu Built-in AssetGod Core Engine
// Replaces the iframe plugin with direct, zero-copy operations on bot & module assets:
// - Folder organization (persisted per bot/module in localStorage)
// - Bulk rename (literal replace, prefix/suffix, sequential numbering, strip extensions)
// - Duplicate cleanup (by identical path or identical name)
// - Cross-target copy/paste clipboard (bot <-> bot, bot <-> module, module <-> module)
// - Bot <-> Module conversion
// - ZIP export / import via fflate

import { v4 } from 'uuid'
import type { character, RisuModule } from '../storage/database.svelte'
import { isAssetMaidChatIllustration } from '../assetMaidAssets'

export type AssetEntry = [string, string, string?]

export interface AssetFolderState {
    folders: string[]
    /** Maps asset key (path || name) -> folder name */
    map: Record<string, string>
    collapsed: Record<string, boolean>
}

export interface AssetRenamePlanItem {
    index: number
    oldName: string
    newName: string
}

export type BatchRenameMode = 'replace' | 'prefixSuffix' | 'sequential' | 'stripExt'

export interface BatchRenameOptions {
    mode: BatchRenameMode
    find?: string
    replaceWith?: string
    prefix?: string
    suffix?: string
    seqBase?: string
    seqStart?: number
    seqPad?: number
}

const FOLDER_STORAGE_PREFIX = 'minirisu:assetgod:folders:v1:'
const STRIP_EXT_RE = /\.(png|jpe?g|webp|gif|avif|svg|mp4|webm|mp3|ogg|wav|ttf|otf|woff2?|css)$/i

export function assetKeyOf(entry: AssetEntry): string {
    return entry[1] || entry[0]
}

export function inferAssetExtension(entry: AssetEntry): string {
    if (entry[2]) return entry[2].toLowerCase()
    const fromPath = entry[1]?.split('.').pop()?.toLowerCase()
    if (fromPath && fromPath.length <= 5 && /^[a-z0-9]+$/.test(fromPath)) return fromPath
    const fromName = entry[0]?.split('.').pop()?.toLowerCase()
    if (fromName && fromName.length <= 5 && /^[a-z0-9]+$/.test(fromName)) return fromName
    return 'png'
}

export function isImageExtension(ext: string): boolean {
    return ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg'].includes(ext.toLowerCase())
}

export function isVideoExtension(ext: string): boolean {
    return ['mp4', 'webm'].includes(ext.toLowerCase())
}

export function isAudioExtension(ext: string): boolean {
    return ['mp3', 'ogg', 'wav'].includes(ext.toLowerCase())
}

// ------------------------------------------------------------------ Folder State

export function loadAssetFolders(scopeKey: string): AssetFolderState {
    const empty: AssetFolderState = { folders: [], map: {}, collapsed: {} }
    if (!scopeKey || typeof localStorage === 'undefined') return empty
    try {
        const raw = localStorage.getItem(FOLDER_STORAGE_PREFIX + scopeKey)
        if (!raw) return empty
        const parsed = JSON.parse(raw)
        return {
            folders: Array.isArray(parsed?.folders) ? parsed.folders.filter((f: unknown) => typeof f === 'string' && f.trim()) : [],
            map: parsed?.map && typeof parsed.map === 'object' ? parsed.map : {},
            collapsed: parsed?.collapsed && typeof parsed.collapsed === 'object' ? parsed.collapsed : {},
        }
    } catch {
        return empty
    }
}

export function saveAssetFolders(scopeKey: string, state: AssetFolderState): void {
    if (!scopeKey || typeof localStorage === 'undefined') return
    try {
        localStorage.setItem(FOLDER_STORAGE_PREFIX + scopeKey, JSON.stringify(state))
    } catch {
        // Ignore storage quota errors
    }
}

export function createAssetFolder(state: AssetFolderState, name: string): AssetFolderState {
    const clean = name.trim()
    if (!clean || state.folders.includes(clean)) return state
    return { ...state, folders: [...state.folders, clean] }
}

export function renameAssetFolder(state: AssetFolderState, oldName: string, newName: string): AssetFolderState {
    const clean = newName.trim()
    if (!clean || oldName === clean || state.folders.includes(clean)) return state
    const nextMap: Record<string, string> = {}
    for (const [k, v] of Object.entries(state.map)) {
        nextMap[k] = v === oldName ? clean : v
    }
    const nextCollapsed = { ...state.collapsed }
    if (oldName in nextCollapsed) {
        nextCollapsed[clean] = nextCollapsed[oldName]
        delete nextCollapsed[oldName]
    }
    return {
        folders: state.folders.map((f) => (f === oldName ? clean : f)),
        map: nextMap,
        collapsed: nextCollapsed,
    }
}

export function deleteAssetFolder(state: AssetFolderState, name: string): AssetFolderState {
    const nextMap: Record<string, string> = {}
    for (const [k, v] of Object.entries(state.map)) {
        if (v !== name) nextMap[k] = v
    }
    const nextCollapsed = { ...state.collapsed }
    delete nextCollapsed[name]
    return {
        folders: state.folders.filter((f) => f !== name),
        map: nextMap,
        collapsed: nextCollapsed,
    }
}

export function assignAssetsToFolder(
    state: AssetFolderState,
    entries: readonly AssetEntry[],
    indices: readonly number[],
    folderName: string | null
): AssetFolderState {
    const nextMap = { ...state.map }
    for (const idx of indices) {
        const entry = entries[idx]
        if (!entry) continue
        const key = assetKeyOf(entry)
        if (!folderName) {
            delete nextMap[key]
        } else {
            nextMap[key] = folderName
        }
    }
    return { ...state, map: nextMap }
}

// ------------------------------------------------------------------ Batch Rename

export function buildBatchRenamePlan(
    entries: readonly AssetEntry[],
    indices: readonly number[],
    options: BatchRenameOptions
): AssetRenamePlanItem[] {
    const plan: AssetRenamePlanItem[] = []
    let seq = Number.isFinite(options.seqStart) ? Number(options.seqStart) : 1
    const pad = Math.max(1, Math.min(6, Number(options.seqPad) || 2))

    for (const index of indices) {
        const entry = entries[index]
        if (!entry) continue
        const oldName = entry[0] ?? ''
        // Never accidentally rename Asset Maid managed chat illustration keys
        if (isAssetMaidChatIllustration(oldName)) continue

        let newName = oldName
        if (options.mode === 'replace') {
            const find = options.find ?? ''
            if (find) {
                newName = oldName.split(find).join(options.replaceWith ?? '')
            }
        } else if (options.mode === 'prefixSuffix') {
            newName = `${options.prefix ?? ''}${oldName}${options.suffix ?? ''}`
        } else if (options.mode === 'sequential') {
            const base = (options.seqBase ?? '').trim()
            const num = String(seq++).padStart(pad, '0')
            newName = base ? `${base}_${num}` : num
        } else if (options.mode === 'stripExt') {
            newName = oldName.replace(STRIP_EXT_RE, '')
        }

        newName = newName.trim()
        if (newName && newName !== oldName) {
            plan.push({ index, oldName, newName })
        }
    }
    return plan
}

export function applyBatchRenamePlan(entries: AssetEntry[], plan: readonly AssetRenamePlanItem[]): number {
    let changed = 0
    for (const item of plan) {
        if (!entries[item.index]) continue
        entries[item.index][0] = item.newName
        changed++
    }
    return changed
}

// ------------------------------------------------------------------ Duplicate Detection

export interface DuplicateAnalysis {
    /** Indices to remove (keeps the first occurrence of each duplicate path or name) */
    duplicateIndices: number[]
    byPathCount: number
    byNameCount: number
}

export function findDuplicateAssets(entries: readonly AssetEntry[], skipAssetMaid = true): DuplicateAnalysis {
    const seenPaths = new Set<string>()
    const seenNames = new Set<string>()
    const duplicateIndices: number[] = []
    let byPathCount = 0
    let byNameCount = 0

    for (let i = 0; i < entries.length; i++) {
        const [rawName, path] = entries[i] ?? ['', '']
        if (skipAssetMaid && isAssetMaidChatIllustration(rawName)) continue
        const normName = (rawName ?? '').trim().toLowerCase()
        if (path && seenPaths.has(path)) {
            duplicateIndices.push(i)
            byPathCount++
            continue
        }
        if (normName && seenNames.has(normName)) {
            duplicateIndices.push(i)
            byNameCount++
            continue
        }
        if (path) seenPaths.add(path)
        if (normName) seenNames.add(normName)
    }

    return { duplicateIndices, byPathCount, byNameCount }
}

export function removeAssetIndices(entries: readonly AssetEntry[], indicesToRemove: readonly number[]): AssetEntry[] {
    const drop = new Set(indicesToRemove)
    return entries.filter((_, idx) => !drop.has(idx))
}

// ------------------------------------------------------------------ Clipboard (Copy / Paste across bots & modules)

let clipboardAssets: AssetEntry[] = []

export function copyAssetsToClipboard(entries: readonly AssetEntry[], indices: readonly number[]): number {
    clipboardAssets = []
    for (const idx of indices) {
        const entry = entries[idx]
        if (entry) {
            clipboardAssets.push([entry[0], entry[1], entry[2]])
        }
    }
    return clipboardAssets.length
}

export function getClipboardAssetCount(): number {
    return clipboardAssets.length
}

export function getUniqueAssetName(existingNames: ReadonlySet<string>, desiredName: string): string {
    if (!existingNames.has(desiredName)) return desiredName
    let n = 2
    while (existingNames.has(`${desiredName}_${n}`)) n++
    return `${desiredName}_${n}`
}

export function pasteClipboardAssets(
    targetEntries: AssetEntry[],
    duplicatePolicy: 'rename' | 'skip' | 'overwrite' = 'rename'
): { added: number; overwritten: number; skipped: number } {
    let added = 0
    let overwritten = 0
    let skipped = 0
    const nameToIdx = new Map<string, number>()
    const existingNames = new Set<string>()
    for (let i = 0; i < targetEntries.length; i++) {
        const name = targetEntries[i][0]
        existingNames.add(name)
        if (!nameToIdx.has(name)) nameToIdx.set(name, i)
    }

    for (const item of clipboardAssets) {
        const [name, path, ext] = item
        if (existingNames.has(name)) {
            if (duplicatePolicy === 'skip') {
                skipped++
                continue
            }
            if (duplicatePolicy === 'overwrite') {
                const idx = nameToIdx.get(name)
                if (idx !== undefined) {
                    targetEntries[idx] = [name, path, ext]
                    overwritten++
                    continue
                }
            }
            const unique = getUniqueAssetName(existingNames, name)
            existingNames.add(unique)
            targetEntries.push([unique, path, ext])
            added++
        } else {
            existingNames.add(name)
            nameToIdx.set(name, targetEntries.length)
            targetEntries.push([name, path, ext])
            added++
        }
    }

    return { added, overwritten, skipped }
}

// ------------------------------------------------------------------ Bot <-> Module Conversion

export function buildModuleFromCharacter(
    char: character,
    options: { includeRegex?: boolean; includeLorebook?: boolean; includeBackgroundHTML?: boolean; name?: string } = {}
): RisuModule {
    const botAssets = (char.additionalAssets ?? [])
        .filter((a) => !isAssetMaidChatIllustration(a[0]))
        .map((a): [string, string, string] => [a[0], a[1], inferAssetExtension(a)])

    return {
        name: (options.name || char.name || '새 에셋 모듈').trim(),
        description: `${char.name || '캐릭터'}에서 변환된 모듈 (에셋 ${botAssets.length}개)`,
        id: v4(),
        assets: botAssets,
        regex: options.includeRegex ? structuredClone(char.customscript ?? []) : [],
        lorebook: options.includeLorebook ? structuredClone(char.globalLore ?? []) : [],
        backgroundEmbedding: options.includeBackgroundHTML ? (char.backgroundHTML ?? '') : '',
    }
}

export function buildCharacterFromModule(
    mod: RisuModule,
    blankChar: character,
    options: { includeRegex?: boolean; includeLorebook?: boolean; includeBackgroundHTML?: boolean; name?: string } = {}
): character {
    const assets = (mod.assets ?? []).map((a): [string, string, string] => [a[0], a[1], inferAssetExtension(a)])
    return {
        ...blankChar,
        name: (options.name || mod.name || '새 캐릭터').trim(),
        chaId: v4(),
        additionalAssets: assets,
        customscript: options.includeRegex ? structuredClone(mod.regex ?? []) : [],
        globalLore: options.includeLorebook ? structuredClone(mod.lorebook ?? []) : [],
        backgroundHTML: options.includeBackgroundHTML ? (mod.backgroundEmbedding ?? '') : '',
    }
}

export function resetAssetGodClipboardForTest(): void {
    clipboardAssets = []
}
