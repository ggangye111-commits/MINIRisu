/**
 * MINIRisu Visual Novel Engine v2 — Core Type Definitions
 *
 * Designed for both:
 *  - Dedicated VN-ready `.charx` bots (`vn_char_*`, `vn_bg_*`, `vn_cg_*`, `vn_bgm_*` + `<!--VN:...-->`)
 *  - Zero-config compatibility with existing bots (`[Scene|...]`, Spark speaker cues, AssetMaid CGs)
 */

export type VnStageSlot = 'left' | 'center' | 'right'

export const VN_EMOTIONS = [
    'neutral',
    'smile',
    'happy',
    'shy',
    'sad',
    'angry',
    'surprised',
    'smirk',
    'serious',
    'flustered',
] as const

export type VnEmotionId = (typeof VN_EMOTIONS)[number]

export const VN_EMOTION_META: Record<VnEmotionId, { label: string; naiTags: string }> = {
    neutral: {
        label: '기본',
        naiTags: 'neutral expression, calm, composed gaze, relaxed face',
    },
    smile: {
        label: '미소',
        naiTags: 'gentle smile, soft warm expression, affectionate eyes',
    },
    happy: {
        label: '활짝',
        naiTags: 'bright happy smile, cheerful, sparkling eyes, joyful',
    },
    shy: {
        label: '부끄럼',
        naiTags: 'blushing, shy expression, averted eyes, slightly embarrassed',
    },
    sad: {
        label: '슬픔',
        naiTags: 'sad expression, downcast eyes, melancholic, furrowed brows',
    },
    angry: {
        label: '화남',
        naiTags: 'angry expression, sharp glare, furrowed brow, annoyed frown',
    },
    surprised: {
        label: '놀람',
        naiTags: 'surprised expression, wide eyes, slightly parted lips, startled',
    },
    smirk: {
        label: '능글',
        naiTags: 'confident smirk, playful half-smile, teasing gaze',
    },
    serious: {
        label: '진지',
        naiTags: 'serious expression, focused intense gaze, stern, composed',
    },
    flustered: {
        label: '당황',
        naiTags: 'flustered, blushing heavily, nervous sweatdrop, startled embarrassed',
    },
}

export const VN_BGM_MOODS = [
    'daily',
    'romantic',
    'tension',
    'melancholy',
    'night',
    'upbeat',
    'battle',
    'mystery',
] as const

export type VnBgmMoodId = (typeof VN_BGM_MOODS)[number]

export const VN_BGM_MOOD_LABELS: Record<VnBgmMoodId, string> = {
    daily: '일상 · 평온',
    romantic: '로맨틱 · 설렘',
    tension: '긴장 · 위기',
    melancholy: '우울 · 회상',
    night: '밤 · 고요',
    upbeat: '활기 · 유쾌',
    battle: '전투 · 클라이맥스',
    mystery: '신비 · 몽환',
}

export type VnTimeOfDay = 'morning' | 'day' | 'sunset' | 'night' | 'rain' | 'unknown'

export type VnFxKind = 'none' | 'shake' | 'flash' | 'fade' | 'heartbeat'

export type VnCharMotion = 'none' | 'enter' | 'exit' | 'hop' | 'shake' | 'nod'

export interface VnCharDirective {
    name: string
    emotion?: VnEmotionId
    outfit?: string
    slot?: VnStageSlot
    action?: 'show' | 'exit'
    motion?: VnCharMotion
}

export interface VnDirective {
    bg?: string
    timeOfDay?: VnTimeOfDay
    chars?: VnCharDirective[]
    cg?: string
    clearCg?: boolean
    bgm?: string
    stopBgm?: boolean
    se?: string
    fx?: VnFxKind
    rawTag?: string
}

export interface VnParsedScene {
    raw: string
    location: string
    timeOfDay: VnTimeOfDay
    cacheKey: string
}

export interface VnChoiceItem {
    index: number
    label: string
    text: string
}

export interface VnStandingActorState {
    name: string
    slot: VnStageSlot
    emotion: VnEmotionId
    outfit?: string
    imageUrl?: string
    source: 'bot-asset' | 'cache' | 'generated' | 'portrait-fallback' | 'none'
    isSpeaking: boolean
    motion: VnCharMotion
    generating?: boolean
}

export interface VnCachedBackground {
    key: string
    label: string
    location: string
    timeOfDay: VnTimeOfDay
    assetId: string
    promptUsed: string
    createdAt: number
    botId?: string
    pinned?: boolean
}

export interface VnCachedStanding {
    key: string
    botId: string
    charName: string
    emotion: VnEmotionId
    outfit?: string
    assetId: string
    promptUsed: string
    createdAt: number
}

export interface VnBgmTrack {
    id: string
    name: string
    mood: VnBgmMoodId
    assetId: string
    mimeType?: string
    addedAt: number
}

export interface VnEngineSettings {
    /** Full play mode: stay in VN modal after the last step to pick choices or send next reply */
    fullPlayMode: boolean
    /** Auto-generate missing scenery backgrounds via NAI when location/time changes */
    autoGenerateBg: boolean
    /** Auto-generate transparent character standing via NAI when bot has no standing assets */
    autoGenerateStanding: boolean
    /** Also auto-generate per-emotion standing variants (off by default to protect Anlas) */
    autoGenerateEmotionVariants: boolean
    /** Subtle breathing / Ken Burns zoom on backgrounds */
    bgKenBurns: boolean
    /** Background aspect ratio preference for NAI generation */
    bgOrientation: 'auto' | 'portrait' | 'landscape'
    /** Enable BGM playback in VN mode */
    bgmEnabled: boolean
    /** Master BGM volume (0.0 ~ 1.0) */
    bgmVolume: number
    /** Duck BGM volume smoothly while S2D.TTS voice is speaking */
    bgmDuckOnTts: boolean
    /** Enable screen FX (shake, flash, fade, heartbeat) */
    fxEnabled: boolean
    /** Prefer global shared background cache across bots when location matches */
    shareBgCacheAcrossBots: boolean
}

export interface VnCacheBundle {
    version: 1
    backgrounds: VnCachedBackground[]
    standings: VnCachedStanding[]
    bgmLibrary: VnBgmTrack[]
    /** Optional per-bot pinned background key (`botId -> bgKey`) */
    pinnedBgByBot: Record<string, string>
}

export const DEFAULT_VN_SETTINGS: VnEngineSettings = {
    fullPlayMode: true,
    autoGenerateBg: true,
    autoGenerateStanding: true,
    autoGenerateEmotionVariants: false,
    bgKenBurns: true,
    bgOrientation: 'auto',
    bgmEnabled: true,
    bgmVolume: 0.45,
    bgmDuckOnTts: true,
    fxEnabled: true,
    shareBgCacheAcrossBots: false,
}
