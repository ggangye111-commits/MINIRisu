// MINIRisu Built-in Spark Theme Settings & Storage Engine (100% lossless with 스파크 개인판.js r070)
// Directly reads & writes the exact original keys in `DBState.db.pluginCustomStorage` so:
// - Existing bot skins, speaker palette entries, auto-colors, room speakers, avatar cards
//   (including `스파크 사진 카드` module assets), and part switches work immediately with ZERO migration loss (fixes S3, X1).
// - Stored in MINIRisu's DB (travels with database backups, never leaks into exported .charx cards).
// - Zero hardcoded substring speaker matching (fixes S5); uses exact normalized match + CIELAB perceptual distance.
// - Granular 18-part ON/OFF controls (global default + per-bot override), including 3-way color split (bg / ncolor / dcolor)
//   and MINIRisu world chrome parts (topBar / inputBar / inlayFrame / tipBox / botSettings / dailyCutin / touchEffects).

import { DBState, ReloadGUIPointer } from '../stores.svelte'
import { pluginStorage } from '../process/coldstorage.svelte'
import { resetScriptCache } from '../process/scripts'

export const SPARK_KEY_SKINS = 'public_soft_spark_skins_v1'
export const SPARK_KEY_PALETTE = 'public_soft_spark_palette_settings_v1'
export const SPARK_KEY_AUTO_COLORS = 'public_soft_spark_auto_colors_v2'
export const SPARK_KEY_LEGACY_AUTO = 'public_soft_spark_auto_assignments_v1'
export const SPARK_KEY_ROOM_SPEAKERS = 'public_soft_spark_room_speakers_v1'
export const SPARK_KEY_AVATAR_CARDS = 'public_soft_spark_avatar_cards_v1'
export const SPARK_KEY_RUNTIME = 'minirisu_spark_runtime_v1'

export type SparkPartId =
    // 4-way background / decoration / color split
    | 'bg'
    | 'decor'
    | 'ncolor'
    | 'dcolor'
    // Original 8 Spark skin parts
    | 'card'
    | 'font'
    | 'size'
    | 'char'
    | 'user'
    | 'mob'
    | 'text'
    | 'divider'
    // MINIRisu granular world chrome & effects
    | 'topBar'
    | 'inputBar'
    | 'inlayFrame'
    | 'tipBox'
    | 'botSettings'
    | 'dailyCutin'
    | 'touchEffects'

export interface SparkPartDef {
    id: SparkPartId
    group: 'color' | 'skin' | 'world'
    label: string
    hint: string
    cssOffClass?: string
}

export const SPARK_PARTS_CATALOG: readonly SparkPartDef[] = [
    // Group 1: Background, decoration & text color controls (fully separated!)
    { id: 'bg', group: 'color', label: '채팅 뒷배경', hint: '테마 바탕색만 켜고 꺼요 (끄면 미니리스 기본 배경이 보여요)', cssOffClass: 'ssp-off-bg' },
    { id: 'decor', group: 'color', label: '테두리 · 배경 장식', hint: '테두리 틀, 모서리 무늬, 상단 장식, 떠다니는 꽃잎·스파크만 따로 켜고 꺼요', cssOffClass: 'ssp-off-decor' },
    { id: 'ncolor', group: 'color', label: '나레이션 · 본문 글씨색', hint: '배경을 껐을 때 함께 끄면 밝은 글씨로 또렷해요', cssOffClass: 'ssp-off-ncolor' },
    { id: 'dcolor', group: 'color', label: '대사창 · 속마음 글씨색', hint: '밝은 대사창 안에서 테마의 어두운 글씨를 유지해요', cssOffClass: 'ssp-off-dcolor' },
    // Group 2: Original 8 Spark parts
    { id: 'card', group: 'skin', label: '캐릭터 · 페르소나 사진 카드 틀', hint: '프로필 사진 액자·모양 꾸밈', cssOffClass: 'ssp-off-card' },
    { id: 'font', group: 'skin', label: '테마 글꼴', hint: '테마 전용 명조·고딕 서체', cssOffClass: 'ssp-off-font' },
    { id: 'size', group: 'skin', label: '글자 크기 · 줄 간격', hint: '테마별 행간·크기 조정', cssOffClass: 'ssp-off-size' },
    { id: 'char', group: 'skin', label: '대사창 · 캐릭터(주인공)', hint: '주인공 이름표와 대사 띠 꾸밈', cssOffClass: 'ssp-off-char' },
    { id: 'user', group: 'skin', label: '대사창 · 나(페르소나)', hint: '내 이름표와 대사 띠 꾸밈', cssOffClass: 'ssp-off-user' },
    { id: 'mob', group: 'skin', label: '대사창 · 그 외 인물', hint: '조연/모브 및 이름 없는 대사 꾸밈', cssOffClass: 'ssp-off-mob' },
    { id: 'text', group: 'skin', label: '본문 강조 꾸밈', hint: '굵게·기울임·인라인 따옴표 색', cssOffClass: 'ssp-off-text' },
    { id: 'divider', group: 'skin', label: '구분선 · 제목 · 시점 · 장면 표시', hint: '볼륨/챕터 제목, 시점 배지, [Scene] 줄', cssOffClass: 'ssp-off-divider' },
    // Group 3: MINIRisu granular world extensions
    { id: 'topBar', group: 'world', label: '채팅방 상단 바 테마', hint: '포켓몬 도감 렌즈, 카즈키 진열장 등 상단 헤더 꾸밈' },
    { id: 'inputBar', group: 'world', label: '채팅방 하단 입력창 테마', hint: '메시지 입력칸과 보내기 버튼 테마 꾸밈' },
    { id: 'inlayFrame', group: 'world', label: '본문 삽화(에셋메이드) 액자', hint: '채팅 중간 삽화에도 테마 액자 적용' },
    { id: 'tipBox', group: 'world', label: '테마별 전용 TIP 상자', hint: 'TIP·시스템 안내를 테마 소품 모양으로 표시' },
    { id: 'botSettings', group: 'world', label: '봇 설정 화면 테마', hint: '봇 편집 사이드바에도 현재 봇의 분위기 적용' },
    { id: 'dailyCutin', group: 'world', label: '하루 1번 진입 컷인', hint: '봇 방에 하루 처음 들어갈 때 테마 전용 컷인 재생' },
    { id: 'touchEffects', group: 'world', label: '터치 · 드래그 손끝 효과', hint: '벚꽃·별빛·불씨 등 테마별 마이크로 파티클' },
]

export interface SparkPaletteEntry {
    names: string[]
    color: string
}

export interface SparkPaletteData {
    entries: SparkPaletteEntry[]
    bilingualMode: string
    ttsDots: boolean
    splitInlineDialogue: boolean
}

export interface SparkAvatarRoleConfig {
    mode: 'fixed' | 'random'
    pool: string[]
    fixed: string
}

export interface SparkAvatarCardsData {
    characters: Record<string, SparkAvatarRoleConfig>
    personas: Record<string, SparkAvatarRoleConfig>
    pairs: Record<string, { char?: SparkAvatarRoleConfig; user?: SparkAvatarRoleConfig }>
}

export interface SparkSkinsData {
    characters: Record<string, string>
    charById: Record<string, string>
    charAliases: Record<string, string[]>
    userAliases: string[]
    parts: {
        global: Partial<Record<SparkPartId, boolean>>
        characters: Record<string, Partial<Record<SparkPartId, boolean>>>
        charById: Record<string, Partial<Record<SparkPartId, boolean>>>
    }
}

export type GlobalPartMode = 'global' | 'bot' | 'off'
export type BotPartMode = 'inherit' | 'bot' | 'off'

export interface SparkRuntimeData {
    enabled: boolean
    defaultSkinId: string
    lastCutinDateByBot: Record<string, string>
    /** Per-part global mode: 'global' (force global theme), 'bot' (use bot theme if set, else global), 'off' (disabled globally). */
    globalPartMode?: Partial<Record<SparkPartId, GlobalPartMode>>
}

export interface SparkBotIdentity {
    chaId?: string
    primaryName?: string
    altName?: string
}

export function getBotIdentity(char: any): SparkBotIdentity {
    if (!char || typeof char !== 'object') return {}
    const chaId = typeof char.chaId === 'string' && char.chaId ? char.chaId : undefined
    const nickname = typeof char.nickname === 'string' && char.nickname.trim() ? char.nickname.trim() : undefined
    const name = typeof char.name === 'string' && char.name.trim() ? char.name.trim() : undefined
    return {
        chaId,
        primaryName: nickname || name,
        altName: nickname && name && nickname !== name ? name : undefined,
    }
}

export function getDefaultGlobalPartMode(_partId: SparkPartId): GlobalPartMode {
    // Every part, the entry cut-in included, is on by default now that it plays AFTERTONE's real cut-ins.
    return 'bot'
}

export interface ResolvedSparkBotConfig {
    enabled: boolean
    globalSkinId: string
    botSkinId: string | null
    skinSource: 'bot' | 'global'
    skinId: string
    parts: Record<SparkPartId, boolean>
    partSkinMap: Record<SparkPartId, string | null>
    partSourceMap: Record<SparkPartId, 'global' | 'bot' | 'off'>
    usesMixedSkins: boolean
    offClasses: string[]
    splitInlineDialogue: boolean
    ttsDots: boolean
    bilingualMode: string
}

// ------------------------------------------------------------------ Name Normalization & CIELAB Speaker Palette (S5)

export function normalizeName(name: string): string {
    return String(name ?? '').normalize('NFKC').trim().replace(/[ \t]+/g, ' ').toLocaleLowerCase()
}

export function normalizeRuleName(name: string): string {
    return normalizeName(name).replace(/[\s·・]+/gu, '')
}

export function isHexColor(value: unknown): value is string {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/iu.test(value.trim())
}

const AUTO_SPEAKER_PALETTE = [
    '#7EB6FF', '#8EE3C8', '#F6C177', '#C4A7E7', '#9CCFD8',
    '#E8B4B8', '#A6D189', '#EF9F76', '#85C1DC', '#CA9EE6',
    '#F4B8E4', '#E5C890', '#81C8BE', '#BABBF1', '#EA999C',
    '#99D1DB',
]
const USER_DEFAULT_PINK = '#F3A9C4'

function hexToRgb(hex: string): [number, number, number] {
    const clean = hex.replace('#', '')
    return [
        parseInt(clean.slice(0, 2), 16) || 0,
        parseInt(clean.slice(2, 4), 16) || 0,
        parseInt(clean.slice(4, 6), 16) || 0,
    ]
}

function rgbToLab([r, g, b]: [number, number, number]): [number, number, number] {
    const lin = (c: number) => {
        const s = c / 255
        return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
    }
    const rl = lin(r), gl = lin(g), bl = lin(b)
    const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047
    const y = (rl * 0.2126729 + gl * 0.7151522 + bl * 0.0721750) / 1.00000
    const z = (rl * 0.0193339 + gl * 0.1191920 + bl * 0.9503041) / 1.08883
    const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
    const fx = f(x), fy = f(y), fz = f(z)
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

/** Perceptual CIELAB Delta-E color distance (matches 스파크 개인판.js colorDifference). */
export function colorDifference(hexA: string, hexB: string): number {
    const [l1, a1, b1] = rgbToLab(hexToRgb(hexA))
    const [l2, a2, b2] = rgbToLab(hexToRgb(hexB))
    return Math.hypot(l1 - l2, a1 - a2, b1 - b2)
}

// ------------------------------------------------------------------ Direct pluginCustomStorage I/O (S3, X1)

function parseMaybeJson<T>(raw: unknown): T | null {
    if (raw === null || raw === undefined || raw === '') return null
    try {
        if (typeof raw === 'string') return JSON.parse(raw) as T
        if (typeof raw === 'object') return raw as T
        return null
    } catch {
        return null
    }
}

function readInlineFallback<T>(key: string): T | null {
    const store = DBState.db?.pluginCustomStorage
    if (!store || typeof store !== 'object') return null
    return parseMaybeJson<T>(store[key])
}

async function readStorageJsonAsync<T>(key: string): Promise<T | null> {
    try {
        const raw = await pluginStorage.getItem(key)
        const parsed = parseMaybeJson<T>(raw)
        if (parsed !== null) return parsed
    } catch {
        // Fallback to inline pluginCustomStorage (e.g. unit tests or pre-migration DB)
    }
    return readInlineFallback<T>(key)
}

function writeStorageJson(key: string, value: unknown): void {
    try {
        const serialized = JSON.stringify(value)
        void pluginStorage.setItem(key, serialized).catch(() => {
            // Fallback for headless test environments where cold storage backend is mocked/absent
            if (DBState.db) {
                if (!DBState.db.pluginCustomStorage || typeof DBState.db.pluginCustomStorage !== 'object') {
                    DBState.db.pluginCustomStorage = {}
                }
                DBState.db.pluginCustomStorage[key] = serialized
            }
        })
    } catch {
        // Ignore serialization failure
    }
}

function defaultSkinsData(): SparkSkinsData {
    return {
        characters: {},
        charById: {},
        charAliases: {},
        userAliases: [],
        parts: { global: {}, characters: {}, charById: {} },
    }
}

const VALID_SPARK_PART_IDS = new Set<string>(SPARK_PARTS_CATALOG.map((p) => p.id))
const LEGACY_ORIGINAL_SKIN_PARTS: readonly SparkPartId[] = [
    'bg', 'card', 'font', 'size', 'char', 'user', 'mob', 'text', 'divider',
]

function parseGlobalPartsRecord(raw: unknown): Partial<Record<SparkPartId, boolean>> {
    const out: Partial<Record<SparkPartId, boolean>> = {}
    if (Array.isArray(raw)) {
        // Original 스파크 개인판.js stores `parts.global` as an array of OFF part IDs (e.g. ["bg", "card"])
        for (const item of raw) {
            if (typeof item === 'string' && VALID_SPARK_PART_IDS.has(item)) {
                out[item as SparkPartId] = false
            }
        }
        return out
    }
    if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries(raw)) {
            if (VALID_SPARK_PART_IDS.has(k) && typeof v === 'boolean') {
                out[k as SparkPartId] = v
            }
        }
    }
    return out
}

function parseBotPartsRecord(raw: unknown): Partial<Record<SparkPartId, boolean>> | null {
    if (Array.isArray(raw)) {
        // Original 스파크 개인판.js: presence of `parts.characters[name]` array means this bot uses its own
        // part settings where listed IDs are OFF and unlisted original parts are ON.
        const offSet = new Set(raw.filter((x): x is string => typeof x === 'string'))
        const out: Partial<Record<SparkPartId, boolean>> = {}
        for (const id of LEGACY_ORIGINAL_SKIN_PARTS) {
            out[id] = !offSet.has(id)
        }
        for (const id of offSet) {
            if (VALID_SPARK_PART_IDS.has(id)) {
                out[id as SparkPartId] = false
            }
        }
        return out
    }
    if (raw && typeof raw === 'object') {
        const out: Partial<Record<SparkPartId, boolean>> = {}
        let count = 0
        for (const [k, v] of Object.entries(raw)) {
            if (VALID_SPARK_PART_IDS.has(k) && typeof v === 'boolean') {
                out[k as SparkPartId] = v
                count++
            }
        }
        return count > 0 ? out : null
    }
    return null
}

function defaultPaletteData(): SparkPaletteData {
    return {
        entries: [],
        bilingualMode: 'parallel',
        ttsDots: true,
        splitInlineDialogue: true,
    }
}

function defaultAvatarCardsData(): SparkAvatarCardsData {
    return { characters: {}, personas: {}, pairs: {} }
}

function defaultRuntimeData(): SparkRuntimeData {
    return {
        enabled: false,
        defaultSkinId: 'star',
        lastCutinDateByBot: {},
        globalPartMode: {},
    }
}

function sanitizeSkinsData(raw: any): SparkSkinsData {
    const base = defaultSkinsData()
    if (!raw || typeof raw !== 'object') return base
    if (raw.characters && typeof raw.characters === 'object') {
        for (const [k, v] of Object.entries(raw.characters)) {
            if (typeof k === 'string' && typeof v === 'string' && v) base.characters[k] = v
        }
    }
    if (raw.charById && typeof raw.charById === 'object') {
        for (const [k, v] of Object.entries(raw.charById)) {
            if (typeof k === 'string' && typeof v === 'string' && v) base.charById[k] = v
        }
    }
    if (raw.charAliases && typeof raw.charAliases === 'object') {
        for (const [k, v] of Object.entries(raw.charAliases)) {
            if (typeof k === 'string' && Array.isArray(v)) {
                base.charAliases[k] = v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            }
        }
    }
    if (Array.isArray(raw.userAliases)) {
        base.userAliases = raw.userAliases.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
    }
    if (raw.parts && typeof raw.parts === 'object') {
        base.parts.global = parseGlobalPartsRecord(raw.parts.global)
        if (raw.parts.characters && typeof raw.parts.characters === 'object') {
            for (const [k, v] of Object.entries(raw.parts.characters)) {
                const parsed = parseBotPartsRecord(v)
                if (parsed) base.parts.characters[k] = parsed
            }
        }
        if (raw.parts.charById && typeof raw.parts.charById === 'object') {
            for (const [k, v] of Object.entries(raw.parts.charById)) {
                const parsed = parseBotPartsRecord(v)
                if (parsed) base.parts.charById[k] = parsed
            }
        }
    }
    return base
}

function sanitizePaletteData(raw: any): SparkPaletteData {
    const base = defaultPaletteData()
    if (!raw || typeof raw !== 'object') return base
    if (Array.isArray(raw.entries)) {
        for (const item of raw.entries) {
            if (!item || !isHexColor(item.color) || !Array.isArray(item.names)) continue
            const names = item.names.map((n: unknown) => String(n ?? '').trim()).filter(Boolean)
            if (names.length > 0) base.entries.push({ names, color: item.color.toUpperCase() })
        }
    }
    if (typeof raw.bilingualMode === 'string' && (raw.bilingualMode === 'parallel' || raw.bilingualMode === 'original' || raw.bilingualMode === 'translation')) {
        base.bilingualMode = raw.bilingualMode
    }
    base.ttsDots = raw.ttsDots !== false
    base.splitInlineDialogue = raw.splitInlineDialogue !== false
    return base
}

function sanitizeAvatarCardsData(raw: any): SparkAvatarCardsData {
    const base = defaultAvatarCardsData()
    if (!raw || typeof raw !== 'object') return base
    if (raw.characters && typeof raw.characters === 'object') base.characters = { ...raw.characters }
    if (raw.personas && typeof raw.personas === 'object') base.personas = { ...raw.personas }
    if (raw.pairs && typeof raw.pairs === 'object') base.pairs = { ...raw.pairs }
    return base
}

// Plain (non-reactive) caches for auto-assigned speaker colors & room speaker lists so
// resolveSpeakerColor() can safely run during ParseMarkdown / $derived rendering without
// ever mutating Svelte $state (prevents state_unsafe_mutation).
let autoColorsCache: Record<string, string> = {}
let roomSpeakersCache: Record<string, { seen: number; names: string[] }> = {}
let autoColorFlushQueued = false

function queueAutoColorFlush(): void {
    if (autoColorFlushQueued) return
    autoColorFlushQueued = true
    queueMicrotask(() => {
        autoColorFlushQueued = false
        writeStorageJson(SPARK_KEY_AUTO_COLORS, autoColorsCache)
        writeStorageJson(SPARK_KEY_ROOM_SPEAKERS, roomSpeakersCache)
    })
}

// Reactive store mirroring the exact original pluginCustomStorage keys!
export const sparkStore = $state({
    revision: 0,
    runtime: defaultRuntimeData(),
    skins: defaultSkinsData(),
    palette: defaultPaletteData(),
    avatarCards: defaultAvatarCardsData(),
})

let hydratedOnce = false
let hydratingPromise: Promise<{ botSkinsCount: number; paletteGroupsCount: number; avatarCardsCount: number }> | null = null

/**
 * Reloads all 6 original Spark storage keys directly from MINIRisu's cold-storage-backed
 * `pluginStorage` (the exact store used by `Risuai.pluginStorage` in `스파크 개인판.js`).
 * MUST only be called from `$effect` or explicit user actions (never from `$derived`).
 */
export async function reloadSparkFromPluginStorage(): Promise<{
    botSkinsCount: number
    paletteGroupsCount: number
    avatarCardsCount: number
}> {
    const [runtimeRaw, skinsRaw, paletteRaw, autoRaw, legacyAutoRaw, roomsRaw, avatarRaw] = await Promise.all([
        readStorageJsonAsync<Partial<SparkRuntimeData>>(SPARK_KEY_RUNTIME),
        readStorageJsonAsync<unknown>(SPARK_KEY_SKINS),
        readStorageJsonAsync<unknown>(SPARK_KEY_PALETTE),
        readStorageJsonAsync<Record<string, string>>(SPARK_KEY_AUTO_COLORS),
        readStorageJsonAsync<Record<string, string>>(SPARK_KEY_LEGACY_AUTO),
        readStorageJsonAsync<Record<string, { seen: number; names: string[] }>>(SPARK_KEY_ROOM_SPEAKERS),
        readStorageJsonAsync<unknown>(SPARK_KEY_AVATAR_CARDS),
    ])

    if (runtimeRaw && typeof runtimeRaw === 'object') {
        const cleanModes: Partial<Record<SparkPartId, GlobalPartMode>> = {}
        if (runtimeRaw.globalPartMode && typeof runtimeRaw.globalPartMode === 'object') {
            for (const [k, v] of Object.entries(runtimeRaw.globalPartMode)) {
                if (v === 'global' || v === 'bot' || v === 'off') {
                    cleanModes[k as SparkPartId] = v
                }
            }
        }
        sparkStore.runtime = {
            enabled: Boolean(runtimeRaw.enabled),
            defaultSkinId: typeof runtimeRaw.defaultSkinId === 'string' && runtimeRaw.defaultSkinId ? runtimeRaw.defaultSkinId : 'star',
            lastCutinDateByBot: runtimeRaw.lastCutinDateByBot && typeof runtimeRaw.lastCutinDateByBot === 'object'
                ? { ...runtimeRaw.lastCutinDateByBot }
                : {},
            globalPartMode: cleanModes,
        }
    }
    sparkStore.skins = sanitizeSkinsData(skinsRaw)
    sparkStore.palette = sanitizePaletteData(paletteRaw)
    const mergedAuto = autoRaw && typeof autoRaw === 'object'
        ? autoRaw
        : (legacyAutoRaw && typeof legacyAutoRaw === 'object' ? legacyAutoRaw : null)
    autoColorsCache = mergedAuto ? { ...mergedAuto } : {}
    roomSpeakersCache = roomsRaw && typeof roomsRaw === 'object' ? { ...roomsRaw } : {}
    sparkStore.avatarCards = sanitizeAvatarCardsData(avatarRaw)
    sparkStore.revision++
    hydratedOnce = true
    triggerSparkUiRefresh()

    const botSkinsCount = Object.keys(sparkStore.skins.characters).length + Object.keys(sparkStore.skins.charById).length
    const paletteGroupsCount = sparkStore.palette.entries.length
    const avatarCardsCount =
        Object.keys(sparkStore.avatarCards.characters).length +
        Object.keys(sparkStore.avatarCards.personas).length +
        Object.keys(sparkStore.avatarCards.pairs).length

    return { botSkinsCount, paletteGroupsCount, avatarCardsCount }
}

export function ensureSparkLoaded(): Promise<void> {
    if (hydratedOnce) return Promise.resolve()
    if (!DBState.db) return Promise.resolve()
    if (!hydratingPromise) {
        hydratingPromise = reloadSparkFromPluginStorage().finally(() => {
            hydratingPromise = null
        })
    }
    return hydratingPromise.then(() => {})
}

/**
 * Forces every rendered chat message in RisuAI to re-parse with the updated Spark settings
 * immediately (the exact same signal `loadPlugins()` uses so no manual toggle or Apply button is needed).
 */
export function triggerSparkUiRefresh(): void {
    try {
        resetScriptCache()
    } catch {
        // Safe in isolated unit test environments
    }
    try {
        ReloadGUIPointer.update((v) => v + 1)
    } catch {
        // Safe in isolated unit test environments
    }
}

export function saveSparkRuntime(): void {
    writeStorageJson(SPARK_KEY_RUNTIME, sparkStore.runtime)
    sparkStore.revision++
    triggerSparkUiRefresh()
}

export function saveSparkSkins(): void {
    writeStorageJson(SPARK_KEY_SKINS, sparkStore.skins)
    sparkStore.revision++
    triggerSparkUiRefresh()
}

export function saveSparkPalette(): void {
    writeStorageJson(SPARK_KEY_PALETTE, sparkStore.palette)
    sparkStore.revision++
    triggerSparkUiRefresh()
}

export function saveSparkAutoColors(): void {
    writeStorageJson(SPARK_KEY_AUTO_COLORS, autoColorsCache)
}

export function saveSparkRoomSpeakers(): void {
    writeStorageJson(SPARK_KEY_ROOM_SPEAKERS, roomSpeakersCache)
}

export function saveSparkAvatarCards(): void {
    writeStorageJson(SPARK_KEY_AVATAR_CARDS, sparkStore.avatarCards)
    sparkStore.revision++
    triggerSparkUiRefresh()
}

// ------------------------------------------------------------------ Resolution Helpers

export function isGlobalPartEnabled(partId: SparkPartId): boolean {
    const direct = sparkStore.skins.parts.global?.[partId]
    if (typeof direct === 'boolean') return direct
    const explicitMode = sparkStore.runtime.globalPartMode?.[partId]
    // 'global', 'bot' and no choice yet are all on (see getDefaultGlobalPartMode).
    return explicitMode !== 'off'
}

export function getGlobalPartMode(partId: SparkPartId): GlobalPartMode {
    const explicit = sparkStore.runtime.globalPartMode?.[partId]
    if (explicit === 'global' || explicit === 'bot' || explicit === 'off') return explicit
    const legacyBool = sparkStore.skins.parts.global?.[partId]
    if (legacyBool === false) return 'off'
    if (legacyBool === true) return 'bot'
    return getDefaultGlobalPartMode(partId)
}

function findByNormalizedKey<T>(record: Record<string, T>, targetName?: string): T | undefined {
    if (!targetName) return undefined
    if (Object.prototype.hasOwnProperty.call(record, targetName)) return record[targetName]
    const norm = normalizeName(targetName)
    if (!norm) return undefined
    for (const [k, v] of Object.entries(record)) {
        if (normalizeName(k) === norm) return v
    }
    return undefined
}

export function hasBotOwnPartSettings(chaId?: string, charName?: string, altName?: string): boolean {
    const byId = chaId ? sparkStore.skins.parts.charById[chaId] : undefined
    if (byId && Object.keys(byId).length > 0) return true
    const byName = findByNormalizedKey(sparkStore.skins.parts.characters, charName)
    if (byName && Object.keys(byName).length > 0) return true
    const byAlt = findByNormalizedKey(sparkStore.skins.parts.characters, altName)
    return Boolean(byAlt && Object.keys(byAlt).length > 0)
}

export function getBotPartMode(chaId?: string, charName?: string, altName?: string, partId?: SparkPartId): BotPartMode {
    if (!partId) return 'inherit'
    const idVal = chaId ? sparkStore.skins.parts.charById[chaId]?.[partId] : undefined
    const nameMap = findByNormalizedKey(sparkStore.skins.parts.characters, charName)
    const altMap = findByNormalizedKey(sparkStore.skins.parts.characters, altName)
    const val = idVal ?? nameMap?.[partId] ?? altMap?.[partId]
    if (val === undefined) return 'inherit'
    return val ? 'bot' : 'off'
}

/** Pure read-only resolver — safe to call inside Svelte `$derived`. */
export function resolveSparkConfigForBot(chaId?: string, charName?: string, altName?: string): ResolvedSparkBotConfig {
    const globalSkinId = sparkStore.runtime.defaultSkinId || 'star'
    const botSkinId =
        (chaId && sparkStore.skins.charById[chaId]) ||
        findByNormalizedKey(sparkStore.skins.characters, charName) ||
        findByNormalizedKey(sparkStore.skins.characters, altName) ||
        null

    const skinSource: 'bot' | 'global' = botSkinId ? 'bot' : 'global'
    const skinId = botSkinId || globalSkinId

    const parts = {} as Record<SparkPartId, boolean>
    const partSkinMap = {} as Record<SparkPartId, string | null>
    const partSourceMap = {} as Record<SparkPartId, 'global' | 'bot' | 'off'>
    const offClasses: string[] = []
    let hasGlobalSkinPart = false
    let hasBotSkinPart = false

    for (const def of SPARK_PARTS_CATALOG) {
        const gMode = getGlobalPartMode(def.id)
        const bMode = getBotPartMode(chaId, charName, altName, def.id)

        let effectiveSource: 'global' | 'bot' | 'off'
        let effectiveSkin: string | null

        if (bMode === 'off') {
            effectiveSource = 'off'
            effectiveSkin = null
        } else if (bMode === 'bot') {
            effectiveSource = botSkinId ? 'bot' : 'global'
            effectiveSkin = skinId
        } else {
            // bMode === 'inherit' -> follow Global 3-way setting
            if (gMode === 'off') {
                effectiveSource = 'off'
                effectiveSkin = null
            } else if (gMode === 'global') {
                effectiveSource = 'global'
                effectiveSkin = globalSkinId
            } else {
                effectiveSource = botSkinId ? 'bot' : 'global'
                effectiveSkin = skinId
            }
        }

        parts[def.id] = effectiveSkin !== null
        partSkinMap[def.id] = effectiveSkin
        partSourceMap[def.id] = effectiveSource
        if (effectiveSkin === null && def.cssOffClass) {
            offClasses.push(def.cssOffClass)
        }
        if (botSkinId && botSkinId !== globalSkinId && effectiveSkin) {
            if (effectiveSkin === globalSkinId) hasGlobalSkinPart = true
            else if (effectiveSkin === botSkinId) hasBotSkinPart = true
        }
    }

    return {
        enabled: sparkStore.runtime.enabled,
        globalSkinId,
        botSkinId,
        skinSource,
        skinId,
        parts,
        partSkinMap,
        partSourceMap,
        usesMixedSkins: hasGlobalSkinPart && hasBotSkinPart,
        offClasses,
        splitInlineDialogue: sparkStore.palette.splitInlineDialogue,
        ttsDots: sparkStore.palette.ttsDots,
        bilingualMode: sparkStore.palette.bilingualMode,
    }
}

export function setGlobalPartMode(partId: SparkPartId, mode: GlobalPartMode): void {
    sparkStore.runtime.globalPartMode = {
        ...(sparkStore.runtime.globalPartMode ?? {}),
        [partId]: mode,
    }
    // Keep legacy `skins.parts.global` boolean in sync so re-enabling legacy Spark never breaks
    sparkStore.skins.parts.global = {
        ...sparkStore.skins.parts.global,
        [partId]: mode !== 'off',
    }
    writeStorageJson(SPARK_KEY_RUNTIME, sparkStore.runtime)
    writeStorageJson(SPARK_KEY_SKINS, sparkStore.skins)
    sparkStore.revision++
    triggerSparkUiRefresh()
}

export function setBotSkin(chaId: string | undefined, charName: string | undefined, skinId: string | null, altName?: string): void {
    if (chaId) {
        if (skinId) sparkStore.skins.charById[chaId] = skinId
        else delete sparkStore.skins.charById[chaId]
    }
    if (charName) {
        if (skinId) sparkStore.skins.characters[charName] = skinId
        else delete sparkStore.skins.characters[charName]
    }
    if (altName && altName !== charName) {
        if (skinId) sparkStore.skins.characters[altName] = skinId
        else delete sparkStore.skins.characters[altName]
    }
    saveSparkSkins()
}

export function setGlobalPart(partId: SparkPartId, enabled: boolean): void {
    setGlobalPartMode(partId, enabled ? 'bot' : 'off')
}

export function setBotOwnPartSettings(
    chaId: string | undefined,
    charName: string | undefined,
    useOwn: boolean,
    altName?: string,
): void {
    if (!useOwn) {
        if (chaId) delete sparkStore.skins.parts.charById[chaId]
        if (charName) {
            delete sparkStore.skins.parts.characters[charName]
            for (const k of Object.keys(sparkStore.skins.parts.characters)) {
                if (normalizeName(k) === normalizeName(charName)) delete sparkStore.skins.parts.characters[k]
            }
        }
        if (altName) {
            delete sparkStore.skins.parts.characters[altName]
            for (const k of Object.keys(sparkStore.skins.parts.characters)) {
                if (normalizeName(k) === normalizeName(altName)) delete sparkStore.skins.parts.characters[k]
            }
        }
        saveSparkSkins()
        return
    }
    const snapshot: Partial<Record<SparkPartId, boolean>> = {}
    for (const def of SPARK_PARTS_CATALOG) {
        snapshot[def.id] = isGlobalPartEnabled(def.id)
    }
    if (chaId) sparkStore.skins.parts.charById[chaId] = { ...snapshot }
    if (charName) sparkStore.skins.parts.characters[charName] = { ...snapshot }
    if (altName && altName !== charName) sparkStore.skins.parts.characters[altName] = { ...snapshot }
    saveSparkSkins()
}

export function toggleSparkPartForScope(
    scope: 'global' | 'bot',
    partId: SparkPartId,
    chaId?: string,
    charName?: string,
    altName?: string,
): void {
    if (scope === 'global' || (!chaId && !charName)) {
        const next = !isGlobalPartEnabled(partId)
        setGlobalPart(partId, next)
        return
    }
    const currentResolved = resolveSparkConfigForBot(chaId, charName, altName)
    const nextEnabled = !currentResolved.parts[partId]
    if (!hasBotOwnPartSettings(chaId, charName, altName)) {
        // Initialize this bot's own part map from current global defaults, then flip only the tapped part
        const snapshot: Partial<Record<SparkPartId, boolean>> = {}
        for (const def of SPARK_PARTS_CATALOG) {
            snapshot[def.id] = isGlobalPartEnabled(def.id)
        }
        snapshot[partId] = nextEnabled
        if (chaId) sparkStore.skins.parts.charById[chaId] = { ...snapshot }
        if (charName) sparkStore.skins.parts.characters[charName] = { ...snapshot }
        if (altName && altName !== charName) sparkStore.skins.parts.characters[altName] = { ...snapshot }
        saveSparkSkins()
        return
    }
    setBotPart(chaId, charName, partId, nextEnabled, altName)
}

export function setBotPart(chaId: string | undefined, charName: string | undefined, partId: SparkPartId, enabled: boolean | undefined, altName?: string): void {
    if (chaId) {
        const cur = { ...(sparkStore.skins.parts.charById[chaId] ?? {}) }
        if (enabled === undefined) delete cur[partId]
        else cur[partId] = enabled
        if (Object.keys(cur).length > 0) sparkStore.skins.parts.charById[chaId] = cur
        else delete sparkStore.skins.parts.charById[chaId]
    }
    if (charName) {
        const cur = { ...(sparkStore.skins.parts.characters[charName] ?? {}) }
        if (enabled === undefined) delete cur[partId]
        else cur[partId] = enabled
        if (Object.keys(cur).length > 0) sparkStore.skins.parts.characters[charName] = cur
        else delete sparkStore.skins.parts.characters[charName]
    }
    if (altName && altName !== charName) {
        const cur = { ...(sparkStore.skins.parts.characters[altName] ?? {}) }
        if (enabled === undefined) delete cur[partId]
        else cur[partId] = enabled
        if (Object.keys(cur).length > 0) sparkStore.skins.parts.characters[altName] = cur
        else delete sparkStore.skins.parts.characters[altName]
    }
    saveSparkSkins()
}

export function setBotPartMode(chaId: string | undefined, charName: string | undefined, partId: SparkPartId, mode: BotPartMode, altName?: string): void {
    const val = mode === 'inherit' ? undefined : mode === 'bot'
    setBotPart(chaId, charName, partId, val, altName)
}

export function resetBotOverrides(chaId: string | undefined, charName: string | undefined, altName?: string): void {
    if (chaId) {
        delete sparkStore.skins.charById[chaId]
        delete sparkStore.skins.parts.charById[chaId]
    }
    if (charName) {
        delete sparkStore.skins.characters[charName]
        delete sparkStore.skins.parts.characters[charName]
    }
    if (altName && altName !== charName) {
        delete sparkStore.skins.characters[altName]
        delete sparkStore.skins.parts.characters[altName]
    }
    saveSparkSkins()
}

export interface CustomBotSkinEntry {
    keyType: 'chaId' | 'name'
    key: string
    displayName: string
    skinId: string
    chaId?: string
    name?: string
}

export function listBotsWithCustomSkins(): CustomBotSkinEntry[] {
    const chars = DBState.db?.characters ?? []
    const byId = new Map<string, any>()
    for (const c of chars) {
        if (c?.chaId) byId.set(c.chaId, c)
    }
    const list: CustomBotSkinEntry[] = []
    const seenNames = new Set<string>()
    for (const [chaId, skinId] of Object.entries(sparkStore.skins.charById)) {
        if (!skinId) continue
        const c = byId.get(chaId)
        const name = String(c?.nickname || c?.name || chaId)
        if (c?.name) seenNames.add(c.name)
        if (c?.nickname) seenNames.add(c.nickname)
        list.push({ keyType: 'chaId', key: chaId, displayName: name, skinId, chaId, name: c?.name })
    }
    for (const [name, skinId] of Object.entries(sparkStore.skins.characters)) {
        if (!skinId || seenNames.has(name)) continue
        list.push({ keyType: 'name', key: name, displayName: name, skinId, name })
    }
    return list
}

export function clearAllBotSkins(): number {
    const count = listBotsWithCustomSkins().length
    sparkStore.skins.charById = {}
    sparkStore.skins.characters = {}
    saveSparkSkins()
    return count
}

// ------------------------------------------------------------------ Exact Speaker Role & Color (Fixes S5!)

/**
 * Checks whether a speaker name matches the active user/persona by EXACT normalized equality
 * against DB persona names + `userAliases`. Never uses loose `.includes('민')` substring matching!
 */
export function isUserSpeakerName(speakerName: string, currentUserName?: string): boolean {
    const key = normalizeRuleName(speakerName)
    if (!key) return false
    if (currentUserName && normalizeRuleName(currentUserName) === key) return true
    for (const alias of sparkStore.skins.userAliases) {
        if (normalizeRuleName(alias) === key) return true
    }
    for (const p of DBState.db?.personas ?? []) {
        if (p?.name && normalizeRuleName(p.name) === key) return true
    }
    return false
}

export function isCharSpeakerName(speakerName: string, currentCharName?: string): boolean {
    const key = normalizeRuleName(speakerName)
    if (!key || !currentCharName) return false
    if (normalizeRuleName(currentCharName) === key) return true
    const aliases = sparkStore.skins.charAliases[currentCharName] ?? []
    return aliases.some((a) => normalizeRuleName(a) === key)
}

export function resolveSpeakerColor(speakerName: string, roomKey?: string, currentUserName?: string): string {
    const key = normalizeRuleName(speakerName)
    if (!key) return AUTO_SPEAKER_PALETTE[0]

    // 1. Explicit user-configured palette entries (exact normalized match)
    for (const entry of sparkStore.palette.entries) {
        if (entry.names.some((n) => normalizeRuleName(n) === key)) {
            return entry.color
        }
    }

    // 2. Exact user/persona match -> signature soft pink
    if (isUserSpeakerName(speakerName, currentUserName)) {
        return USER_DEFAULT_PINK
    }

    // 3. Previously memorized auto-color for this speaker (consistent across rooms)
    const existing = autoColorsCache[key]
    if (existing && isHexColor(existing)) {
        return existing
    }

    // 4. Pick a new color maximally distant (CIELAB) from other speakers in the same room
    const roomNames = roomKey ? (roomSpeakersCache[roomKey]?.names ?? []) : []
    const peerColors: string[] = []
    for (const peer of roomNames) {
        if (peer === key) continue
        const c = autoColorsCache[peer]
        if (c && isHexColor(c)) peerColors.push(c)
    }

    let bestColor = AUTO_SPEAKER_PALETTE[0]
    let bestMinDist = -1
    let hash = 0
    for (let i = 0; i < key.length; i++) hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0
    const startIdx = Math.abs(hash) % AUTO_SPEAKER_PALETTE.length

    for (let offset = 0; offset < AUTO_SPEAKER_PALETTE.length; offset++) {
        const candidate = AUTO_SPEAKER_PALETTE[(startIdx + offset) % AUTO_SPEAKER_PALETTE.length]
        if (peerColors.length === 0) {
            bestColor = candidate
            break
        }
        const minDist = Math.min(...peerColors.map((pc) => colorDifference(candidate, pc)))
        if (minDist > bestMinDist) {
            bestMinDist = minDist
            bestColor = candidate
        }
    }

    autoColorsCache[key] = bestColor
    if (roomKey) {
        const cur = roomSpeakersCache[roomKey] ?? { seen: Date.now(), names: [] }
        if (!cur.names.includes(key)) {
            cur.names.push(key)
        }
        cur.seen = Date.now()
        roomSpeakersCache[roomKey] = cur
    }
    queueAutoColorFlush()
    return bestColor
}

export function hasExplicitSpeakerColor(speakerName: string): boolean {
    const key = normalizeRuleName(speakerName)
    if (!key) return false
    return sparkStore.palette.entries.some((entry) => entry.names.some((n) => normalizeRuleName(n) === key))
}

export function setSpeakerCustomColor(speakerName: string, hexColor: string): void {
    const trimmed = String(speakerName ?? '').trim()
    const key = normalizeRuleName(trimmed)
    const upper = String(hexColor ?? '').trim().toUpperCase()
    if (!key || !isHexColor(upper)) return
    const nextEntries = sparkStore.palette.entries.map((e) => ({ names: [...e.names], color: e.color }))
    const existing = nextEntries.find((entry) => entry.names.some((n) => normalizeRuleName(n) === key))
    if (existing) {
        existing.color = upper
    } else {
        nextEntries.push({ names: [trimmed], color: upper })
    }
    sparkStore.palette = {
        ...sparkStore.palette,
        entries: nextEntries,
    }
    saveSparkPalette()
}

export function clearSpeakerCustomColor(speakerName: string): void {
    const key = normalizeRuleName(speakerName)
    if (!key) return
    const nextEntries: SparkPaletteEntry[] = []
    for (const entry of sparkStore.palette.entries) {
        const remaining = entry.names.filter((n) => normalizeRuleName(n) !== key)
        if (remaining.length > 0) {
            nextEntries.push({ names: remaining, color: entry.color })
        }
    }
    sparkStore.palette = {
        ...sparkStore.palette,
        entries: nextEntries,
    }
    saveSparkPalette()
}

// ------------------------------------------------------------------ Daily 1x Cut-in Tracker (Fixes S6!)

export function getLocalDateKey(now = new Date()): string {
    const y = now.getFullYear()
    const m = String(now.getMonth() + 1).padStart(2, '0')
    const d = String(now.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
}

export function shouldShowDailyCutin(chaId: string | undefined, charName?: string): boolean {
    if (!chaId) return false
    const cfg = resolveSparkConfigForBot(chaId, charName)
    if (!cfg.enabled || !cfg.parts.dailyCutin) return false
    const today = getLocalDateKey()
    return sparkStore.runtime.lastCutinDateByBot[chaId] !== today
}

/** Called ONLY AFTER the cut-in overlay actually mounts and paints its first frame! (Fixes S6) */
export function markDailyCutinShown(chaId: string): void {
    if (!chaId) return
    sparkStore.runtime.lastCutinDateByBot[chaId] = getLocalDateKey()
    saveSparkRuntime()
}

// ------------------------------------------------------------------ Safe Legacy Spark Detection (Fixes S7!)

export interface LegacySparkConflict {
    plugins: Array<{ index: number; name: string; displayName: string }>
    modules: Array<{ id: string; name: string }>
    preservedPhotoCardModules: Array<{ id: string; name: string }>
}

/**
 * Accurately identifies ONLY the legacy Spark plugin and Spark layout module (namespace `hokhok`
 * with `ssp-message` layout), while explicitly protecting asset-only helper modules like
 * `스파크 사진 카드` so user avatar cards never break (fixes S7).
 */
export function detectLegacySparkConflicts(): LegacySparkConflict {
    const plugins: LegacySparkConflict['plugins'] = []
    const modules: LegacySparkConflict['modules'] = []
    const preservedPhotoCardModules: LegacySparkConflict['preservedPhotoCardModules'] = []

    const allPlugins = DBState.db?.plugins ?? []
    allPlugins.forEach((p: any, index: number) => {
        if (!p || p.enabled === false) return
        const script = String(p.script ?? '')
        const isSparkPlugin =
            script.includes('public_soft_spark_palette_settings_v1') ||
            script.includes('public_soft_spark_skins_v1') ||
            /\/\/@name\s+.*(?:soft_spark|스파크)/i.test(script)
        if (isSparkPlugin) {
            plugins.push({
                index,
                name: String(p.name ?? '스파크 플러그인'),
                displayName: String(p.displayName || p.name || '스파크 플러그인'),
            })
        }
    })

    const enabledModSet = new Set<string>([
        ...(DBState.db?.enabledModules ?? []),
        ...String(DBState.db?.moduleIntergration ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    ])
    for (const c of DBState.db?.characters ?? []) {
        for (const id of (c as any)?.modules ?? []) if (id) enabledModSet.add(id)
        const curChat = (c as any)?.chats?.[(c as any)?.chatPage ?? 0]
        for (const id of curChat?.modules ?? []) if (id) enabledModSet.add(id)
    }
    for (const m of DBState.db?.modules ?? []) {
        if (!m || !enabledModSet.has(m.id)) continue
        const hasLayoutRegex = (m.regex ?? []).some((r) =>
            String(r?.out ?? '').includes('ssp-message') ||
            String(r?.comment ?? '').includes('소프트 스파크 메시지 레이아웃')
        )
        const hasBaseCss = String(m.backgroundEmbedding ?? '').includes('.ssp-message')
        if (hasLayoutRegex || hasBaseCss) {
            modules.push({ id: m.id, name: m.name || '스파크 테마 모듈' })
        } else if (m.namespace === 'hokhok' || String(m.name ?? '').includes('사진 카드')) {
            preservedPhotoCardModules.push({ id: m.id, name: m.name || '스파크 사진 카드' })
        }
    }

    return { plugins, modules, preservedPhotoCardModules }
}

export function disableConfirmedLegacySpark(conflict: LegacySparkConflict): { pluginsOff: number; modulesOff: number } {
    let pluginsOff = 0
    let modulesOff = 0
    for (const p of conflict.plugins) {
        const target = DBState.db?.plugins?.[p.index]
        if (target && target.enabled !== false) {
            target.enabled = false
            pluginsOff++
        }
    }
    if (conflict.modules.length > 0 && DBState.db) {
        const dropIds = new Set(conflict.modules.map((m) => m.id))
        if (Array.isArray(DBState.db.enabledModules)) {
            const before = DBState.db.enabledModules.length
            DBState.db.enabledModules = DBState.db.enabledModules.filter((id) => !dropIds.has(id))
            modulesOff += before - DBState.db.enabledModules.length
        }
        if (typeof DBState.db.moduleIntergration === 'string' && DBState.db.moduleIntergration) {
            const parts = DBState.db.moduleIntergration.split(',').map((s) => s.trim()).filter(Boolean)
            const filtered = parts.filter((id) => !dropIds.has(id))
            if (filtered.length !== parts.length) {
                modulesOff += parts.length - filtered.length
                DBState.db.moduleIntergration = filtered.join(',')
            }
        }
        for (const c of DBState.db.characters ?? []) {
            if (Array.isArray((c as any)?.modules)) {
                const before = (c as any).modules.length
                ;(c as any).modules = (c as any).modules.filter((id: string) => !dropIds.has(id))
                modulesOff += before - (c as any).modules.length
            }
            for (const ch of (c as any)?.chats ?? []) {
                if (Array.isArray(ch?.modules)) {
                    const before = ch.modules.length
                    ch.modules = ch.modules.filter((id: string) => !dropIds.has(id))
                    modulesOff += before - ch.modules.length
                }
            }
        }
    }
    return { pluginsOff, modulesOff }
}
