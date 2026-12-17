// MINIRisu Built-in AssetGod Core Engine (r017 lossless port + mobile complete restoration)
// - Stores folders directly on character/module `extensions.assetGod.folders` ({ [assetName]: folder, __folders__: [...] })
//   and emotion folders under `extensions.assetGod.emotionFolders` so existing AssetGod plugin folders appear
//   immediately and travel with backups/exports (fixes A1, X1).
// - Strict duplicate cleanup by identical file path or identical SHA-256 content hash only;
//   same-name distinct files are reported separately as name collisions (fixes A4).
// - Asset Maid protection (.__am__.(chat|outfit).<uuid> and __asset_maid_crop_*) (fixes A5).
// - Full BatchRename (replace w/ case·regex·keepExt·allowDuplicateNames, common prefix/suffix auto-detection,
//   sequential renumbering w/ 5 separators & auto strip trailing numbers, random-set same-name <-> numbered,
//   smart normalize), direct Bot <-> Module transfer (copy/move + prefix + duplicate policies),
//   scoped recent import log matched by saved path first, reference scanning/updating, unused asset finder,
//   emotion slimming, and static image metadata + stealth LSB cleaner (fixes A6, r007, r017).

import { v4 } from 'uuid'
import type { character } from '../storage/database.svelte'
import type { RisuModule } from '../process/modules'
import { isAssetMaidChatIllustration } from '../assetMaidAssets'

export type AssetEntry = [string, string, string?]
export type AssetGodMode = 'bot' | 'module' | 'emotion'
export type AssetSortOrder = 'default' | 'recent' | 'nameAsc' | 'nameDesc'

export type AssetOwner = (character | RisuModule) & {
    extensions?: {
        assetGod?: {
            folders?: Record<string, any>
            emotionFolders?: Record<string, any>
            [key: string]: any
        }
        [key: string]: any
    }
}

export interface AssetFolderState {
    folders: string[]
    /** Maps asset name -> folder name (100% compatible with AssetGod plugin extensions.assetGod.folders) */
    map: Record<string, string>
    collapsed: Record<string, boolean>
}

export interface AssetRenamePlanItem {
    index: number
    oldName: string
    newName: string
}

export interface RenameCollisionReport {
    /** Map from plan item index -> reason */
    collisions: Map<number, string>
    hasCollisions: boolean
}

export type BatchRenameMode =
    | 'replace'
    | 'prefixSuffix'
    | 'sequential'
    | 'randomSet'
    | 'smartClean'
    | 'stripExt'

export type SequentialSeparator = '_' | '-' | '.' | ' ' | ''

export interface BatchRenameOptions {
    mode: BatchRenameMode
    // replace
    find?: string
    replaceWith?: string
    caseSensitive?: boolean
    useRegex?: boolean
    keepExtension?: boolean
    allowDuplicateNames?: boolean
    // prefixSuffix & common prefix/suffix replacement
    prefix?: string
    suffix?: string
    removePrefix?: string
    removeSuffix?: string
    // sequential
    seqBase?: string
    seqStart?: number
    seqPad?: number
    seqSeparator?: SequentialSeparator
    stripTrailingNumber?: boolean
    // randomSet ('toSame' strips trailing _1/.1/-1/ 1 to unify names; 'toNumbered' numbers duplicate names)
    randomDirection?: 'toSame' | 'toNumbered'
    randomSeparator?: SequentialSeparator
    // smartClean
    cleanSpacesToUnderscore?: boolean
    cleanUnderscoreToSpace?: boolean
    cleanDuplicateSeparators?: boolean
    cleanDoubleExtension?: boolean
    cleanCopySuffix?: boolean
    cleanToLowerCase?: boolean
}

export interface CommonAffixInfo {
    commonPrefix: string
    commonSuffix: string
    sampleStemCount: number
}

const LEGACY_LOCAL_FOLDER_PREFIX = 'minirisu:assetgod:folders:v1:'
export const STRIP_EXT_RE = /\.(png|jpe?g|webp|gif|avif|svg|bmp|ico|apng|mp4|webm|mov|mkv|mp3|ogg|wav|m4a|flac|aac|ttf|otf|woff2?|css)$/i
const KNOWN_EXTENSIONS = new Set([
    'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg', 'bmp', 'ico', 'apng',
    'mp4', 'webm', 'mov', 'mkv',
    'mp3', 'ogg', 'wav', 'm4a', 'flac', 'aac',
    'ttf', 'otf', 'woff', 'woff2', 'css',
])
const ASSET_MAID_NAME_RE = /\.__am__\.(?:chat|outfit)\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u

export function isAssetMaidProtectedAsset(name: string): boolean {
    const n = String(name ?? '').trim()
    return isAssetMaidChatIllustration(n) || ASSET_MAID_NAME_RE.test(n) || n.startsWith('__asset_maid_crop_')
}

export function splitAssetNameExtension(name: string): { stem: string; ext: string; extWithDot: string } {
    const raw = String(name ?? '')
    const dotIdx = raw.lastIndexOf('.')
    if (dotIdx > 0 && dotIdx < raw.length - 1) {
        const candidate = raw.slice(dotIdx + 1).toLowerCase()
        if (KNOWN_EXTENSIONS.has(candidate)) {
            return {
                stem: raw.slice(0, dotIdx),
                ext: candidate,
                extWithDot: raw.slice(dotIdx),
            }
        }
    }
    return { stem: raw, ext: '', extWithDot: '' }
}

export function detectAssetFormatFromBytes(bytes: Uint8Array | null | undefined): string | null {
    if (!bytes || bytes.length < 4) return null
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'gif'
    if (
        bytes.length >= 12 &&
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) return 'webp'
    if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
        const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).trim().toLowerCase()
        if (brand === 'avif' || brand === 'avis' || brand === 'mif1' || brand === 'heic') return 'avif'
        if (brand === 'm4a') return 'm4a'
        if (['mp41', 'mp42', 'isom', 'iso2', 'avc1', 'dash'].includes(brand)) return 'mp4'
    }
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm'
    if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return 'mp3'
    if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return 'ogg'
    if (
        bytes.length >= 12 &&
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
    ) return 'wav'
    return null
}

export function inferAssetExtension(entry: AssetEntry, headerBytes?: Uint8Array | null): string {
    if (entry[2]) {
        const clean = entry[2].replace(/^\./, '').toLowerCase()
        if (clean) return clean
    }
    if (headerBytes) {
        const detected = detectAssetFormatFromBytes(headerBytes)
        if (detected) return detected
    }
    const pathStr = entry[1] ?? ''
    if (pathStr.startsWith('data:')) {
        const m = pathStr.match(/^data:[a-z]+\/([a-z0-9.+-]+)/i)
        if (m) {
            const sub = m[1].toLowerCase()
            if (sub === 'jpeg') return 'jpg'
            if (sub === 'svg+xml') return 'svg'
            if (KNOWN_EXTENSIONS.has(sub)) return sub
        }
    }
    const fromPath = pathStr.split(/[?#]/)[0]?.split('.').pop()?.toLowerCase()
    if (fromPath && fromPath.length <= 5 && KNOWN_EXTENSIONS.has(fromPath)) return fromPath
    const fromName = splitAssetNameExtension(entry[0] ?? '').ext
    if (fromName) return fromName
    return 'png'
}

export function emotionTuplesToAssetEntries(emotions: readonly [string, string][] | undefined | null): AssetEntry[] {
    if (!Array.isArray(emotions)) return []
    return emotions.map((pair): AssetEntry => {
        const name = pair?.[0] ?? ''
        const path = pair?.[1] ?? ''
        return [name, path, inferAssetExtension([name, path])]
    })
}

export function assetEntriesToEmotionTuples(entries: readonly AssetEntry[]): [string, string][] {
    return entries.map((e): [string, string] => [e[0] ?? '', e[1] ?? ''])
}

export function isImageExtension(ext: string): boolean {
    return ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg', 'bmp', 'ico', 'apng'].includes(ext.toLowerCase())
}

export function isVideoExtension(ext: string): boolean {
    return ['mp4', 'webm', 'mov', 'mkv'].includes(ext.toLowerCase())
}

export function isAudioExtension(ext: string): boolean {
    return ['mp3', 'ogg', 'wav', 'm4a', 'flac', 'aac'].includes(ext.toLowerCase())
}

// ------------------------------------------------------------------ Sorting & Range Selection

const naturalCollator = typeof Intl !== 'undefined'
    ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    : null

export function compareAssetNamesNatural(a: string, b: string): number {
    const aParts = splitAssetNameExtension(a)
    const bParts = splitAssetNameExtension(b)
    const stemCmp = naturalCollator
        ? naturalCollator.compare(aParts.stem, bParts.stem)
        : aParts.stem.localeCompare(bParts.stem, undefined, { numeric: true, sensitivity: 'base' })
    if (stemCmp !== 0) return stemCmp
    return naturalCollator
        ? naturalCollator.compare(a, b)
        : a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

export function sortIndexedAssetItems<T extends { index: number; entry: AssetEntry }>(
    items: readonly T[],
    sortOrder: AssetSortOrder
): T[] {
    if (sortOrder === 'default') return [...items]
    if (sortOrder === 'recent') return [...items].reverse()
    const copy = [...items]
    copy.sort((a, b) => {
        const cmp = compareAssetNamesNatural(a.entry[0] ?? '', b.entry[0] ?? '')
        if (cmp !== 0) return sortOrder === 'nameAsc' ? cmp : -cmp
        return a.index - b.index
    })
    return copy
}

/**
 * Given visible ordered indices and currently selected indices, fills every visible item
 * between the first selected visible position and the last selected visible position.
 */
export function computeRangeSelectionIndices(
    orderedVisibleIndices: readonly number[],
    currentSelected: ReadonlySet<number>
): { nextSelected: Set<number>; addedCount: number; validRange: boolean } {
    let firstPos = -1
    let lastPos = -1
    for (let pos = 0; pos < orderedVisibleIndices.length; pos++) {
        if (currentSelected.has(orderedVisibleIndices[pos])) {
            if (firstPos === -1) firstPos = pos
            lastPos = pos
        }
    }
    if (firstPos === -1 || lastPos === -1 || firstPos === lastPos) {
        return { nextSelected: new Set(currentSelected), addedCount: 0, validRange: false }
    }
    const next = new Set(currentSelected)
    let added = 0
    for (let pos = firstPos; pos <= lastPos; pos++) {
        const idx = orderedVisibleIndices[pos]
        if (!next.has(idx)) {
            next.add(idx)
            added++
        }
    }
    return { nextSelected: next, addedCount: added, validRange: true }
}

export function computeInvertedSelectionIndices(
    orderedVisibleIndices: readonly number[],
    currentSelected: ReadonlySet<number>
): Set<number> {
    const next = new Set(currentSelected)
    for (const idx of orderedVisibleIndices) {
        if (next.has(idx)) next.delete(idx)
        else next.add(idx)
    }
    return next
}

// ------------------------------------------------------------------ Scoped Recent Import Log (P0-2)

export interface RecentImportRecord {
    path: string
    name: string
    at: number
    batchId: number
}

const scopedRecentImportMap = new Map<string, RecentImportRecord[]>()
let recentBatchCounter = 1

export function nextRecentImportBatchId(): number {
    return recentBatchCounter++
}

export function recordScopedRecentImports(
    scopeKey: string,
    items: ReadonlyArray<{ path: string; name: string }>,
    now = Date.now(),
    batchId = nextRecentImportBatchId()
): RecentImportRecord[] {
    if (!scopeKey || items.length === 0) return getScopedRecentImports(scopeKey)
    const prev = scopedRecentImportMap.get(scopeKey) ?? []
    const appended: RecentImportRecord[] = items.map((it) => ({
        path: it.path ?? '',
        name: it.name ?? '',
        at: now,
        batchId,
    }))
    const merged = [...prev, ...appended].slice(-800)
    scopedRecentImportMap.set(scopeKey, merged)
    return merged
}

export function getScopedRecentImports(scopeKey: string): RecentImportRecord[] {
    if (!scopeKey) return []
    return scopedRecentImportMap.get(scopeKey) ?? []
}

export function resetScopedRecentImportsForTest(): void {
    scopedRecentImportMap.clear()
    recentBatchCounter = 1
}

/**
 * Matches recent import records against live asset entries by unique storage `path` first,
 * falling back to `name` ONLY when a record had no `path` (prevents cross-bot/same-name false positives).
 */
export function matchRecentImportIndices(
    entries: readonly AssetEntry[],
    records: readonly RecentImportRecord[],
    allowedIndices?: ReadonlySet<number>
): number[] {
    if (records.length === 0 || entries.length === 0) return []
    const paths = new Set<string>()
    const pathlessNames = new Set<string>()
    for (const r of records) {
        if (r.path) paths.add(r.path)
        else if (r.name) pathlessNames.add(r.name)
    }
    const matched: number[] = []
    for (let i = 0; i < entries.length; i++) {
        if (allowedIndices && !allowedIndices.has(i)) continue
        const entry = entries[i]
        if (!entry) continue
        const [name, path] = entry
        if (path && paths.has(path)) {
            matched.push(i)
        } else if (!path && name && pathlessNames.has(name)) {
            matched.push(i)
        }
    }
    return matched
}

export function getLastImportBatchRecords(records: readonly RecentImportRecord[]): RecentImportRecord[] {
    if (records.length === 0) return []
    const lastBatchId = records[records.length - 1].batchId
    return records.filter((r) => r.batchId === lastBatchId)
}

export function getRecentImportRecordsWithinMinutes(
    records: readonly RecentImportRecord[],
    minutes: number,
    now = Date.now()
): RecentImportRecord[] {
    const cutoff = now - minutes * 60 * 1000
    return records.filter((r) => r.at >= cutoff)
}

// ------------------------------------------------------------------ Extensions Folder State (A1, X1)

function getRawExtensionFolders(owner: AssetOwner | null | undefined, isEmotion = false): Record<string, any> {
    const ag = owner?.extensions?.assetGod
    const raw = isEmotion ? ag?.emotionFolders : ag?.folders
    return raw && typeof raw === 'object' ? raw : {}
}

/**
 * Loads folder organization directly from `owner.extensions.assetGod.folders` (the exact schema used
 * by AssetGod.js r001~r017), or `emotionFolders` when `isEmotion` is true.
 */
export function loadAssetFoldersFromOwner(
    owner: AssetOwner | null | undefined,
    entries: readonly AssetEntry[] = [],
    legacyScopeKey?: string,
    isEmotion = false
): AssetFolderState {
    const raw = getRawExtensionFolders(owner, isEmotion)
    const folderSet = new Set<string>()
    const map: Record<string, string> = {}

    if (Array.isArray(raw.__folders__)) {
        for (const f of raw.__folders__) {
            if (typeof f === 'string' && f.trim()) folderSet.add(f.trim())
        }
    }
    for (const [key, val] of Object.entries(raw)) {
        if (key === '__folders__') continue
        if (typeof val === 'string' && val.trim()) {
            const clean = val.trim()
            map[key] = clean
            folderSet.add(clean)
        }
    }

    // One-time merge of any v0.3.16 localStorage folders (keyed by path||name) into extensions
    if (!isEmotion && legacyScopeKey && typeof localStorage !== 'undefined') {
        try {
            const legacyRaw = localStorage.getItem(LEGACY_LOCAL_FOLDER_PREFIX + legacyScopeKey)
            if (legacyRaw) {
                const parsed = JSON.parse(legacyRaw)
                const pathToName = new Map<string, string>()
                for (const entry of entries) {
                    if (entry[1]) pathToName.set(entry[1], entry[0])
                    if (entry[0]) pathToName.set(entry[0], entry[0])
                }
                if (Array.isArray(parsed?.folders)) {
                    for (const f of parsed.folders) {
                        if (typeof f === 'string' && f.trim()) folderSet.add(f.trim())
                    }
                }
                if (parsed?.map && typeof parsed.map === 'object') {
                    for (const [k, v] of Object.entries(parsed.map)) {
                        if (typeof v !== 'string' || !v.trim()) continue
                        const targetName = pathToName.get(k) || k
                        if (!map[targetName]) {
                            map[targetName] = v.trim()
                            folderSet.add(v.trim())
                        }
                    }
                }
                if (owner) {
                    writeAssetFoldersToOwner(owner, {
                        folders: Array.from(folderSet).sort(),
                        map,
                        collapsed: {},
                    }, false)
                }
                localStorage.removeItem(LEGACY_LOCAL_FOLDER_PREFIX + legacyScopeKey)
            }
        } catch {
            // Ignore malformed legacy localStorage
        }
    }

    return {
        folders: Array.from(folderSet).sort((a, b) => a.localeCompare(b)),
        map,
        collapsed: {},
    }
}

export function writeAssetFoldersToOwner(owner: AssetOwner, state: AssetFolderState, isEmotion = false): void {
    if (!owner) return
    if (!owner.extensions || typeof owner.extensions !== 'object') {
        owner.extensions = {}
    }
    if (!owner.extensions.assetGod || typeof owner.extensions.assetGod !== 'object') {
        owner.extensions.assetGod = {}
    }
    const serialized: Record<string, any> = {}
    for (const [name, folder] of Object.entries(state.map)) {
        if (name && name !== '__folders__' && typeof folder === 'string' && folder.trim()) {
            serialized[name] = folder.trim()
        }
    }
    const cleanFolders = Array.from(new Set(state.folders.map((f) => f.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b))
    if (cleanFolders.length > 0) {
        serialized.__folders__ = cleanFolders
    }
    if (isEmotion) {
        owner.extensions.assetGod.emotionFolders = serialized
    } else {
        owner.extensions.assetGod.folders = serialized
    }
}

export function folderOfAsset(state: AssetFolderState, entry: AssetEntry): string {
    return state.map[entry[0]] || (entry[1] ? state.map[entry[1]] : '') || ''
}

export function createAssetFolder(state: AssetFolderState, name: string): AssetFolderState {
    const clean = name.trim()
    if (!clean || clean === '__folders__' || state.folders.includes(clean)) return state
    return { ...state, folders: [...state.folders, clean].sort((a, b) => a.localeCompare(b)) }
}

export function renameAssetFolder(state: AssetFolderState, oldName: string, newName: string): AssetFolderState {
    const clean = newName.trim()
    if (!clean || clean === '__folders__' || oldName === clean || state.folders.includes(clean)) return state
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
        folders: state.folders.map((f) => (f === oldName ? clean : f)).sort((a, b) => a.localeCompare(b)),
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
    const nextFolders = new Set(state.folders)
    const cleanFolder = folderName ? folderName.trim() : ''
    if (cleanFolder) nextFolders.add(cleanFolder)

    for (const idx of indices) {
        const entry = entries[idx]
        if (!entry) continue
        const nameKey = entry[0]
        if (!cleanFolder) {
            delete nextMap[nameKey]
            if (entry[1]) delete nextMap[entry[1]]
        } else {
            nextMap[nameKey] = cleanFolder
            if (entry[1] && entry[1] !== nameKey) delete nextMap[entry[1]]
        }
    }
    return {
        ...state,
        folders: Array.from(nextFolders).sort((a, b) => a.localeCompare(b)),
        map: nextMap,
    }
}

export function syncFolderMapOnRename(
    state: AssetFolderState,
    plan: readonly AssetRenamePlanItem[],
    entriesAfterOrBefore?: readonly AssetEntry[]
): AssetFolderState {
    if (plan.length === 0) return state
    const snapshot = { ...state.map }
    const nextMap = { ...state.map }
    const changedIndices = new Set(plan.map((p) => p.index))
    const untouchedNames = new Set<string>()
    if (entriesAfterOrBefore) {
        for (let i = 0; i < entriesAfterOrBefore.length; i++) {
            if (!changedIndices.has(i)) {
                untouchedNames.add(entriesAfterOrBefore[i]?.[0] ?? '')
            }
        }
    }

    for (const item of plan) {
        if (item.oldName === item.newName) continue
        if (!untouchedNames.has(item.oldName)) {
            delete nextMap[item.oldName]
        }
    }
    const assigned = new Set<string>()
    for (const item of plan) {
        if (item.oldName === item.newName) continue
        const oldFolder = snapshot[item.oldName]
        if (!oldFolder || assigned.has(item.newName)) continue
        if (untouchedNames.has(item.newName) && snapshot[item.newName]) continue
        nextMap[item.newName] = oldFolder
        assigned.add(item.newName)
    }
    return { ...state, map: nextMap }
}

export function pruneFolderMapForAssets(
    state: AssetFolderState,
    entries: readonly AssetEntry[]
): AssetFolderState {
    const liveNames = new Set(entries.map((e) => e[0]))
    const nextMap: Record<string, string> = {}
    for (const [k, v] of Object.entries(state.map)) {
        if (liveNames.has(k)) {
            nextMap[k] = v
        }
    }
    return { ...state, map: nextMap }
}

// ------------------------------------------------------------------ Complete Batch Rename Engine (P1-3, A6)

function escapeRegExp(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Automatically detects the longest common prefix and suffix among the selected asset stems
 * (ignoring AssetMaid protected items and preserving media extensions).
 */
export function detectCommonAffixes(
    entries: readonly AssetEntry[],
    indices: readonly number[]
): CommonAffixInfo {
    const stems: string[] = []
    for (const idx of indices) {
        const name = entries[idx]?.[0] ?? ''
        if (!name || isAssetMaidProtectedAsset(name)) continue
        const { stem } = splitAssetNameExtension(name)
        if (stem) stems.push(stem)
    }
    if (stems.length < 2) {
        return { commonPrefix: '', commonSuffix: '', sampleStemCount: stems.length }
    }
    let prefix = stems[0]
    for (let i = 1; i < stems.length && prefix; i++) {
        let j = 0
        const s = stems[i]
        const max = Math.min(prefix.length, s.length)
        while (j < max && prefix[j] === s[j]) j++
        prefix = prefix.slice(0, j)
    }
    // Avoid eating the entire stem if all selected items share identical stem
    if (stems.some((s) => s.length === prefix.length)) {
        // Check if stripping trailing numbers leaves a shared prefix
        const trimmed = prefix.replace(/[._\-\s]*\d+$/, '')
        prefix = trimmed.length < prefix.length ? trimmed : ''
    }

    // Trim prefix back to the last delimiter if a clean delimiter boundary (`_`, `-`, `.`, ` `) exists
    if (prefix) {
        let lastSep = -1
        for (let i = prefix.length - 1; i >= 0; i--) {
            const ch = prefix[i]
            if (ch === '_' || ch === '-' || ch === '.' || ch === ' ') {
                lastSep = i
                break
            }
        }
        if (lastSep >= 0) {
            prefix = prefix.slice(0, lastSep + 1)
        }
    }

    const remainders = stems.map((s) => s.slice(prefix.length))
    let suffix = remainders[0] ?? ''
    for (let i = 1; i < remainders.length && suffix; i++) {
        const r = remainders[i]
        let k = 0
        const max = Math.min(suffix.length, r.length)
        while (k < max && suffix[suffix.length - 1 - k] === r[r.length - 1 - k]) k++
        suffix = k > 0 ? suffix.slice(suffix.length - k) : ''
    }
    // Trim suffix forward to the first delimiter if a clean delimiter boundary exists (e.g. `y_v2` -> `_v2`)
    if (suffix) {
        let firstSep = -1
        for (let i = 0; i < suffix.length; i++) {
            const ch = suffix[i]
            if (ch === '_' || ch === '-' || ch === '.' || ch === ' ') {
                firstSep = i
                break
            }
        }
        if (firstSep > 0) {
            suffix = suffix.slice(firstSep)
        }
    }
    if (suffix && remainders.some((r) => r.length <= suffix.length)) {
        suffix = ''
    }
    return {
        commonPrefix: prefix,
        commonSuffix: suffix,
        sampleStemCount: stems.length,
    }
}

export function stripTrailingNumberFromStem(stem: string): { base: string; hadNumber: boolean; separator: string; num: number | null } {
    // Matches `name_1`, `name.02`, `name-3`, `name 4`, `name (1)`
    const copyMatch = stem.match(/^(.*?)\s*\((\d+)\)$/)
    if (copyMatch && copyMatch[1].trim()) {
        return { base: copyMatch[1].trim(), hadNumber: true, separator: '', num: Number(copyMatch[2]) }
    }
    const sepMatch = stem.match(/^(.*?)([._\-\s]+)(\d+)$/)
    if (sepMatch && sepMatch[1].trim()) {
        return { base: sepMatch[1], hadNumber: true, separator: sepMatch[2][0] ?? '_', num: Number(sepMatch[3]) }
    }
    const directMatch = stem.match(/^(.*?)(\d+)$/)
    if (directMatch && directMatch[1].trim()) {
        return { base: directMatch[1], hadNumber: true, separator: '', num: Number(directMatch[2]) }
    }
    return { base: stem, hadNumber: false, separator: '', num: null }
}

export function smartCleanAssetName(
    oldName: string,
    opts: {
        spacesToUnderscore?: boolean
        underscoreToSpace?: boolean
        duplicateSeparators?: boolean
        doubleExtension?: boolean
        copySuffix?: boolean
        toLowerCase?: boolean
    } = {}
): string {
    const {
        spacesToUnderscore = false,
        underscoreToSpace = false,
        duplicateSeparators = true,
        doubleExtension = true,
        copySuffix = true,
        toLowerCase = false,
    } = opts

    let working = String(oldName ?? '').trim()
    if (!working) return working

    // Collapse double media extensions like `smile.png.webp` or `bg.jpg.png` -> keep final real extension
    if (doubleExtension) {
        let prev = ''
        while (prev !== working) {
            prev = working
            working = working.replace(
                /\.(png|jpe?g|webp|gif|avif|svg|bmp|mp4|webm|mp3|ogg|wav)\.(png|jpe?g|webp|gif|avif|svg|bmp|mp4|webm|mp3|ogg|wav)$/i,
                '.$2'
            )
        }
    }

    let { stem, extWithDot } = splitAssetNameExtension(working)
    stem = stem.trim()

    // Remove OS duplicate suffixes like ` (1)`, ` (2)`, ` - 복사본`, `_copy`
    if (copySuffix) {
        stem = stem
            .replace(/\s*\(\d+\)$/u, '')
            .replace(/\s*-\s*(?:복사본|copy)(?:\s*\(\d+\))?$/iu, '')
            .trim()
    }

    if (spacesToUnderscore) {
        stem = stem.replace(/\s+/g, '_')
    } else if (underscoreToSpace) {
        stem = stem.replace(/_+/g, ' ')
    }

    if (duplicateSeparators) {
        stem = stem
            .replace(/_{2,}/g, '_')
            .replace(/-{2,}/g, '-')
            .replace(/\.{2,}/g, '.')
            .replace(/\s{2,}/g, ' ')
            .replace(/^[_\-.]+|[_\-.]+$/g, '')
            .trim()
    }

    if (toLowerCase) {
        stem = stem.toLowerCase()
        extWithDot = extWithDot.toLowerCase()
    }

    if (!stem) return String(oldName ?? '').trim()
    return `${stem}${extWithDot}`
}

export function validateBatchRenameRegex(options: BatchRenameOptions): string {
    if (options.mode !== 'replace' || !options.useRegex || !options.find) return ''
    try {
        new RegExp(options.find, options.caseSensitive ? 'g' : 'gi')
        return ''
    } catch (e: any) {
        return e?.message ? `정규식 오류: ${e.message}` : '올바르지 않은 정규식이에요'
    }
}

export function buildBatchRenamePlan(
    entries: readonly AssetEntry[],
    indices: readonly number[],
    options: BatchRenameOptions
): AssetRenamePlanItem[] {
    const plan: AssetRenamePlanItem[] = []
    const eligibleIndices = indices.filter((idx) => {
        const entry = entries[idx]
        return Boolean(entry && !isAssetMaidProtectedAsset(entry[0] ?? ''))
    })

    if (eligibleIndices.length === 0) return plan

    // Random set mode operates across groups within eligibleIndices
    if (options.mode === 'randomSet') {
        const dir = options.randomDirection ?? 'toSame'
        const sep = options.randomSeparator !== undefined ? options.randomSeparator : '.'
        const keepExt = options.keepExtension !== false

        if (dir === 'toSame') {
            for (const index of eligibleIndices) {
                const oldName = entries[index][0] ?? ''
                const { stem, extWithDot } = splitAssetNameExtension(oldName)
                const stripped = stripTrailingNumberFromStem(stem)
                if (!stripped.hadNumber || !stripped.base.trim()) continue
                const newName = `${stripped.base.trim()}${keepExt ? extWithDot : ''}`
                if (newName && newName !== oldName) {
                    plan.push({ index, oldName, newName })
                }
            }
        } else {
            // Group same-name assets (by normalized stem) and number groups with >= 2 items
            const groups = new Map<string, Array<{ index: number; oldName: string; base: string; extWithDot: string }>>()
            for (const index of eligibleIndices) {
                const oldName = entries[index][0] ?? ''
                const { stem, extWithDot } = splitAssetNameExtension(oldName)
                const key = stem.trim().toLowerCase()
                if (!key) continue
                const list = groups.get(key) ?? []
                list.push({ index, oldName, base: stem.trim(), extWithDot })
                groups.set(key, list)
            }
            const start = Number.isFinite(options.seqStart) ? Number(options.seqStart) : 1
            const pad = Math.max(1, Math.min(6, Number(options.seqPad) || 1))
            for (const list of groups.values()) {
                if (list.length < 2) continue
                list.forEach((item, offset) => {
                    const numStr = String(start + offset).padStart(pad, '0')
                    const newName = `${item.base}${sep}${numStr}${keepExt ? item.extWithDot : ''}`
                    if (newName && newName !== item.oldName) {
                        plan.push({ index: item.index, oldName: item.oldName, newName })
                    }
                })
            }
        }
        return plan
    }

    let seq = Number.isFinite(options.seqStart) ? Number(options.seqStart) : 1
    const pad = Math.max(1, Math.min(6, Number(options.seqPad) || 1))
    const seqSep: SequentialSeparator = options.seqSeparator !== undefined ? options.seqSeparator : '_'
    const keepExt = options.keepExtension !== false

    let compiledRegex: RegExp | null = null
    if (options.mode === 'replace' && options.find) {
        const flags = options.caseSensitive !== false ? 'g' : 'gi'
        try {
            compiledRegex = options.useRegex
                ? new RegExp(options.find, flags)
                : new RegExp(escapeRegExp(options.find), flags)
        } catch {
            return []
        }
    }

    for (const index of eligibleIndices) {
        const entry = entries[index]
        const oldName = entry[0] ?? ''
        const { stem, extWithDot } = splitAssetNameExtension(oldName)

        let newName = oldName
        if (options.mode === 'replace') {
            if (!compiledRegex) continue
            const target = keepExt ? stem : oldName
            const replaced = target.replace(compiledRegex, options.replaceWith ?? '')
            newName = keepExt ? `${replaced}${extWithDot}` : replaced
        } else if (options.mode === 'prefixSuffix') {
            let workStem = keepExt ? stem : oldName
            const rmPre = options.removePrefix ?? ''
            const rmSuf = options.removeSuffix ?? ''
            if (rmPre && workStem.startsWith(rmPre)) {
                workStem = workStem.slice(rmPre.length)
            }
            if (rmSuf && workStem.endsWith(rmSuf) && workStem.length > rmSuf.length) {
                workStem = workStem.slice(0, -rmSuf.length)
            }
            const nextCore = `${options.prefix ?? ''}${workStem}${options.suffix ?? ''}`
            newName = keepExt ? `${nextCore}${extWithDot}` : nextCore
        } else if (options.mode === 'sequential') {
            const explicitBase = (options.seqBase ?? '').trim()
            const stripNum = options.stripTrailingNumber !== false
            const derivedBase = stripNum ? stripTrailingNumberFromStem(stem).base.trim() : stem.trim()
            const base = explicitBase || derivedBase
            const num = String(seq++).padStart(pad, '0')
            const numbered = base ? `${base}${seqSep}${num}` : num
            newName = keepExt ? `${numbered}${extWithDot}` : numbered
        } else if (options.mode === 'smartClean') {
            newName = smartCleanAssetName(oldName, {
                spacesToUnderscore: options.cleanSpacesToUnderscore,
                underscoreToSpace: options.cleanUnderscoreToSpace,
                duplicateSeparators: options.cleanDuplicateSeparators ?? true,
                doubleExtension: options.cleanDoubleExtension ?? true,
                copySuffix: options.cleanCopySuffix ?? true,
                toLowerCase: options.cleanToLowerCase,
            })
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

export function detectRenameCollisions(
    entries: readonly AssetEntry[],
    plan: readonly AssetRenamePlanItem[],
    options: { allowDuplicateNames?: boolean } = {}
): RenameCollisionReport {
    const collisions = new Map<number, string>()
    const allowDuplicates = Boolean(options.allowDuplicateNames)
    const planByIndex = new Map<number, AssetRenamePlanItem>()
    for (const item of plan) planByIndex.set(item.index, item)

    const existingFixedNames = new Set<string>()
    if (!allowDuplicates) {
        for (let i = 0; i < entries.length; i++) {
            if (!planByIndex.has(i)) {
                existingFixedNames.add((entries[i]?.[0] ?? '').trim().toLowerCase())
            }
        }
    }

    const seenTargets = new Map<string, number>()
    for (const item of plan) {
        const clean = item.newName.trim()
        const norm = clean.toLowerCase()
        if (!norm) {
            collisions.set(item.index, '빈 이름은 쓸 수 없어요')
            continue
        }
        if (clean === '__folders__') {
            collisions.set(item.index, '예약된 이름(__folders__)은 쓸 수 없어요')
            continue
        }
        if (allowDuplicates) continue

        if (existingFixedNames.has(norm)) {
            collisions.set(item.index, `이미 "${item.newName}" 에셋이 있어요`)
            continue
        }
        const prevIdx = seenTargets.get(norm)
        if (prevIdx !== undefined) {
            collisions.set(prevIdx, `바꿀 이름 "${item.newName}"이(가) 서로 겹쳐요`)
            collisions.set(item.index, `바꿀 이름 "${item.newName}"이(가) 서로 겹쳐요`)
        } else {
            seenTargets.set(norm, item.index)
        }
    }

    return { collisions, hasCollisions: collisions.size > 0 }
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

// ------------------------------------------------------------------ Safe Duplicate Detection (A4, Scoped)

export interface NameCollisionGroup {
    normalizedName: string
    displayName: string
    indices: number[]
}

export interface DuplicateAnalysis {
    /** Indices safe to delete: exact duplicate file path or exact duplicate SHA-256 content hash */
    duplicateIndices: number[]
    byPathCount: number
    byHashCount: number
    /** Distinct files that only share the same name — NEVER auto-deleted */
    sameNameCollisions: NameCollisionGroup[]
    scannedCount: number
}

/**
 * Synchronous duplicate check: marks ONLY identical file paths as duplicates.
 * Optional `targetIndices` restricts scanning to selected or filtered items while preserving real entry indices.
 */
export function findDuplicateAssets(
    entries: readonly AssetEntry[],
    skipAssetMaid = true,
    targetIndices?: readonly number[]
): DuplicateAnalysis {
    const seenPaths = new Set<string>()
    const duplicateIndices: number[] = []
    let byPathCount = 0
    let scannedCount = 0
    const nameGroups = new Map<string, { displayName: string; indices: number[] }>()
    const indicesToScan = targetIndices ?? entries.map((_, i) => i)

    for (const i of indicesToScan) {
        const entry = entries[i]
        if (!entry) continue
        const [rawName, path] = entry
        if (skipAssetMaid && isAssetMaidProtectedAsset(rawName)) continue
        scannedCount++
        if (path && seenPaths.has(path)) {
            duplicateIndices.push(i)
            byPathCount++
            continue
        }
        if (path) seenPaths.add(path)

        const normName = (rawName ?? '').trim().toLowerCase()
        if (normName) {
            const g = nameGroups.get(normName)
            if (g) g.indices.push(i)
            else nameGroups.set(normName, { displayName: rawName, indices: [i] })
        }
    }

    const sameNameCollisions: NameCollisionGroup[] = []
    for (const [normalizedName, g] of nameGroups.entries()) {
        if (g.indices.length >= 2) {
            sameNameCollisions.push({ normalizedName, displayName: g.displayName, indices: g.indices })
        }
    }

    return { duplicateIndices, byPathCount, byHashCount: 0, sameNameCollisions, scannedCount }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
        const copy = new Uint8Array(bytes.byteLength)
        copy.set(bytes)
        const digest = await crypto.subtle.digest('SHA-256', copy)
        return Array.from(new Uint8Array(digest))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('')
    }
    let h1 = 0x811c9dc5
    let h2 = 0x9e3779b9
    for (let i = 0; i < bytes.length; i++) {
        h1 ^= bytes[i]
        h1 = Math.imul(h1, 0x01000193)
        h2 ^= bytes[i] + i
        h2 = Math.imul(h2, 0x85ebca6b)
    }
    return `${bytes.length}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`
}

/**
 * Full duplicate check: identical path OR identical file content SHA-256 hash.
 * Supports optional `targetIndices` so selected/filtered scopes work seamlessly.
 */
export async function findDuplicateAssetsByContent(
    entries: readonly AssetEntry[],
    readBytes: (path: string) => Promise<Uint8Array | null>,
    skipAssetMaid = true,
    onProgress?: (done: number, total: number) => void,
    targetIndices?: readonly number[]
): Promise<DuplicateAnalysis> {
    const seenPaths = new Set<string>()
    const seenHashes = new Set<string>()
    const duplicateIndices: number[] = []
    let byPathCount = 0
    let byHashCount = 0
    let scannedCount = 0
    const nameGroups = new Map<string, { displayName: string; indices: number[] }>()
    const indicesToScan = targetIndices ?? entries.map((_, i) => i)

    for (let step = 0; step < indicesToScan.length; step++) {
        onProgress?.(step, indicesToScan.length)
        const i = indicesToScan[step]
        const entry = entries[i]
        if (!entry) continue
        const [rawName, path] = entry
        if (skipAssetMaid && isAssetMaidProtectedAsset(rawName)) continue
        scannedCount++

        if (path && seenPaths.has(path)) {
            duplicateIndices.push(i)
            byPathCount++
            continue
        }
        if (path) {
            try {
                const bytes = await readBytes(path)
                if (bytes && bytes.length > 0) {
                    const hash = await sha256Hex(bytes)
                    if (seenHashes.has(hash)) {
                        duplicateIndices.push(i)
                        byHashCount++
                        continue
                    }
                    seenHashes.add(hash)
                }
            } catch {
                // Skip unreadable file for hash comparison
            }
            seenPaths.add(path)
        }

        const normName = (rawName ?? '').trim().toLowerCase()
        if (normName) {
            const g = nameGroups.get(normName)
            if (g) g.indices.push(i)
            else nameGroups.set(normName, { displayName: rawName, indices: [i] })
        }
    }
    onProgress?.(indicesToScan.length, indicesToScan.length)

    const sameNameCollisions: NameCollisionGroup[] = []
    for (const [normalizedName, g] of nameGroups.entries()) {
        if (g.indices.length >= 2) {
            sameNameCollisions.push({ normalizedName, displayName: g.displayName, indices: g.indices })
        }
    }

    return { duplicateIndices, byPathCount, byHashCount, sameNameCollisions, scannedCount }
}

export function removeAssetIndices(entries: readonly AssetEntry[], indicesToRemove: readonly number[]): AssetEntry[] {
    const drop = new Set(indicesToRemove)
    return entries.filter((_, idx) => !drop.has(idx))
}

// ------------------------------------------------------------------ Reference Scanner & Unused Finder (A6)

function collectOwnerTextFields(owner: character | RisuModule): Array<{ label: string; get: () => string; set: (v: string) => void }> {
    const fields: Array<{ label: string; get: () => string; set: (v: string) => void }> = []
    if ('chaId' in owner) {
        fields.push({
            label: '첫 메시지',
            get: () => owner.firstMessage ?? '',
            set: (v) => { owner.firstMessage = v },
        })
        if (Array.isArray(owner.alternateGreetings)) {
            owner.alternateGreetings.forEach((_, idx) => {
                fields.push({
                    label: `대체 첫 메시지 #${idx + 1}`,
                    get: () => owner.alternateGreetings[idx] ?? '',
                    set: (v) => { owner.alternateGreetings[idx] = v },
                })
            })
        }
        fields.push({
            label: '배경 HTML',
            get: () => owner.backgroundHTML ?? '',
            set: (v) => { owner.backgroundHTML = v },
        })
        if (Array.isArray(owner.globalLore)) {
            owner.globalLore.forEach((lore, idx) => {
                fields.push({
                    label: `로어북: ${lore.comment || `#${idx + 1}`}`,
                    get: () => lore.content ?? '',
                    set: (v) => { lore.content = v },
                })
            })
        }
        if (Array.isArray(owner.customscript)) {
            owner.customscript.forEach((s, idx) => {
                fields.push({
                    label: `정규식: ${s.comment || `#${idx + 1}`}`,
                    get: () => s.out ?? '',
                    set: (v) => { s.out = v },
                })
            })
        }
    } else {
        fields.push({
            label: '모듈 배경 HTML',
            get: () => owner.backgroundEmbedding ?? '',
            set: (v) => { owner.backgroundEmbedding = v },
        })
        if (Array.isArray(owner.lorebook)) {
            owner.lorebook.forEach((lore, idx) => {
                fields.push({
                    label: `모듈 로어: ${lore.comment || `#${idx + 1}`}`,
                    get: () => lore.content ?? '',
                    set: (v) => { lore.content = v },
                })
            })
        }
        if (Array.isArray(owner.regex)) {
            owner.regex.forEach((s, idx) => {
                fields.push({
                    label: `모듈 정규식: ${s.comment || `#${idx + 1}`}`,
                    get: () => s.out ?? '',
                    set: (v) => { s.out = v },
                })
            })
        }
    }
    return fields
}

export interface OwnerReferenceSnapshot {
    labels: string[]
    values: string[]
}

/** Captures every text field that `replaceAssetReferences` may rewrite, so Undo can restore them together with the asset names. */
export function captureOwnerReferenceTexts(owner: character | RisuModule): OwnerReferenceSnapshot {
    const fields = collectOwnerTextFields(owner)
    return { labels: fields.map((f) => f.label), values: fields.map((f) => f.get()) }
}

/**
 * Restores the captured text fields. Only restores when the field layout (labels in order) is unchanged,
 * so a lore/regex that was added or removed in between is never overwritten with misaligned text.
 * @returns number of fields actually changed, or -1 when the layout changed and nothing was restored.
 */
export function restoreOwnerReferenceTexts(owner: character | RisuModule, snap: OwnerReferenceSnapshot): number {
    const fields = collectOwnerTextFields(owner)
    if (fields.length !== snap.labels.length || fields.some((f, i) => f.label !== snap.labels[i])) return -1
    let changed = 0
    fields.forEach((f, i) => {
        if (f.get() !== snap.values[i]) {
            f.set(snap.values[i])
            changed++
        }
    })
    return changed
}

function buildAssetRefRegex(assetName: string): RegExp {
    const escaped = escapeRegExp(assetName)
    return new RegExp(
        `(\\{\\{(?:img|raw|asset|image|video|audio|bgm|path)::)${escaped}(\\}\\})|((?:src|href)=["'])${escaped}(["'])`,
        'g'
    )
}

export function scanAssetReferences(owner: character | RisuModule, assetName: string): { count: number; locations: string[] } {
    if (!assetName.trim()) return { count: 0, locations: [] }
    const re = buildAssetRefRegex(assetName)
    let count = 0
    const locations: string[] = []
    for (const field of collectOwnerTextFields(owner)) {
        const text = field.get()
        if (!text || !text.includes(assetName)) continue
        const matches = text.match(re)
        if (matches && matches.length > 0) {
            count += matches.length
            locations.push(`${field.label} (${matches.length})`)
        }
    }
    return { count, locations }
}

export function replaceAssetReferences(owner: character | RisuModule, oldName: string, newName: string): number {
    if (!oldName.trim() || !newName.trim() || oldName === newName) return 0
    const re = buildAssetRefRegex(oldName)
    let replaced = 0
    for (const field of collectOwnerTextFields(owner)) {
        const text = field.get()
        if (!text || !text.includes(oldName)) continue
        const next = text.replace(re, (_m, p1, p2, p3, p4) => {
            replaced++
            if (p1 && p2) return `${p1}${newName}${p2}`
            return `${p3}${newName}${p4}`
        })
        if (next !== text) field.set(next)
    }
    return replaced
}

export function findUnusedAssetIndices(
    owner: character | RisuModule,
    entries: readonly AssetEntry[],
    targetIndices?: readonly number[]
): number[] {
    const allTexts = collectOwnerTextFields(owner)
        .map((f) => f.get())
        .filter(Boolean)
        .join('\n')
    const unused: number[] = []
    const indicesToScan = targetIndices ?? entries.map((_, i) => i)
    for (const i of indicesToScan) {
        const name = entries[i]?.[0] ?? ''
        if (!name || isAssetMaidProtectedAsset(name)) continue
        const stem = name.replace(STRIP_EXT_RE, '')
        if (!allTexts.includes(name) && (!stem || !allTexts.includes(stem))) {
            unused.push(i)
        }
    }
    return unused
}

// ------------------------------------------------------------------ Emotion Slimming Analyzer (r017, Scoped)

export interface SlimmingEmotionGroup {
    emotion: string
    keepIndex: number
    dropIndices: number[]
    allIndices: number[]
}

export interface SlimmingAnalysis {
    groups: SlimmingEmotionGroup[]
    recommendedDropIndices: number[]
}

export function analyzeAssetSlimming(
    entries: readonly AssetEntry[],
    targetIndices?: readonly number[]
): SlimmingAnalysis {
    const buckets = new Map<string, Array<{ idx: number; hasNum: boolean; num: number }>>()
    const indicesToScan = targetIndices ?? entries.map((_, i) => i)
    for (const i of indicesToScan) {
        const name = entries[i]?.[0] ?? ''
        if (!name || isAssetMaidProtectedAsset(name)) continue
        const base = name.replace(STRIP_EXT_RE, '').trim()
        const m = base.match(/^(.*?)[_\-\s.]*(\d+)$/)
        const stem = (m ? m[1] : base).trim().toLowerCase()
        if (!stem) continue
        const hasNum = Boolean(m)
        const num = m ? parseInt(m[2], 10) : 0
        const list = buckets.get(stem) ?? []
        list.push({ idx: i, hasNum, num })
        buckets.set(stem, list)
    }

    const groups: SlimmingEmotionGroup[] = []
    const recommendedDropIndices: number[] = []
    for (const [emotion, items] of buckets.entries()) {
        if (items.length < 2) continue
        items.sort((a, b) => {
            if (a.hasNum !== b.hasNum) return a.hasNum ? 1 : -1
            if (a.num !== b.num) return a.num - b.num
            return a.idx - b.idx
        })
        const keepIndex = items[0].idx
        const dropIndices = items.slice(1).map((x) => x.idx)
        groups.push({
            emotion,
            keepIndex,
            dropIndices,
            allIndices: items.map((x) => x.idx),
        })
        recommendedDropIndices.push(...dropIndices)
    }

    groups.sort((a, b) => b.dropIndices.length - a.dropIndices.length)
    return { groups, recommendedDropIndices }
}

// ------------------------------------------------------------------ Image Metadata & Stealth Inspector/Cleaner (r007)

export interface ImageMetadataReport {
    supported: boolean
    format: 'png' | 'jpeg' | 'webp' | 'unknown'
    animated: boolean
    hasAlpha: boolean
    hasMetadata: boolean
    stealthAlpha: boolean
    stealthRgb: boolean
    details: string[]
}

const STEALTH_SIGN_LENGTH = 15
const STEALTH_ALPHA_SIGNS = new Set(['stealth_pnginfo', 'stealth_pngcomp'])
const STEALTH_RGB_SIGNS = new Set(['stealth_rgbinfo', 'stealth_rgbcomp'])

function readStealthSignature(px: Uint8ClampedArray, width: number, height: number, channel: 'alpha' | 'rgb'): string {
    const needBits = STEALTH_SIGN_LENGTH * 8
    const bits: number[] = []
    for (let x = 0; x < width && bits.length < needBits; x++) {
        for (let y = 0; y < height && bits.length < needBits; y++) {
            const o = (y * width + x) * 4
            if (channel === 'alpha') bits.push(px[o + 3] & 1)
            else bits.push(px[o] & 1, px[o + 1] & 1, px[o + 2] & 1)
        }
    }
    let sign = ''
    for (let k = 0; k + 8 <= needBits && k + 8 <= bits.length; k += 8) {
        let v = 0
        for (let b = 0; b < 8; b++) v = (v << 1) | bits[k + b]
        sign += String.fromCharCode(v)
    }
    return sign
}

export function inspectImageMetadata(bytes: Uint8Array): ImageMetadataReport {
    const details: string[] = []
    if (bytes.length < 12) {
        return {
            supported: false,
            format: 'unknown',
            animated: false,
            hasAlpha: false,
            hasMetadata: false,
            stealthAlpha: false,
            stealthRgb: false,
            details,
        }
    }
    // PNG
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        let p = 8
        let animated = false
        let hasAlpha = false
        while (p + 8 <= bytes.length) {
            const len = view.getUint32(p, false)
            const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7])
            if (type === 'IHDR' && p + 18 <= bytes.length) {
                const colorType = bytes[p + 17]
                if (colorType === 4 || colorType === 6) hasAlpha = true
            } else if (type === 'tRNS') {
                hasAlpha = true
            } else if (type === 'acTL') {
                animated = true
            } else if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt' || type === 'eXIf') {
                details.push(`PNG ${type}`)
            }
            p += 12 + len
            if (type === 'IEND') break
        }
        return {
            supported: true,
            format: 'png',
            animated,
            hasAlpha,
            hasMetadata: details.length > 0,
            stealthAlpha: false,
            stealthRgb: false,
            details,
        }
    }
    // JPEG
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
        let p = 2
        while (p + 4 <= bytes.length) {
            if (bytes[p] !== 0xff) break
            const marker = bytes[p + 1]
            if (marker === 0xff) { p += 1; continue }
            if (marker === 0xda || marker === 0xd9) break
            if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { p += 2; continue }
            const len = (bytes[p + 2] << 8) | bytes[p + 3]
            if (marker === 0xe1 || marker === 0xed || marker === 0xfe) {
                details.push(marker === 0xe1 ? 'JPEG EXIF/XMP' : marker === 0xed ? 'JPEG IPTC' : 'JPEG Comment')
            }
            p += 2 + len
        }
        return {
            supported: true,
            format: 'jpeg',
            animated: false,
            hasAlpha: false,
            hasMetadata: details.length > 0,
            stealthAlpha: false,
            stealthRgb: false,
            details,
        }
    }
    // WebP
    if (
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        let p = 12
        let animated = false
        let hasAlpha = false
        while (p + 8 <= bytes.length) {
            const chunk = String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3])
            const len = view.getUint32(p + 4, true)
            if (chunk === 'VP8X' && p + 9 <= bytes.length) {
                const flags = bytes[p + 8]
                if (flags & 0x10) hasAlpha = true
                if (flags & 0x02) animated = true
            } else if (chunk === 'VP8L' && p + 13 <= bytes.length) {
                if ((view.getUint32(p + 9, true) >>> 28) & 1) hasAlpha = true
            } else if (chunk === 'ALPH') {
                hasAlpha = true
            } else if (chunk === 'ANIM' || chunk === 'ANMF') {
                animated = true
            } else if (chunk === 'EXIF' || chunk === 'XMP ') {
                details.push(`WebP ${chunk.trim()}`)
            }
            p += 8 + len + (len % 2)
        }
        return {
            supported: true,
            format: 'webp',
            animated,
            hasAlpha,
            hasMetadata: details.length > 0,
            stealthAlpha: false,
            stealthRgb: false,
            details,
        }
    }
    return {
        supported: false,
        format: 'unknown',
        animated: false,
        hasAlpha: false,
        hasMetadata: false,
        stealthAlpha: false,
        stealthRgb: false,
        details,
    }
}

/**
 * Full async metadata inspection including NovelAI `stealth_pnginfo` / `stealth_rgbinfo` alpha/RGB LSB watermark.
 */
export async function inspectImageMetadataDeep(bytes: Uint8Array): Promise<ImageMetadataReport> {
    const base = inspectImageMetadata(bytes)
    if (!base.supported || base.animated || !base.hasAlpha) return base
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return base
    try {
        const mime = base.format === 'jpeg' ? 'image/jpeg' : base.format === 'webp' ? 'image/webp' : 'image/png'
        const copy = new Uint8Array(bytes.byteLength)
        copy.set(bytes)
        const bitmap = await createImageBitmap(new Blob([copy], { type: mime }), { premultiplyAlpha: 'none' } as any)
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        try {
            const ctx = canvas.getContext('2d', { willReadFrequently: true })
            if (!ctx) return base
            ctx.drawImage(bitmap, 0, 0)
            const px = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
            const stealthAlpha = STEALTH_ALPHA_SIGNS.has(readStealthSignature(px, bitmap.width, bitmap.height, 'alpha'))
            const stealthRgb = STEALTH_RGB_SIGNS.has(readStealthSignature(px, bitmap.width, bitmap.height, 'rgb'))
            const details = [...base.details]
            if (stealthAlpha) details.push('Stealth Alpha 프롬프트')
            if (stealthRgb) details.push('Stealth RGB 프롬프트')
            return {
                ...base,
                stealthAlpha,
                stealthRgb,
                hasMetadata: details.length > 0,
                details,
            }
        } finally {
            bitmap.close()
            canvas.width = 0
            canvas.height = 0
        }
    } catch {
        return base
    }
}

export async function reencodeCleanImageBytes(
    bytes: Uint8Array,
    format: 'png' | 'jpeg' | 'webp',
    clearStealth?: { hasAlpha?: boolean; stealthRgb?: boolean }
): Promise<Uint8Array | null> {
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null
    const mime = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png'
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    const blob = new Blob([copy], { type: mime })
    const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none' } as any)
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    try {
        const ctx = canvas.getContext('2d', { willReadFrequently: Boolean(clearStealth?.hasAlpha || clearStealth?.stealthRgb) })
        if (!ctx) return null
        ctx.drawImage(bitmap, 0, 0)
        if (clearStealth?.hasAlpha || clearStealth?.stealthRgb) {
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height)
            const px = imgData.data
            for (let o = 0; o < px.length; o += 4) {
                if (clearStealth.hasAlpha) {
                    const a = px[o + 3]
                    px[o + 3] = a >= 254 ? 255 : (a & 0xfe)
                }
                if (clearStealth.stealthRgb) {
                    px[o] &= 0xfe
                    px[o + 1] &= 0xfe
                    px[o + 2] &= 0xfe
                }
            }
            ctx.putImageData(imgData, 0, 0)
        }
        const outBlob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, mime, format === 'png' ? undefined : 0.95)
        )
        if (!outBlob) return null
        return new Uint8Array(await outBlob.arrayBuffer())
    } finally {
        bitmap.close()
        canvas.width = 0
        canvas.height = 0
    }
}

// ------------------------------------------------------------------ Clipboard & Direct Bot <-> Module Transfer (P1-4)

export type DuplicateTransferPolicy = 'skip' | 'rename' | 'overwrite'

export interface DirectTransferOptions {
    mode: 'copy' | 'move'
    prefix?: string
    duplicatePolicy: DuplicateTransferPolicy
    includeFolders?: boolean
    skipIdenticalPath?: boolean
}

export interface DirectTransferResult {
    nextSourceEntries: AssetEntry[]
    nextSourceFolders: AssetFolderState
    nextTargetEntries: AssetEntry[]
    nextTargetFolders: AssetFolderState
    added: number
    overwritten: number
    skipped: number
    movedRemoved: number
    transferredRecords: Array<{ path: string; name: string }>
}

let clipboardAssets: Array<{ entry: AssetEntry; folder: string }> = []

export function copyAssetsToClipboard(
    entries: readonly AssetEntry[],
    indices: readonly number[],
    folderState?: AssetFolderState
): number {
    clipboardAssets = []
    for (const idx of indices) {
        const entry = entries[idx]
        if (entry) {
            const folder = folderState ? folderOfAsset(folderState, entry) : ''
            clipboardAssets.push({ entry: [entry[0], entry[1], entry[2]], folder })
        }
    }
    return clipboardAssets.length
}

export function getClipboardAssetCount(): number {
    return clipboardAssets.length
}

export function getUniqueAssetName(existingNames: ReadonlySet<string>, desiredName: string): string {
    if (!existingNames.has(desiredName)) return desiredName
    const { stem, extWithDot } = splitAssetNameExtension(desiredName)
    let n = 2
    let candidate = `${stem}_${n}${extWithDot}`
    while (existingNames.has(candidate)) {
        n++
        candidate = `${stem}_${n}${extWithDot}`
    }
    return candidate
}

/**
 * Pure engine for transferring assets directly between any Bot / Emotion / Module scopes,
 * supporting Copy vs Move(Cut), optional prefixing, folder preservation, and skip/rename/overwrite policies.
 */
export function transferAssetsBetweenCollections(
    sourceEntries: readonly AssetEntry[],
    sourceIndices: readonly number[],
    sourceFolderState: AssetFolderState,
    targetEntries: readonly AssetEntry[],
    targetFolderState: AssetFolderState,
    options: DirectTransferOptions
): DirectTransferResult {
    const nextTargetEntries: AssetEntry[] = targetEntries.map((a) => [a[0], a[1], a[2]])
    const nextTargetFolders: AssetFolderState = {
        folders: [...targetFolderState.folders],
        map: { ...targetFolderState.map },
        collapsed: { ...targetFolderState.collapsed },
    }

    const existingPaths = new Set<string>(nextTargetEntries.map((a) => a[1]).filter(Boolean))
    const existingNames = new Set<string>()
    const nameToIdx = new Map<string, number>()
    nextTargetEntries.forEach((a, idx) => {
        existingNames.add(a[0])
        if (!nameToIdx.has(a[0])) nameToIdx.set(a[0], idx)
    })

    const prefix = options.prefix ?? ''
    const includeFolders = options.includeFolders !== false
    let added = 0
    let overwritten = 0
    let skipped = 0
    const movedIndices = new Set<number>()
    // Which source item currently occupies a target slot that THIS run placed (add or overwrite).
    // If a later same-name item overwrites that slot, the displaced item must stay in the source on move.
    const placedBySource = new Map<number, number>()
    const transferredRecords = new Map<number, { path: string; name: string }>()

    for (const srcIdx of sourceIndices) {
        const src = sourceEntries[srcIdx]
        if (!src) continue
        if (options.mode === 'move' && isAssetMaidProtectedAsset(src[0])) {
            // Never cut protected AssetMaid chat illustrations out of their bot
            skipped++
            continue
        }
        const [origName, path, ext] = src
        const desiredName = prefix ? `${prefix}${origName}` : origName

        if (options.skipIdenticalPath && path && existingPaths.has(path)) {
            skipped++
            continue
        }

        let finalName = desiredName
        if (existingNames.has(desiredName)) {
            if (options.duplicatePolicy === 'skip') {
                skipped++
                continue
            }
            if (options.duplicatePolicy === 'overwrite') {
                const targetIdx = nameToIdx.get(desiredName)
                if (targetIdx !== undefined) {
                    const displacedSrc = placedBySource.get(targetIdx)
                    nextTargetEntries[targetIdx] = [desiredName, path, ext ?? inferAssetExtension(src)]
                    if (displacedSrc !== undefined) {
                        // The overwritten slot was filled earlier in this same run: that earlier item is lost
                        // from the target, so it must NOT be removed from the source.
                        movedIndices.delete(displacedSrc)
                        transferredRecords.delete(displacedSrc)
                        skipped++
                    } else {
                        overwritten++
                    }
                    placedBySource.set(targetIdx, srcIdx)
                }
            } else {
                finalName = getUniqueAssetName(existingNames, desiredName)
                existingNames.add(finalName)
                nameToIdx.set(finalName, nextTargetEntries.length)
                placedBySource.set(nextTargetEntries.length, srcIdx)
                nextTargetEntries.push([finalName, path, ext ?? inferAssetExtension(src)])
                added++
            }
        } else {
            existingNames.add(desiredName)
            nameToIdx.set(desiredName, nextTargetEntries.length)
            placedBySource.set(nextTargetEntries.length, srcIdx)
            nextTargetEntries.push([desiredName, path, ext ?? inferAssetExtension(src)])
            added++
        }

        if (path) existingPaths.add(path)
        transferredRecords.set(srcIdx, { path: path ?? '', name: finalName })

        if (includeFolders) {
            const folder = folderOfAsset(sourceFolderState, src)
            if (folder) {
                if (!nextTargetFolders.folders.includes(folder)) {
                    nextTargetFolders.folders = [...nextTargetFolders.folders, folder].sort((a, b) => a.localeCompare(b))
                }
                nextTargetFolders.map[finalName] = folder
            }
        }

        if (options.mode === 'move') {
            movedIndices.add(srcIdx)
        }
    }

    const nextSourceEntries =
        options.mode === 'move' && movedIndices.size > 0
            ? removeAssetIndices(sourceEntries, Array.from(movedIndices))
            : sourceEntries.map((a): AssetEntry => [a[0], a[1], a[2]])
    const nextSourceFolders = pruneFolderMapForAssets(sourceFolderState, nextSourceEntries)

    return {
        nextSourceEntries,
        nextSourceFolders,
        nextTargetEntries,
        nextTargetFolders,
        added,
        overwritten,
        skipped,
        movedRemoved: movedIndices.size,
        transferredRecords: Array.from(transferredRecords.values()),
    }
}

export function pasteClipboardAssets(
    targetEntries: AssetEntry[],
    duplicatePolicy: DuplicateTransferPolicy = 'rename',
    targetFolderState?: AssetFolderState,
    prefix = ''
): { added: number; overwritten: number; skipped: number; nextFolderState?: AssetFolderState } {
    const srcEntries = clipboardAssets.map((c) => c.entry)
    const srcFolderMap: Record<string, string> = {}
    const srcFolderList = new Set<string>()
    for (const c of clipboardAssets) {
        if (c.folder) {
            srcFolderMap[c.entry[0]] = c.folder
            srcFolderList.add(c.folder)
        }
    }
    const res = transferAssetsBetweenCollections(
        srcEntries,
        srcEntries.map((_, i) => i),
        { folders: Array.from(srcFolderList), map: srcFolderMap, collapsed: {} },
        targetEntries,
        targetFolderState ?? { folders: [], map: {}, collapsed: {} },
        {
            mode: 'copy',
            prefix,
            duplicatePolicy,
            includeFolders: Boolean(targetFolderState),
        }
    )
    targetEntries.splice(0, targetEntries.length, ...res.nextTargetEntries)
    return {
        added: res.added,
        overwritten: res.overwritten,
        skipped: res.skipped,
        nextFolderState: targetFolderState ? res.nextTargetFolders : undefined,
    }
}

export function clonePlainData<T>(val: T): T {
    if (val === null || val === undefined || typeof val !== 'object') return val
    try {
        return structuredClone(val)
    } catch {
        return JSON.parse(JSON.stringify(val)) as T
    }
}

export function cloneAssetFolderState(state: AssetFolderState): AssetFolderState {
    return {
        folders: [...state.folders],
        map: { ...state.map },
        collapsed: { ...state.collapsed },
    }
}

// ------------------------------------------------------------------ Bot <-> Module Conversion (Selection-aware P0-1)

export function buildModuleFromCharacter(
    char: character,
    options: {
        includeRegex?: boolean
        includeLorebook?: boolean
        includeBackgroundHTML?: boolean
        name?: string
        onlyIndices?: readonly number[]
    } = {}
): RisuModule {
    const rawList = char.additionalAssets ?? []
    const indexFilter = options.onlyIndices !== undefined ? new Set(options.onlyIndices) : null
    const botAssets = rawList
        .filter((a, idx) => (!indexFilter || indexFilter.has(idx)) && !isAssetMaidProtectedAsset(a[0]))
        .map((a): [string, string, string] => [a[0], a[1], inferAssetExtension(a)])

    const mod: RisuModule & { extensions?: any } = {
        name: (options.name || char.name || '새 에셋 모듈').trim(),
        description: `${char.name || '캐릭터'}에서 변환된 모듈 (에셋 ${botAssets.length}개)`,
        id: v4(),
        assets: botAssets,
        regex: options.includeRegex ? clonePlainData(char.customscript ?? []) : [],
        lorebook: options.includeLorebook ? clonePlainData(char.globalLore ?? []) : [],
        backgroundEmbedding: options.includeBackgroundHTML ? (char.backgroundHTML ?? '') : '',
    }

    const srcFolders = loadAssetFoldersFromOwner(char as AssetOwner, botAssets)
    const pruned = pruneFolderMapForAssets(srcFolders, botAssets)
    if (Object.keys(pruned.map).length > 0 || pruned.folders.length > 0) {
        writeAssetFoldersToOwner(mod as AssetOwner, pruned)
    }
    return mod
}

export function buildCharacterFromModule(
    mod: RisuModule,
    blankChar: character,
    options: {
        includeRegex?: boolean
        includeLorebook?: boolean
        includeBackgroundHTML?: boolean
        name?: string
        onlyIndices?: readonly number[]
    } = {}
): character {
    const rawList = mod.assets ?? []
    const indexFilter = options.onlyIndices !== undefined ? new Set(options.onlyIndices) : null
    const assets = rawList
        .filter((_, idx) => !indexFilter || indexFilter.has(idx))
        .map((a): [string, string, string] => [a[0], a[1], inferAssetExtension(a)])
    const nextChar: character & { extensions?: any } = {
        ...blankChar,
        name: (options.name || mod.name || '새 캐릭터').trim(),
        chaId: v4(),
        additionalAssets: assets,
        customscript: options.includeRegex ? clonePlainData(mod.regex ?? []) : [],
        globalLore: options.includeLorebook ? clonePlainData(mod.lorebook ?? []) : [],
        backgroundHTML: options.includeBackgroundHTML ? (mod.backgroundEmbedding ?? '') : '',
    }
    const srcFolders = loadAssetFoldersFromOwner(mod as AssetOwner, assets)
    const pruned = pruneFolderMapForAssets(srcFolders, assets)
    if (Object.keys(pruned.map).length > 0 || pruned.folders.length > 0) {
        writeAssetFoldersToOwner(nextChar as AssetOwner, pruned)
    }
    return nextChar
}

export function resetAssetGodClipboardForTest(): void {
    clipboardAssets = []
}
