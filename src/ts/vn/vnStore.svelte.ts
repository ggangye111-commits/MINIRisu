/**
 * MINIRisu Visual Novel Engine v2 — Persistent Store, Cache & Chat Send Bridge
 *
 * - Settings saved in `localStorage` (`minirisu_vn_engine_settings_v2`)
 * - Generated BG / Standing caches & Shared BGM Library saved in `pluginStorage` (`minirisu_vn_cache_v1`)
 * - Actual binary image/audio files saved via `saveAsset()` with `vn_stage_` prefix
 *   (protected from `cleanChunks()` in `src/ts/bootstrap.ts`)
 * - `vnChatBridge` connects the fullscreen VN modal directly to `DefaultChatScreen`'s official
 *   send/continue/reroll pipeline without duplicating any chat queue or trigger logic.
 */

import { pluginStorage } from '../process/coldstorage.svelte'
import {
    DEFAULT_VN_SETTINGS,
    type VnBgmMoodId,
    type VnBgmTrack,
    type VnCacheBundle,
    type VnCachedBackground,
    type VnCachedStanding,
    type VnEngineSettings,
} from './vnTypes'

const VN_SETTINGS_STORAGE_KEY = 'minirisu_vn_engine_settings_v2'
const VN_CACHE_STORAGE_KEY = 'minirisu_vn_cache_v1'

function loadSettings(): VnEngineSettings {
    try {
        const raw = localStorage.getItem(VN_SETTINGS_STORAGE_KEY)
        if (raw) {
            const parsed = JSON.parse(raw)
            if (parsed && typeof parsed === 'object') {
                return {
                    ...DEFAULT_VN_SETTINGS,
                    ...parsed,
                    bgmVolume:
                        typeof parsed.bgmVolume === 'number' && Number.isFinite(parsed.bgmVolume)
                            ? Math.max(0, Math.min(1, parsed.bgmVolume))
                            : DEFAULT_VN_SETTINGS.bgmVolume,
                }
            }
        }
    } catch {
        // Ignore storage read errors
    }
    return { ...DEFAULT_VN_SETTINGS }
}

function createEmptyCache(): VnCacheBundle {
    return {
        version: 1,
        backgrounds: [],
        standings: [],
        bgmLibrary: [],
        pinnedBgByBot: {},
    }
}

export const vnEngineState = $state({
    settings: loadSettings(),
    cache: createEmptyCache(),
    cacheLoaded: false,
    revision: 0,
    /** Runtime generation & playback indicators shown unobtrusively on the VN stage */
    runtime: {
        bgGeneratingLabel: '' as string,
        standingGeneratingName: '' as string,
        activeBgmTitle: '' as string,
        activeBgmPlaying: false,
        activeBgmMuted: false,
        lastNotice: '' as string,
    },
})

export function updateVnSettings(patch: Partial<VnEngineSettings>): void {
    vnEngineState.settings = {
        ...vnEngineState.settings,
        ...patch,
    }
    vnEngineState.revision += 1
    try {
        localStorage.setItem(VN_SETTINGS_STORAGE_KEY, JSON.stringify(vnEngineState.settings))
    } catch {
        // Ignore quota errors
    }
}

let loadCachePromise: Promise<void> | null = null

export async function ensureVnCacheLoaded(): Promise<void> {
    if (vnEngineState.cacheLoaded) return
    if (loadCachePromise) return loadCachePromise
    loadCachePromise = (async () => {
        try {
            const raw = await pluginStorage.getItem(VN_CACHE_STORAGE_KEY)
            if (raw) {
                const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
                if (parsed && typeof parsed === 'object') {
                    vnEngineState.cache = {
                        version: 1,
                        backgrounds: Array.isArray(parsed.backgrounds) ? parsed.backgrounds : [],
                        standings: Array.isArray(parsed.standings) ? parsed.standings : [],
                        bgmLibrary: Array.isArray(parsed.bgmLibrary) ? parsed.bgmLibrary : [],
                        pinnedBgByBot:
                            parsed.pinnedBgByBot && typeof parsed.pinnedBgByBot === 'object'
                                ? parsed.pinnedBgByBot
                                : {},
                    }
                }
            }
        } catch {
            // Keep empty cache on parse error
        } finally {
            vnEngineState.cacheLoaded = true
            vnEngineState.revision += 1
            loadCachePromise = null
        }
    })()
    return loadCachePromise
}

async function persistVnCache(): Promise<void> {
    try {
        // Cap cache entries gracefully so storage stays snappy
        if (vnEngineState.cache.backgrounds.length > 180) {
            const pinned = vnEngineState.cache.backgrounds.filter((b) => b.pinned)
            const rest = vnEngineState.cache.backgrounds.filter((b) => !b.pinned).slice(-140)
            vnEngineState.cache.backgrounds = [...pinned, ...rest]
        }
        if (vnEngineState.cache.standings.length > 240) {
            vnEngineState.cache.standings = vnEngineState.cache.standings.slice(-240)
        }
        await pluginStorage.setItem(VN_CACHE_STORAGE_KEY, JSON.stringify(vnEngineState.cache))
    } catch {
        // Ignore storage write errors
    }
}

export async function saveCachedBackground(entry: VnCachedBackground): Promise<void> {
    await ensureVnCacheLoaded()
    const idx = vnEngineState.cache.backgrounds.findIndex(
        (b) => b.key === entry.key && (b.botId ?? '') === (entry.botId ?? ''),
    )
    if (idx >= 0) {
        vnEngineState.cache.backgrounds[idx] = entry
    } else {
        vnEngineState.cache.backgrounds = [...vnEngineState.cache.backgrounds, entry]
    }
    vnEngineState.revision += 1
    await persistVnCache()
}

export async function deleteCachedBackground(key: string, botId?: string): Promise<void> {
    await ensureVnCacheLoaded()
    vnEngineState.cache.backgrounds = vnEngineState.cache.backgrounds.filter(
        (b) => !(b.key === key && (botId === undefined || (b.botId ?? '') === botId)),
    )
    if (botId && vnEngineState.cache.pinnedBgByBot[botId] === key) {
        delete vnEngineState.cache.pinnedBgByBot[botId]
    }
    vnEngineState.revision += 1
    await persistVnCache()
}

export async function setPinnedBackgroundForBot(botId: string, bgKey: string | null): Promise<void> {
    await ensureVnCacheLoaded()
    if (!bgKey) {
        delete vnEngineState.cache.pinnedBgByBot[botId]
    } else {
        vnEngineState.cache.pinnedBgByBot[botId] = bgKey
    }
    vnEngineState.revision += 1
    await persistVnCache()
}

export function findCachedBackground(key: string, botId?: string): VnCachedBackground | undefined {
    const exact = vnEngineState.cache.backgrounds.find(
        (b) => b.key === key && (b.botId ?? '') === (botId ?? ''),
    )
    if (exact) return exact
    if (vnEngineState.settings.shareBgCacheAcrossBots) {
        return vnEngineState.cache.backgrounds.find((b) => b.key === key)
    }
    return undefined
}

export async function saveCachedStanding(entry: VnCachedStanding): Promise<void> {
    await ensureVnCacheLoaded()
    const idx = vnEngineState.cache.standings.findIndex((s) => s.key === entry.key)
    if (idx >= 0) {
        vnEngineState.cache.standings[idx] = entry
    } else {
        vnEngineState.cache.standings = [...vnEngineState.cache.standings, entry]
    }
    vnEngineState.revision += 1
    await persistVnCache()
}

export async function deleteCachedStanding(key: string): Promise<void> {
    await ensureVnCacheLoaded()
    vnEngineState.cache.standings = vnEngineState.cache.standings.filter((s) => s.key !== key)
    vnEngineState.revision += 1
    await persistVnCache()
}

export function findCachedStanding(
    botId: string,
    charNameKey: string,
    emotion: string,
): VnCachedStanding | undefined {
    const exactKey = `${botId}::${charNameKey}::${emotion}`
    const exact = vnEngineState.cache.standings.find((s) => s.key === exactKey)
    if (exact) return exact
    const neutralKey = `${botId}::${charNameKey}::neutral`
    return vnEngineState.cache.standings.find((s) => s.key === neutralKey)
}

export async function addBgmTrackToLibrary(track: VnBgmTrack): Promise<void> {
    await ensureVnCacheLoaded()
    vnEngineState.cache.bgmLibrary = [...vnEngineState.cache.bgmLibrary, track]
    vnEngineState.revision += 1
    await persistVnCache()
}

export async function updateBgmTrackMood(id: string, mood: VnBgmMoodId): Promise<void> {
    await ensureVnCacheLoaded()
    vnEngineState.cache.bgmLibrary = vnEngineState.cache.bgmLibrary.map((t) =>
        t.id === id ? { ...t, mood } : t,
    )
    vnEngineState.revision += 1
    await persistVnCache()
}

export async function removeBgmTrackFromLibrary(id: string): Promise<void> {
    await ensureVnCacheLoaded()
    vnEngineState.cache.bgmLibrary = vnEngineState.cache.bgmLibrary.filter((t) => t.id !== id)
    vnEngineState.revision += 1
    await persistVnCache()
}

export function setVnRuntimeNotice(msg: string): void {
    vnEngineState.runtime.lastNotice = msg
}

// ------------------------------------------------------------------ Full-Play Chat Send Bridge

export interface VnChatSenderHandlers {
    sendText: (text: string) => Promise<void>
    continueReply: () => Promise<void>
    rerollReply: () => Promise<void>
}

let activeChatSender: VnChatSenderHandlers | null = null

export function registerVnChatSender(handlers: VnChatSenderHandlers | null): void {
    activeChatSender = handlers
}

export function hasVnChatSender(): boolean {
    return activeChatSender !== null
}

export async function sendFromVnModal(text: string): Promise<boolean> {
    if (!activeChatSender) return false
    await activeChatSender.sendText(text)
    return true
}

export async function continueFromVnModal(): Promise<boolean> {
    if (!activeChatSender) return false
    await activeChatSender.continueReply()
    return true
}

export async function rerollFromVnModal(): Promise<boolean> {
    if (!activeChatSender) return false
    await activeChatSender.rerollReply()
    return true
}
