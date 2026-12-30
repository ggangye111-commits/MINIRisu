export type IpariChibiPose = 'normal' | 'happy' | 'jealous' | 'dangling'

export type IpariRoomId =
    | 'kotatsu_lounge'
    | 'midnight_cafe'
    | 'starry_onsen'
    | 'sakura_garden'

export const IPARI_CHIBI_POSES: { id: IpariChibiPose; label: string; promptTags: string }[] = [
    {
        id: 'normal',
        label: '기본',
        promptTags: 'full body, standing, looking at viewer, neutral cute expression',
    },
    {
        id: 'happy',
        label: '기쁨·점프',
        promptTags: 'full body, jumping, happy, bright smile, arms up, energetic',
    },
    {
        id: 'jealous',
        label: '질투·삐짐',
        promptTags: 'full body, standing, pouting, furrowed brows, jealous, puffed cheeks, crossed arms',
    },
    {
        id: 'dangling',
        label: '대롱대롱',
        promptTags: 'full body, lifted up, dangling legs, flailing arms, surprised, blushing, midair',
    },
]

export const DEFAULT_CHIBI_BASE_POSITIVE_PROMPT =
    '1.2::stemiomio::, artist:dorkdragoon, artist:huasha, 0.8::artist:wolrero, artist:yalmyu::, 0.5::artist:odyk::, 0.3::artist:misumigumi::, year 2026, year 2025, year 2024, flat color, incredibly absurdres, very aesthetic, highres, masterpiece, best quality, amazing quality, no text, 2.0::chibi only, chibi::, ::dot style, pixel art::, transparent background, has alpha,'

export const DEFAULT_CHIBI_NEGATIVE_PROMPT =
    'nsfw, lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, blank page, text, logo, watermark, too many watermarks, reference, signature, artist name, dated, artistic error, scan artifacts, jpeg artifacts, upscaled, aliasing, film grain, heavy film grain, dithering, chromatic aberration, digital dissolve, halftone, screentones, artist:xinzoruo, artist:milkpanda, artist:kurukurumagical, artist collaboration, one-hour drawing challenge, toon (style), 1990s (style), 4koma, 2koma, mutation, deformed, distorted, disfigured, bad anatomy, unnatural hair, bad face, mob face, bad eyes, empty eyes, bad proportions, bad limbs, amputee, bad arm, bad hands, bad hand structure, extra digits, fewer digits, bad leg, extra leg, distorted composition, bad perspective, multiple views, disorganized colors, unfinished, incomplete, displeasing, very displeasing, unsatisfactory, inadequate, deficient, subpar, poor, blurry, lowres, worst quality, bad quality, fewer details, bad portrait, bad illustration'

export interface IpariResidentProfile {
    /** Stable unique ID: `bot:<chaId>`, `actor:<chaId>:<actorId>`, `custom:<uuid>`, or `persona:user` */
    id: string
    kind: 'bot' | 'actor' | 'custom' | 'persona'
    name: string
    /** Linked Risu character chaId when kind is 'bot' or 'actor' */
    chaId?: string
    /** Linked AssetMaid custom character id when kind is 'actor' */
    actorId?: string
    /** Fallback avatar asset id from character card / persona */
    fallbackAvatar?: string
    /** Danbooru character & appearance tags */
    appearanceTags: string
    /** Optional short personality / speech hint for custom or actor residents */
    personalityHint?: string
    /** Whether to read linked bot's description/personality (default true) */
    readDescription?: boolean
    /** Optional explicit lorebook entry IDs to read for this resident (empty/undefined = auto-match) */
    selectedLoreIds?: string[]
    pinned: boolean
    hidden?: boolean
    /** Saved Risu asset paths (`saveAsset`) per chibi pose */
    sprites: Partial<Record<IpariChibiPose, string>>
    /** Previous pose sprite asset paths so rerolls can be swapped/restored in 1 tap */
    previousSprites?: Partial<Record<IpariChibiPose, string>>
    /** Optional per-pose prompt tag override for targeted single-pose rerolls */
    posePromptOverrides?: Partial<Record<IpariChibiPose, string>>
    lastUpdated: number
}

export interface IpariNaiOverrideSettings {
    useAssetMaidCredentials: boolean
    apiKey: string
    naiModel: string
    basePositivePrompt: string
    negativePrompt: string
    width: number
    height: number
    steps: number
    scale: number
    sampler: string
    noiseSchedule: string
    cfgRescale: number
    autoRemoveBg: boolean
}

export type IpariAutoHuddleMode = 'sometimes' | 'always' | 'manual'

export type IpariTimeOfDay = 'dawn' | 'morning' | 'afternoon' | 'sunset' | 'night'

export type IpariWeatherKind = 'clear' | 'rain' | 'snow' | 'meteor'

export interface IpariPairMemory {
    /** Sorted `${idA}::${idB}` key */
    key: string
    participantIds: string[]
    participantNames: string[]
    summary: string
    roomId: IpariRoomId
    timestamp: number
}

export interface IpariActivityLogEntry {
    id: string
    timeLabel: string
    timestamp: number
    roomId: IpariRoomId
    icon: string
    text: string
}

export interface IpariFloorNote {
    id: string
    roomId: IpariRoomId
    authorId: string
    authorName: string
    text: string
    x: number
    y: number
    createdAt: number
}

export interface IpariGiftDrop {
    id: string
    roomId: IpariRoomId
    fromActorId: string
    fromActorName: string
    emoji: string
    label: string
    line: string
    x: number
    y: number
    createdAt: number
}

export interface IpariFortuneRecord {
    dateKey: string
    authorName: string
    luckyItem: string
    text: string
}

export interface IpariRpsShowdown {
    id: string
    roomId: IpariRoomId
    itemEmoji: string
    results: Record<string, '✊' | '✌️' | '🖐️'>
    winnerId: string
    loserIds: string[]
    expiresAt: number
}

export interface IpariTownPersistedState {
    version: 1
    activeRoomId: IpariRoomId
    homeWidgetCollapsed: boolean
    maxActiveResidents: number
    /** When true, only pinned residents visit the 4 rooms (randomly sampled up to 0~3 per room even with 100+ pinned!) */
    pinnedOnlyMode: boolean
    showPersonaChibi: boolean
    autoBanterOnEnter: boolean
    /** Controls automatic eavesdrop huddle spawning when entering a room (default 'sometimes' ~35%) */
    autoHuddleMode?: IpariAutoHuddleMode
    /** Persistent short one-line pair memories so residents recall past conversations */
    pairMemories?: IpariPairMemory[]
    /** Security-camera style mini timeline log of town happenings */
    activityLog?: IpariActivityLogEntry[]
    /** Once-per-day fortune cookie record */
    lastFortune?: IpariFortuneRecord | null
    /** Tracks last visited character card id so home screen reacts to where the user came from */
    lastVisitedChaId?: string
    profiles: Record<string, IpariResidentProfile>
    nai: IpariNaiOverrideSettings
}

export interface IpariBanterLine {
    speakerId: string
    speakerName: string
    targetId?: string
    text: string
    pose: IpariChibiPose
    emote?: string
}

export type IpariReactionKind =
    | 'none'
    | 'shock'
    | 'fume'
    | 'blush'
    | 'happy'
    | 'sweat'
    | 'smug'
    | 'sulk'
    | 'sigh'
    | 'sparkle'
    | 'laugh'
    | 'glare'
    | 'dizzy'

export type IpariAftermathMood =
    | 'none'
    | 'happy'
    | 'grumpy'
    | 'blush'
    | 'smug'
    | 'sulk'
    | 'determined'
    | 'sleepy'
    | 'curious'

export interface IpariResidentReactionSet {
    grab: string[]
    pat: string[]
    drop: string[]
    dizzy: string[]
}

export interface IpariMumbleItem {
    speakerId: string
    text: string
    emote?: string
}

export interface IpariHuddleLine {
    speakerId: string
    speakerName: string
    text: string
    pose: IpariChibiPose
    emote?: string
    listenerId?: string
    listenerReaction?: IpariReactionKind
    /** Optional short character-voiced reaction badge text (e.g. "칫…", "오호?", "살살 좀") */
    listenerReactionText?: string
}

export interface IpariRoomHuddle {
    id: string
    roomId: IpariRoomId
    participantIds: string[]
    topicHint: string
    badgeEmote: string
    lines: IpariHuddleLine[]
    aftermath: Record<string, { mood: IpariAftermathMood; mutter: string }>
    /** Short one-line memory saved for future reunions between these residents */
    memorySummary?: string
    viewed: boolean
}

export interface IpariEavesdropSession {
    huddle: IpariRoomHuddle
    currentIndex: number
    autoPlay: boolean
}

export interface IpariDroppedProp {
    id: string
    roomId: IpariRoomId
    emoji: string
    label: string
    x: number
    y: number
    createdAt: number
    expiresAt: number
}

export interface IpariVnTurn {
    role: 'user' | 'char' | 'narration'
    speakerId?: string
    speakerName?: string
    text: string
    pose?: IpariChibiPose
}

export interface IpariVnSession {
    primaryResidentId: string
    secondaryResidentId?: string
    roomId: IpariRoomId
    turns: IpariVnTurn[]
    suggestedChoices: string[]
    busy: boolean
    error?: string
}
