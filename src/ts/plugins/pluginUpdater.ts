// MINIRisu One-Click GitHub / URL Plugin Updater
// - Safely updates a single plugin in-place (preserving `enabled` and existing `realArg` values)
//   after strict `//@name` and `//@api` header validation — NEVER touches whole-DB replace APIs.
// - Uses Tauri native HTTP fetch on Android/Desktop to avoid WebView CORS blocks.
// - Resolves GitHub URLs (blob, raw, or `owner/repo:path` shorthand) via GitHub Contents API with
//   `Accept: application/vnd.github.raw+json` + `Cache-Control: no-cache` so freshly pushed commits
//   arrive immediately without 5-minute raw CDN cache lag, falling back to cache-busted raw URL on
//   unauthenticated rate-limit.
// - Optional read-only GitHub PAT is stored strictly in device-local `localStorage` (never in DB,
//   backups, commits, or logs).

import { fetch as TauriHTTPFetch } from '@tauri-apps/plugin-http'
import { isTauri } from '../platform'
import { DBState } from '../stores.svelte'
import { pluginCodeTranspiler } from './apiV3/transpiler'
import { loadPlugins, type RisuPlugin } from './plugins.svelte'

const LOCAL_PAT_KEY = 'minirisu_github_pat_v1'
const LOCAL_URLS_KEY = 'minirisu_plugin_update_urls_v1'
const LOCAL_META_KEY = 'minirisu_plugin_update_meta_v1'

export interface PluginCommitEntry {
    sha: string
    shortSha: string
    dateIso: string
    title: string
    body: string
    isUnread: boolean
}

export interface PluginUpdateMeta {
    lastCommitSha?: string
    lastUpdatedAt?: number
    lastDisplayName?: string
}

function readUpdateMetaMap(): Record<string, PluginUpdateMeta> {
    try {
        const raw = localStorage.getItem(LOCAL_META_KEY)
        if (!raw) return {}
        const parsed = JSON.parse(raw)
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, PluginUpdateMeta>) : {}
    } catch {
        return {}
    }
}

function writeUpdateMetaMap(map: Record<string, PluginUpdateMeta>): void {
    try {
        localStorage.setItem(LOCAL_META_KEY, JSON.stringify(map))
    } catch {
        // Ignore storage errors
    }
}

export function getPluginUpdateMeta(pluginName: string): PluginUpdateMeta {
    return readUpdateMetaMap()[pluginName] ?? {}
}

function savePluginUpdateMeta(pluginName: string, meta: PluginUpdateMeta): void {
    const map = readUpdateMetaMap()
    map[pluginName] = { ...(map[pluginName] ?? {}), ...meta }
    writeUpdateMetaMap(map)
}

export interface RisuPluginWithSource extends RisuPlugin {
    minirisuUpdateURL?: string
}

/**
 * Default GitHub sources for Jeongmin's known personal plugins (`ggangye111-commits`),
 * used ONLY when the user has not set a custom source URL for that plugin yet.
 * Users can override or clear any plugin's source URL at any time.
 */
export const DEFAULT_KNOWN_PLUGIN_SOURCES: Readonly<Record<string, string>> = {
    AssetMaid: 'https://github.com/ggangye111-commits/asset-maid-mini/blob/main/AssetMaid.js',
    'Asset Maid': 'https://github.com/ggangye111-commits/asset-maid-mini/blob/main/AssetMaid.js',
    memory_note: 'https://github.com/ggangye111-commits/memory_notes/blob/main/memory_note.js',
    'provider-manager': 'https://github.com/ggangye111-commits/provider-manager-mini/blob/main/provider-manager.js',
    'AssetGod v3': 'https://github.com/ggangye111-commits/assetgod/blob/main/AssetGod.js',
    godoforganization_v3: 'https://github.com/ggangye111-commits/organize-god/blob/main/OrganizeGod.js',
    risu_public_dialogue_palette_soft_spark: 'https://github.com/ggangye111-commits/spark-theme/blob/main/personal/%EC%8A%A4%ED%8C%8C%ED%81%AC%20%EA%B0%9C%EC%9D%B8%ED%8C%90.js',
    DiaryLog: 'https://github.com/ggangye111-commits/diarylog-aftertone/blob/main/DiaryLog_AFTERTONE.js',
    DiaryLog_AFTERTONE: 'https://github.com/ggangye111-commits/diarylog-aftertone/blob/main/DiaryLog_AFTERTONE.js',
    'RisuS2D.TTS': 'https://github.com/ggangye111-commits/tts/blob/main/RisuS2D.TTS.js',
    snsgod_postman: 'https://github.com/ggangye111-commits/snsgod/blob/main/risu-bridge/SNSGodPostman.js',
    SNSGod: 'https://github.com/ggangye111-commits/snsgod/blob/main/risu-plugin/SNSGod.js',
    risu_usage_tracker: 'https://github.com/ggangye111-commits/husband_tracker/blob/main/usage_tracker.js',
    'Waifu & Husbando Tracker': 'https://github.com/ggangye111-commits/husband_tracker/blob/main/usage_tracker.js',
    anchan_cache_guard: 'https://github.com/ggangye111-commits/an-chan-mini/blob/main/anchan-cache-guard.js',
}

export type ResolvedPluginSource =
    | {
        kind: 'github'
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

export interface ParsedPluginHeaders {
    name: string
    displayName?: string
    apiVersion: '2.0' | '2.1' | '3.0' | ''
    versionOfPlugin: string
    updateURL: string
    arguments: RisuPlugin['arguments']
    realArgDefaults: RisuPlugin['realArg']
    argMeta: RisuPlugin['argMeta']
    customLink: RisuPlugin['customLink']
    allowedIPC: string[]
}

// ------------------------------------------------------------------ Local Token & URL Map Storage

export function getSavedGitHubToken(): string {
    try {
        return (localStorage.getItem(LOCAL_PAT_KEY) ?? '').trim()
    } catch {
        return ''
    }
}

export function setSavedGitHubToken(token: string): void {
    try {
        const clean = token.trim()
        if (clean) localStorage.setItem(LOCAL_PAT_KEY, clean)
        else localStorage.removeItem(LOCAL_PAT_KEY)
    } catch {
        // Ignore storage errors in restricted test environments
    }
}

export function hasSavedGitHubToken(): boolean {
    return getSavedGitHubToken().length > 0
}

function readUrlMap(): Record<string, string> {
    try {
        const raw = localStorage.getItem(LOCAL_URLS_KEY)
        if (!raw) return {}
        const parsed = JSON.parse(raw)
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
    } catch {
        return {}
    }
}

function writeUrlMap(map: Record<string, string>): void {
    try {
        localStorage.setItem(LOCAL_URLS_KEY, JSON.stringify(map))
    } catch {
        // Ignore storage errors
    }
}

export function getEffectivePluginSourceUrl(plugin: RisuPlugin): string {
    const withSrc = plugin as RisuPluginWithSource
    if (typeof withSrc.minirisuUpdateURL === 'string' && withSrc.minirisuUpdateURL.trim()) {
        return withSrc.minirisuUpdateURL.trim()
    }
    const map = readUrlMap()
    if (Object.prototype.hasOwnProperty.call(map, plugin.name)) {
        return map[plugin.name] ?? ''
    }
    if (DEFAULT_KNOWN_PLUGIN_SOURCES[plugin.name]) {
        return DEFAULT_KNOWN_PLUGIN_SOURCES[plugin.name]
    }
    if (typeof plugin.updateURL === 'string' && plugin.updateURL.startsWith('https://')) {
        return plugin.updateURL.trim()
    }
    return ''
}

export function setPluginSourceUrl(pluginIndex: number, rawUrl: string): void {
    const plugin = DBState.db?.plugins?.[pluginIndex] as RisuPluginWithSource | undefined
    if (!plugin) return
    const clean = rawUrl.trim()
    plugin.minirisuUpdateURL = clean || undefined
    const map = readUrlMap()
    map[plugin.name] = clean
    writeUrlMap(map)
}

// ------------------------------------------------------------------ URL Parsing & Normalization

function decodePathSegments(rawPath: string): string {
    return rawPath
        .split('/')
        .filter(Boolean)
        .map((seg) => {
            try {
                return decodeURIComponent(seg)
            } catch {
                return seg
            }
        })
        .join('/')
}

function encodeGitHubContentsPath(path: string): string {
    return path
        .split('/')
        .filter(Boolean)
        .map((seg) => encodeURIComponent(seg))
        .join('/')
}

/**
 * Accepts:
 * 1) `https://github.com/<owner>/<repo>/blob/<branch>/<path>` (or `/raw/<branch>/<path>`)
 * 2) `https://raw.githubusercontent.com/<owner>/<repo>/refs/heads/<branch>/<path>`
 * 3) `https://raw.githubusercontent.com/<owner>/<repo>/<branch>/<path>`
 * 4) Shorthand `owner/repo:path/to/file.js` or `owner/repo@branch:path/to/file.js`
 * 5) Any generic `https://...` script URL
 */
export function resolvePluginSource(input: string): ResolvedPluginSource | null {
    const raw = String(input ?? '').trim()
    if (!raw) return null

    // Shorthand: `owner/repo:AssetMaid.js` or `owner/repo@dev:dir/file.js`
    const shorthand = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:@([^\s:]+))?:(.+\.(?:js|ts))$/i.exec(raw)
    if (shorthand) {
        const [, owner, repo, branchRaw, filePath] = shorthand
        const ref = (branchRaw || 'main').trim()
        const path = filePath.replace(/^\/+/, '').trim()
        if (!path) return null
        return {
            kind: 'github',
            owner,
            repo,
            ref,
            path,
            canonicalUrl: `https://github.com/${owner}/${repo}/blob/${ref}/${encodeGitHubContentsPath(path)}`,
        }
    }

    let parsed: URL
    try {
        parsed = new URL(raw)
    } catch {
        return null
    }
    if (parsed.protocol !== 'https:') return null

    const host = parsed.hostname.toLowerCase()
    const segs = parsed.pathname.split('/').filter(Boolean)

    if (host === 'github.com' && segs.length >= 5 && (segs[2] === 'blob' || segs[2] === 'raw')) {
        const owner = segs[0]
        const repo = segs[1].replace(/\.git$/i, '')
        const ref = decodeURIComponent(segs[3])
        const path = decodePathSegments(segs.slice(4).join('/'))
        if (!owner || !repo || !ref || !path) return null
        return {
            kind: 'github',
            owner,
            repo,
            ref,
            path,
            canonicalUrl: `https://github.com/${owner}/${repo}/blob/${encodeURIComponent(ref)}/${encodeGitHubContentsPath(path)}`,
        }
    }

    if (host === 'raw.githubusercontent.com' && segs.length >= 4) {
        const owner = segs[0]
        const repo = segs[1]
        let ref: string
        let path: string
        if (segs[2] === 'refs' && (segs[3] === 'heads' || segs[3] === 'tags') && segs.length >= 6) {
            ref = decodeURIComponent(segs[4])
            path = decodePathSegments(segs.slice(5).join('/'))
        } else {
            ref = decodeURIComponent(segs[2])
            path = decodePathSegments(segs.slice(3).join('/'))
        }
        if (!owner || !repo || !ref || !path) return null
        return {
            kind: 'github',
            owner,
            repo,
            ref,
            path,
            canonicalUrl: `https://github.com/${owner}/${repo}/blob/${encodeURIComponent(ref)}/${encodeGitHubContentsPath(path)}`,
        }
    }

    return {
        kind: 'https',
        url: parsed.toString(),
        canonicalUrl: parsed.toString(),
    }
}

// ------------------------------------------------------------------ Strict Plugin Header Parser & Validator

export function parseAndValidatePluginHeaders(rawCode: string): { ok: true; code: string; headers: ParsedPluginHeaders } | { ok: false; error: string } {
    const cleanCode = String(rawCode ?? '').replace(/^\uFEFF/gm, '')
    const trimmed = cleanCode.trim()
    if (!trimmed) {
        return { ok: false, error: '내려받은 파일 내용이 비어 있어요.' }
    }
    if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
        return { ok: false, error: 'JS 코드 대신 웹페이지(HTML)가 내려받아졌어요. 주소를 확인해 주세요.' }
    }

    const lines = cleanCode.split('\n')
    let name = ''
    let displayName: string | undefined
    let apiVersion: ParsedPluginHeaders['apiVersion'] = ''
    let versionOfPlugin = ''
    let updateURL = ''
    const argumentsMap: RisuPlugin['arguments'] = {}
    const realArgDefaults: RisuPlugin['realArg'] = {}
    const argMeta: RisuPlugin['argMeta'] = {}
    const customLink: RisuPlugin['customLink'] = []
    const allowedIPC: string[] = []

    // Only scan header block lines (up to first 120 lines so huge single-line bundles stay instant)
    const headerScanLimit = Math.min(lines.length, 120)
    for (let idx = 0; idx < headerScanLimit; idx++) {
        const line = lines[idx]
        if (!line.startsWith('//@') && idx > 30) break

        if (line.startsWith('//@name')) {
            name = line.slice(7).trim()
        } else if (line.startsWith('//@display-name')) {
            displayName = line.slice('//@display-name'.length + 1).trim() || undefined
        } else if (line.startsWith('//@api')) {
            const versions = line.slice(6).trim().split(/\s+/)
            for (const v of versions) {
                if (v === '3.0' || v === '2.1' || v === '2.0') {
                    apiVersion = v
                    break
                }
            }
        } else if (line.startsWith('//@version')) {
            versionOfPlugin = line.split(' ').slice(1).join(' ').trim()
        } else if (line.startsWith('//@update-url')) {
            const candidate = (line.split(' ')[1] ?? '').trim()
            if (candidate.startsWith('https://')) updateURL = candidate
        } else if (line.startsWith('//@allowed-ipc')) {
            const parts = line.trim().split(/\s+/).slice(1)
            allowedIPC.push(...parts.filter(Boolean))
        } else if (line.startsWith('//@link')) {
            const parts = line.split(' ')
            const link = parts[1]
            if (link && (link.startsWith('https://') || link.startsWith('http://'))) {
                const hoverText = parts.slice(2).join(' ').trim()
                customLink.push({ link, hoverText: hoverText || undefined })
            }
        } else if (line.startsWith('//@arg')) {
            const provied = line.trim().split(' ')
            if (provied.length >= 3) {
                const provKey = provied[1]
                const typeSpec = provied[2]
                if (typeSpec === 'int') {
                    argumentsMap[provKey] = 'int'
                    realArgDefaults[provKey] = 0
                } else if (typeSpec === 'string') {
                    argumentsMap[provKey] = 'string'
                    realArgDefaults[provKey] = ''
                } else if (typeSpec.startsWith('select:')) {
                    const opts = typeSpec.slice(7).split(',')
                    argumentsMap[provKey] = opts
                    realArgDefaults[provKey] = opts[0] ?? ''
                }
                if (provied.length > 3) {
                    const meta: Record<string, string> = {}
                    const metaStr = provied
                        .slice(3)
                        .join(' ')
                        .replace(/\{\{(.+?)(::?(.+?))?\}\}/g, (_a, g1: string, _g2, g3: string) => {
                            meta[g1] = g3 || '1'
                            return ''
                        })
                        .trim()
                    if (metaStr) meta.description = metaStr
                    argMeta[provKey] = meta
                }
            }
        }
    }

    if (!name) {
        return { ok: false, error: '플러그인 코드에서 //@name 헤더를 찾지 못했어요.' }
    }
    if (apiVersion !== '3.0') {
        return {
            ok: false,
            error: apiVersion
                ? `지원하지 않는 구형 플러그인 API(${apiVersion})예요. //@api 3.0 플러그인만 설치·업데이트할 수 있어요.`
                : '플러그인 코드에서 //@api 3.0 헤더를 찾지 못했어요.',
        }
    }

    return {
        ok: true,
        code: cleanCode,
        headers: {
            name,
            displayName,
            apiVersion,
            versionOfPlugin,
            updateURL,
            arguments: argumentsMap,
            realArgDefaults,
            argMeta,
            customLink,
            allowedIPC,
        },
    }
}

// ------------------------------------------------------------------ Network Fetcher (CORS-Free & Cache-Busted)

export type HttpFetchFn = typeof fetch

function defaultHttpFetch(): HttpFetchFn {
    return (isTauri ? (TauriHTTPFetch as unknown as typeof fetch) : fetch)
}

export async function downloadPluginCode(
    sourceInput: string,
    options?: { token?: string; fetchImpl?: HttpFetchFn },
): Promise<{ code: string; resolved: ResolvedPluginSource; isTypeScript: boolean }> {
    const resolved = resolvePluginSource(sourceInput)
    if (!resolved) {
        throw new Error('올바른 GitHub 주소나 https:// 주소를 입력해 주세요.')
    }

    const doFetch = options?.fetchImpl ?? defaultHttpFetch()
    const token = (options?.token ?? getSavedGitHubToken()).trim()

    if (resolved.kind === 'github') {
        const encodedPath = encodeGitHubContentsPath(resolved.path)
        const apiUrl = `https://api.github.com/repos/${encodeURIComponent(resolved.owner)}/${encodeURIComponent(resolved.repo)}/contents/${encodedPath}?ref=${encodeURIComponent(resolved.ref)}`
        const apiHeaders: Record<string, string> = {
            Accept: 'application/vnd.github.raw+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'Cache-Control': 'no-cache',
        }
        if (token) {
            apiHeaders.Authorization = `Bearer ${token}`
        }

        const apiRes = await doFetch(apiUrl, {
            method: 'GET',
            headers: apiHeaders,
            cache: 'no-store',
        })

        if (apiRes.ok) {
            const code = await apiRes.text()
            return {
                code,
                resolved,
                isTypeScript: resolved.path.toLowerCase().endsWith('.ts'),
            }
        }

        // If unauthenticated public GitHub API hit rate-limit (403/429), fall back to cache-busted raw URL
        if (!token && (apiRes.status === 403 || apiRes.status === 429)) {
            const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(resolved.owner)}/${encodeURIComponent(resolved.repo)}/${encodeURIComponent(resolved.ref)}/${encodedPath}?_t=${Date.now()}`
            const rawRes = await doFetch(rawUrl, {
                method: 'GET',
                headers: { 'Cache-Control': 'no-cache' },
                cache: 'no-store',
            })
            if (rawRes.ok) {
                const code = await rawRes.text()
                return {
                    code,
                    resolved,
                    isTypeScript: resolved.path.toLowerCase().endsWith('.ts'),
                }
            }
        }

        if (apiRes.status === 404) {
            throw new Error(
                token
                    ? `파일을 찾지 못했어요 (404). 저장소·브랜치(${resolved.ref})·파일 경로(${resolved.path}) 또는 토큰 권한을 확인해 주세요.`
                    : `파일을 찾지 못했어요 (404). 비공개(Private) 저장소라면 아래 GitHub 토큰 칸에 읽기 토큰을 넣어 주세요.`
            )
        }
        if (apiRes.status === 401) {
            throw new Error('GitHub 토큰 인증에 실패했어요 (401). 토큰 값을 다시 확인해 주세요.')
        }
        throw new Error(`GitHub 다운로드 실패 (HTTP ${apiRes.status})`)
    }

    // Generic HTTPS URL with cache-busting query param
    const bustUrl = new URL(resolved.url)
    bustUrl.searchParams.set('_minirisu_t', String(Date.now()))
    const headers: Record<string, string> = { 'Cache-Control': 'no-cache' }
    if (token && bustUrl.hostname.toLowerCase().endsWith('githubusercontent.com')) {
        headers.Authorization = `Bearer ${token}`
    }
    const res = await doFetch(bustUrl.toString(), {
        method: 'GET',
        headers,
        cache: 'no-store',
    })
    if (!res.ok) {
        throw new Error(`다운로드 실패 (HTTP ${res.status})`)
    }
    const code = await res.text()
    return {
        code,
        resolved,
        isTypeScript: bustUrl.pathname.toLowerCase().endsWith('.ts'),
    }
}

// ------------------------------------------------------------------ Changelog / Commit History Fetcher

export function extractScriptCommentChangelog(rawCode: string, limit = 6): PluginCommitEntry[] {
    const head = String(rawCode ?? '').slice(0, 6000)
    const blockMatch = /\/\*([\s\S]*?)\*\//.exec(head)
    if (!blockMatch) return []
    const lines = blockMatch[1].split('\n').map((l) => l.replace(/^\s*\*\s?/, '').trim()).filter(Boolean)
    const out: PluginCommitEntry[] = []
    let cur: PluginCommitEntry | null = null
    for (const line of lines) {
        const revMatch = /^(r\d{2,4}|v?\d+\.\d+(?:\.\d+)?)\b(?:\s*\(([^)]+)\))?[:\s-]*(.*)$/i.exec(line)
        if (revMatch) {
            if (cur) out.push(cur)
            cur = {
                sha: revMatch[1],
                shortSha: revMatch[1],
                dateIso: revMatch[2] ?? '',
                title: (revMatch[3] || revMatch[1]).trim(),
                body: '',
                isUnread: false,
            }
            if (out.length >= limit) break
        } else if (cur && line.startsWith('-')) {
            cur.body = cur.body ? `${cur.body}\n${line}` : line
            if (!cur.title || cur.title === cur.shortSha) {
                cur.title = line.replace(/^-\s*/, '').trim()
            }
        }
    }
    if (cur && out.length < limit) out.push(cur)
    return out
}

export async function fetchPluginChangelog(
    pluginName: string,
    sourceInput: string,
    options?: { token?: string; fetchImpl?: HttpFetchFn; perPage?: number; fallbackCode?: string },
): Promise<{ entries: PluginCommitEntry[]; source: 'github' | 'header' | 'none'; error?: string }> {
    const resolved = resolvePluginSource(sourceInput)
    if (!resolved) {
        return { entries: [], source: 'none', error: '연결된 업데이트 주소가 올바르지 않아요.' }
    }
    const prevSha = getPluginUpdateMeta(pluginName).lastCommitSha ?? ''
    if (resolved.kind !== 'github') {
        const fallback = options?.fallbackCode ? extractScriptCommentChangelog(options.fallbackCode) : []
        return { entries: fallback, source: fallback.length ? 'header' : 'none' }
    }

    const doFetch = options?.fetchImpl ?? defaultHttpFetch()
    const token = (options?.token ?? getSavedGitHubToken()).trim()
    const perPage = Math.max(1, Math.min(20, options?.perPage ?? 8))
    const url = `https://api.github.com/repos/${encodeURIComponent(resolved.owner)}/${encodeURIComponent(resolved.repo)}/commits?path=${encodeURIComponent(resolved.path)}&sha=${encodeURIComponent(resolved.ref)}&per_page=${perPage}`
    const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Cache-Control': 'no-cache',
    }
    if (token) headers.Authorization = `Bearer ${token}`

    try {
        const res = await doFetch(url, { method: 'GET', headers, cache: 'no-store' })
        if (!res.ok) {
            const fallback = options?.fallbackCode ? extractScriptCommentChangelog(options.fallbackCode) : []
            if (res.status === 404) {
                return {
                    entries: fallback,
                    source: fallback.length ? 'header' : 'none',
                    error: token ? '커밋 기록을 찾지 못했어요 (404).' : '비공개 저장소라면 아래 GitHub 토큰을 입력해 주세요 (404).',
                }
            }
            return { entries: fallback, source: fallback.length ? 'header' : 'none', error: `커밋 조회 실패 (HTTP ${res.status})` }
        }
        const rawList = await res.json()
        if (!Array.isArray(rawList)) return { entries: [], source: 'none' }

        let seenInstalled = false
        const entries: PluginCommitEntry[] = rawList.map((item: any) => {
            const sha = String(item?.sha ?? '')
            if (prevSha && sha && sha === prevSha) {
                seenInstalled = true
            }
            const fullMsg = String(item?.commit?.message ?? '').trim()
            const [firstLine, ...restLines] = fullMsg.split('\n')
            const body = restLines.join('\n').trim()
            const dateIso = String(item?.commit?.author?.date ?? item?.commit?.committer?.date ?? '')
            return {
                sha,
                shortSha: sha.slice(0, 7),
                dateIso,
                title: firstLine.trim() || '(커밋 메시지 없음)',
                body,
                isUnread: Boolean(prevSha) && !seenInstalled,
            }
        })
        return { entries, source: 'github' }
    } catch (err: any) {
        const fallback = options?.fallbackCode ? extractScriptCommentChangelog(options.fallbackCode) : []
        return { entries: fallback, source: fallback.length ? 'header' : 'none', error: err?.message ?? String(err) }
    }
}

// ------------------------------------------------------------------ Single-Item Safe Apply & Remote Update Check

export type PluginRemoteCheckStatus = 'upToDate' | 'updateAvailable' | 'authNeeded' | 'error'

export interface PluginRemoteCheckResult {
    status: PluginRemoteCheckStatus
    remoteDisplayName?: string
    error?: string
}

/**
 * Checks whether the linked GitHub/HTTPS source actually differs from the currently installed script,
 * so the UI only shows an [업데이트] button when there is a real change to apply.
 */
export async function checkPluginUpdateAvailable(
    pluginIndex: number,
    sourceUrlOverride?: string,
    options?: { token?: string; fetchImpl?: HttpFetchFn },
): Promise<PluginRemoteCheckResult> {
    const existing = DBState.db?.plugins?.[pluginIndex] as RisuPluginWithSource | undefined
    if (!existing) {
        return { status: 'error', error: '대상 플러그인을 찾을 수 없어요.' }
    }
    const sourceUrl = (sourceUrlOverride ?? getEffectivePluginSourceUrl(existing)).trim()
    if (!sourceUrl) {
        return { status: 'error', error: '연결된 주소가 없어요.' }
    }
    try {
        const { code: downloadedRaw, isTypeScript } = await downloadPluginCode(sourceUrl, options)
        const validated = parseAndValidatePluginHeaders(downloadedRaw)
        if (!validated.ok) {
            return { status: 'error', error: validated.error }
        }
        if (validated.headers.name !== existing.name) {
            return {
                status: 'error',
                error: `이름 불일치 (${existing.name} ≠ ${validated.headers.name})`,
            }
        }
        let finalScript = validated.code
        if (isTypeScript) {
            finalScript = await pluginCodeTranspiler(finalScript)
        }
        const remoteDisplayName = validated.headers.displayName || validated.headers.name
        if (existing.script === finalScript) {
            return { status: 'upToDate', remoteDisplayName }
        }
        return { status: 'updateAvailable', remoteDisplayName }
    } catch (err: any) {
        const msg = err?.message ?? String(err)
        if (msg.includes('404') || msg.includes('401') || msg.includes('토큰')) {
            return { status: 'authNeeded', error: msg }
        }
        return { status: 'error', error: msg }
    }
}

export interface PluginUpdateOutcome {
    plugin: RisuPluginWithSource
    previousDisplayName: string
    newDisplayName: string
    changed: boolean
    appliedCommits: PluginCommitEntry[]
}

export async function updateExistingPluginFromSource(
    pluginIndex: number,
    sourceUrlOverride?: string,
    options?: { token?: string; fetchImpl?: HttpFetchFn; skipReload?: boolean },
): Promise<PluginUpdateOutcome> {
    const existing = DBState.db?.plugins?.[pluginIndex] as RisuPluginWithSource | undefined
    if (!existing) {
        throw new Error('대상 플러그인을 찾을 수 없어요.')
    }

    const sourceUrl = (sourceUrlOverride ?? getEffectivePluginSourceUrl(existing)).trim()
    if (!sourceUrl) {
        throw new Error('먼저 업데이트 주소를 연결해 주세요.')
    }

    const { code: downloadedRaw, resolved, isTypeScript } = await downloadPluginCode(sourceUrl, options)
    const validated = parseAndValidatePluginHeaders(downloadedRaw)
    if (!validated.ok) {
        throw new Error(validated.error)
    }

    // Safety guard: never overwrite plugin A with a downloaded script for plugin B!
    if (validated.headers.name !== existing.name) {
        throw new Error(
            `이름 불일치로 중단했어요! 현재 플러그인은 "${existing.name}"인데 내려받은 파일은 "${validated.headers.name}"이에요.`
        )
    }

    let finalScript = validated.code
    if (isTypeScript) {
        finalScript = await pluginCodeTranspiler(finalScript)
    }

    // Merge user's saved argument values (`realArg`) into the new argument definitions
    const mergedRealArg: RisuPlugin['realArg'] = { ...validated.headers.realArgDefaults }
    for (const [k, v] of Object.entries(existing.realArg ?? {})) {
        if (Object.prototype.hasOwnProperty.call(validated.headers.arguments, k)) {
            mergedRealArg[k] = v
        }
    }

    const previousDisplayName = existing.displayName || existing.name
    const changed = existing.script !== finalScript

    const updated: RisuPluginWithSource = {
        name: validated.headers.name,
        displayName: validated.headers.displayName,
        script: finalScript,
        arguments: validated.headers.arguments,
        realArg: mergedRealArg,
        version: '3.0',
        customLink: validated.headers.customLink,
        argMeta: validated.headers.argMeta,
        versionOfPlugin: validated.headers.versionOfPlugin,
        updateURL: validated.headers.updateURL || existing.updateURL || '',
        allowedIPC: validated.headers.allowedIPC,
        enabled: existing.enabled !== false,
        minirisuUpdateURL: resolved.canonicalUrl,
    }

    // Single-slot assignment on `DBState.db.plugins` — NEVER calls full-DB `setDatabase`!
    DBState.db.plugins[pluginIndex] = updated
    const map = readUrlMap()
    map[updated.name] = resolved.canonicalUrl
    writeUrlMap(map)

    // Fetch latest commit history (best-effort, non-blocking on failure) so the user immediately sees what changed
    let appliedCommits: PluginCommitEntry[] = []
    try {
        const logRes = await fetchPluginChangelog(updated.name, resolved.canonicalUrl, {
            token: options?.token,
            fetchImpl: options?.fetchImpl,
            perPage: 5,
            fallbackCode: finalScript,
        })
        if (logRes.entries.length > 0) {
            const unread = logRes.entries.filter((c) => c.isUnread)
            appliedCommits = unread.length > 0 ? unread : logRes.entries.slice(0, changed ? 2 : 1)
            const topSha = logRes.entries[0]?.sha
            savePluginUpdateMeta(updated.name, {
                lastCommitSha: topSha || undefined,
                lastUpdatedAt: Date.now(),
                lastDisplayName: updated.displayName || updated.name,
            })
        }
    } catch {
        // Ignore changelog fetch errors; plugin update already succeeded
    }

    if (!options?.skipReload) {
        await loadPlugins()
    }

    return {
        plugin: updated,
        previousDisplayName,
        newDisplayName: updated.displayName || updated.name,
        changed,
        appliedCommits,
    }
}

export async function installPluginFromUrl(
    sourceInput: string,
    options?: {
        token?: string
        fetchImpl?: HttpFetchFn
        confirmOverwrite?: (existingDisplayName: string) => Promise<boolean>
    },
): Promise<{ plugin: RisuPluginWithSource; replaced: boolean }> {
    const { code: downloadedRaw, resolved, isTypeScript } = await downloadPluginCode(sourceInput, options)
    const validated = parseAndValidatePluginHeaders(downloadedRaw)
    if (!validated.ok) {
        throw new Error(validated.error)
    }

    let finalScript = validated.code
    if (isTypeScript) {
        finalScript = await pluginCodeTranspiler(finalScript)
    }

    DBState.db.plugins ??= []
    const existingIdx = DBState.db.plugins.findIndex((p) => p.name === validated.headers.name)

    if (existingIdx >= 0) {
        const existing = DBState.db.plugins[existingIdx] as RisuPluginWithSource
        if (options?.confirmOverwrite) {
            const ok = await options.confirmOverwrite(existing.displayName || existing.name)
            if (!ok) {
                throw new Error('설치를 취소했어요.')
            }
        }
        const mergedRealArg: RisuPlugin['realArg'] = { ...validated.headers.realArgDefaults }
        for (const [k, v] of Object.entries(existing.realArg ?? {})) {
            if (Object.prototype.hasOwnProperty.call(validated.headers.arguments, k)) {
                mergedRealArg[k] = v
            }
        }
        const updated: RisuPluginWithSource = {
            name: validated.headers.name,
            displayName: validated.headers.displayName,
            script: finalScript,
            arguments: validated.headers.arguments,
            realArg: mergedRealArg,
            version: '3.0',
            customLink: validated.headers.customLink,
            argMeta: validated.headers.argMeta,
            versionOfPlugin: validated.headers.versionOfPlugin,
            updateURL: validated.headers.updateURL || existing.updateURL || '',
            allowedIPC: validated.headers.allowedIPC,
            enabled: existing.enabled !== false,
            minirisuUpdateURL: resolved.canonicalUrl,
        }
        DBState.db.plugins[existingIdx] = updated
        const map = readUrlMap()
        map[updated.name] = resolved.canonicalUrl
        writeUrlMap(map)
        await loadPlugins()
        return { plugin: updated, replaced: true }
    }

    const created: RisuPluginWithSource = {
        name: validated.headers.name,
        displayName: validated.headers.displayName,
        script: finalScript,
        arguments: validated.headers.arguments,
        realArg: validated.headers.realArgDefaults,
        version: '3.0',
        customLink: validated.headers.customLink,
        argMeta: validated.headers.argMeta,
        versionOfPlugin: validated.headers.versionOfPlugin,
        updateURL: validated.headers.updateURL,
        allowedIPC: validated.headers.allowedIPC,
        enabled: true,
        minirisuUpdateURL: resolved.canonicalUrl,
    }

    DBState.db.plugins.push(created)
    const map = readUrlMap()
    map[created.name] = resolved.canonicalUrl
    writeUrlMap(map)
    await loadPlugins()
    return { plugin: created, replaced: false }
}
