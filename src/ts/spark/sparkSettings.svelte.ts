// MINIRisu Built-in Spark Theme Settings, Per-Bot Overrides, Daily Cut-in Tracker & Legacy Migration.
// Stored in app localStorage keyed by chaId (NEVER inside bot cards) so exporting/sharing a bot
// never leaks Jeongmin's personal theme preferences.

import { DBState } from '../stores.svelte'

export interface SparkBotOverride {
    skinId?: string
    chatBg?: boolean
    narrationColor?: boolean
    dialogueColor?: boolean
    themeBotSettings?: boolean
    dailyCutin?: boolean
    touchEffects?: boolean
    splitInlineDialogue?: boolean
}

export interface ResolvedSparkConfig {
    enabled: boolean
    skinId: string
    chatBg: boolean
    narrationColor: boolean
    dialogueColor: boolean
    themeBotSettings: boolean
    dailyCutin: boolean
    touchEffects: boolean
    splitInlineDialogue: boolean
}

export interface SparkStoreData {
    enabled: boolean
    defaultSkinId: string
    defaultChatBg: boolean
    defaultNarrationColor: boolean
    defaultDialogueColor: boolean
    defaultThemeBotSettings: boolean
    defaultDailyCutin: boolean
    defaultTouchEffects: boolean
    defaultSplitInlineDialogue: boolean
    perBot: Record<string, SparkBotOverride>
    speakerColors: Record<string, string>
    /** chaId -> 'YYYY-MM-DD' local date when cut-in was last shown */
    lastCutinDate: Record<string, string>
    migratedLegacy: boolean
}

const STORAGE_KEY = 'minirisu:spark:settings:v1'
const LEGACY_SETTINGS_KEY = 'public_soft_spark_palette_settings_v1'
const LEGACY_AUTO_COLORS_KEY = 'public_soft_spark_auto_colors_v2'

const USER_PINK_NAMES = ['정민', '민', '시노자키', 'jeongmin', 'min']
const AUTO_SPEAKER_PALETTE = [
    '#7dd3fc', '#fda4af', '#c4b5fd', '#6ee7b7', '#fcd34d',
    '#f9a8d4', '#93c5fd', '#a7f3d0', '#fdba74', '#d8b4fe',
]

function defaultData(): SparkStoreData {
    return {
        enabled: false,
        defaultSkinId: 'star',
        defaultChatBg: true,
        defaultNarrationColor: true,
        defaultDialogueColor: true,
        defaultThemeBotSettings: true,
        defaultDailyCutin: true,
        defaultTouchEffects: true,
        defaultSplitInlineDialogue: true,
        perBot: {},
        speakerColors: {},
        lastCutinDate: {},
        migratedLegacy: false,
    }
}

function loadStored(): SparkStoreData {
    const base = defaultData()
    if (typeof localStorage === 'undefined') return base
    try {
        const raw = localStorage.getItem(STORAGE_KEY)
        if (!raw) return base
        const parsed = JSON.parse(raw)
        return {
            ...base,
            ...parsed,
            perBot: parsed?.perBot && typeof parsed.perBot === 'object' ? parsed.perBot : {},
            speakerColors: parsed?.speakerColors && typeof parsed.speakerColors === 'object' ? parsed.speakerColors : {},
            lastCutinDate: parsed?.lastCutinDate && typeof parsed.lastCutinDate === 'object' ? parsed.lastCutinDate : {},
        }
    } catch {
        return base
    }
}

export const sparkSettings = $state<SparkStoreData>(loadStored())

export function saveSparkSettings(): void {
    if (typeof localStorage === 'undefined') return
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify($state.snapshot(sparkSettings)))
    } catch {
        // Ignore storage quota errors
    }
}

export function resolveSparkConfigForBot(chaId: string | undefined | null): ResolvedSparkConfig {
    const ov = chaId ? sparkSettings.perBot[chaId] : undefined
    return {
        enabled: sparkSettings.enabled,
        skinId: ov?.skinId ?? sparkSettings.defaultSkinId,
        chatBg: ov?.chatBg ?? sparkSettings.defaultChatBg,
        narrationColor: ov?.narrationColor ?? sparkSettings.defaultNarrationColor,
        dialogueColor: ov?.dialogueColor ?? sparkSettings.defaultDialogueColor,
        themeBotSettings: ov?.themeBotSettings ?? sparkSettings.defaultThemeBotSettings,
        dailyCutin: ov?.dailyCutin ?? sparkSettings.defaultDailyCutin,
        touchEffects: ov?.touchEffects ?? sparkSettings.defaultTouchEffects,
        splitInlineDialogue: ov?.splitInlineDialogue ?? sparkSettings.defaultSplitInlineDialogue,
    }
}

export function setBotSparkOverride<K extends keyof SparkBotOverride>(
    chaId: string,
    key: K,
    value: SparkBotOverride[K]
): void {
    if (!chaId) return
    const next = { ...(sparkSettings.perBot[chaId] ?? {}) }
    if (value === undefined) {
        delete next[key]
    } else {
        next[key] = value
    }
    sparkSettings.perBot = { ...sparkSettings.perBot, [chaId]: next }
    saveSparkSettings()
}

export function clearBotSparkOverrides(chaId: string): void {
    if (!chaId || !(chaId in sparkSettings.perBot)) return
    const next = { ...sparkSettings.perBot }
    delete next[chaId]
    sparkSettings.perBot = next
    saveSparkSettings()
}

export function getSpeakerColor(name: string, isUser = false): string {
    const clean = (name || '').trim()
    if (!clean) return '#7dd3fc'
    if (sparkSettings.speakerColors[clean]) return sparkSettings.speakerColors[clean]
    if (isUser || USER_PINK_NAMES.some((n) => clean.toLowerCase().includes(n))) {
        return '#f4a8b8'
    }
    let hash = 0
    for (let i = 0; i < clean.length; i++) {
        hash = ((hash << 5) - hash + clean.charCodeAt(i)) | 0
    }
    return AUTO_SPEAKER_PALETTE[Math.abs(hash) % AUTO_SPEAKER_PALETTE.length]
}

export function setSpeakerColor(name: string, color: string | null): void {
    const clean = name.trim()
    if (!clean) return
    const next = { ...sparkSettings.speakerColors }
    if (!color) delete next[clean]
    else next[clean] = color
    sparkSettings.speakerColors = next
    saveSparkSettings()
}

// ------------------------------------------------------------------ Daily Cut-in (1x per day per bot)

export function todayLocalDateKey(now = new Date()): string {
    const y = now.getFullYear()
    const m = String(now.getMonth() + 1).padStart(2, '0')
    const d = String(now.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
}

export function shouldShowDailyCutin(chaId: string | undefined | null, now = new Date()): boolean {
    if (!chaId) return false
    const cfg = resolveSparkConfigForBot(chaId)
    if (!cfg.enabled || !cfg.dailyCutin || cfg.skinId === 'none') return false
    return sparkSettings.lastCutinDate[chaId] !== todayLocalDateKey(now)
}

export function markDailyCutinShown(chaId: string, now = new Date()): void {
    if (!chaId) return
    sparkSettings.lastCutinDate = {
        ...sparkSettings.lastCutinDate,
        [chaId]: todayLocalDateKey(now),
    }
    saveSparkSettings()
}

// ------------------------------------------------------------------ Legacy Plugin & Module Migration / Detection

export function detectLegacySparkPluginsAndModules(): { pluginNames: string[]; moduleIds: string[]; moduleNames: string[] } {
    const plugins = DBState.db?.plugins ?? []
    const pluginNames = plugins
        .filter((p) => p?.enabled !== false && /스파크|spark/i.test(`${p?.name ?? ''} ${p?.displayName ?? ''}`))
        .map((p) => p.displayName || p.name)

    const enabledSet = new Set(DBState.db?.enabledModules ?? [])
    const modules = (DBState.db?.modules ?? []).filter(
        (m) => enabledSet.has(m.id) && /스파크|spark/i.test(m.name ?? '')
    )
    return {
        pluginNames,
        moduleIds: modules.map((m) => m.id),
        moduleNames: modules.map((m) => m.name),
    }
}

/** One-time import of per-bot skins & speaker colors from legacy pluginCustomStorage. */
export function migrateLegacySparkSettingsOnce(): { migratedBots: number; migratedSpeakers: number } {
    if (sparkSettings.migratedLegacy) return { migratedBots: 0, migratedSpeakers: 0 }
    let migratedBots = 0
    let migratedSpeakers = 0
    try {
        const storage = (DBState.db as any)?.pluginCustomStorage ?? {}
        const rawSettings = storage[LEGACY_SETTINGS_KEY]
        if (typeof rawSettings === 'string' && rawSettings) {
            const parsed = JSON.parse(rawSettings)
            const charThemes = parsed?.charThemes ?? parsed?.characterSkins ?? parsed?.botSkins
            if (charThemes && typeof charThemes === 'object') {
                for (const [chaId, val] of Object.entries(charThemes)) {
                    if (typeof val === 'string' && val) {
                        sparkSettings.perBot[chaId] = { ...(sparkSettings.perBot[chaId] ?? {}), skinId: val }
                        migratedBots++
                    } else if (val && typeof val === 'object') {
                        const obj = val as Record<string, any>
                        sparkSettings.perBot[chaId] = {
                            ...(sparkSettings.perBot[chaId] ?? {}),
                            ...(typeof obj.skin === 'string' ? { skinId: obj.skin } : {}),
                            ...(typeof obj.skinId === 'string' ? { skinId: obj.skinId } : {}),
                        }
                        migratedBots++
                    }
                }
            }
            const speakers = parsed?.speakers ?? parsed?.speakerColors
            if (speakers && typeof speakers === 'object') {
                for (const [name, col] of Object.entries(speakers)) {
                    if (typeof col === 'string' && col) {
                        sparkSettings.speakerColors[name] = col
                        migratedSpeakers++
                    }
                }
            }
        }
        const rawAuto = storage[LEGACY_AUTO_COLORS_KEY]
        if (typeof rawAuto === 'string' && rawAuto) {
            const parsedAuto = JSON.parse(rawAuto)
            if (parsedAuto && typeof parsedAuto === 'object') {
                for (const [name, col] of Object.entries(parsedAuto)) {
                    if (typeof col === 'string' && col && !sparkSettings.speakerColors[name]) {
                        sparkSettings.speakerColors[name] = col
                        migratedSpeakers++
                    }
                }
            }
        }
    } catch {
        // Best-effort migration
    }
    sparkSettings.migratedLegacy = true
    saveSparkSettings()
    return { migratedBots, migratedSpeakers }
}
