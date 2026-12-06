// MINIRisu Built-in AssetGod Core Engine (r017 lossless port)
// - Stores folders directly on character/module `extensions.assetGod.folders` ({ [assetName]: folder, __folders__: [...] })
//   so existing AssetGod plugin folders appear immediately and travel with backups/exports (fixes A1, X1).
// - Strict duplicate cleanup by identical file path or identical SHA-256 content hash only;
//   same-name distinct files are reported separately as name collisions (fixes A4).
// - Asset Maid protection (.__am__.(chat|outfit).<uuid> and __asset_maid_crop_*) (fixes A5).
// - Rename collision detection, reference scanning/updating, unused asset finder, emotion slimming,
//   and static image metadata cleaner (fixes A6).

import { v4 } from 'uuid'
import type { character } from '../storage/database.svelte'
import type { RisuModule } from '../process/modules'
import { isAssetMaidChatIllustration } from '../assetMaidAssets'

export type AssetEntry = [string, string, string?]

export type AssetOwner = (character | RisuModule) & {
    extensions?: {
        assetGod?: {
            folders?: Record<string, any>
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

const LEGACY_LOCAL_FOLDER_PREFIX = 'minirisu:assetgod:folders:v1:'
const STRIP_EXT_RE = /\.(png|jpe?g|webp|gif|avif|svg|mp4|webm|mp3|ogg|wav|ttf|otf|woff2?|css)$/i
const ASSET_MAID_NAME_RE = /\.__am__\.(?:chat|outfit)\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u

export function isAssetMaidProtectedAsset(name: string): boolean {
    const n = String(name ?? '').trim()
    return isAssetMaidChatIllustration(n) || ASSET_MAID_NAME_RE.test(n) || n.startsWith('__asset_maid_crop_')
}

export function inferAssetExtension(entry: AssetEntry): string {
    if (entry[2]) return entry[2].replace(/^\./, '').toLowerCase()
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
    return ['mp4', 'webm', 'mov'].includes(ext.toLowerCase())
}

export function isAudioExtension(ext: string): boolean {
    return ['mp3', 'ogg', 'wav', 'm4a', 'flac'].includes(ext.toLowerCase())
}

// ------------------------------------------------------------------ Extensions Folder State (A1, X1)

function getRawExtensionFolders(owner: AssetOwner | null | undefined): Record<string, any> {
    const raw = owner?.extensions?.assetGod?.folders
    return raw && typeof raw === 'object' ? raw : {}
}

/**
 * Loads folder organization directly from `owner.extensions.assetGod.folders` (the exact schema used
 * by AssetGod.js r001~r017). Also merges any temporary v0.3.16 localStorage folder entries once.
 */
export function loadAssetFoldersFromOwner(
    owner: AssetOwner | null | undefined,
    entries: readonly AssetEntry[] = [],
    legacyScopeKey?: string
): AssetFolderState {
    const raw = getRawExtensionFolders(owner)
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
    if (legacyScopeKey && typeof localStorage !== 'undefined') {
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
                    })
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

export function writeAssetFoldersToOwner(owner: AssetOwner, state: AssetFolderState): void {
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
    owner.extensions.assetGod.folders = serialized
}

export function folderOfAsset(state: AssetFolderState, entry: AssetEntry): string {
    return state.map[entry[0]] || (entry[1] ? state.map[entry[1]] : '') || ''
}

export function createAssetFolder(state: AssetFolderState, name: string): AssetFolderState {
    const clean = name.trim()
    if (!clean || state.folders.includes(clean)) return state
    return { ...state, folders: [...state.folders, clean].sort((a, b) => a.localeCompare(b)) }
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
    plan: readonly AssetRenamePlanItem[]
): AssetFolderState {
    if (plan.length === 0) return state
    const nextMap = { ...state.map }
    for (const item of plan) {
        if (item.oldName === item.newName) continue
        if (item.oldName in nextMap) {
            nextMap[item.newName] = nextMap[item.oldName]
            delete nextMap[item.oldName]
        }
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

// ------------------------------------------------------------------ Batch & Single Rename + Collisions (A6)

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
        if (isAssetMaidProtectedAsset(oldName)) continue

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

export function detectRenameCollisions(
    entries: readonly AssetEntry[],
    plan: readonly AssetRenamePlanItem[]
): RenameCollisionReport {
    const collisions = new Map<number, string>()
    const planByIndex = new Map<number, AssetRenamePlanItem>()
    for (const item of plan) planByIndex.set(item.index, item)

    const existingFixedNames = new Set<string>()
    for (let i = 0; i < entries.length; i++) {
        if (!planByIndex.has(i)) {
            existingFixedNames.add((entries[i]?.[0] ?? '').trim().toLowerCase())
        }
    }

    const seenTargets = new Map<string, number>()
    for (const item of plan) {
        const norm = item.newName.trim().toLowerCase()
        if (!norm) {
            collisions.set(item.index, '빈 이름은 쓸 수 없어요')
            continue
        }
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

// ------------------------------------------------------------------ Safe Duplicate Detection (A4)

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
}

/**
 * Synchronous duplicate check: marks ONLY identical file paths as duplicates.
 * Distinct files sharing the same name are reported separately in `sameNameCollisions`.
 */
export function findDuplicateAssets(entries: readonly AssetEntry[], skipAssetMaid = true): DuplicateAnalysis {
    const seenPaths = new Set<string>()
    const duplicateIndices: number[] = []
    let byPathCount = 0
    const nameGroups = new Map<string, { displayName: string; indices: number[] }>()

    for (let i = 0; i < entries.length; i++) {
        const [rawName, path] = entries[i] ?? ['', '']
        if (skipAssetMaid && isAssetMaidProtectedAsset(rawName)) continue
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

    return { duplicateIndices, byPathCount, byHashCount: 0, sameNameCollisions }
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
    // Fallback FNV-1a 64-bit-like fingerprint if subtle is unavailable in a test env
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
 * Name-only collisions with different image bytes are never added to `duplicateIndices`.
 */
export async function findDuplicateAssetsByContent(
    entries: readonly AssetEntry[],
    readBytes: (path: string) => Promise<Uint8Array | null>,
    skipAssetMaid = true,
    onProgress?: (done: number, total: number) => void
): Promise<DuplicateAnalysis> {
    const seenPaths = new Set<string>()
    const seenHashes = new Set<string>()
    const duplicateIndices: number[] = []
    let byPathCount = 0
    let byHashCount = 0
    const nameGroups = new Map<string, { displayName: string; indices: number[] }>()

    for (let i = 0; i < entries.length; i++) {
        onProgress?.(i, entries.length)
        const [rawName, path] = entries[i] ?? ['', '']
        if (skipAssetMaid && isAssetMaidProtectedAsset(rawName)) continue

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
    onProgress?.(entries.length, entries.length)

    const sameNameCollisions: NameCollisionGroup[] = []
    for (const [normalizedName, g] of nameGroups.entries()) {
        if (g.indices.length >= 2) {
            sameNameCollisions.push({ normalizedName, displayName: g.displayName, indices: g.indices })
        }
    }

    return { duplicateIndices, byPathCount, byHashCount, sameNameCollisions }
}

export function removeAssetIndices(entries: readonly AssetEntry[], indicesToRemove: readonly number[]): AssetEntry[] {
    const drop = new Set(indicesToRemove)
    return entries.filter((_, idx) => !drop.has(idx))
}

// ------------------------------------------------------------------ Reference Scanner & Unused Finder (A6)

function escapeRegExp(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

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

export function findUnusedAssetIndices(owner: character | RisuModule, entries: readonly AssetEntry[]): number[] {
    const allTexts = collectOwnerTextFields(owner)
        .map((f) => f.get())
        .filter(Boolean)
        .join('\n')
    const unused: number[] = []
    for (let i = 0; i < entries.length; i++) {
        const name = entries[i]?.[0] ?? ''
        if (!name || isAssetMaidProtectedAsset(name)) continue
        const stem = name.replace(STRIP_EXT_RE, '')
        if (!allTexts.includes(name) && (!stem || !allTexts.includes(stem))) {
            unused.push(i)
        }
    }
    return unused
}

// ------------------------------------------------------------------ Emotion Slimming Analyzer (r017)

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

export function analyzeAssetSlimming(entries: readonly AssetEntry[]): SlimmingAnalysis {
    const buckets = new Map<string, Array<{ idx: number; hasNum: boolean; num: number }>>()
    for (let i = 0; i < entries.length; i++) {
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

// ------------------------------------------------------------------ Image Metadata Inspector & Cleaner (r007)

export interface ImageMetadataReport {
    supported: boolean
    format: 'png' | 'jpeg' | 'webp' | 'unknown'
    animated: boolean
    hasMetadata: boolean
    details: string[]
}

export function inspectImageMetadata(bytes: Uint8Array): ImageMetadataReport {
    const details: string[] = []
    if (bytes.length < 12) {
        return { supported: false, format: 'unknown', animated: false, hasMetadata: false, details }
    }
    // PNG
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        let p = 8
        let animated = false
        while (p + 8 <= bytes.length) {
            const len = view.getUint32(p, false)
            const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7])
            if (type === 'acTL') animated = true
            if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt' || type === 'eXIf') {
                details.push(`PNG ${type}`)
            }
            p += 12 + len
            if (type === 'IEND') break
        }
        return { supported: true, format: 'png', animated, hasMetadata: details.length > 0, details }
    }
    // JPEG
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
        let p = 2
        while (p + 4 <= bytes.length) {
            if (bytes[p] !== 0xff) break
            const marker = bytes[p + 1]
            if (marker === 0xda || marker === 0xd9) break
            const len = (bytes[p + 2] << 8) | bytes[p + 3]
            if (marker === 0xe1 || marker === 0xfe) {
                details.push(marker === 0xe1 ? 'JPEG EXIF/XMP' : 'JPEG Comment')
            }
            p += 2 + len
        }
        return { supported: true, format: 'jpeg', animated: false, hasMetadata: details.length > 0, details }
    }
    // WebP
    if (
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        let p = 12
        let animated = false
        while (p + 8 <= bytes.length) {
            const chunk = String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3])
            const len = view.getUint32(p + 4, true)
            if (chunk === 'ANIM' || chunk === 'ANMF') animated = true
            if (chunk === 'EXIF' || chunk === 'XMP ') details.push(`WebP ${chunk.trim()}`)
            p += 8 + len + (len % 2)
        }
        return { supported: true, format: 'webp', animated, hasMetadata: details.length > 0, details }
    }
    return { supported: false, format: 'unknown', animated: false, hasMetadata: false, details }
}

export async function reencodeCleanImageBytes(
    bytes: Uint8Array,
    format: 'png' | 'jpeg' | 'webp'
): Promise<Uint8Array | null> {
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null
    const mime = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png'
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    const blob = new Blob([copy], { type: mime })
    const bitmap = await createImageBitmap(blob)
    try {
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const ctx = canvas.getContext('2d')
        if (!ctx) return null
        ctx.drawImage(bitmap, 0, 0)
        const outBlob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, mime, format === 'png' ? undefined : 0.95)
        )
        if (!outBlob) return null
        return new Uint8Array(await outBlob.arrayBuffer())
    } finally {
        bitmap.close()
    }
}

// ------------------------------------------------------------------ Clipboard (Copy / Paste across bots & modules)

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
    let n = 2
    while (existingNames.has(`${desiredName}_${n}`)) n++
    return `${desiredName}_${n}`
}

export function pasteClipboardAssets(
    targetEntries: AssetEntry[],
    duplicatePolicy: 'rename' | 'skip' | 'overwrite' = 'rename',
    targetFolderState?: AssetFolderState
): { added: number; overwritten: number; skipped: number; nextFolderState?: AssetFolderState } {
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

    let nextFolder = targetFolderState
        ? { folders: [...targetFolderState.folders], map: { ...targetFolderState.map }, collapsed: { ...targetFolderState.collapsed } }
        : undefined

    for (const item of clipboardAssets) {
        const [name, path, ext] = item.entry
        let finalName = name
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
                }
            } else {
                finalName = getUniqueAssetName(existingNames, name)
                existingNames.add(finalName)
                targetEntries.push([finalName, path, ext])
                added++
            }
        } else {
            existingNames.add(name)
            nameToIdx.set(name, targetEntries.length)
            targetEntries.push([name, path, ext])
            added++
        }

        if (nextFolder && item.folder) {
            if (!nextFolder.folders.includes(item.folder)) {
                nextFolder.folders.push(item.folder)
                nextFolder.folders.sort((a, b) => a.localeCompare(b))
            }
            nextFolder.map[finalName] = item.folder
        }
    }

    return { added, overwritten, skipped, nextFolderState: nextFolder }
}

// ------------------------------------------------------------------ Bot <-> Module Conversion

export function buildModuleFromCharacter(
    char: character,
    options: { includeRegex?: boolean; includeLorebook?: boolean; includeBackgroundHTML?: boolean; name?: string } = {}
): RisuModule {
    const botAssets = (char.additionalAssets ?? [])
        .filter((a) => !isAssetMaidProtectedAsset(a[0]))
        .map((a): [string, string, string] => [a[0], a[1], inferAssetExtension(a)])

    const mod: RisuModule & { extensions?: any } = {
        name: (options.name || char.name || '새 에셋 모듈').trim(),
        description: `${char.name || '캐릭터'}에서 변환된 모듈 (에셋 ${botAssets.length}개)`,
        id: v4(),
        assets: botAssets,
        regex: options.includeRegex ? structuredClone(char.customscript ?? []) : [],
        lorebook: options.includeLorebook ? structuredClone(char.globalLore ?? []) : [],
        backgroundEmbedding: options.includeBackgroundHTML ? (char.backgroundHTML ?? '') : '',
    }

    const srcFolders = (char as AssetOwner).extensions?.assetGod?.folders
    if (srcFolders && typeof srcFolders === 'object') {
        mod.extensions = { assetGod: { folders: structuredClone(srcFolders) } }
    }
    return mod
}

export function buildCharacterFromModule(
    mod: RisuModule,
    blankChar: character,
    options: { includeRegex?: boolean; includeLorebook?: boolean; includeBackgroundHTML?: boolean; name?: string } = {}
): character {
    const assets = (mod.assets ?? []).map((a): [string, string, string] => [a[0], a[1], inferAssetExtension(a)])
    const nextChar: character & { extensions?: any } = {
        ...blankChar,
        name: (options.name || mod.name || '새 캐릭터').trim(),
        chaId: v4(),
        additionalAssets: assets,
        customscript: options.includeRegex ? structuredClone(mod.regex ?? []) : [],
        globalLore: options.includeLorebook ? structuredClone(mod.lorebook ?? []) : [],
        backgroundHTML: options.includeBackgroundHTML ? (mod.backgroundEmbedding ?? '') : '',
    }
    const srcFolders = (mod as AssetOwner).extensions?.assetGod?.folders
    if (srcFolders && typeof srcFolders === 'object') {
        nextChar.extensions = { assetGod: { folders: structuredClone(srcFolders) } }
    }
    return nextChar
}

export function resetAssetGodClipboardForTest(): void {
    clipboardAssets = []
}
