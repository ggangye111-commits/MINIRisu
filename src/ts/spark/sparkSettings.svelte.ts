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
    /** Per-bot default speaker name applied to unlabelled orphan quotes (`"대사"` / `'속마음'`), keyed by bot name or `id:<chaId>`. */
    defaultSpeakers?: Record<string, string>
    /** Per-speaker display name remapping (`원본 이름표` -> `화면에 표시할 이름`), keyed by normalized or raw speaker name. */
    speakerDisplayNames?: Record<string, string>
    parts: {
        global: Partial<Record<SparkPartId, boolean>>
        characters: Record<string, Partial<Record<SparkPartId, boolean>>>
        charById: Record<string, Partial<Record<SparkPartId, boolean>>>
    }
}

export type GlobalPartMode = 'global' | 'bot' | 'off'
export type BotPartMode = 'inherit' | 'bot' | 'off'
export type SparkAvatarFocusMode = 'top25' | 'center' | 'top'

export interface SparkLayoutOptions {
    showCharAvatar: boolean
    showUserAvatar: boolean
    avatarFocus: SparkAvatarFocusMode
    pcViewRail: boolean
}

export interface SparkRuntimeData {
    enabled: boolean
    defaultSkinId: string
    lastCutinDateByBot: Record<string, string>
    /** Per-part global mode: 'global' (force global theme), 'bot' (use bot theme if set, else global), 'off' (disabled globally). */
    globalPartMode?: Partial<Record<SparkPartId, GlobalPartMode>>
    /** Built-in replacement for original `스파크 테마 모듈 개인판.risum` customModuleToggle + SSP_VIEW_RAIL trigger. */
    layoutOptions?: SparkLayoutOptions
    /** Optional per-bot overrides for layoutOptions (keyed by chaId or normalized bot name). */
    botLayoutOptions?: Record<string, Partial<SparkLayoutOptions>>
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
    defaultSpeaker: string
    layout: SparkLayoutOptions
}

// ------------------------------------------------------------------ Name Normalization & Exact r048/r050 25-Color CIEDE2000 Palette

export function normalizeName(name: string): string {
    return String(name ?? '').normalize('NFKC').trim().replace(/[ \t]+/g, ' ').toLocaleLowerCase()
}

export function normalizeRuleName(name: string): string {
    return normalizeName(name).replace(/[\s·・]+/gu, '')
}

export function isHexColor(value: unknown): value is string {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/iu.test(value.trim())
}

/** Exact 25 muted high-contrast pastel speaker colors from 스파크 개인판.js r048 (contrast >= 7:1 on #2E2E33). */
export const AUTO_SPEAKER_COLORS: readonly string[] = [
    '#B4C8E8', '#E2D9A4', '#E8ADA7', '#8BCDBF', '#EDC9F5',
    '#CCBAAA', '#A3E3F8', '#B6C2AF', '#EAD0D5', '#BBE4BC',
    '#FECBAF', '#C0BACF', '#A8C4C7', '#E1ACC4', '#E6C598',
    '#C9C3F6', '#B8C592', '#DFD7C2', '#C5DBE9', '#B7E2DE',
    '#99C5DF', '#86CBD3', '#D3DCBC', '#C4BF9E', '#D3D6EC',
]
export const SIMILAR_COLOR_LIMIT = 10
const EXTRA_CANDIDATE_HUE_STEP = 30
const LEGACY_AUTO_SPEAKER_ROUND_HUE_SHIFT = 13
const AUTO_SPEAKER_REFERENCE_BACKGROUND = '#2E2E33'
const AUTO_SPEAKER_MIN_CONTRAST = 7
const ROOM_MEMORY_LIMIT = 400
const ROOM_SPEAKER_LIMIT = 200
const USER_DEFAULT_PINK = '#F3A9C4'

export function hexToRgb(hex: string): [number, number, number] {
    const clean = String(hex).replace('#', '')
    return [
        parseInt(clean.slice(0, 2), 16) || 0,
        parseInt(clean.slice(2, 4), 16) || 0,
        parseInt(clean.slice(4, 6), 16) || 0,
    ]
}

export function rgbToHex(r: number, g: number, b: number): string {
    const ch = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')
    return `#${ch(r)}${ch(g)}${ch(b)}`.toUpperCase()
}

export function hslToHex(hue: number, saturation: number, lightness: number): string {
    const h = ((hue % 360) + 360) % 360
    const s = Math.max(0, Math.min(100, saturation)) / 100
    const l = Math.max(0, Math.min(100, lightness)) / 100
    const chroma = (1 - Math.abs(2 * l - 1)) * s
    const section = h / 60
    const second = chroma * (1 - Math.abs((section % 2) - 1))
    let r1 = 0, g1 = 0, b1 = 0
    if (section < 1) [r1, g1] = [chroma, second]
    else if (section < 2) [r1, g1] = [second, chroma]
    else if (section < 3) [g1, b1] = [chroma, second]
    else if (section < 4) [g1, b1] = [second, chroma]
    else if (section < 5) [r1, b1] = [second, chroma]
    else [r1, b1] = [chroma, second]
    const offset = l - chroma / 2
    return rgbToHex((r1 + offset) * 255, (g1 + offset) * 255, (b1 + offset) * 255)
}

export function hexToHsl(hex: string): { h: number; s: number; l: number } {
    const [r, g, b] = hexToRgb(hex)
    const red = r / 255, green = g / 255, blue = b / 255
    const max = Math.max(red, green, blue)
    const min = Math.min(red, green, blue)
    const delta = max - min
    let hue = 0
    if (delta) {
        if (max === red) hue = 60 * (((green - blue) / delta) % 6)
        else if (max === green) hue = 60 * ((blue - red) / delta + 2)
        else hue = 60 * ((red - green) / delta + 4)
    }
    if (hue < 0) hue += 360
    const lightness = (max + min) / 2
    const saturation = delta ? delta / (1 - Math.abs(2 * lightness - 1)) : 0
    return { h: hue, s: saturation * 100, l: lightness * 100 }
}

function relativeLuminance(hex: string): number {
    const [r, g, b] = hexToRgb(hex)
    const ch = (v: number) => {
        const c = v / 255
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)
}

function contrastRatio(a: string, b: string): number {
    const la = relativeLuminance(a)
    const lb = relativeLuminance(b)
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

function rotatedAutoColor(base: string, degrees: number): string {
    const hsl = hexToHsl(base)
    const hue = (hsl.h + degrees) % 360
    let lightness = hsl.l
    let color = hslToHex(hue, hsl.s, lightness)
    while (contrastRatio(color, AUTO_SPEAKER_REFERENCE_BACKGROUND) < AUTO_SPEAKER_MIN_CONTRAST && lightness < 96) {
        lightness += 1
        color = hslToHex(hue, hsl.s, lightness)
    }
    return color
}

export function legacyAutoSpeakerColor(index: number): string {
    const count = AUTO_SPEAKER_COLORS.length
    const safeIdx = Number.isSafeInteger(index) && index >= 0 ? index : 0
    const base = AUTO_SPEAKER_COLORS[safeIdx % count]
    const round = Math.floor(safeIdx / count)
    return round === 0 ? base : rotatedAutoColor(base, round * LEGACY_AUTO_SPEAKER_ROUND_HUE_SHIFT)
}

let extraAutoCandidateList: string[] | null = null
function extraAutoCandidates(): string[] {
    if (extraAutoCandidateList) return extraAutoCandidateList
    const seen = new Set<string>(AUTO_SPEAKER_COLORS)
    extraAutoCandidateList = []
    for (let deg = EXTRA_CANDIDATE_HUE_STEP; deg < 360; deg += EXTRA_CANDIDATE_HUE_STEP) {
        for (const base of AUTO_SPEAKER_COLORS) {
            const color = rotatedAutoColor(base, deg)
            if (!seen.has(color)) {
                seen.add(color)
                extraAutoCandidateList.push(color)
            }
        }
    }
    return extraAutoCandidateList
}

const labCache = new Map<string, { l: number; a: number; b: number }>()
function hexToLab(hex: string): { l: number; a: number; b: number } {
    const upper = hex.toUpperCase()
    const cached = labCache.get(upper)
    if (cached) return cached
    const [r, g, b] = hexToRgb(upper)
    const lin = (c: number) => {
        const s = c / 255
        return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
    }
    const [lr, lg, lb] = [lin(r), lin(g), lin(b)]
    const x = (0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047
    const y = (0.2126 * lr + 0.7152 * lg + 0.0722 * lb) / 1.00000
    const z = (0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883
    const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)
    const lab = { l: 116 * f(y) - 16, a: 500 * (f(x) - f(y)), b: 200 * (f(y) - f(z)) }
    labCache.set(upper, lab)
    return lab
}

/** Exact perceptual CIEDE2000 color difference (matches 스파크 개인판.js r050 colorDifference). */
export function colorDifference(hexA: string, hexB: string): number {
    const p = hexToLab(hexA)
    const q = hexToLab(hexB)
    const rad = Math.PI / 180
    const c1 = Math.hypot(p.a, p.b)
    const c2 = Math.hypot(q.a, q.b)
    const cMean7 = Math.pow((c1 + c2) / 2, 7)
    const g = 0.5 * (1 - Math.sqrt(cMean7 / (cMean7 + Math.pow(25, 7))))
    const a1 = p.a * (1 + g)
    const a2 = q.a * (1 + g)
    const c1p = Math.hypot(a1, p.b)
    const c2p = Math.hypot(a2, q.b)
    const h1 = c1p ? ((Math.atan2(p.b, a1) / rad) + 360) % 360 : 0
    const h2 = c2p ? ((Math.atan2(q.b, a2) / rad) + 360) % 360 : 0
    let dh = h2 - h1
    if (!c1p || !c2p) dh = 0
    else if (dh > 180) dh -= 360
    else if (dh < -180) dh += 360
    const dL = q.l - p.l
    const dC = c2p - c1p
    const dH = 2 * Math.sqrt(c1p * c2p) * Math.sin((dh / 2) * rad)
    const lMean = (p.l + q.l) / 2
    const cpMean = (c1p + c2p) / 2
    let hMean = h1 + h2
    if (c1p && c2p) {
        if (Math.abs(h1 - h2) > 180) hMean += hMean < 360 ? 360 : -360
        hMean /= 2
    }
    const t =
        1 -
        0.17 * Math.cos((hMean - 30) * rad) +
        0.24 * Math.cos(2 * hMean * rad) +
        0.32 * Math.cos((3 * hMean + 6) * rad) -
        0.2 * Math.cos((4 * hMean - 63) * rad)
    const sl = 1 + (0.015 * Math.pow(lMean - 50, 2)) / Math.sqrt(20 + Math.pow(lMean - 50, 2))
    const sc = 1 + 0.045 * cpMean
    const sh = 1 + 0.015 * cpMean * t
    const cpMean7 = Math.pow(cpMean, 7)
    const rt =
        -2 *
        Math.sqrt(cpMean7 / (cpMean7 + Math.pow(25, 7))) *
        Math.sin(60 * Math.exp(-Math.pow((hMean - 275) / 25, 2)) * rad)
    return Math.sqrt(
        Math.pow(dL / sl, 2) +
        Math.pow(dC / sc, 2) +
        Math.pow(dH / sh, 2) +
        rt * (dC / sc) * (dH / sh),
    )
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

export function defaultLayoutOptions(): SparkLayoutOptions {
    return {
        showCharAvatar: true,
        showUserAvatar: true,
        avatarFocus: 'top25',
        pcViewRail: false,
    }
}

function sanitizeLayoutOptions(raw: any): SparkLayoutOptions {
    const base = defaultLayoutOptions()
    if (!raw || typeof raw !== 'object') return base
    if (typeof raw.showCharAvatar === 'boolean') base.showCharAvatar = raw.showCharAvatar
    if (typeof raw.showUserAvatar === 'boolean') base.showUserAvatar = raw.showUserAvatar
    if (raw.avatarFocus === 'top25' || raw.avatarFocus === 'center' || raw.avatarFocus === 'top') {
        base.avatarFocus = raw.avatarFocus
    }
    if (typeof raw.pcViewRail === 'boolean') base.pcViewRail = raw.pcViewRail
    return base
}

function sanitizeBotLayoutPatch(raw: any): Partial<SparkLayoutOptions> | null {
    if (!raw || typeof raw !== 'object') return null
    const out: Partial<SparkLayoutOptions> = {}
    let count = 0
    if (typeof raw.showCharAvatar === 'boolean') { out.showCharAvatar = raw.showCharAvatar; count++ }
    if (typeof raw.showUserAvatar === 'boolean') { out.showUserAvatar = raw.showUserAvatar; count++ }
    if (raw.avatarFocus === 'top25' || raw.avatarFocus === 'center' || raw.avatarFocus === 'top') {
        out.avatarFocus = raw.avatarFocus
        count++
    }
    if (typeof raw.pcViewRail === 'boolean') { out.pcViewRail = raw.pcViewRail; count++ }
    return count > 0 ? out : null
}

function defaultSkinsData(): SparkSkinsData {
    return {
        characters: {},
        charById: {},
        charAliases: {},
        userAliases: [],
        defaultSpeakers: {},
        speakerDisplayNames: {},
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
        layoutOptions: defaultLayoutOptions(),
        botLayoutOptions: {},
    }
}

function sanitizeAutoColors(raw: unknown): Record<string, string> {
    const out: Record<string, string> = {}
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
    for (const [k, v] of Object.entries(raw).slice(0, 5000)) {
        const key = normalizeRuleName(k).slice(0, 100)
        if (!key || !isHexColor(v)) continue
        out[key] = v.trim().toUpperCase()
    }
    return out
}

/** Exact r050 migration from legacy `public_soft_spark_auto_assignments_v1` (name -> numeric index) to hex colors. */
function legacyAssignmentsToColors(raw: unknown): Record<string, string> {
    const out: Record<string, string> = {}
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
    const usedIndices = new Set<number>()
    for (const [k, v] of Object.entries(raw).slice(0, 5000)) {
        const key = normalizeRuleName(k).slice(0, 100)
        if (!key) continue
        if (isHexColor(v)) {
            out[key] = v.trim().toUpperCase()
            continue
        }
        const idx = Number(v)
        if (!Number.isInteger(idx) || idx < 0 || idx > 99999 || usedIndices.has(idx)) continue
        usedIndices.add(idx)
        out[key] = legacyAutoSpeakerColor(idx)
    }
    return out
}

function sanitizeRooms(raw: unknown): Record<string, { seen: number; names: string[] }> {
    const out: Record<string, { seen: number; names: string[] }> = {}
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
    const entries = Object.entries(raw)
        .filter(([key, room]: [string, any]) => key && room && typeof room === 'object' && Array.isArray(room.names))
        .sort((a: any, b: any) => (Number(b[1].seen) || 0) - (Number(a[1].seen) || 0))
        .slice(0, ROOM_MEMORY_LIMIT)
    for (const [key, room] of entries as Array<[string, { seen?: number; names: unknown[] }]>) {
        const names: string[] = []
        for (const rawName of room.names) {
            const norm = normalizeRuleName(String(rawName ?? '')).slice(0, 100)
            if (norm && !names.includes(norm)) names.push(norm)
            if (names.length >= ROOM_SPEAKER_LIMIT) break
        }
        out[String(key).slice(0, 200)] = { seen: Number(room.seen) || 0, names }
    }
    return out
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
    if (raw.defaultSpeakers && typeof raw.defaultSpeakers === 'object') {
        const ds: Record<string, string> = {}
        for (const [k, v] of Object.entries(raw.defaultSpeakers)) {
            if (typeof k === 'string' && typeof v === 'string' && v.trim()) {
                ds[k] = v.trim()
            }
        }
        base.defaultSpeakers = ds
    }
    if (raw.speakerDisplayNames && typeof raw.speakerDisplayNames === 'object') {
        const dn: Record<string, string> = {}
        for (const [k, v] of Object.entries(raw.speakerDisplayNames)) {
            if (typeof k === 'string' && k.trim() && typeof v === 'string' && v.trim()) {
                dn[k.trim()] = v.trim()
            }
        }
        base.speakerDisplayNames = dn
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
        const cleanBotLayouts: Record<string, Partial<SparkLayoutOptions>> = {}
        if (runtimeRaw.botLayoutOptions && typeof runtimeRaw.botLayoutOptions === 'object') {
            for (const [k, v] of Object.entries(runtimeRaw.botLayoutOptions)) {
                const patch = sanitizeBotLayoutPatch(v)
                if (patch) cleanBotLayouts[k] = patch
            }
        }
        sparkStore.runtime = {
            enabled: Boolean(runtimeRaw.enabled),
            defaultSkinId: typeof runtimeRaw.defaultSkinId === 'string' && runtimeRaw.defaultSkinId ? runtimeRaw.defaultSkinId : 'star',
            lastCutinDateByBot: runtimeRaw.lastCutinDateByBot && typeof runtimeRaw.lastCutinDateByBot === 'object'
                ? { ...runtimeRaw.lastCutinDateByBot }
                : {},
            globalPartMode: cleanModes,
            layoutOptions: sanitizeLayoutOptions(runtimeRaw.layoutOptions),
            botLayoutOptions: cleanBotLayouts,
        }
    } else {
        sparkStore.runtime = defaultRuntimeData()
    }
    sparkStore.skins = sanitizeSkinsData(skinsRaw)
    sparkStore.palette = sanitizePaletteData(paletteRaw)
    const hasV2Auto = autoRaw && typeof autoRaw === 'object' && !Array.isArray(autoRaw)
    const hasLegacyAuto = !hasV2Auto && legacyAutoRaw && typeof legacyAutoRaw === 'object' && !Array.isArray(legacyAutoRaw)
    autoColorsCache = hasV2Auto
        ? sanitizeAutoColors(autoRaw)
        : (hasLegacyAuto ? legacyAssignmentsToColors(legacyAutoRaw) : {})
    roomSpeakersCache = sanitizeRooms(roomsRaw)
    if (hasLegacyAuto) {
        queueAutoColorFlush()
    }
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

export function getBotDefaultSpeaker(chaId?: string, charName?: string, altName?: string): string {
    const map = sparkStore.skins.defaultSpeakers ?? {}
    if (chaId && map[`id:${chaId}`]) return map[`id:${chaId}`]
    const byName = findByNormalizedKey(map, charName)
    if (byName) return byName
    const byAlt = findByNormalizedKey(map, altName)
    return byAlt ?? ''
}

export function setBotDefaultSpeaker(
    chaId: string | undefined,
    charName: string | undefined,
    speaker: string,
    altName?: string,
): void {
    const clean = String(speaker ?? '').trim()
    const next = { ...(sparkStore.skins.defaultSpeakers ?? {}) }
    const removeMatching = (target?: string) => {
        if (!target) return
        delete next[target]
        const norm = normalizeName(target)
        for (const k of Object.keys(next)) {
            if (!k.startsWith('id:') && normalizeName(k) === norm) delete next[k]
        }
    }
    if (!clean) {
        if (chaId) delete next[`id:${chaId}`]
        removeMatching(charName)
        removeMatching(altName)
    } else {
        if (chaId) next[`id:${chaId}`] = clean
        if (charName) next[charName] = clean
        if (altName && altName !== charName) next[altName] = clean
    }
    sparkStore.skins.defaultSpeakers = next
    saveSparkSkins()
}

export function resolveSpeakerDisplayName(rawSpeaker: string): string {
    const map = sparkStore.skins.speakerDisplayNames ?? {}
    if (Object.prototype.hasOwnProperty.call(map, rawSpeaker)) return map[rawSpeaker]
    const key = normalizeRuleName(rawSpeaker)
    if (!key) return rawSpeaker
    for (const [src, dst] of Object.entries(map)) {
        if (normalizeRuleName(src) === key && dst.trim()) return dst
    }
    return rawSpeaker
}

export function setSpeakerDisplayName(sourceName: string, displayName: string): void {
    const src = String(sourceName ?? '').trim()
    const dst = String(displayName ?? '').trim()
    if (!src) return
    const srcKey = normalizeRuleName(src)
    const next = { ...(sparkStore.skins.speakerDisplayNames ?? {}) }
    for (const k of Object.keys(next)) {
        if (normalizeRuleName(k) === srcKey) delete next[k]
    }
    if (dst && dst !== src) {
        next[src] = dst
    }
    sparkStore.skins.speakerDisplayNames = next
    saveSparkSkins()
}

export function resolveLayoutOptionsForBot(chaId?: string, charName?: string, altName?: string): SparkLayoutOptions {
    const globalOpts = sparkStore.runtime.layoutOptions ?? defaultLayoutOptions()
    const botMap = sparkStore.runtime.botLayoutOptions ?? {}
    const patch =
        (chaId ? botMap[`id:${chaId}`] : undefined) ??
        findByNormalizedKey(botMap, charName) ??
        findByNormalizedKey(botMap, altName)
    return patch ? { ...globalOpts, ...patch } : { ...globalOpts }
}

export function hasBotOwnLayoutOptions(chaId?: string, charName?: string, altName?: string): boolean {
    const botMap = sparkStore.runtime.botLayoutOptions ?? {}
    if (chaId && botMap[`id:${chaId}`] && Object.keys(botMap[`id:${chaId}`]!).length > 0) return true
    const byName = findByNormalizedKey(botMap, charName)
    if (byName && Object.keys(byName).length > 0) return true
    const byAlt = findByNormalizedKey(botMap, altName)
    return Boolean(byAlt && Object.keys(byAlt).length > 0)
}

export function updateGlobalLayoutOptions(patch: Partial<SparkLayoutOptions>): void {
    sparkStore.runtime.layoutOptions = {
        ...(sparkStore.runtime.layoutOptions ?? defaultLayoutOptions()),
        ...patch,
    }
    saveSparkRuntime()
}

export function updateBotLayoutOptions(
    chaId: string | undefined,
    charName: string | undefined,
    patch: Partial<SparkLayoutOptions> | null,
    altName?: string,
): void {
    const next = { ...(sparkStore.runtime.botLayoutOptions ?? {}) }
    const keyId = chaId ? `id:${chaId}` : ''
    if (patch === null) {
        if (keyId) delete next[keyId]
        if (charName) delete next[charName]
        if (altName) delete next[altName]
    } else {
        const merged = {
            ...(resolveLayoutOptionsForBot(chaId, charName, altName)),
            ...patch,
        }
        if (keyId) next[keyId] = merged
        if (charName) next[charName] = merged
        if (altName && altName !== charName) next[altName] = merged
    }
    sparkStore.runtime.botLayoutOptions = next
    saveSparkRuntime()
}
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
        defaultSpeaker: getBotDefaultSpeaker(chaId, charName, altName),
        layout: resolveLayoutOptionsForBot(chaId, charName, altName),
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
        if (sparkStore.skins.defaultSpeakers) delete sparkStore.skins.defaultSpeakers[`id:${chaId}`]
        if (sparkStore.runtime.botLayoutOptions) delete sparkStore.runtime.botLayoutOptions[`id:${chaId}`]
    }
    if (charName) {
        delete sparkStore.skins.characters[charName]
        delete sparkStore.skins.parts.characters[charName]
        if (sparkStore.skins.defaultSpeakers) delete sparkStore.skins.defaultSpeakers[charName]
        if (sparkStore.runtime.botLayoutOptions) delete sparkStore.runtime.botLayoutOptions[charName]
    }
    if (altName && altName !== charName) {
        delete sparkStore.skins.characters[altName]
        delete sparkStore.skins.parts.characters[altName]
        if (sparkStore.skins.defaultSpeakers) delete sparkStore.skins.defaultSpeakers[altName]
        if (sparkStore.runtime.botLayoutOptions) delete sparkStore.runtime.botLayoutOptions[altName]
    }
    writeStorageJson(SPARK_KEY_RUNTIME, sparkStore.runtime)
    saveSparkSkins()
}

export interface CustomBotSkinEntry {
    keyType: 'chaId' | 'name'
    key: string
    displayName: string
    skinId: string
    hasOwnParts: boolean
    defaultSpeaker: string
    aliases: string[]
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
        list.push({
            keyType: 'chaId',
            key: chaId,
            displayName: name,
            skinId,
            hasOwnParts: hasBotOwnPartSettings(chaId, name, c?.name),
            defaultSpeaker: getBotDefaultSpeaker(chaId, name, c?.name),
            aliases: sparkStore.skins.charAliases[name] ?? (c?.name ? sparkStore.skins.charAliases[c.name] : undefined) ?? [],
            chaId,
            name: c?.name || name,
        })
    }
    for (const [name, skinId] of Object.entries(sparkStore.skins.characters)) {
        if (!skinId || seenNames.has(name)) continue
        list.push({
            keyType: 'name',
            key: name,
            displayName: name,
            skinId,
            hasOwnParts: hasBotOwnPartSettings(undefined, name),
            defaultSpeaker: getBotDefaultSpeaker(undefined, name),
            aliases: sparkStore.skins.charAliases[name] ?? [],
            name,
        })
    }
    list.sort((a, b) => a.displayName.localeCompare(b.displayName, 'ko'))
    return list
}

export function clearAllBotSkins(): number {
    const count = listBotsWithCustomSkins().length
    sparkStore.skins.charById = {}
    sparkStore.skins.characters = {}
    saveSparkSkins()
    return count
}

// ------------------------------------------------------------------ Exact r054/r055 Speaker Role & r050 25-Color CIEDE2000 Room Solver

/**
 * Safe alias overlap helper (matches 스파크 개인판.js r055 `nameOverlaps` while guarding 1-char Latin/Korean collisions):
 * - Exact normalized match ALWAYS matches (even 1-char names like `'민'` == `'민'` or `'N'` == `'n'`).
 * - Multi-character aliases (>= 2 chars, e.g. `'蜜杏'` -> `'篠崎蜜杏'`, `'寿騎'` -> `'黒澤寿騎'`, `'쿠로사와'` -> `'쿠로사와 카즈키'`)
 *   match when either side contains the other, just like r055!
 * - 1-character Korean/Latin names (e.g. `'민'`, `'M'`) do NOT substring-match unrelated names like `'지민'` or `'Admin'`.
 */
export function safeAliasOverlaps(speakerKey: string, aliasRaw: string): boolean {
    const aliasKey = normalizeRuleName(aliasRaw)
    if (!speakerKey || !aliasKey) return false
    if (speakerKey === aliasKey) return true
    const minLen = Math.min(Array.from(speakerKey).length, Array.from(aliasKey).length)
    if (minLen < 2) return false
    // For Latin tokens, require >= 3 chars or word-like boundary so 'al' doesn't match 'alice'
    if (/^[a-z0-9]+$/u.test(aliasKey) && aliasKey.length < 3) return false
    return speakerKey.includes(aliasKey) || aliasKey.includes(speakerKey)
}

export function isUserSpeakerName(speakerName: string, currentUserName?: string): boolean {
    const key = normalizeRuleName(speakerName)
    if (!key) return false
    if (currentUserName && safeAliasOverlaps(key, currentUserName)) return true
    for (const alias of sparkStore.skins.userAliases) {
        if (safeAliasOverlaps(key, alias)) return true
    }
    for (const p of DBState.db?.personas ?? []) {
        if (p?.name && safeAliasOverlaps(key, p.name)) return true
    }
    return false
}

export function isCharSpeakerName(speakerName: string, currentCharName?: string): boolean {
    const key = normalizeRuleName(speakerName)
    if (!key || !currentCharName) return false
    if (safeAliasOverlaps(key, currentCharName)) return true
    const directAliases = sparkStore.skins.charAliases[currentCharName]
    if (directAliases?.some((a) => safeAliasOverlaps(key, a))) return true
    const foundAliases = findByNormalizedKey(sparkStore.skins.charAliases, currentCharName)
    return Boolean(foundAliases?.some((a) => safeAliasOverlaps(key, a)))
}

function findExplicitPaletteColor(normKey: string): string | null {
    for (const entry of sparkStore.palette.entries) {
        if (entry.names.some((n) => normalizeRuleName(n) === normKey)) {
            return entry.color
        }
    }
    return null
}

function activeSpeakerColorByKey(normKey: string, currentUserName?: string): string | undefined {
    const explicit = findExplicitPaletteColor(normKey)
    if (explicit) return explicit
    if (isUserSpeakerName(normKey, currentUserName)) return USER_DEFAULT_PINK
    return autoColorsCache[normKey]
}

function closestColorDistance(color: string, avoidColors: readonly string[]): number {
    let closest = Infinity
    for (const other of avoidColors) {
        closest = Math.min(closest, colorDifference(color, other))
    }
    return closest
}

function pickAutoSpeakerColor(avoidColors: readonly string[]): string {
    for (const color of AUTO_SPEAKER_COLORS) {
        if (closestColorDistance(color, avoidColors) >= SIMILAR_COLOR_LIMIT) {
            return color
        }
    }
    let best = AUTO_SPEAKER_COLORS[0]
    let bestDistance = -1
    for (const color of [...AUTO_SPEAKER_COLORS, ...extraAutoCandidates()]) {
        const dist = closestColorDistance(color, avoidColors)
        if (dist > bestDistance) {
            best = color
            bestDistance = dist
        }
    }
    return best
}

function neighborColorsOfSpeaker(normKey: string, currentUserName?: string): string[] {
    const neighbors = new Set<string>()
    for (const room of Object.values(roomSpeakersCache)) {
        if (!room.names.includes(normKey)) continue
        for (const other of room.names) {
            if (other !== normKey) neighbors.add(other)
        }
    }
    const colors: string[] = []
    for (const other of neighbors) {
        const c = activeSpeakerColorByKey(other, currentUserName)
        if (c && isHexColor(c)) colors.push(c)
    }
    return colors
}

function recolorIfClearer(normKey: string, currentUserName?: string): boolean {
    const avoid = neighborColorsOfSpeaker(normKey, currentUserName)
    const current = autoColorsCache[normKey]
    const next = pickAutoSpeakerColor(avoid)
    if (!current || closestColorDistance(next, avoid) > closestColorDistance(current, avoid)) {
        if (autoColorsCache[normKey] !== next) {
            autoColorsCache[normKey] = next
            return true
        }
    }
    return false
}

function forgetOldRooms(): void {
    const keys = Object.keys(roomSpeakersCache)
    if (keys.length <= ROOM_MEMORY_LIMIT) return
    keys.sort((a, b) => (roomSpeakersCache[a]?.seen ?? 0) - (roomSpeakersCache[b]?.seen ?? 0))
    for (const k of keys.slice(0, keys.length - ROOM_MEMORY_LIMIT)) {
        delete roomSpeakersCache[k]
    }
}

export function resolveRoomSpeakerCollisions(roomKey: string, currentUserName?: string): boolean {
    const room = roomSpeakersCache[roomKey]
    if (!room) return false
    let changed = false
    const isFixed = (k: string) => Boolean(findExplicitPaletteColor(k)) || isUserSpeakerName(k, currentUserName)
    for (const name of room.names) {
        if (!isFixed(name) && !autoColorsCache[name]) {
            autoColorsCache[name] = pickAutoSpeakerColor(neighborColorsOfSpeaker(name, currentUserName))
            changed = true
        }
    }
    for (let later = 1; later < room.names.length; later++) {
        for (let earlier = 0; earlier < later; earlier++) {
            const earlierName = room.names[earlier]
            const laterName = room.names[later]
            const earlierColor = activeSpeakerColorByKey(earlierName, currentUserName)
            const laterColor = activeSpeakerColorByKey(laterName, currentUserName)
            if (!earlierColor || !laterColor) continue
            if (colorDifference(earlierColor, laterColor) >= SIMILAR_COLOR_LIMIT) continue
            if (!isFixed(laterName)) {
                if (recolorIfClearer(laterName, currentUserName)) changed = true
            } else if (!isFixed(earlierName)) {
                if (recolorIfClearer(earlierName, currentUserName)) changed = true
            }
        }
    }
    if (changed) queueAutoColorFlush()
    return changed
}

export function resolveSpeakerColor(speakerName: string, roomKey?: string, currentUserName?: string): string {
    const key = normalizeRuleName(speakerName)
    if (!key) return AUTO_SPEAKER_COLORS[0]

    let dirty = false
    if (roomKey) {
        let room = roomSpeakersCache[roomKey]
        if (!room) {
            room = { seen: Date.now(), names: [] }
            roomSpeakersCache[roomKey] = room
            forgetOldRooms()
            dirty = true
        }
        if (!room.names.includes(key) && room.names.length < ROOM_SPEAKER_LIMIT) {
            room.names.push(key)
            room.seen = Date.now()
            dirty = true
            resolveRoomSpeakerCollisions(roomKey, currentUserName)
        }
    }

    // 1. Explicit user-configured palette entries
    const explicit = findExplicitPaletteColor(key)
    if (explicit) {
        if (dirty) queueAutoColorFlush()
        return explicit
    }

    // 2. User / persona match -> signature soft pink
    if (isUserSpeakerName(speakerName, currentUserName)) {
        if (dirty) queueAutoColorFlush()
        return USER_DEFAULT_PINK
    }

    // 3. Existing auto-color (consistent across rooms, resolved against room neighbors)
    const existing = autoColorsCache[key]
    if (existing && isHexColor(existing)) {
        if (dirty) queueAutoColorFlush()
        return existing
    }

    // 4. Pick from exact 25-color r048/r050 CIEDE2000 list avoiding all co-occurring room neighbors
    const picked = pickAutoSpeakerColor(neighborColorsOfSpeaker(key, currentUserName))
    autoColorsCache[key] = picked
    queueAutoColorFlush()
    return picked
}

export interface RoomSpeakerSummary {
    normalizedKey: string
    displayName: string
    mappedDisplayName: string
    color: string
    isCustom: boolean
    isUser: boolean
    paletteGroupIndex: number
}

export function listActiveRoomSpeakers(roomKey?: string, currentUserName?: string): RoomSpeakerSummary[] {
    const names = roomKey && roomSpeakersCache[roomKey]
        ? roomSpeakersCache[roomKey].names
        : Object.keys(autoColorsCache).slice(0, 80)
    const out: RoomSpeakerSummary[] = []
    for (const normKey of names) {
        if (!normKey) continue
        let groupIdx = -1
        let matchedRawName = normKey
        sparkStore.palette.entries.forEach((entry, idx) => {
            const hit = entry.names.find((n) => normalizeRuleName(n) === normKey)
            if (hit && groupIdx < 0) {
                groupIdx = idx
                matchedRawName = entry.names[0] || hit
            }
        })
        const isUser = isUserSpeakerName(normKey, currentUserName)
        const color = groupIdx >= 0
            ? sparkStore.palette.entries[groupIdx].color
            : isUser
                ? USER_DEFAULT_PINK
                : (autoColorsCache[normKey] ?? AUTO_SPEAKER_COLORS[0])
        const mapped = resolveSpeakerDisplayName(matchedRawName)
        out.push({
            normalizedKey: normKey,
            displayName: matchedRawName,
            mappedDisplayName: mapped !== matchedRawName ? mapped : '',
            color,
            isCustom: groupIdx >= 0,
            isUser,
            paletteGroupIndex: groupIdx,
        })
    }
    return out
}

export function bindSpeakerAliasToGroup(targetGroupIndex: number, newAlias: string): boolean {
    const clean = String(newAlias ?? '').trim()
    const key = normalizeRuleName(clean)
    if (!key || targetGroupIndex < 0 || targetGroupIndex >= sparkStore.palette.entries.length) return false
    const nextEntries: SparkPaletteEntry[] = []
    let targetColor = sparkStore.palette.entries[targetGroupIndex].color
    sparkStore.palette.entries.forEach((entry, idx) => {
        if (idx === targetGroupIndex) {
            const merged = [...entry.names]
            if (!merged.some((n) => normalizeRuleName(n) === key)) merged.push(clean)
            nextEntries.push({ names: merged, color: targetColor })
        } else {
            const remaining = entry.names.filter((n) => normalizeRuleName(n) !== key)
            if (remaining.length > 0) nextEntries.push({ names: remaining, color: entry.color })
        }
    })
    sparkStore.palette = { ...sparkStore.palette, entries: nextEntries }
    saveSparkPalette()
    return true
}

export function resetCustomSpeakerPalette(alsoClearAutoMemory = false): void {
    sparkStore.palette = {
        ...sparkStore.palette,
        entries: [],
    }
    if (alsoClearAutoMemory) {
        autoColorsCache = {}
        roomSpeakersCache = {}
        writeStorageJson(SPARK_KEY_AUTO_COLORS, autoColorsCache)
        writeStorageJson(SPARK_KEY_ROOM_SPEAKERS, roomSpeakersCache)
    }
    saveSparkPalette()
}

// ------------------------------------------------------------------ Full Spark Backup / Restore / Factory Reset (Lossless JSON)

export interface SparkBackupPayload {
    type: 'minirisu-spark-backup'
    version: 1
    exportedAt: string
    runtime: SparkRuntimeData
    skins: SparkSkinsData
    palette: SparkPaletteData
    avatarCards: SparkAvatarCardsData
    autoColors: Record<string, string>
    roomSpeakers: Record<string, { seen: number; names: string[] }>
}

export function exportSparkBackupJson(): string {
    const payload: SparkBackupPayload = {
        type: 'minirisu-spark-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        runtime: JSON.parse(JSON.stringify(sparkStore.runtime)),
        skins: JSON.parse(JSON.stringify(sparkStore.skins)),
        palette: JSON.parse(JSON.stringify(sparkStore.palette)),
        avatarCards: JSON.parse(JSON.stringify(sparkStore.avatarCards)),
        autoColors: { ...autoColorsCache },
        roomSpeakers: JSON.parse(JSON.stringify(roomSpeakersCache)),
    }
    return JSON.stringify(payload, null, 2)
}

export function importSparkBackupJson(jsonText: string): {
    botSkinsCount: number
    paletteGroupsCount: number
    avatarCardsCount: number
} {
    const parsed = JSON.parse(jsonText)
    if (!parsed || typeof parsed !== 'object') {
        throw new Error('올바른 스파크 백업 JSON 파일이 아니에요.')
    }
    // Accept both MINIRisu Spark backup format AND raw pluginCustomStorage dumps!
    const rawRuntime = parsed.runtime ?? parseMaybeJson(parsed[SPARK_KEY_RUNTIME])
    const rawSkins = parsed.skins ?? parseMaybeJson(parsed[SPARK_KEY_SKINS])
    const rawPalette = parsed.palette ?? parseMaybeJson(parsed[SPARK_KEY_PALETTE])
    const rawAvatar = parsed.avatarCards ?? parseMaybeJson(parsed[SPARK_KEY_AVATAR_CARDS])
    const rawAuto = parsed.autoColors ?? parseMaybeJson(parsed[SPARK_KEY_AUTO_COLORS])
    const rawRooms = parsed.roomSpeakers ?? parseMaybeJson(parsed[SPARK_KEY_ROOM_SPEAKERS])

    if (!rawSkins && !rawPalette && !rawAvatar && !rawRuntime) {
        throw new Error('백업 데이터에서 스파크 설정 항목을 찾지 못했어요.')
    }

    if (rawRuntime && typeof rawRuntime === 'object') {
        const cleanModes: Partial<Record<SparkPartId, GlobalPartMode>> = {}
        if (rawRuntime.globalPartMode && typeof rawRuntime.globalPartMode === 'object') {
            for (const [k, v] of Object.entries(rawRuntime.globalPartMode)) {
                if (v === 'global' || v === 'bot' || v === 'off') cleanModes[k as SparkPartId] = v
            }
        }
        const cleanBotLayouts: Record<string, Partial<SparkLayoutOptions>> = {}
        if (rawRuntime.botLayoutOptions && typeof rawRuntime.botLayoutOptions === 'object') {
            for (const [k, v] of Object.entries(rawRuntime.botLayoutOptions)) {
                const patch = sanitizeBotLayoutPatch(v)
                if (patch) cleanBotLayouts[k] = patch
            }
        }
        sparkStore.runtime = {
            enabled: rawRuntime.enabled !== undefined ? Boolean(rawRuntime.enabled) : sparkStore.runtime.enabled,
            defaultSkinId: typeof rawRuntime.defaultSkinId === 'string' && rawRuntime.defaultSkinId ? rawRuntime.defaultSkinId : 'star',
            lastCutinDateByBot: rawRuntime.lastCutinDateByBot && typeof rawRuntime.lastCutinDateByBot === 'object'
                ? { ...rawRuntime.lastCutinDateByBot }
                : {},
            globalPartMode: cleanModes,
            layoutOptions: sanitizeLayoutOptions(rawRuntime.layoutOptions),
            botLayoutOptions: cleanBotLayouts,
        }
        writeStorageJson(SPARK_KEY_RUNTIME, sparkStore.runtime)
    }
    if (rawSkins) {
        sparkStore.skins = sanitizeSkinsData(rawSkins)
        writeStorageJson(SPARK_KEY_SKINS, sparkStore.skins)
    }
    if (rawPalette) {
        sparkStore.palette = sanitizePaletteData(rawPalette)
        writeStorageJson(SPARK_KEY_PALETTE, sparkStore.palette)
    }
    if (rawAvatar) {
        sparkStore.avatarCards = sanitizeAvatarCardsData(rawAvatar)
        writeStorageJson(SPARK_KEY_AVATAR_CARDS, sparkStore.avatarCards)
    }
    if (rawAuto) {
        autoColorsCache = sanitizeAutoColors(rawAuto)
        writeStorageJson(SPARK_KEY_AUTO_COLORS, autoColorsCache)
    }
    if (rawRooms) {
        roomSpeakersCache = sanitizeRooms(rawRooms)
        writeStorageJson(SPARK_KEY_ROOM_SPEAKERS, roomSpeakersCache)
    }

    sparkStore.revision++
    triggerSparkUiRefresh()

    return {
        botSkinsCount: listBotsWithCustomSkins().length,
        paletteGroupsCount: sparkStore.palette.entries.length,
        avatarCardsCount:
            Object.keys(sparkStore.avatarCards.characters).length +
            Object.keys(sparkStore.avatarCards.personas).length +
            Object.keys(sparkStore.avatarCards.pairs).length,
    }
}

export function resetAllSparkData(keepEnabled = true): void {
    const wasEnabled = sparkStore.runtime.enabled
    sparkStore.runtime = {
        ...defaultRuntimeData(),
        enabled: keepEnabled ? wasEnabled : false,
    }
    sparkStore.skins = defaultSkinsData()
    sparkStore.palette = defaultPaletteData()
    sparkStore.avatarCards = defaultAvatarCardsData()
    autoColorsCache = {}
    roomSpeakersCache = {}
    writeStorageJson(SPARK_KEY_RUNTIME, sparkStore.runtime)
    writeStorageJson(SPARK_KEY_SKINS, sparkStore.skins)
    writeStorageJson(SPARK_KEY_PALETTE, sparkStore.palette)
    writeStorageJson(SPARK_KEY_AVATAR_CARDS, sparkStore.avatarCards)
    writeStorageJson(SPARK_KEY_AUTO_COLORS, autoColorsCache)
    writeStorageJson(SPARK_KEY_ROOM_SPEAKERS, roomSpeakersCache)
    sparkStore.revision++
    triggerSparkUiRefresh()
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
