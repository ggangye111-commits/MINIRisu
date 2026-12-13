// MINIRisu: download missing assets directly from Risu's account server into AppData/assets.
//
// After restoring a partial local backup from web Risu (account sync mode), the database already
// lists every asset path (`assets/<id>.<ext>`) used by bots, modules, personas, folders and presets.
// Instead of exporting multi-GB ZIPs through browser plugins, MINIRisu checks which files are
// missing on disk and fetches them in parallel straight into `assets/`, preserving exact paths.

import { BaseDirectory, exists, mkdir, readDir } from '@tauri-apps/plugin-fs'
import { confirmBigDownloadOnMobileData } from './netUsage'
import { appDataDir } from '@tauri-apps/api/path'
import { hubURL } from '../characterCards'
import { fetchNative, getUncleanables } from '../globalApi.svelte'
import { isTauri } from '../platform'
import { writeAppData } from '../storage/appDataFs'
import { DBState } from '../stores.svelte'

interface NativeAssetSyncBridge {
    start(baseDir: string, hubUrl: string, authToken: string, keysJson: string): boolean
    cancel(): void
    status(): string
}

declare global {
    interface Window {
        MINIRisuAssetSync?: NativeAssetSyncBridge
    }
}

interface NativeAssetSyncStatus {
    running: boolean
    cancelled: boolean
    total: number
    downloaded: number
    skipped: number
    failed: number
    failedKeys: string[]
}

function nativeBridge(): NativeAssetSyncBridge | null {
    const b = typeof window !== 'undefined' ? window.MINIRisuAssetSync : undefined
    return typeof b?.start === 'function' ? b : null
}

/**
 * Pure helper: normalizes referenced asset paths from the database and returns only the
 * `assets/...` entries that are not already present in `existingFileNames`.
 */
export function filterMissingAssetKeys(
    referencedKeys: Iterable<string>,
    existingFileNames: ReadonlySet<string>
): string[] {
    const seen = new Set<string>()
    const missing: string[] = []
    for (const raw of referencedKeys) {
        if (typeof raw !== 'string') continue
        const trimmed = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '')
        if (!trimmed.startsWith('assets/')) continue
        if (trimmed.includes('..')) continue
        const name = trimmed.slice('assets/'.length)
        if (!name || name.includes('/')) continue
        if (seen.has(trimmed)) continue
        seen.add(trimmed)
        if (existingFileNames.has(name)) continue
        missing.push(trimmed)
    }
    return missing
}

export const assetSyncState = $state({
    scanning: false,
    running: false,
    cancelled: false,
    totalReferenced: 0,
    alreadyLocal: 0,
    totalToFetch: 0,
    downloaded: 0,
    skipped: 0,
    failed: 0,
    failedKeys: [] as string[],
    message: '',
    error: '',
})

let pollTimer: ReturnType<typeof setInterval> | null = null
let fallbackCancelled = false

function stopPolling() {
    if (pollTimer) {
        clearInterval(pollTimer)
        pollTimer = null
    }
}

function getAuthToken(): string {
    const token = DBState.db?.account?.token
    if (typeof token === 'string' && token) return token
    try {
        const fallback = localStorage.getItem('fallbackRisuToken')
        if (fallback) {
            const parsed = JSON.parse(fallback)
            if (typeof parsed?.token === 'string') return parsed.token
        }
    } catch {}
    return ''
}

function toHexUtf8(text: string): string {
    const bytes = new TextEncoder().encode(text)
    let out = ''
    for (let i = 0; i < bytes.length; i++) {
        out += bytes[i].toString(16).padStart(2, '0')
    }
    return out
}

async function listLocalAssetNames(): Promise<Set<string>> {
    const names = new Set<string>()
    if (!isTauri) return names
    if (!(await exists('assets', { baseDir: BaseDirectory.AppData }))) {
        await mkdir('assets', { recursive: true, baseDir: BaseDirectory.AppData })
        return names
    }
    const entries = await readDir('assets', { baseDir: BaseDirectory.AppData })
    for (const entry of entries) {
        if (entry.name && !entry.name.endsWith('.part')) {
            names.add(entry.name)
        }
    }
    return names
}

function applyNativeStatus(st: NativeAssetSyncStatus) {
    assetSyncState.running = st.running
    assetSyncState.cancelled = st.cancelled
    assetSyncState.totalToFetch = st.total
    assetSyncState.downloaded = st.downloaded
    assetSyncState.skipped = st.skipped
    assetSyncState.failed = st.failed
    assetSyncState.failedKeys = Array.isArray(st.failedKeys) ? st.failedKeys : []
    const done = st.downloaded + st.skipped + st.failed
    if (st.running) {
        assetSyncState.message = `내려받는 중… ${done.toLocaleString()} / ${st.total.toLocaleString()} (성공 ${st.downloaded.toLocaleString()}, 실패 ${st.failed.toLocaleString()})`
    } else if (st.cancelled) {
        assetSyncState.message = `중단했어요. 지금까지 ${st.downloaded.toLocaleString()}장 받았어요 (다시 누르면 이어서 받아요).`
    } else if (st.failed > 0) {
        assetSyncState.message = `완료! ${st.downloaded.toLocaleString()}장 받았고, ${st.failed.toLocaleString()}장은 못 받았어요.`
    } else {
        assetSyncState.message = `모두 완료! 빠진 에셋 ${st.downloaded.toLocaleString()}장을 다 채웠어요.`
    }
}

async function runFallbackDownloads(missing: string[], authToken: string) {
    fallbackCancelled = false
    assetSyncState.running = true
    assetSyncState.cancelled = false
    assetSyncState.totalToFetch = missing.length
    assetSyncState.downloaded = 0
    assetSyncState.skipped = 0
    assetSyncState.failed = 0
    assetSyncState.failedKeys = []

    const cleanHub = hubURL.replace(/\/+$/, '')
    let cursor = 0
    const concurrency = 6

    const worker = async () => {
        while (!fallbackCancelled) {
            const idx = cursor++
            if (idx >= missing.length) break
            const key = missing[idx]
            let ok = false
            try {
                let res = await fetchNative(`${cleanHub}/rs/${key}`, { method: 'GET' })
                if (!res.ok && authToken) {
                    res = await fetchNative(`${cleanHub}/api/account/read/${toHexUtf8(key)}`, {
                        method: 'GET',
                        headers: {
                            'x-risu-auth': authToken,
                            'x-risu-key': key,
                            'x-risu-save-date': '0',
                        },
                    })
                }
                if (res.ok) {
                    const bytes = new Uint8Array(await res.arrayBuffer())
                    if (bytes.byteLength > 0) {
                        await writeAppData(key, bytes)
                        ok = true
                    }
                }
            } catch {}

            if (ok) {
                assetSyncState.downloaded += 1
            } else if (!fallbackCancelled) {
                assetSyncState.failed += 1
                assetSyncState.failedKeys = [...assetSyncState.failedKeys, key]
            }
            const done = assetSyncState.downloaded + assetSyncState.skipped + assetSyncState.failed
            assetSyncState.message = `내려받는 중… ${done.toLocaleString()} / ${missing.length.toLocaleString()} (성공 ${assetSyncState.downloaded.toLocaleString()}, 실패 ${assetSyncState.failed.toLocaleString()})`
        }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, missing.length) }, () => worker()))
    assetSyncState.running = false
    assetSyncState.cancelled = fallbackCancelled
    if (fallbackCancelled) {
        assetSyncState.message = `중단했어요. 지금까지 ${assetSyncState.downloaded.toLocaleString()}장 받았어요 (다시 누르면 이어서 받아요).`
    } else if (assetSyncState.failed > 0) {
        assetSyncState.message = `완료! ${assetSyncState.downloaded.toLocaleString()}장 받았고, ${assetSyncState.failed.toLocaleString()}장은 못 받았어요.`
    } else {
        assetSyncState.message = `모두 완료! 빠진 에셋 ${assetSyncState.downloaded.toLocaleString()}장을 다 채웠어요.`
    }
}

export async function startAccountAssetSync(retryOnlyFailed = false) {
    if (assetSyncState.scanning || assetSyncState.running) return
    assetSyncState.error = ''
    assetSyncState.cancelled = false

    if (!isTauri) {
        assetSyncState.error = '미니리스 앱(Tauri)에서만 사용할 수 있어요.'
        return
    }

    let missing: string[] = []
    if (retryOnlyFailed && assetSyncState.failedKeys.length > 0) {
        missing = [...assetSyncState.failedKeys]
    } else {
        assetSyncState.scanning = true
        assetSyncState.message = '빠진 에셋을 찾는 중…'
        try {
            const [referenced, localNames] = await Promise.all([
                getUncleanables(DBState.db, 'pure'),
                listLocalAssetNames(),
            ])
            const allAssetKeys = filterMissingAssetKeys(referenced, new Set())
            missing = filterMissingAssetKeys(allAssetKeys, localNames)
            assetSyncState.totalReferenced = allAssetKeys.length
            assetSyncState.alreadyLocal = allAssetKeys.length - missing.length
        } catch (err) {
            assetSyncState.scanning = false
            assetSyncState.error = `에셋 목록을 확인하지 못했어요: ${err instanceof Error ? err.message : String(err)}`
            return
        }
        assetSyncState.scanning = false
    }

    if (missing.length === 0) {
        assetSyncState.totalToFetch = 0
        assetSyncState.downloaded = 0
        assetSyncState.skipped = 0
        assetSyncState.failed = 0
        assetSyncState.failedKeys = []
        assetSyncState.message = `빠진 에셋이 없어요! (총 ${assetSyncState.totalReferenced.toLocaleString()}장 모두 폰에 있어요)`
        return
    }

    if (!await confirmBigDownloadOnMobileData(`빠진 에셋 ${missing.length.toLocaleString()}장`)) {
        assetSyncState.message = '와이파이에 연결한 뒤 다시 눌러 주세요.'
        return
    }

    const authToken = getAuthToken()
    const native = nativeBridge()
    if (native) {
        const baseDir = await appDataDir()
        const started = native.start(baseDir, hubURL, authToken, JSON.stringify(missing))
        if (!started) {
            assetSyncState.error = '이미 에셋 내려받기가 실행 중이거나 시작하지 못했어요.'
            return
        }
        assetSyncState.running = true
        assetSyncState.totalToFetch = missing.length
        assetSyncState.downloaded = 0
        assetSyncState.skipped = 0
        assetSyncState.failed = 0
        assetSyncState.failedKeys = []
        assetSyncState.message = `내려받는 중… 0 / ${missing.length.toLocaleString()}`

        stopPolling()
        pollTimer = setInterval(() => {
            try {
                const raw = native.status()
                const st = JSON.parse(raw) as NativeAssetSyncStatus
                applyNativeStatus(st)
                if (!st.running) stopPolling()
            } catch {
                stopPolling()
            }
        }, 400)
        return
    }

    await runFallbackDownloads(missing, authToken)
}

export function cancelAccountAssetSync() {
    const native = nativeBridge()
    if (native) {
        native.cancel()
        return
    }
    fallbackCancelled = true
}
