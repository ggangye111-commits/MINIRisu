// MINIRisu One-Click GitHub / URL Updater for Modules (.risum) & Presets (.risup / .risupreset / .json)
// - Reuses the shared device-local GitHub PAT (`getSavedGitHubToken`) and Tauri native HTTP fetch.
// - Supports GitHub directory sources (auto-selects highest versioned `.risum` / `.risup` file via
//   GitHub Contents API with `Cache-Control: no-cache`), single GitHub file URLs, and direct HTTPS URLs.
// - Modules are updated strictly in-place preserving `id` so global/bot/chat module toggles and chat
//   variables (`imh_*`, etc.) remain intact.
// - Presets default to safe in-place merge: updates prompts, regex, toggles, and metadata while
//   preserving the user's API keys, selected models, and generation parameters.

import { fetch as TauriHTTPFetch } from '@tauri-apps/plugin-http'
import { isTauri } from './platform'
import type { RisuModule } from './process/modules'
import type { botPreset } from './storage/database.svelte'

const LOCAL_PAT_KEY = 'minirisu_github_pat_v1'
const MODULE_URLS_KEY = 'minirisu_module_update_urls_v1'
const PRESET_URLS_KEY = 'minirisu_preset_update_urls_v1'
const CONTENT_META_KEY = 'minirisu_content_update_meta_v1'

function getSavedGitHubToken(): string {
    try {
        return (localStorage.getItem(LOCAL_PAT_KEY) ?? '').trim()
    } catch {
        return ''
    }
}

export type ContentKind = 'module' | 'preset'

export interface ContentSourceSpec {
    url: string
    /** Optional filename prefix filter when scanning a GitHub directory (e.g. `이파리_상태창_`). */
    filePrefix?: string
}

export type ResolvedContentSource =
    | {
        kind: 'github-dir'
        owner: string
        repo: string
        ref: string
        dirPath: string
        canonicalUrl: string
        filePrefix?: string
    }
    | {
        kind: 'github-file'
        owner: string
        repo: string
        ref: string
        path: string
        canonicalUrl: string
    }
    | {
        kind: 'https'
        url: string
        canonicalUrl: string
    }

export interface ContentUpdateMeta {
    lastFileName?: string
    lastBlobSha?: string
    lastVersion?: string
    lastUpdatedAt?: number
}

export interface ContentUpdateCheckResult {
    hasUpdate: boolean
    remoteFileName: string
    remoteVersion: string
    remoteSha?: string
    localVersion: string
    resolvedSource: ResolvedContentSource
    downloadPath?: string
}

/**
 * Built-in default GitHub sources for Jeongmin's personal modules & presets.
 * Used only when the user has not explicitly overridden or cleared the source URL.
 */
export const DEFAULT_KNOWN_MODULE_SOURCES: ReadonlyArray<{
    match: (mod: Pick<RisuModule, 'id' | 'namespace' | 'name'>) => boolean
    source: ContentSourceSpec
}> = [
    {
        match: (m) =>
            m.namespace === 'ipari_status' ||
            m.id === '735c9eda-7861-481e-a4b3-6fa60eade337' ||
            (m.name ?? '').includes('이파리 상태창'),
        source: {
            url: 'https://github.com/ggangye111-commits/Ipari_Status/tree/main/dist',
            filePrefix: '이파리_상태창_',
        },
    },
]

export const DEFAULT_KNOWN_PRESET_SOURCES: ReadonlyArray<{
    match: (preset: Pick<botPreset, 'name'>) => boolean
    source: ContentSourceSpec
}> = [
    {
        match: (p) => (p.name ?? '').includes('콜라맛 이파리'),
        source: {
            url: 'https://github.com/ggangye111-commits/ipari-prompt/tree/main/managem/build',
            filePrefix: '🌿콜라맛 이파리',
        },
    },
]

// ------------------------------------------------------------------ Storage Helpers

function readRecord(key: string): Record<string, string> {
    try {
        const raw = localStorage.getItem(key)
        if (!raw) return {}
        const parsed = JSON.parse(raw)
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
    } catch {
        return {}
    }
}

function writeRecord(key: string, map: Record<string, string>): void {
    try {
        localStorage.setItem(key, JSON.stringify(map))
    } catch {
        // Ignore storage errors
    }
}

function readMetaMap(): Record<string, ContentUpdateMeta> {
    try {
        const raw = localStorage.getItem(CONTENT_META_KEY)
        if (!raw) return {}
        const parsed = JSON.parse(raw)
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, ContentUpdateMeta>) : {}
    } catch {
        return {}
    }
}

function writeMetaMap(map: Record<string, ContentUpdateMeta>): void {
    try {
        localStorage.setItem(CONTENT_META_KEY, JSON.stringify(map))
    } catch {
        // Ignore storage errors
    }
}

export function moduleMetaKey(mod: Pick<RisuModule, 'id'>): string {
    return `module:${mod.id}`
}

export function presetMetaKey(presetName: string, index: number): string {
    // Strip trailing version tokens like `r3.9` / `v2.4` so metadata survives version bumps in name
    const base = normalizePresetBaseName(presetName)
    return `preset:${base || String(index)}`
}

export function normalizePresetBaseName(name: string): string {
    return String(name ?? '')
        .replace(/\s*[vr]\d+(?:\.\d+)*\b/gi, '')
        .replace(/\s*\([vr]\d+(?:\.\d+)*\)/gi, '')
        .trim()
}

export function getContentUpdateMeta(key: string): ContentUpdateMeta {
    return readMetaMap()[key] ?? {}
}

export function saveContentUpdateMeta(key: string, meta: ContentUpdateMeta): void {
    const map = readMetaMap()
    map[key] = { ...(map[key] ?? {}), ...meta }
    writeMetaMap(map)
}

export function getModuleSourceSpec(mod: Pick<RisuModule, 'id' | 'namespace' | 'name'>): ContentSourceSpec | null {
    const map = readRecord(MODULE_URLS_KEY)
    if (Object.prototype.hasOwnProperty.call(map, mod.id)) {
        const custom = (map[mod.id] ?? '').trim()
        return custom ? { url: custom } : null
    }
    const found = DEFAULT_KNOWN_MODULE_SOURCES.find((entry) => entry.match(mod))
    return found ? found.source : null
}

export function setModuleSourceUrl(moduleId: string, url: string): void {
    const map = readRecord(MODULE_URLS_KEY)
    const trimmed = url.trim()
    if (!trimmed) {
        map[moduleId] = ''
    } else {
        map[moduleId] = trimmed
    }
    writeRecord(MODULE_URLS_KEY, map)
}

export function getPresetSourceSpec(preset: Pick<botPreset, 'name'>, index: number): ContentSourceSpec | null {
    const map = readRecord(PRESET_URLS_KEY)
    const key = presetMetaKey(preset.name, index)
    if (Object.prototype.hasOwnProperty.call(map, key)) {
        const custom = (map[key] ?? '').trim()
        return custom ? { url: custom } : null
    }
    const found = DEFAULT_KNOWN_PRESET_SOURCES.find((entry) => entry.match(preset))
    return found ? found.source : null
}

export function setPresetSourceUrl(presetName: string, index: number, url: string): void {
    const map = readRecord(PRESET_URLS_KEY)
    const key = presetMetaKey(presetName, index)
    const trimmed = url.trim()
    if (!trimmed) {
        map[key] = ''
    } else {
        map[key] = trimmed
    }
    writeRecord(PRESET_URLS_KEY, map)
}

// ------------------------------------------------------------------ Version Parsing & Comparison

/**
 * Extracts a version label like `v2.4`, `r3.9`, `v1.10.2` from a filename, description, or preset name.
 */
export function extractVersionLabel(text: string): string {
    const s = String(text ?? '')
    const matches = [...s.matchAll(/(?:^|[\s_\-(])([vr]\d+(?:\.\d+)*)(?=$|[\s_.)\-])/gi)]
    if (matches.length === 0) return ''
    return matches[matches.length - 1][1]
}

/**
 * Natural numeric version comparator (`v2.4 > v2.3`, `v1.10 > v1.9`, `r4.0 > r3.9`).
 * Returns positive if `a > b`, negative if `a < b`, 0 if equal.
 */
export function compareVersionStrings(a: string, b: string): number {
    const parse = (v: string): number[] =>
        String(v ?? '')
            .replace(/^[^0-9]+/, '')
            .split('.')
            .map((part) => {
                const n = Number.parseInt(part, 10)
                return Number.isFinite(n) ? n : 0
            })
    const pa = parse(a)
    const pb = parse(b)
    const len = Math.max(pa.length, pb.length)
    for (let i = 0; i < len; i++) {
        const da = pa[i] ?? 0
        const db = pb[i] ?? 0
        if (da !== db) return da - db
    }
    return 0
}

function isMatchingContentFile(fileName: string, kind: ContentKind, filePrefix?: string): boolean {
    const lower = fileName.toLowerCase()
    const extOk = kind === 'module'
        ? lower.endsWith('.risum')
        : (lower.endsWith('.risup') || lower.endsWith('.risupreset') || lower.endsWith('.json'))
    if (!extOk) return false
    if (filePrefix && !fileName.startsWith(filePrefix)) return false
    return true
}

export function pickLatestContentFile<T extends { name: string }>(
    entries: readonly T[],
    kind: ContentKind,
    filePrefix?: string,
): T | null {
    const candidates = entries.filter((e) => isMatchingContentFile(e.name, kind, filePrefix))
    if (candidates.length === 0) return null
    return [...candidates].sort((a, b) => {
        const va = extractVersionLabel(a.name)
        const vb = extractVersionLabel(b.name)
        if (va && vb) {
            const cmp = compareVersionStrings(vb, va)
            if (cmp !== 0) return cmp
        } else if (vb && !va) {
            return 1
        } else if (va && !vb) {
            return -1
        }
        return b.name.localeCompare(a.name, undefined, { numeric: true })
    })[0]
}

// ------------------------------------------------------------------ Source URL Parser

function isContentFilePath(path: string): boolean {
    return /\.(?:risum|risup|risupreset|json)$/i.test(path)
}

export function parseContentSource(rawInput: string, filePrefix?: string): ResolvedContentSource | null {
    const input = rawInput.trim()
    if (!input) return null

    // Shorthand: owner/repo[@ref]:path
    const shorthand = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:@([^:\s]+))?:(.+)$/.exec(input)
    if (shorthand) {
        const [, owner, repo, refRaw, pathRaw] = shorthand
        const ref = (refRaw || 'main').trim()
        const path = pathRaw.replace(/^\/+|\/+$/g, '')
        if (!path) return null
        if (isContentFilePath(path)) {
            return {
                kind: 'github-file',
                owner,
                repo,
                ref,
                path,
                canonicalUrl: `https://github.com/${owner}/${repo}/blob/${ref}/${path}`,
            }
        }
        return {
            kind: 'github-dir',
            owner,
            repo,
            ref,
            dirPath: path,
            canonicalUrl: `https://github.com/${owner}/${repo}/tree/${ref}/${path}`,
            filePrefix,
        }
    }

    let url: URL
    try {
        url = new URL(input)
    } catch {
        return null
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null

    if (url.hostname === 'github.com') {
        const parts = url.pathname.split('/').filter(Boolean)
        if (parts.length >= 5 && (parts[2] === 'blob' || parts[2] === 'raw')) {
            const owner = parts[0]
            const repo = parts[1]
            const ref = decodeURIComponent(parts[3])
            const path = parts.slice(4).map((p) => decodeURIComponent(p)).join('/')
            return {
                kind: 'github-file',
                owner,
                repo,
                ref,
                path,
                canonicalUrl: `https://github.com/${owner}/${repo}/blob/${ref}/${path}`,
            }
        }
        if (parts.length >= 4 && parts[2] === 'tree') {
            const owner = parts[0]
            const repo = parts[1]
            const ref = decodeURIComponent(parts[3])
            const dirPath = parts.slice(4).map((p) => decodeURIComponent(p)).join('/')
            return {
                kind: 'github-dir',
                owner,
                repo,
                ref,
                dirPath,
                canonicalUrl: `https://github.com/${owner}/${repo}/tree/${ref}${dirPath ? '/' + dirPath : ''}`,
                filePrefix,
            }
        }
    }

    if (url.hostname === 'raw.githubusercontent.com') {
        const parts = url.pathname.split('/').filter(Boolean)
        if (parts.length >= 4) {
            const owner = parts[0]
            const repo = parts[1]
            const ref = decodeURIComponent(parts[2])
            const path = parts.slice(3).map((p) => decodeURIComponent(p)).join('/')
            return {
                kind: 'github-file',
                owner,
                repo,
                ref,
                path,
                canonicalUrl: `https://github.com/${owner}/${repo}/blob/${ref}/${path}`,
            }
        }
    }

    return {
        kind: 'https',
        url: input,
        canonicalUrl: input,
    }
}

// ------------------------------------------------------------------ Network Helpers

async function nativeFetch(url: string, headers: Record<string, string>): Promise<Response> {
    if (isTauri) {
        return await TauriHTTPFetch(url, {
            method: 'GET',
            headers,
        })
    }
    return await fetch(url, {
        method: 'GET',
        headers,
        cache: 'no-store',
    })
}

function encodeGitHubPath(path: string): string {
    return path
        .split('/')
        .filter(Boolean)
        .map((seg) => encodeURIComponent(seg))
        .join('/')
}

interface GitHubContentItem {
    name: string
    path: string
    sha: string
    type: string
    download_url?: string | null
}

async function fetchGitHubDirEntries(
    owner: string,
    repo: string,
    ref: string,
    dirPath: string,
): Promise<GitHubContentItem[]> {
    const token = getSavedGitHubToken()
    const encodedPath = encodeGitHubPath(dirPath)
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents${encodedPath ? '/' + encodedPath : ''}?ref=${encodeURIComponent(ref)}`
    const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'Cache-Control': 'no-cache',
    }
    if (token) headers.Authorization = `Bearer ${token}`

    const res = await nativeFetch(apiUrl, headers)
    if (!res.ok) {
        throw new Error(`GitHub 폴더 조회 실패 (HTTP ${res.status})`)
    }
    const data = await res.json()
    if (!Array.isArray(data)) {
        throw new Error('지정한 GitHub 경로가 폴더가 아닙니다.')
    }
    return data.filter((item) => item && item.type === 'file' && typeof item.name === 'string')
}

async function fetchGitHubFileMeta(
    owner: string,
    repo: string,
    ref: string,
    filePath: string,
): Promise<GitHubContentItem> {
    const token = getSavedGitHubToken()
    const encodedPath = encodeGitHubPath(filePath)
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`
    const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'Cache-Control': 'no-cache',
    }
    if (token) headers.Authorization = `Bearer ${token}`

    const res = await nativeFetch(apiUrl, headers)
    if (!res.ok) {
        throw new Error(`GitHub 파일 정보 조회 실패 (HTTP ${res.status})`)
    }
    const data = await res.json()
    return {
        name: String(data.name ?? filePath.split('/').pop() ?? ''),
        path: String(data.path ?? filePath),
        sha: String(data.sha ?? ''),
        type: String(data.type ?? 'file'),
        download_url: data.download_url ?? null,
    }
}

async function downloadGitHubBinary(
    owner: string,
    repo: string,
    ref: string,
    filePath: string,
): Promise<Uint8Array> {
    const token = getSavedGitHubToken()
    const encodedPath = encodeGitHubPath(filePath)
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`
    const apiHeaders: Record<string, string> = {
        Accept: 'application/vnd.github.raw+json',
        'Cache-Control': 'no-cache',
    }
    if (token) apiHeaders.Authorization = `Bearer ${token}`

    const apiRes = await nativeFetch(apiUrl, apiHeaders)
    if (apiRes.ok) {
        return new Uint8Array(await apiRes.arrayBuffer())
    }

    // Fallback to cache-busted raw URL when unauthenticated rate-limit occurs on public repos
    if (!token && (apiRes.status === 403 || apiRes.status === 429)) {
        const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(ref)}/${encodedPath}?t=${Date.now()}`
        const rawRes = await nativeFetch(rawUrl, { 'Cache-Control': 'no-cache' })
        if (rawRes.ok) {
            return new Uint8Array(await rawRes.arrayBuffer())
        }
    }

    throw new Error(`GitHub 파일 다운로드 실패 (HTTP ${apiRes.status})`)
}

async function downloadDirectBinary(url: string): Promise<Uint8Array> {
    const sep = url.includes('?') ? '&' : '?'
    const res = await nativeFetch(`${url}${sep}_t=${Date.now()}`, { 'Cache-Control': 'no-cache' })
    if (!res.ok) {
        throw new Error(`파일 다운로드 실패 (HTTP ${res.status})`)
    }
    return new Uint8Array(await res.arrayBuffer())
}

// ------------------------------------------------------------------ Update Checkers

async function inspectRemoteContent(
    source: ResolvedContentSource,
    kind: ContentKind,
    localVersion: string,
    metaKey: string,
): Promise<ContentUpdateCheckResult> {
    const meta = getContentUpdateMeta(metaKey)

    if (source.kind === 'github-dir') {
        const entries = await fetchGitHubDirEntries(source.owner, source.repo, source.ref, source.dirPath)
        const latest = pickLatestContentFile(entries, kind, source.filePrefix)
        if (!latest) {
            throw new Error(`폴더에서 최신 ${kind === 'module' ? '.risum' : '.risup'} 파일을 찾지 못했습니다.`)
        }
        const remoteVersion = extractVersionLabel(latest.name)
        let hasUpdate = false
        if (remoteVersion && localVersion && compareVersionStrings(remoteVersion, localVersion) > 0) {
            hasUpdate = true
        } else if (meta.lastBlobSha && latest.sha) {
            hasUpdate = meta.lastBlobSha !== latest.sha
        } else if (remoteVersion && localVersion) {
            hasUpdate = compareVersionStrings(remoteVersion, localVersion) > 0
        } else if (meta.lastFileName) {
            hasUpdate = meta.lastFileName !== latest.name
        } else {
            hasUpdate = true
        }
        return {
            hasUpdate,
            remoteFileName: latest.name,
            remoteVersion,
            remoteSha: latest.sha,
            localVersion,
            resolvedSource: source,
            downloadPath: latest.path,
        }
    }

    if (source.kind === 'github-file') {
        const item = await fetchGitHubFileMeta(source.owner, source.repo, source.ref, source.path)
        const remoteVersion = extractVersionLabel(item.name)
        let hasUpdate = false
        if (remoteVersion && localVersion && compareVersionStrings(remoteVersion, localVersion) > 0) {
            hasUpdate = true
        } else if (meta.lastBlobSha && item.sha) {
            hasUpdate = meta.lastBlobSha !== item.sha
        } else if (remoteVersion && localVersion) {
            hasUpdate = compareVersionStrings(remoteVersion, localVersion) > 0
        } else {
            hasUpdate = true
        }
        return {
            hasUpdate,
            remoteFileName: item.name,
            remoteVersion,
            remoteSha: item.sha,
            localVersion,
            resolvedSource: source,
            downloadPath: item.path,
        }
    }

    const remoteFileName = decodeURIComponent(source.url.split('/').pop()?.split('?')[0] ?? '')
    return {
        hasUpdate: true,
        remoteFileName,
        remoteVersion: extractVersionLabel(remoteFileName),
        localVersion,
        resolvedSource: source,
    }
}

export async function checkModuleUpdateAvailable(mod: RisuModule): Promise<ContentUpdateCheckResult | null> {
    const spec = getModuleSourceSpec(mod)
    if (!spec) return null
    const resolved = parseContentSource(spec.url, spec.filePrefix)
    if (!resolved) return null
    const localVersion = extractVersionLabel(mod.description ?? '') || extractVersionLabel(mod.name ?? '')
    return await inspectRemoteContent(resolved, 'module', localVersion, moduleMetaKey(mod))
}

export async function checkPresetUpdateAvailable(
    preset: botPreset,
    index: number,
): Promise<ContentUpdateCheckResult | null> {
    const spec = getPresetSourceSpec(preset, index)
    if (!spec) return null
    const resolved = parseContentSource(spec.url, spec.filePrefix)
    if (!resolved) return null
    const localVersion = extractVersionLabel(preset.name ?? '')
    return await inspectRemoteContent(resolved, 'preset', localVersion, presetMetaKey(preset.name, index))
}

// ------------------------------------------------------------------ Safe In-Place Updaters

/**
 * Updates a single module in-place by its `id`, keeping `id` unchanged so all global/bot/chat
 * enablement flags and chat variables (`imh_*`) stay connected.
 */
export async function updateModuleFromSource(
    moduleId: string,
    overrideUrl?: string,
): Promise<{ moduleName: string; version: string; fileName: string }> {
    const [{ DBState }, { readModule, refreshModules }, { markModulesDirty, flushPendingSaveNow }] = await Promise.all([
        import('./stores.svelte'),
        import('./process/modules'),
        import('./storage/saveTracker'),
    ])
    const idx = DBState.db.modules.findIndex((m) => m.id === moduleId)
    if (idx < 0) {
        throw new Error('업데이트할 모듈을 찾을 수 없습니다.')
    }
    const existing = DBState.db.modules[idx]
    const spec = overrideUrl
        ? { url: overrideUrl }
        : getModuleSourceSpec(existing)
    if (!spec) {
        throw new Error('연결된 GitHub 주소가 없습니다.')
    }
    const resolved = parseContentSource(spec.url, spec.filePrefix)
    if (!resolved) {
        throw new Error('올바른 GitHub 또는 HTTPS 주소가 아닙니다.')
    }

    const check = await inspectRemoteContent(
        resolved,
        'module',
        extractVersionLabel(existing.description ?? '') || extractVersionLabel(existing.name ?? ''),
        moduleMetaKey(existing),
    )

    let bytes: Uint8Array
    if (resolved.kind === 'github-dir' || resolved.kind === 'github-file') {
        const path = check.downloadPath ?? (resolved.kind === 'github-file' ? resolved.path : '')
        if (!path) throw new Error('다운로드할 파일 경로를 찾지 못했습니다.')
        bytes = await downloadGitHubBinary(resolved.owner, resolved.repo, resolved.ref, path)
    } else {
        bytes = await downloadDirectBinary(resolved.url)
    }

    const parsed = await readModule(Buffer.from(bytes), { confirmLowLevelAccess: false })
    if (!parsed) {
        throw new Error('모듈(.risum) 파일을 해석하지 못했습니다.')
    }

    // Preserve the existing slot ID so enabledModules / char.modules / chat.modules never break
    const merged: RisuModule = {
        ...parsed,
        id: existing.id,
    }
    DBState.db.modules[idx] = merged
    DBState.db.modules = DBState.db.modules
    refreshModules()
    markModulesDirty()
    await flushPendingSaveNow()

    const version = check.remoteVersion || extractVersionLabel(merged.description ?? '') || check.remoteFileName
    saveContentUpdateMeta(moduleMetaKey(existing), {
        lastFileName: check.remoteFileName,
        lastBlobSha: check.remoteSha,
        lastVersion: version,
        lastUpdatedAt: Date.now(),
    })

    return {
        moduleName: merged.name || existing.name,
        version,
        fileName: check.remoteFileName,
    }
}

/**
 * Content fields of `botPreset` that belong to the preset author's prompt/regex/toggle logic,
 * separated from the user's personal API keys, models, and sampling parameters.
 */
export const PRESET_CONTENT_FIELDS: ReadonlyArray<keyof botPreset> = [
    'name',
    'image',
    'mainPrompt',
    'jailbreak',
    'globalNote',
    'promptTemplate',
    'formatingOrder',
    'promptPreprocess',
    'promptSettings',
    'customPromptTemplateToggle',
    'templateDefaultVariables',
    'regex',
    'localStopStrings',
    'autoSuggestPrompt',
    'groupOtherBotRole',
    'groupTemplate',
    'instructChatTemplate',
    'JinjaTemplate',
    'useInstructPrompt',
    'systemContentReplacement',
    'systemRoleReplacement',
    'jsonSchemaEnabled',
    'jsonSchema',
    'strictJsonSchema',
    'extractJson',
    'moduleIntergration',
    'dynamicOutput',
    'bias',
]

export function mergePresetSafely(
    existing: botPreset,
    incoming: botPreset,
    preserveModelSettings = true,
): botPreset {
    if (!preserveModelSettings) {
        return {
            ...existing,
            ...incoming,
            // Never wipe the user's API keys even on full replace
            openAIKey: existing.openAIKey ?? incoming.openAIKey,
            proxyKey: existing.proxyKey ?? incoming.proxyKey,
        }
    }
    const merged: Record<string, any> = { ...existing }
    for (const field of PRESET_CONTENT_FIELDS) {
        if ((incoming as any)[field] !== undefined) {
            merged[field] = (incoming as any)[field]
        }
    }
    return merged as botPreset
}

export async function decodePresetBinary(fileName: string, data: Uint8Array): Promise<botPreset> {
    const [
        fflate,
        { decodeRPack },
        { decode: decodeMsgpack },
        { decryptBuffer },
        { normalizePromptTemplate, presetTemplate },
    ] = await Promise.all([
        import('fflate'),
        import('./rpack/rpack_js'),
        import('msgpackr/index-no-eval'),
        import('./util'),
        import('./storage/database.svelte'),
    ])
    const lowerName = fileName.toLowerCase()
    let pre: any
    if (lowerName.endsWith('.risupreset') || lowerName.endsWith('.risup')) {
        let buf = data
        if (lowerName.endsWith('.risup')) {
            buf = await decodeRPack(buf)
        }
        const decoded = await decodeMsgpack(fflate.decompressSync(buf))
        if ((decoded?.presetVersion === 0 || decoded?.presetVersion === 2) && decoded?.type === 'preset') {
            const inner = await decryptBuffer(decoded.preset ?? decoded.pres, 'risupreset')
            pre = { ...presetTemplate, ...decodeMsgpack(Buffer.from(inner)) }
        } else {
            throw new Error('지원하지 않는 프리셋 파일 형식입니다.')
        }
    } else {
        pre = { ...presetTemplate, ...(JSON.parse(Buffer.from(data).toString('utf-8'))) }
    }
    if (pre?.promptTemplate !== undefined) {
        pre.promptTemplate = normalizePromptTemplate(pre.promptTemplate)
    }
    return pre as botPreset
}

/**
 * Updates a single preset slot in-place.
 * By default (`preserveModelSettings = true`), only prompt/regex/toggle content fields are replaced
 * while the user's API keys, selected models, and generation parameters stay untouched.
 */
export async function updatePresetFromSource(
    presetIndex: number,
    options: {
        overrideUrl?: string
        preserveModelSettings?: boolean
    } = {},
): Promise<{ presetName: string; version: string; fileName: string }> {
    const [{ DBState }, { saveCurrentPreset, setPreset }, { markBotPresetsDirty, flushPendingSaveNow }] = await Promise.all([
        import('./stores.svelte'),
        import('./storage/database.svelte'),
        import('./storage/saveTracker'),
    ])
    const preserveModelSettings = options.preserveModelSettings ?? true
    if (presetIndex < 0 || presetIndex >= DBState.db.botPresets.length) {
        throw new Error('업데이트할 프리셋을 찾을 수 없습니다.')
    }

    // Flush active edits into DBState.db.botPresets before merging
    if (DBState.db.botPresetsId === presetIndex) {
        saveCurrentPreset()
    }

    const existing = DBState.db.botPresets[presetIndex]
    const spec = options.overrideUrl
        ? { url: options.overrideUrl }
        : getPresetSourceSpec(existing, presetIndex)
    if (!spec) {
        throw new Error('연결된 GitHub 주소가 없습니다.')
    }
    const resolved = parseContentSource(spec.url, spec.filePrefix)
    if (!resolved) {
        throw new Error('올바른 GitHub 또는 HTTPS 주소가 아닙니다.')
    }

    const metaKey = presetMetaKey(existing.name, presetIndex)
    const check = await inspectRemoteContent(
        resolved,
        'preset',
        extractVersionLabel(existing.name ?? ''),
        metaKey,
    )

    let bytes: Uint8Array
    if (resolved.kind === 'github-dir' || resolved.kind === 'github-file') {
        const path = check.downloadPath ?? (resolved.kind === 'github-file' ? resolved.path : '')
        if (!path) throw new Error('다운로드할 파일 경로를 찾지 못했습니다.')
        bytes = await downloadGitHubBinary(resolved.owner, resolved.repo, resolved.ref, path)
    } else {
        bytes = await downloadDirectBinary(resolved.url)
    }

    const incoming = await decodePresetBinary(check.remoteFileName || 'preset.risup', bytes)
    const merged = mergePresetSafely(existing, incoming, preserveModelSettings)

    DBState.db.botPresets[presetIndex] = merged
    DBState.db.botPresets = [...DBState.db.botPresets]

    // If this preset is currently active, apply the updated content immediately
    if (DBState.db.botPresetsId === presetIndex) {
        setPreset(DBState.db, merged)
    }

    // Explicitly mark botPresets dirty and flush database.bin before reporting success
    markBotPresetsDirty()
    await flushPendingSaveNow()

    const version = check.remoteVersion || extractVersionLabel(merged.name ?? '') || check.remoteFileName
    saveContentUpdateMeta(presetMetaKey(merged.name, presetIndex), {
        lastFileName: check.remoteFileName,
        lastBlobSha: check.remoteSha,
        lastVersion: version,
        lastUpdatedAt: Date.now(),
    })

    return {
        presetName: merged.name || existing.name,
        version,
        fileName: check.remoteFileName,
    }
}
