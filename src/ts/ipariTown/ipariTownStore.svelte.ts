import { untrack } from 'svelte'
import { getFileSrc } from '../globalApi.svelte'
import { pluginStorage } from '../process/coldstorage.svelte'
import { DBState } from '../stores.svelte'
import {
    ASSET_MAID_DEFAULT_NAI_MODEL,
    extractAssetMaidActorsFromCharacter,
    extractPersonaPromptFromAssetMaidSettings,
    readAssetMaidGlobalPromptShards,
} from './ipariAssetMaidBridge'
import {
    generateDirectGiftReaction,
    generateFortuneLine,
    generatePropReactionLines,
    generateRoomAmbienceBundle,
    getActivePersonaName,
    requestIpariVnDialogueTurn,
} from './ipariDialogue'
import {
    clampPointToRoomWalkable,
    getIpariRoom,
    getSubmergeZoneAt,
    IPARI_ROOMS,
    type IpariPoint,
    type IpariRoomSpec,
} from './ipariRooms'
import {
    startIpariAmbienceAudio,
    stopIpariAmbienceAudio,
} from './ipariTownAmbienceAudio'
import {
    createFloorNote,
    createTreasureGift,
    formatTimeHHMM,
    getCurrentTimeOfDay,
    getTodayDateKey,
    makePairKey,
    pickFallbackFortune,
    pickSimpleLine,
    rollRoomWeather,
    rollRpsShowdown,
} from './ipariTownGimmicks'
import {
    IPARI_AFTERMATH_META,
    IPARI_REACTION_META,
    pickBasicReactionLine,
} from './ipariTownReactions'
import {
    DEFAULT_CHIBI_BASE_POSITIVE_PROMPT,
    DEFAULT_CHIBI_NEGATIVE_PROMPT,
    type IpariActivityLogEntry,
    type IpariAftermathMood,
    type IpariAutoHuddleMode,
    type IpariBanterLine,
    type IpariChibiPose,
    type IpariDroppedProp,
    type IpariEavesdropSession,
    type IpariFloorNote,
    type IpariFortuneRecord,
    type IpariGiftDrop,
    type IpariMumbleItem,
    type IpariReactionKind,
    type IpariResidentProfile,
    type IpariResidentReactionSet,
    type IpariRoomHuddle,
    type IpariRoomId,
    type IpariRpsShowdown,
    type IpariTimeOfDay,
    type IpariTownPersistedState,
    type IpariVnSession,
    type IpariWeatherKind,
} from './ipariTownTypes'

const IPARI_TOWN_STORAGE_KEY = 'minirisu_ipari_town_v1'
const GHOST_UUID_NAME_RE = /^character_[0-9a-f-]{8,}$/iu

function createDefaultPersistedState(): IpariTownPersistedState {
    return {
        version: 1,
        activeRoomId: 'kotatsu_lounge',
        homeWidgetCollapsed: false,
        maxActiveResidents: 6,
        pinnedOnlyMode: false,
        showPersonaChibi: true,
        autoBanterOnEnter: true,
        autoHuddleMode: 'sometimes',
        pairMemories: [],
        activityLog: [],
        lastFortune: null,
        lastVisitedChaId: '',
        profiles: {},
        nai: {
            useAssetMaidCredentials: true,
            apiKey: '',
            naiModel: ASSET_MAID_DEFAULT_NAI_MODEL,
            basePositivePrompt: DEFAULT_CHIBI_BASE_POSITIVE_PROMPT,
            negativePrompt: DEFAULT_CHIBI_NEGATIVE_PROMPT,
            width: 1024,
            height: 1024,
            steps: 28,
            scale: 6,
            sampler: 'k_euler_ancestral',
            noiseSchedule: 'karras',
            cfgRescale: 0.5,
            autoRemoveBg: true,
        },
    }
}

export interface IpariRuntimeActor {
    id: string
    name: string
    isPersona: boolean
    x: number
    y: number
    /** Jump / grab vertical lift above floor in stage height % */
    z: number
    vx: number
    vy: number
    vz: number
    targetX: number
    targetY: number
    facing: 'left' | 'right'
    state: 'idle' | 'walk' | 'hop' | 'huddle' | 'grabbed' | 'falling'
    pose: IpariChibiPose
    swingDeg: number
    shakeAccum: number
    squashX: number
    squashY: number
    walkPhase: number
    idleTimerMs: number
    spotDwellMs: number
    /** Room-specific cute ambient gimmicks */
    onsenTowel: boolean
    kotatsuOrange: boolean
    sleeping: boolean
    /** Animal-Crossing style aftermath mood after an eavesdrop conversation */
    aftermathMood: IpariAftermathMood
    aftermathTimerMs: number
    /** Tracks gentle taps while grumpy/sulking so players can cheer residents up */
    moodTapCount: number
    /** Tracks gentle taps while sleeping (1st tap = sleep talk, 2nd = wake up!) */
    sleepTapCount: number
    /** Set when stacked piggyback-style on top of another chibi's head! */
    stackedOnId: string | null
    /** Set when playing hide-and-seek behind furniture/trees */
    hiddenInSpot: boolean
    /** Short reaction animation inside stage (shock jump, fume shake, sulk slump, etc.) */
    stageReaction: IpariReactionKind
    stageReactionTimerMs: number
    bubbleText: string
    bubbleTimerMs: number
    emote: string
    emoteTimerMs: number
    splashTimerMs: number
}

export const ipariTownStore = $state({
    loaded: false,
    fullscreenOpen: false,
    studioOpen: false,
    studioInitialResidentId: null as string | null,
    data: createDefaultPersistedState(),
    /** Randomized per-room distribution (0~3 residents per room so maps stay cozy & uncluttered!) */
    roomAssignments: {
        kotatsu_lounge: [],
        midnight_cafe: [],
        starry_onsen: [],
        sakura_garden: [],
    } as Record<IpariRoomId, string[]>,
    actors: [] as IpariRuntimeActor[],
    selectedActorId: null as string | null,
    /** Ambient mumble pool & Animal-Crossing eavesdrop huddle cached per room */
    mumblesByRoom: {} as Partial<Record<IpariRoomId, IpariMumbleItem[]>>,
    huddlesByRoom: {} as Partial<Record<IpariRoomId, IpariRoomHuddle | null>>,
    /** Character-voiced grab/pat/drop/dizzy lines cached across visits (0 extra API calls!) */
    reactionsByResident: {} as Record<string, IpariResidentReactionSet>,
    mumbleCooldownMs: 3200,
    banterHistory: [] as IpariBanterLine[],
    banterGenerating: false,
    propReacting: false,
    ambienceFetchedRooms: {} as Partial<Record<IpariRoomId, string>>,
    /** Active Animal-Crossing Eavesdrop Focus Mode overlay */
    eavesdropSession: null as IpariEavesdropSession | null,
    /** User-dropped custom emoji props on stage */
    droppedProps: [] as IpariDroppedProp[],
    /** Empty-room secret notes left behind by residents */
    floorNotesByRoom: {} as Partial<Record<IpariRoomId, IpariFloorNote | null>>,
    openedNote: null as IpariFloorNote | null,
    /** Secret treasure gifts dropped by residents near the user */
    treasureGifts: [] as IpariGiftDrop[],
    /** Active rock-paper-scissors showdown for a dropped snack */
    rpsShowdown: null as IpariRpsShowdown | null,
    /** Today's fortune cookie modal record */
    openedFortune: null as IpariFortuneRecord | null,
    fortuneBusy: false,
    /** Subtle room-visit arrival badge & ambient weather/time */
    recentlyArrivedRooms: {} as Partial<Record<IpariRoomId, number>>,
    weatherByRoom: {} as Partial<Record<IpariRoomId, IpariWeatherKind>>,
    timeOfDay: getCurrentTimeOfDay() as IpariTimeOfDay,
    /** Ambient Web Audio soundscape toggle (always OFF by default) */
    ambientAudioOn: false,
    /** Direct 1:1 / rival Visual Novel free chat overlay */
    vnSession: null as IpariVnSession | null,
    assetUrlCache: {} as Record<string, string>,
    /** Asset paths that failed to decode/load (e.g. deleted by an older version's cleanChunks) */
    brokenAssetPaths: {} as Record<string, boolean>,
})

export function markIpariAssetBroken(assetPath: string | undefined): void {
    if (!assetPath) return
    ipariTownStore.brokenAssetPaths[assetPath] = true
}

const pendingAssetLookups = new Set<string>()
let pendingMutterTimers: ReturnType<typeof setTimeout>[] = []
let lastUserInteractionAt = Date.now()
let idleCheckSentThisPeriod = false
let personaTapCount = 0
let lastPersonaTapAt = 0
let roamVisitCooldownMs = 48000
let miniHappeningCooldownMs = 17000
let treasureDropCooldownMs = 52000
let saveTimer: ReturnType<typeof setTimeout> | null = null
let loadPromise: Promise<void> | null = null
let ambienceAbort: AbortController | null = null
let cachedGlobalPromptsCharPrompt: Record<string, any> | null = null
let cachedGlobalSettingsCharPrompt: Record<string, any> | null = null

export function recordTownActivity(roomId: IpariRoomId, icon: string, text: string): void {
    const entry: IpariActivityLogEntry = {
        id: `log:${Date.now()}:${Math.random().toString(36).slice(2, 5)}`,
        timeLabel: formatTimeHHMM(),
        timestamp: Date.now(),
        roomId,
        icon,
        text,
    }
    const prev = Array.isArray(ipariTownStore.data.activityLog)
        ? ipariTownStore.data.activityLog
        : []
    ipariTownStore.data.activityLog = [entry, ...prev].slice(0, 30)
}

function noteUserInteraction(): void {
    lastUserInteractionAt = Date.now()
    idleCheckSentThisPeriod = false
}

export function cycleAutoHuddleMode(): IpariAutoHuddleMode {
    const current = ipariTownStore.data.autoHuddleMode ?? 'sometimes'
    const next: IpariAutoHuddleMode =
        current === 'sometimes' ? 'always' : current === 'always' ? 'manual' : 'sometimes'
    ipariTownStore.data.autoHuddleMode = next
    scheduleIpariTownSave()
    return next
}

export function toggleAmbientAudio(): boolean {
    const next = !ipariTownStore.ambientAudioOn
    if (next) {
        const started = startIpariAmbienceAudio(ipariTownStore.data.activeRoomId)
        ipariTownStore.ambientAudioOn = started
    } else {
        stopIpariAmbienceAudio()
        ipariTownStore.ambientAudioOn = false
    }
    return ipariTownStore.ambientAudioOn
}

export function openFloorNote(note: IpariFloorNote): void {
    noteUserInteraction()
    ipariTownStore.openedNote = note
    ipariTownStore.floorNotesByRoom[note.roomId] = null
    recordTownActivity(note.roomId, '💌', `${note.authorName}가 남긴 쪽지를 읽음`)
}

export function dismissFloorNote(): void {
    ipariTownStore.openedNote = null
}

export function claimTreasureGift(gift: IpariGiftDrop): void {
    noteUserInteraction()
    ipariTownStore.treasureGifts = ipariTownStore.treasureGifts.filter((g) => g.id !== gift.id)
    const actor = ipariTownStore.actors.find((a) => a.id === gift.fromActorId)
    if (actor) {
        actor.pose = 'happy'
        actor.emote = '💕'
        actor.emoteTimerMs = 2800
        actor.bubbleText = `${gift.emoji} ${gift.label}… ${gift.line}`
        actor.bubbleTimerMs = 3800
        actor.vz = 0.04
        actor.z = Math.max(actor.z, 0.12)
    }
    recordTownActivity(gift.roomId, gift.emoji, `${gift.fromActorName}에게서 ${gift.label} 선물 받음`)
}

export async function triggerFortuneCookie(): Promise<void> {
    noteUserInteraction()
    const today = getTodayDateKey()
    if (ipariTownStore.data.lastFortune?.dateKey === today) {
        ipariTownStore.openedFortune = ipariTownStore.data.lastFortune
        return
    }
    const residents = getActiveRoomResidents()
    const allPool = residents.length > 0 ? residents : getTownResidentPool()
    if (allPool.length === 0) return
    const author = allPool[Math.floor(Math.random() * allPool.length)]

    ipariTownStore.fortuneBusy = true
    try {
        const gen = await generateFortuneLine({ resident: author })
        const rec: IpariFortuneRecord = {
            dateKey: today,
            authorName: author.name,
            luckyItem: gen.luckyItem,
            text: gen.text,
        }
        ipariTownStore.data.lastFortune = rec
        ipariTownStore.openedFortune = rec
        scheduleIpariTownSave()
        recordTownActivity(ipariTownStore.data.activeRoomId, '🥠', `${author.name}의 오늘의 운세 개봉`)
    } catch {
        const fb = pickFallbackFortune(author.name)
        const rec: IpariFortuneRecord = {
            dateKey: today,
            authorName: author.name,
            luckyItem: fb.luckyItem,
            text: fb.text,
        }
        ipariTownStore.data.lastFortune = rec
        ipariTownStore.openedFortune = rec
        scheduleIpariTownSave()
    } finally {
        ipariTownStore.fortuneBusy = false
    }
}

export function dismissFortuneCookie(): void {
    ipariTownStore.openedFortune = null
}

function getLatestInteractedChaId(): string {
    const chars = DBState.db?.characters ?? []
    let bestId = ''
    let bestTs = 0
    for (const c of chars) {
        if (!c || c.type === 'group' || c.trashTime || !c.chaId) continue
        const ts = Number(c.lastInteraction || 0)
        if (ts > bestTs) {
            bestTs = ts
            bestId = c.chaId
        }
    }
    return bestId
}

function clearStackForActor(actorId: string): void {
    for (const a of ipariTownStore.actors) {
        if (a.id === actorId) a.stackedOnId = null
        if (a.stackedOnId === actorId) a.stackedOnId = null
    }
}

function getStackChainDepth(actor: IpariRuntimeActor): number {
    let depth = 1
    let cur = actor
    const seen = new Set<string>([actor.id])
    while (cur.stackedOnId && !seen.has(cur.stackedOnId)) {
        seen.add(cur.stackedOnId)
        const below = ipariTownStore.actors.find((a) => a.id === cur.stackedOnId)
        if (!below) break
        depth += 1
        cur = below
    }
    return depth
}

function collapseStackFrom(baseActorId: string, roomId: IpariRoomId): void {
    const room = getIpariRoom(roomId)
    const members = ipariTownStore.actors.filter((a) => {
        let cur: IpariRuntimeActor | undefined = a
        const seen = new Set<string>()
        while (cur && !seen.has(cur.id)) {
            if (cur.id === baseActorId) return true
            seen.add(cur.id)
            cur = cur.stackedOnId
                ? ipariTownStore.actors.find((x) => x.id === cur!.stackedOnId)
                : undefined
        }
        return false
    })
    if (members.length < 2) return
    members.forEach((m, idx) => {
        m.stackedOnId = null
        const scatter = clampPointToRoomWalkable(room, {
            x: m.x + (idx % 2 === 0 ? -11 : 11) + (Math.random() - 0.5) * 4,
            y: m.y + (Math.random() - 0.5) * 4,
        })
        m.x = scatter.x
        m.y = scatter.y
        m.z = 2.6
        m.vz = 0.02
        m.state = 'falling'
        m.emote = '💫'
        m.emoteTimerMs = 2800
        m.stageReaction = 'dizzy'
        m.stageReactionTimerMs = 1100
        if (idx === 0) {
            m.bubbleText = pickSimpleLine('stackCollapse')
            m.bubbleTimerMs = 3000
        }
    })
    recordTownActivity(roomId, '💥', `${members.map((m) => m.name).join('·')} 치비 탑이 와르르 무너짐`)
}

function clearPendingMutterTimers(): void {
    for (const id of pendingMutterTimers) clearTimeout(id)
    pendingMutterTimers = []
}

function mergeUniqueLines(prev: string[] | undefined, next: string[] | undefined, cap = 10): string[] {
    const out: string[] = []
    for (const line of [...(next ?? []), ...(prev ?? [])]) {
        const s = typeof line === 'string' ? line.trim() : ''
        if (!s || out.includes(s)) continue
        out.push(s)
        if (out.length >= cap) break
    }
    return out
}

function mergeResidentReactions(incoming: Record<string, IpariResidentReactionSet>): void {
    for (const [id, set] of Object.entries(incoming)) {
        const prev = ipariTownStore.reactionsByResident[id]
        ipariTownStore.reactionsByResident[id] = {
            grab: mergeUniqueLines(prev?.grab, set.grab),
            pat: mergeUniqueLines(prev?.pat, set.pat),
            drop: mergeUniqueLines(prev?.drop, set.drop),
            dizzy: mergeUniqueLines(prev?.dizzy, set.dizzy),
        }
    }
}

export function resolveIpariAssetUrl(assetPath: string | undefined): string {
    if (!assetPath) return ''
    if (
        assetPath.startsWith('http://') ||
        assetPath.startsWith('https://') ||
        assetPath.startsWith('data:') ||
        assetPath.startsWith('blob:') ||
        assetPath.startsWith('/ipari-town/')
    ) {
        return assetPath
    }
    const cached = ipariTownStore.assetUrlCache[assetPath]
    if (cached) return cached
    untrack(() => {
        if (!pendingAssetLookups.has(assetPath)) {
            pendingAssetLookups.add(assetPath)
            getFileSrc(assetPath)
                .then((src) => {
                    if (src) {
                        ipariTownStore.assetUrlCache[assetPath] = src
                    }
                })
                .catch(() => {})
                .finally(() => {
                    pendingAssetLookups.delete(assetPath)
                })
        }
    })
    return ''
}

export async function ensureIpariTownLoaded(): Promise<void> {
    if (ipariTownStore.loaded) return
    if (loadPromise) return loadPromise
    loadPromise = (async () => {
        try {
            const raw = await pluginStorage.getItem(IPARI_TOWN_STORAGE_KEY)
            if (raw && typeof raw === 'string') {
                const parsed = JSON.parse(raw)
                if (parsed && typeof parsed === 'object') {
                    const def = createDefaultPersistedState()
                    const loadedNai =
                        parsed.nai && typeof parsed.nai === 'object' ? parsed.nai : {}
                    if (
                        loadedNai.useAssetMaidCredentials !== false &&
                        loadedNai.naiModel === 'nai-diffusion-4-5-full' &&
                        !loadedNai.apiKey
                    ) {
                        loadedNai.naiModel = ASSET_MAID_DEFAULT_NAI_MODEL
                    }
                    const cleanedProfiles: Record<string, IpariResidentProfile> = {}
                    if (parsed.profiles && typeof parsed.profiles === 'object') {
                        for (const [k, v] of Object.entries<any>(parsed.profiles)) {
                            if (!v || typeof v !== 'object') continue
                            const hasSpr = v.sprites && Object.keys(v.sprites).length > 0
                            // Purge previously leaked ghost UUID entries (`character_e45551fc-...`)
                            if (GHOST_UUID_NAME_RE.test(String(v.name ?? '')) && !hasSpr) {
                                continue
                            }
                            cleanedProfiles[k] = v
                        }
                    }
                    ipariTownStore.data = {
                        ...def,
                        ...parsed,
                        profiles: cleanedProfiles,
                        nai: {
                            ...def.nai,
                            ...loadedNai,
                        },
                    }
                }
            }
        } catch (err) {
            console.warn('[IpariTown] Failed to read saved state:', err)
        } finally {
            ipariTownStore.loaded = true
            await syncResidentsWithDatabaseAsync()
            distributeResidentsAcrossRooms(true)
            respawnRoomActors(ipariTownStore.data.activeRoomId)
        }
    })()
    return loadPromise
}

export function scheduleIpariTownSave(): void {
    if (!ipariTownStore.loaded) return
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
        saveTimer = null
        try {
            const payload = JSON.stringify(ipariTownStore.data)
            void Promise.resolve(pluginStorage.setItem(IPARI_TOWN_STORAGE_KEY, payload)).then(
                () => pluginStorage.flush().catch(() => {})
            )
        } catch (err) {
            console.warn('[IpariTown] Save failed:', err)
        }
    }, 350)
}

export async function syncResidentsWithDatabaseAsync(): Promise<void> {
    const shards = await readAssetMaidGlobalPromptShards()
    cachedGlobalPromptsCharPrompt = shards.promptsCharPrompt
    cachedGlobalSettingsCharPrompt = shards.settingsCharPrompt
    syncResidentsWithDatabase()
}

/**
 * Syncs character cards, AssetMaid sim-bot actors (with real `title` names!),
 * and user persona into `data.profiles`. NEVER call inside `$derived(...)`.
 */
export function syncResidentsWithDatabase(): void {
    const db = DBState.db
    if (!db) return

    const profiles = ipariTownStore.data.profiles

    // Clean any leftover anonymous UUID actor profiles that have no custom sprites
    for (const [key, prof] of Object.entries(profiles)) {
        if (
            prof &&
            GHOST_UUID_NAME_RE.test(prof.name) &&
            Object.keys(prof.sprites || {}).length === 0
        ) {
            delete profiles[key]
        }
    }

    // 1. User persona profile
    const activePersona = db.personas?.[db.selectedPersona ?? 0]
    const personaName = getActivePersonaName()
    const existingPersona = profiles['persona:user']
    const amPersonaTags = extractPersonaPromptFromAssetMaidSettings(
        cachedGlobalSettingsCharPrompt,
        personaName
    )
    profiles['persona:user'] = {
        id: 'persona:user',
        kind: 'persona',
        name: personaName,
        fallbackAvatar: activePersona?.icon || db.userIcon || '',
        appearanceTags: existingPersona?.appearanceTags || amPersonaTags || '',
        pinned: true,
        sprites: existingPersona?.sprites ?? {},
        previousSprites: existingPersona?.previousSprites ?? {},
        posePromptOverrides: existingPersona?.posePromptOverrides ?? {},
        lastUpdated: existingPersona?.lastUpdated ?? Date.now(),
    }

    // 2. Character cards & their AssetMaid actors
    const chars = db.characters ?? []
    for (const c of chars) {
        if (!c || c.type === 'group' || c.trashTime || !c.chaId) continue
        const botKey = `bot:${c.chaId}`
        const extractedActors = extractAssetMaidActorsFromCharacter(
            c,
            cachedGlobalPromptsCharPrompt
        )
        const selfActor = extractedActors.find((a) => a.actorId === 'self')

        const prevBot = profiles[botKey]
        profiles[botKey] = {
            id: botKey,
            kind: 'bot',
            name: c.name || 'Unnamed',
            chaId: c.chaId,
            fallbackAvatar: c.image || '',
            appearanceTags: prevBot?.appearanceTags || selfActor?.appearanceTags || '',
            personalityHint: prevBot?.personalityHint || '',
            pinned: prevBot?.pinned ?? false,
            hidden: prevBot?.hidden ?? false,
            sprites: prevBot?.sprites ?? {},
            previousSprites: prevBot?.previousSprites ?? {},
            posePromptOverrides: prevBot?.posePromptOverrides ?? {},
            lastUpdated: c.lastInteraction || prevBot?.lastUpdated || 0,
        }

        for (const actor of extractedActors) {
            if (actor.actorId === 'self') continue
            if (!actor.name || GHOST_UUID_NAME_RE.test(actor.name)) continue
            const actorKey = `actor:${c.chaId}:${actor.actorId}`
            const prevActor = profiles[actorKey]
            const prevNameValid = prevActor?.name && !GHOST_UUID_NAME_RE.test(prevActor.name)
            profiles[actorKey] = {
                id: actorKey,
                kind: 'actor',
                name: prevNameValid ? prevActor.name : actor.name,
                chaId: c.chaId,
                actorId: actor.actorId,
                fallbackAvatar: c.image || '',
                appearanceTags: prevActor?.appearanceTags || actor.appearanceTags || '',
                personalityHint: prevActor?.personalityHint || '',
                pinned: prevActor?.pinned ?? false,
                hidden: prevActor?.hidden ?? false,
                sprites: prevActor?.sprites ?? {},
                previousSprites: prevActor?.previousSprites ?? {},
                posePromptOverrides: prevActor?.posePromptOverrides ?? {},
                lastUpdated: c.lastInteraction || prevActor?.lastUpdated || 0,
            }
        }
    }
}

/**
 * Pure read-only selector returning ALL eligible town residents.
 * - When `pinnedOnlyMode` is ON: returns EVERY pinned resident (even 100+!) so each room
 *   randomly samples 0~3 visitors from the full pinned roster (falls back to recent bots only if 0 are pinned).
 * - When `pinnedOnlyMode` is OFF: returns all pinned residents + sprite-equipped residents + top recent bots.
 */
export function getTownResidentPool(): IpariResidentProfile[] {
    const profiles = Object.values(ipariTownStore.data.profiles)
    const candidates = profiles.filter(
        (p) => p.kind !== 'persona' && !p.hidden && !GHOST_UUID_NAME_RE.test(p.name)
    )

    const pinned = candidates
        .filter((p) => p.pinned)
        .sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0))

    if (ipariTownStore.data.pinnedOnlyMode && pinned.length > 0) {
        return pinned
    }

    const withSprites = candidates
        .filter((p) => !p.pinned && Object.keys(p.sprites || {}).length > 0)
        .sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0))
    const recentBots = candidates
        .filter((p) => !p.pinned && p.kind === 'bot' && Object.keys(p.sprites || {}).length === 0)
        .sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0))
        .slice(0, Math.max(6, ipariTownStore.data.maxActiveResidents || 6))

    const chosen: IpariResidentProfile[] = []
    for (const item of [...pinned, ...withSprites, ...recentBots]) {
        if (!chosen.some((x) => x.id === item.id)) {
            chosen.push(item)
        }
    }
    return chosen
}

/**
 * Samples from the full resident pool (works smoothly whether there are 3 or 100+ pinned residents!)
 * and scatters 0~3 visitors per room across the 4 locations so maps never get crowded.
 */
export function distributeResidentsAcrossRooms(ensureActiveRoomHasVisitors = true): void {
    const pool = getTownResidentPool()
    const next: Record<IpariRoomId, string[]> = {
        kotatsu_lounge: [],
        midnight_cafe: [],
        starry_onsen: [],
        sakura_garden: [],
    }
    if (pool.length === 0) {
        ipariTownStore.roomAssignments = next
        return
    }

    // Fisher-Yates shuffle over the entire pool so every one of 100+ pinned residents gets fair turns!
    const shuffled = [...pool]
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        const tmp = shuffled[i]
        shuffled[i] = shuffled[j]
        shuffled[j] = tmp
    }

    // Light cap of total on-stage visitors across all 4 rooms (max 10 total, max 3 per room)
    const totalBudget = Math.min(shuffled.length, 10)
    const sampled = shuffled.slice(0, totalBudget)

    const roomIds = IPARI_ROOMS.map((r) => r.id)
    const activeRoom = ipariTownStore.data.activeRoomId

    let cursor = 0
    if (ensureActiveRoomHasVisitors) {
        const desiredActive =
            sampled.length >= 3
                ? Math.random() < 0.65
                    ? 2
                    : 3
                : sampled.length
        for (let k = 0; k < desiredActive && cursor < sampled.length; k++) {
            next[activeRoom].push(sampled[cursor++].id)
        }
    }

    const otherRooms = roomIds.filter((id) => id !== activeRoom)
    while (cursor < sampled.length) {
        if (sampled.length > 4 && Math.random() < 0.15) {
            cursor++
            continue
        }
        const candidates = otherRooms.filter((id) => next[id].length < 3)
        if (candidates.length === 0) break
        const pickedRoom = candidates[Math.floor(Math.random() * candidates.length)]
        next[pickedRoom].push(sampled[cursor++].id)
    }

    ipariTownStore.roomAssignments = next
    ipariTownStore.ambienceFetchedRooms = {}
    ipariTownStore.huddlesByRoom = {}
    ipariTownStore.mumblesByRoom = {}
}

/**
 * Summons a specific resident (even out of 100+ pinned residents!) right into the active room now.
 */
export function summonResidentToCurrentRoom(residentId: string): void {
    const profile = ipariTownStore.data.profiles[residentId]
    if (!profile || profile.kind === 'persona') return
    profile.hidden = false
    const activeRoom = ipariTownStore.data.activeRoomId
    for (const r of IPARI_ROOMS) {
        ipariTownStore.roomAssignments[r.id] = ipariTownStore.roomAssignments[r.id].filter(
            (id) => id !== residentId
        )
    }
    const current = ipariTownStore.roomAssignments[activeRoom]
    ipariTownStore.roomAssignments[activeRoom] = [
        residentId,
        ...current.slice(0, 2),
    ]
    ipariTownStore.ambienceFetchedRooms[activeRoom] = ''
    ipariTownStore.huddlesByRoom[activeRoom] = null
    scheduleIpariTownSave()
    respawnRoomActors(activeRoom)
}

/**
 * Copies (or moves) generated chibi pose sprites from one resident profile to another
 * so accidentally generated sprites are never wasted!
 */
export function transferChibiSprites(
    sourceId: string,
    targetId: string,
    move = false
): boolean {
    if (!sourceId || !targetId || sourceId === targetId) return false
    const src = ipariTownStore.data.profiles[sourceId]
    const dst = ipariTownStore.data.profiles[targetId]
    if (!src || !dst) return false
    const srcSprites = src.sprites || {}
    if (Object.keys(srcSprites).length === 0) return false

    dst.previousSprites = {
        ...(dst.previousSprites || {}),
        ...(dst.sprites || {}),
    }
    dst.sprites = {
        ...(dst.sprites || {}),
        ...srcSprites,
    }
    dst.lastUpdated = Date.now()
    for (const assetPath of Object.values(srcSprites)) {
        if (assetPath) resolveIpariAssetUrl(assetPath)
    }
    if (move) {
        src.sprites = {}
    }
    scheduleIpariTownSave()
    respawnRoomActors(ipariTownStore.data.activeRoomId)
    return true
}

/**
 * Pure read-only selector safe inside `$derived(...)`: returns residents currently visiting `roomId`.
 */
export function getRoomResidents(roomId: IpariRoomId): IpariResidentProfile[] {
    const ids = ipariTownStore.roomAssignments[roomId] ?? []
    const out: IpariResidentProfile[] = []
    for (const id of ids) {
        const p = ipariTownStore.data.profiles[id]
        if (p && !p.hidden) out.push(p)
    }
    return out
}

/**
 * Pure read-only selector for the currently active room.
 */
export function getActiveRoomResidents(): IpariResidentProfile[] {
    return getRoomResidents(ipariTownStore.data.activeRoomId)
}

function warmActiveResidentAssets(chosen: IpariResidentProfile[]): void {
    for (const r of chosen) {
        if (r.fallbackAvatar) resolveIpariAssetUrl(r.fallbackAvatar)
        for (const spr of Object.values(r.sprites || {})) {
            if (spr) resolveIpariAssetUrl(spr)
        }
    }
    const persona = ipariTownStore.data.profiles['persona:user']
    if (persona) {
        if (persona.fallbackAvatar) resolveIpariAssetUrl(persona.fallbackAvatar)
        for (const spr of Object.values(persona.sprites || {})) {
            if (spr) resolveIpariAssetUrl(spr)
        }
    }
}

function pickRandomRoomPoint(room: IpariRoomSpec, preferHotspotProbability = 0.55): IpariPoint {
    if (room.hotspots.length > 0 && Math.random() < preferHotspotProbability) {
        const hs = room.hotspots[Math.floor(Math.random() * room.hotspots.length)]
        return clampPointToRoomWalkable(room, {
            x: hs.x + (Math.random() - 0.5) * 4,
            y: hs.y + (Math.random() - 0.5) * 2.5,
        })
    }
    const box = room.walkBoxes[Math.floor(Math.random() * room.walkBoxes.length)]
    if (!box) return { ...room.defaultPersonaSpawn }
    return {
        x: box.xMin + Math.random() * (box.xMax - box.xMin),
        y: box.yMin + Math.random() * (box.yMax - box.yMin),
    }
}

function pickWellSpacedPoint(
    room: IpariRoomSpec,
    occupied: IpariPoint[],
    minDist = 15
): IpariPoint {
    for (let attempt = 0; attempt < 16; attempt++) {
        const pt = pickRandomRoomPoint(room, attempt < 8 ? 0.6 : 0.2)
        if (occupied.every((o) => Math.hypot(o.x - pt.x, o.y - pt.y) >= minDist)) {
            return pt
        }
    }
    return pickRandomRoomPoint(room, 0.3)
}

export function respawnRoomActors(roomId: IpariRoomId): void {
    clearPendingMutterTimers()
    syncResidentsWithDatabase()
    const room = getIpariRoom(roomId)

    // Make sure roomAssignments has valid IDs (e.g. if user just pinned or created a custom resident)
    const totalAssigned = Object.values(ipariTownStore.roomAssignments).reduce(
        (sum, arr) => sum + arr.length,
        0
    )
    if (totalAssigned === 0) {
        distributeResidentsAcrossRooms(true)
    }

    const residents = getRoomResidents(roomId)
    warmActiveResidentAssets(residents)

    const nextActors: IpariRuntimeActor[] = []
    const occupied: IpariPoint[] = []

    if (ipariTownStore.data.showPersonaChibi) {
        const persona = ipariTownStore.data.profiles['persona:user']
        const spawn = room.defaultPersonaSpawn
        occupied.push(spawn)
        nextActors.push({
            id: 'persona:user',
            name: persona?.name || getActivePersonaName(),
            isPersona: true,
            x: spawn.x,
            y: spawn.y,
            z: 0,
            vx: 0,
            vy: 0,
            vz: 0,
            targetX: spawn.x,
            targetY: spawn.y,
            facing: 'right',
            state: 'idle',
            pose: 'normal',
            swingDeg: 0,
            shakeAccum: 0,
            squashX: 1,
            squashY: 1,
            walkPhase: 0,
            idleTimerMs: 999999,
            spotDwellMs: 0,
            onsenTowel: false,
            kotatsuOrange: false,
            sleeping: false,
            aftermathMood: 'none',
            aftermathTimerMs: 0,
            moodTapCount: 0,
            sleepTapCount: 0,
            stackedOnId: null,
            hiddenInSpot: false,
            stageReaction: 'none',
            stageReactionTimerMs: 0,
            bubbleText: '',
            bubbleTimerMs: 0,
            emote: '',
            emoteTimerMs: 0,
            splashTimerMs: 0,
        })
    }

    residents.forEach((res, idx) => {
        const pt = pickWellSpacedPoint(room, occupied, 16)
        occupied.push(pt)
        const inWater = Boolean(getSubmergeZoneAt(room, pt))

        nextActors.push({
            id: res.id,
            name: res.name,
            isPersona: false,
            x: pt.x,
            y: pt.y,
            z: 0,
            vx: 0,
            vy: 0,
            vz: 0,
            targetX: pt.x,
            targetY: pt.y,
            facing: pt.x > 50 ? 'left' : 'right',
            state: 'idle',
            pose: 'normal',
            swingDeg: 0,
            shakeAccum: 0,
            squashX: 1,
            squashY: 1,
            walkPhase: Math.random() * Math.PI * 2,
            idleTimerMs: 4200 + idx * 1800 + Math.random() * 3500,
            spotDwellMs: inWater ? 3200 : 0,
            onsenTowel: inWater && Math.random() < 0.65,
            kotatsuOrange: false,
            sleeping: false,
            aftermathMood: 'none',
            aftermathTimerMs: 0,
            moodTapCount: 0,
            sleepTapCount: 0,
            stackedOnId: null,
            hiddenInSpot: false,
            stageReaction: 'none',
            stageReactionTimerMs: 0,
            bubbleText: '',
            bubbleTimerMs: 0,
            emote: inWater ? '♨️' : '',
            emoteTimerMs: inWater ? 2600 : 0,
            splashTimerMs: 0,
        })
    })

    ipariTownStore.actors = nextActors
    ipariTownStore.mumbleCooldownMs = 2400
    ipariTownStore.timeOfDay = getCurrentTimeOfDay()
    if (!ipariTownStore.weatherByRoom[roomId]) {
        ipariTownStore.weatherByRoom[roomId] = rollRoomWeather(roomId)
    }

    // Empty-room charm: ~70% chance to leave a secret note on the floor!
    if (residents.length === 0) {
        if (!ipariTownStore.floorNotesByRoom[roomId] && Math.random() < 0.72) {
            const pool = getTownResidentPool()
            if (pool.length > 0) {
                const author = pool[Math.floor(Math.random() * pool.length)]
                ipariTownStore.floorNotesByRoom[roomId] = createFloorNote({
                    roomId,
                    author,
                    userName: getActivePersonaName(),
                })
            }
        }
        return
    }

    // Welcome-back / jealous-return reaction based on latest visited character chat!
    const latestChaId = getLatestInteractedChaId()
    const prevChaId = ipariTownStore.data.lastVisitedChaId || ''
    if (latestChaId && latestChaId !== prevChaId) {
        ipariTownStore.data.lastVisitedChaId = latestChaId
        scheduleIpariTownSave()
        const matchingActor = nextActors.find(
            (a) => !a.isPersona && ipariTownStore.data.profiles[a.id]?.chaId === latestChaId
        )
        if (matchingActor) {
            matchingActor.aftermathMood = 'blush'
            matchingActor.aftermathTimerMs = 24000
            matchingActor.emote = '💕'
            matchingActor.emoteTimerMs = 3600
            matchingActor.bubbleText = pickSimpleLine('welcomeBack')
            matchingActor.bubbleTimerMs = 3400
            recordTownActivity(roomId, '💕', `${matchingActor.name}가 방금 채팅한 여운으로 반겨 줌`)
        } else {
            const jealousPinned = nextActors.find(
                (a) => !a.isPersona && ipariTownStore.data.profiles[a.id]?.pinned
            )
            if (jealousPinned) {
                jealousPinned.aftermathMood = Math.random() < 0.5 ? 'sulk' : 'grumpy'
                jealousPinned.aftermathTimerMs = 22000
                jealousPinned.pose = 'jealous'
                jealousPinned.emote = jealousPinned.aftermathMood === 'sulk' ? '🌧️' : '💢'
                jealousPinned.emoteTimerMs = 3600
                jealousPinned.bubbleText = pickSimpleLine('jealousReturn')
                jealousPinned.bubbleTimerMs = 3400
                recordTownActivity(roomId, '💢', `${jealousPinned.name}가 다른 방 다녀온 걸 눈치챔`)
            }
        }
    }

    // If an unviewed huddle is already ready for this room, cluster its participants nicely!
    const existingHuddle = ipariTownStore.huddlesByRoom[roomId]
    if (existingHuddle && !existingHuddle.viewed) {
        gatherActorsForHuddle(existingHuddle)
    } else if (ipariTownStore.data.autoBanterOnEnter && residents.length >= 1) {
        const mode = ipariTownStore.data.autoHuddleMode ?? 'sometimes'
        const key = residents.map((r) => r.id).join(',')
        if (mode !== 'manual' && ipariTownStore.ambienceFetchedRooms[roomId] !== key) {
            ipariTownStore.ambienceFetchedRooms[roomId] = key
            // Stop 100% huddle spam on every room switch: ~35% chance in default 'sometimes' mode!
            const spawnHuddle =
                residents.length >= 2 && (mode === 'always' || Math.random() < 0.35)
            void triggerRoomAmbience(false, undefined, undefined, spawnHuddle)
        }
    }
}

export function shuffleAllRooms(): void {
    distributeResidentsAcrossRooms(true)
    respawnRoomActors(ipariTownStore.data.activeRoomId)
}

export function switchIpariRoom(roomId: IpariRoomId): void {
    if (ipariTownStore.data.activeRoomId === roomId && ipariTownStore.actors.length > 0) return
    clearPendingMutterTimers()
    noteUserInteraction()
    ipariTownStore.data.activeRoomId = roomId
    ipariTownStore.selectedActorId = null
    ipariTownStore.eavesdropSession = null
    delete ipariTownStore.recentlyArrivedRooms[roomId]
    if (ipariTownStore.ambientAudioOn) {
        startIpariAmbienceAudio(roomId)
    }
    scheduleIpariTownSave()
    respawnRoomActors(roomId)
}

function gatherActorsForHuddle(huddle: IpariRoomHuddle): void {
    if (huddle.roomId !== ipariTownStore.data.activeRoomId) return
    const participants = huddle.participantIds
        .map((id) => ipariTownStore.actors.find((a) => a.id === id))
        .filter((a): a is IpariRuntimeActor => Boolean(a && a.state !== 'grabbed'))
    if (participants.length < 2) return

    const room = getIpariRoom(huddle.roomId)
    // Gather around the first participant's comfortable spot
    const anchor = clampPointToRoomWalkable(room, {
        x: Math.max(22, Math.min(78, participants[0].x)),
        y: Math.max(58, Math.min(86, participants[0].y)),
    })

    participants.forEach((actor, idx) => {
        const offsetX =
            participants.length === 2
                ? idx === 0
                    ? -7.5
                    : 7.5
                : idx === 0
                  ? -9.5
                  : idx === 1
                    ? 9.5
                    : 0
        const offsetY = participants.length === 3 && idx === 2 ? -3.5 : 0
        const dest = clampPointToRoomWalkable(room, {
            x: anchor.x + offsetX,
            y: anchor.y + offsetY,
        })
        actor.targetX = dest.x
        actor.targetY = dest.y
        actor.state = 'huddle'
        actor.sleeping = false
        actor.bubbleText = ''
        actor.bubbleTimerMs = 0
        actor.facing = dest.x <= anchor.x ? 'right' : 'left'
    })
}

/**
 * Generates ambient short mumbles + a 2-3 character eavesdrop huddle script in ONE subModel call.
 */
export async function triggerRoomAmbience(
    forceManual = true,
    forcedPairIds?: string[],
    forcedTopic?: string,
    includeHuddle = true
): Promise<void> {
    if (ipariTownStore.banterGenerating) return
    const roomId = ipariTownStore.data.activeRoomId
    const residents = getRoomResidents(roomId)
    if (residents.length === 0) return

    const forcedParticipants = forcedPairIds
        ? forcedPairIds
              .map((id) => residents.find((r) => r.id === id))
              .filter((r): r is IpariResidentProfile => Boolean(r))
        : undefined

    ambienceAbort?.abort()
    const controller = new AbortController()
    ambienceAbort = controller
    ipariTownStore.banterGenerating = true

    try {
        const bundle = await generateRoomAmbienceBundle({
            roomId,
            residents,
            forcedHuddleParticipants: forcedParticipants,
            forcedTopic,
            includeHuddle,
            pairMemories: ipariTownStore.data.pairMemories ?? [],
            signal: controller.signal,
        })
        if (controller.signal.aborted) return

        if (bundle.mumbles.length > 0) {
            ipariTownStore.mumblesByRoom[roomId] = bundle.mumbles
            ipariTownStore.mumbleCooldownMs = 1200
        }
        if (bundle.reactionsByResident && Object.keys(bundle.reactionsByResident).length > 0) {
            mergeResidentReactions(bundle.reactionsByResident)
        }
        if (bundle.huddle) {
            ipariTownStore.huddlesByRoom[roomId] = bundle.huddle
            if (ipariTownStore.data.activeRoomId === roomId) {
                gatherActorsForHuddle(bundle.huddle)
            }
            if (forcedTopic) {
                recordTownActivity(roomId, '💬', `주제 '${forcedTopic.slice(0, 18)}'로 수다 시작`)
            }
        }
    } catch (err) {
        if (!controller.signal.aborted && forceManual) {
            const first = ipariTownStore.actors.find((a) => !a.isPersona)
            if (first) {
                first.bubbleText = `보조모델 오류: ${err instanceof Error ? err.message.slice(0, 46) : '응답 실패'}`
                first.bubbleTimerMs = 4500
                first.emote = '💦'
                first.emoteTimerMs = 4500
            }
        }
    } finally {
        if (ambienceAbort === controller) {
            ipariTownStore.banterGenerating = false
        }
    }
}

export function openEavesdropSession(roomId?: IpariRoomId): void {
    const targetRoom = roomId ?? ipariTownStore.data.activeRoomId
    const huddle = ipariTownStore.huddlesByRoom[targetRoom]
    if (!huddle || huddle.lines.length === 0) return
    clearPendingMutterTimers()
    ipariTownStore.selectedActorId = null
    ipariTownStore.eavesdropSession = {
        huddle,
        currentIndex: 0,
        autoPlay: false,
    }
}

export function advanceEavesdropLine(): boolean {
    const session = ipariTownStore.eavesdropSession
    if (!session) return false
    if (session.currentIndex < session.huddle.lines.length - 1) {
        session.currentIndex += 1
        return true
    }
    closeEavesdropSession()
    return false
}

export function closeEavesdropSession(): void {
    const session = ipariTownStore.eavesdropSession
    if (!session) return
    const huddle = session.huddle
    huddle.viewed = true
    ipariTownStore.eavesdropSession = null
    clearPendingMutterTimers()

    // Log lines into banter history for optional reference
    const newLogs: IpariBanterLine[] = huddle.lines.map((l) => ({
        speakerId: l.speakerId,
        speakerName: l.speakerName,
        targetId: l.listenerId,
        text: l.text,
        pose: l.pose,
        emote: l.emote,
    }))
    ipariTownStore.banterHistory = [...ipariTownStore.banterHistory.slice(-12), ...newLogs]

    // Persist short pair memory so these residents remember past conversations next time!
    if (huddle.participantIds.length >= 2) {
        const pIds = huddle.participantIds.slice(0, 2)
        const pNames = pIds.map((id) => ipariTownStore.data.profiles[id]?.name || id)
        const summary = huddle.memorySummary || huddle.topicHint || '잠깐 수다를 나눔'
        const key = makePairKey(pIds[0], pIds[1])
        const prev = Array.isArray(ipariTownStore.data.pairMemories)
            ? ipariTownStore.data.pairMemories
            : []
        ipariTownStore.data.pairMemories = [
            {
                key,
                participantIds: pIds,
                participantNames: pNames,
                summary,
                roomId: huddle.roomId,
                timestamp: Date.now(),
            },
            ...prev.filter((m) => m.key !== key),
        ].slice(0, 30)
        recordTownActivity(huddle.roomId, '👀', `${pNames.join('·')} — ${summary.slice(0, 22)}`)
        scheduleIpariTownSave()
    }

    const room = getIpariRoom(huddle.roomId)
    const mutterQueue: { actorId: string; text: string }[] = []

    // Apply 8-mood aftermath state immediately, while staggering mutter bubbles sequentially so they NEVER overlap!
    for (const id of huddle.participantIds) {
        const actor = ipariTownStore.actors.find((a) => a.id === id)
        if (!actor) continue
        actor.state = 'idle'
        actor.idleTimerMs = 2000 + Math.random() * 2200
        actor.moodTapCount = 0
        const after = huddle.aftermath[id]
        if (!after) continue

        actor.aftermathMood = after.mood
        actor.aftermathTimerMs = 34000
        if (after.mutter) {
            mutterQueue.push({ actorId: actor.id, text: after.mutter })
        }

        if (after.mood !== 'none') {
            const meta = IPARI_AFTERMATH_META[after.mood]
            actor.pose = meta.pose
            actor.emote = meta.emote
            actor.emoteTimerMs = 5200
        }

        if (after.mood === 'happy' || after.mood === 'smug' || after.mood === 'determined') {
            actor.vz = 0.042
            actor.z = Math.max(actor.z, 0.15)
        } else if (after.mood === 'grumpy') {
            actor.stageReaction = 'fume'
            actor.stageReactionTimerMs = 1200
        } else if (after.mood === 'sulk') {
            actor.stageReaction = 'sulk'
            actor.stageReactionTimerMs = 1400
            // Slump quietly off toward the nearer corner!
            const cornerX = actor.x < 50 ? 15 + Math.random() * 9 : 76 + Math.random() * 9
            const corner = clampPointToRoomWalkable(room, { x: cornerX, y: 78 + Math.random() * 10 })
            actor.targetX = corner.x
            actor.targetY = corner.y
            actor.state = 'walk'
        } else if (after.mood === 'sleepy') {
            actor.sleeping = true
        } else if (after.mood === 'curious') {
            const persona = ipariTownStore.actors.find((a) => a.isPersona)
            if (persona) actor.facing = persona.x >= actor.x ? 'right' : 'left'
        }
    }

    // Display aftermath mutters one at a time (0s, 4.1s, 8.2s) instead of colliding at once
    mutterQueue.forEach((item, idx) => {
        const show = () => {
            if (ipariTownStore.data.activeRoomId !== huddle.roomId || ipariTownStore.eavesdropSession) {
                return
            }
            const actor = ipariTownStore.actors.find((a) => a.id === item.actorId)
            if (!actor || actor.state === 'grabbed') return
            actor.bubbleText = item.text
            actor.bubbleTimerMs = 3600
        }
        if (idx === 0) {
            show()
        } else {
            pendingMutterTimers.push(setTimeout(show, idx * 4100))
        }
    })
    ipariTownStore.mumbleCooldownMs = Math.max(ipariTownStore.mumbleCooldownMs, mutterQueue.length * 4200 + 2000)
    ipariTownStore.huddlesByRoom[huddle.roomId] = null
}

/**
 * Drops ANY user-typed emoji prop (e.g. 💩, 🦖, 🍊, 🍰, 💍) onto the room floor!
 * Chibis walk over with `❗` and react in-character via subModel!
 */
export async function dropCustomPropOnStage(rawEmoji: string, customLabel = ''): Promise<void> {
    const emoji = rawEmoji.trim().slice(0, 8)
    if (!emoji) return
    const roomId = ipariTownStore.data.activeRoomId
    const room = getIpariRoom(roomId)

    // Pick a nice visible spot near center floor
    const spot = clampPointToRoomWalkable(room, {
        x: 34 + Math.random() * 34,
        y: 72 + Math.random() * 14,
    })

    const prop: IpariDroppedProp = {
        id: `prop:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
        roomId,
        emoji,
        label: customLabel.trim() || emoji,
        x: spot.x,
        y: spot.y,
        createdAt: Date.now(),
        expiresAt: Date.now() + 24000,
    }
    ipariTownStore.droppedProps = [
        ...ipariTownStore.droppedProps.filter((p) => p.roomId !== roomId),
        prop,
    ]
    noteUserInteraction()

    // Make non-grabbed residents in the room notice the dropped emoji and walk over!
    const roomActors = ipariTownStore.actors.filter((a) => !a.isPersona && a.state !== 'grabbed')
    roomActors.forEach((actor, idx) => {
        actor.sleeping = false
        actor.hiddenInSpot = false
        clearStackForActor(actor.id)
        actor.emote = '❗'
        actor.emoteTimerMs = 2000
        actor.vz = 0.036
        actor.z = Math.max(actor.z, 0.15)
        const offset = (idx % 2 === 0 ? -1 : 1) * (8 + Math.floor(idx / 2) * 5)
        const dest = clampPointToRoomWalkable(room, {
            x: spot.x + offset,
            y: spot.y + (idx === 2 ? -4 : 1.5),
        })
        actor.targetX = dest.x
        actor.targetY = dest.y
        actor.facing = spot.x >= actor.x ? 'right' : 'left'
        actor.state = 'walk'
    })

    // Cute mini RPS showdown when 2+ residents scramble for the same dropped item!
    if (roomActors.length >= 2) {
        const showdown = rollRpsShowdown(
            roomId,
            emoji,
            roomActors.slice(0, 3).map((a) => a.id)
        )
        if (showdown) {
            ipariTownStore.rpsShowdown = showdown
            const winner = roomActors.find((a) => a.id === showdown.winnerId)
            if (winner) {
                winner.aftermathMood = 'smug'
                winner.aftermathTimerMs = 15000
                recordTownActivity(roomId, emoji, `${winner.name}가 ${prop.label} 가위바위보 승리!`)
            }
            for (const loserId of showdown.loserIds) {
                const loser = roomActors.find((a) => a.id === loserId)
                if (loser) {
                    loser.aftermathMood = 'sulk'
                    loser.aftermathTimerMs = 14000
                }
            }
        }
    }

    const residents = getRoomResidents(roomId)
    if (residents.length === 0 || ipariTownStore.propReacting) return
    ipariTownStore.propReacting = true
    try {
        const reactions = await generatePropReactionLines({
            roomId,
            residents,
            emoji,
            label: customLabel.trim() || emoji,
        })
        reactions.forEach((line, idx) => {
            const timerId = setTimeout(() => {
                if (ipariTownStore.data.activeRoomId !== roomId) return
                const actor = ipariTownStore.actors.find((a) => a.id === line.speakerId)
                if (!actor || actor.state === 'grabbed') return
                actor.bubbleText = line.text
                actor.bubbleTimerMs = 3400
                actor.pose = line.pose
                actor.emote = line.emote || (line.reaction !== 'none' ? IPARI_REACTION_META[line.reaction].emote : '')
                actor.emoteTimerMs = 3800
                actor.stageReaction = line.reaction
                actor.stageReactionTimerMs = 1150
                if (line.reaction === 'shock' || line.reaction === 'happy' || line.reaction === 'sparkle') {
                    actor.vz = 0.044
                    actor.z = Math.max(actor.z, 0.15)
                }
            }, idx * 3600)
            pendingMutterTimers.push(timerId)
        })
    } catch (err) {
        const first = roomActors[0]
        if (first) {
            first.bubbleText = `${emoji}?! (${err instanceof Error ? err.message.slice(0, 32) : '반응 오류'})`
            first.bubbleTimerMs = 3600
        }
    } finally {
        ipariTownStore.propReacting = false
    }
}

export async function givePropDirectlyToActor(
    targetId: string,
    rawEmoji: string,
    customLabel = ''
): Promise<void> {
    noteUserInteraction()
    const emoji = rawEmoji.trim().slice(0, 8)
    if (!emoji) return
    const roomId = ipariTownStore.data.activeRoomId
    const target = ipariTownStore.data.profiles[targetId]
    if (!target || target.kind === 'persona') return
    const bystanders = getRoomResidents(roomId).filter((r) => r.id !== targetId)
    if (ipariTownStore.propReacting) return

    const actor = ipariTownStore.actors.find((a) => a.id === targetId)
    if (actor) {
        actor.hiddenInSpot = false
        actor.sleeping = false
        actor.emote = emoji
        actor.emoteTimerMs = 3000
        actor.vz = 0.044
        actor.z = Math.max(actor.z, 0.15)
    }
    recordTownActivity(roomId, emoji, `${target.name}에게 직접 ${customLabel || emoji} 건네줌`)

    ipariTownStore.propReacting = true
    try {
        const reactions = await generateDirectGiftReaction({
            roomId,
            target,
            bystanders,
            emoji,
            label: customLabel.trim() || emoji,
        })
        reactions.forEach((line, idx) => {
            const timerId = setTimeout(() => {
                if (ipariTownStore.data.activeRoomId !== roomId) return
                const a = ipariTownStore.actors.find((x) => x.id === line.speakerId)
                if (!a || a.state === 'grabbed') return
                a.bubbleText = line.text
                a.bubbleTimerMs = 3600
                a.pose = line.pose
                a.emote = line.emote
                a.emoteTimerMs = 3600
                a.stageReaction = line.reaction
                a.stageReactionTimerMs = 1100
                if (idx > 0) {
                    a.aftermathMood = 'grumpy'
                    a.aftermathTimerMs = 18000
                }
            }, idx * 3800)
            pendingMutterTimers.push(timerId)
        })
    } catch {
        if (actor) {
            actor.bubbleText = `${emoji}! 고마워.`
            actor.bubbleTimerMs = 2800
        }
    } finally {
        ipariTownStore.propReacting = false
    }
}

export async function triggerTopicHuddle(topic: string): Promise<void> {
    noteUserInteraction()
    const clean = topic.trim()
    if (!clean) return
    const residents = getActiveRoomResidents()
    if (residents.length === 0) return
    await triggerRoomAmbience(true, undefined, clean, residents.length >= 2)
}

export function rubActorHead(actorId: string): void {
    noteUserInteraction()
    const actor = ipariTownStore.actors.find((a) => a.id === actorId)
    if (!actor || actor.isPersona) return
    actor.sleeping = false
    actor.hiddenInSpot = false
    actor.moodTapCount = 0
    actor.sleepTapCount = 0
    actor.aftermathMood = Math.random() < 0.55 ? 'blush' : 'happy'
    actor.aftermathTimerMs = 24000
    actor.pose = actor.aftermathMood === 'happy' ? 'happy' : 'normal'
    actor.stageReaction = 'blush'
    actor.stageReactionTimerMs = 1100
    actor.emote = actor.aftermathMood === 'blush' ? '💕' : '🌸'
    actor.emoteTimerMs = 3000
    actor.bubbleText = pickSimpleLine('headRub')
    actor.bubbleTimerMs = 3100
    actor.vz = 0.036
    actor.z = Math.max(actor.z, 0.12)
}

export function grabIpariActor(actorId: string): void {
    noteUserInteraction()
    const actor = ipariTownStore.actors.find((a) => a.id === actorId)
    if (!actor) return
    clearStackForActor(actorId)
    actor.hiddenInSpot = false
    actor.state = 'grabbed'
    actor.pose = 'dangling'
    actor.sleeping = false
    actor.kotatsuOrange = false
    actor.onsenTowel = false
    actor.z = 5.5
    actor.vx = 0
    actor.vy = 0
    actor.vz = 0
    actor.shakeAccum = 0
    actor.emote = '❗'
    actor.emoteTimerMs = 2200
    if (!actor.isPersona) {
        actor.bubbleText = pickBasicReactionLine({
            actorId: actor.id,
            situation: 'grab',
            roomId: ipariTownStore.data.activeRoomId,
            mood: actor.aftermathMood,
            customSet: ipariTownStore.reactionsByResident[actor.id],
        })
        actor.bubbleTimerMs = 2900
    }
}

export function dragIpariActor(actorId: string, nextFootX: number, nextFootY: number): void {
    const actor = ipariTownStore.actors.find((a) => a.id === actorId)
    if (!actor || actor.state !== 'grabbed') return
    const dx = nextFootX - actor.x
    actor.swingDeg = Math.max(-28, Math.min(28, dx * 6.5))
    actor.shakeAccum += Math.abs(dx)
    if (actor.shakeAccum > 58 && actor.emote !== '💫') {
        actor.emote = '💫'
        actor.emoteTimerMs = 2800
        if (!actor.isPersona) {
            actor.bubbleText = pickBasicReactionLine({
                actorId: actor.id,
                situation: 'dizzy',
                roomId: ipariTownStore.data.activeRoomId,
                mood: actor.aftermathMood,
                customSet: ipariTownStore.reactionsByResident[actor.id],
            })
            actor.bubbleTimerMs = 2700
        }
    }
    if (Math.abs(dx) > 0.3) {
        actor.facing = dx > 0 ? 'right' : 'left'
    }
    actor.x = Math.max(5, Math.min(95, nextFootX))
    actor.y = Math.max(35, Math.min(96, nextFootY))
}

export function releaseIpariActor(actorId: string): void {
    const actor = ipariTownStore.actors.find((a) => a.id === actorId)
    if (!actor || actor.state !== 'grabbed') return
    const roomId = ipariTownStore.data.activeRoomId
    const room = getIpariRoom(roomId)
    const snapped = clampPointToRoomWalkable(room, { x: actor.x, y: actor.y })
    // 1) Cute Chibi Tower Stacking: drop chibi A right over chibi B's head!
    let stacked = false
    if (!actor.isPersona) {
        const headHost = ipariTownStore.actors.find(
            (other) =>
                !other.isPersona &&
                other.id !== actor.id &&
                other.state !== 'grabbed' &&
                !other.hiddenInSpot &&
                Math.abs(other.x - actor.x) < 11 &&
                actor.y <= other.y - 4 &&
                actor.y >= other.y - room.baseChibiHeightPct - 8
        )
        if (headHost) {
            stacked = true
            actor.stackedOnId = headHost.id
            actor.x = headHost.x
            actor.y = headHost.y
            actor.z = 0
            actor.vz = 0
            actor.state = 'idle'
            actor.pose = 'happy'
            actor.emote = '✨'
            actor.emoteTimerMs = 2400
            headHost.emote = '💦'
            headHost.emoteTimerMs = 2600
            headHost.stageReaction = 'sweat'
            headHost.stageReactionTimerMs = 900

            const depth = getStackChainDepth(actor)
            if (depth >= 3) {
                setTimeout(() => collapseStackFrom(headHost.id, roomId), 1200)
                recordTownActivity(roomId, '🎪', `${actor.name}까지 3단 탑 완성! 곧 무너질 듯`)
            } else {
                actor.bubbleText = pickSimpleLine('stackTop')
                actor.bubbleTimerMs = 2600
                headHost.bubbleText = ''
                recordTownActivity(roomId, '🧺', `${actor.name}가 ${headHost.name} 머리 위에 얹힘`)
            }
        }
    }

    if (stacked) return

    actor.x = snapped.x
    actor.y = snapped.y
    actor.targetX = snapped.x
    actor.targetY = snapped.y
    actor.state = 'falling'
    actor.vz = -0.02
    actor.swingDeg = 0
    actor.spotDwellMs = 0

    // 2) Forced Pair Matching Gimmick: dropping chibi A right next to chibi B sparks an instant 2-person huddle!
    let sparkedHuddle = false
    if (!actor.isPersona) {
        const nearbyPeer = ipariTownStore.actors.find(
            (other) =>
                !other.isPersona &&
                other.id !== actor.id &&
                other.state !== 'grabbed' &&
                !other.hiddenInSpot &&
                Math.hypot(other.x - snapped.x, other.y - snapped.y) < 16
        )
        if (nearbyPeer) {
            sparkedHuddle = true
            nearbyPeer.emote = '❗'
            nearbyPeer.emoteTimerMs = 1800
            nearbyPeer.vz = 0.036
            nearbyPeer.z = Math.max(nearbyPeer.z, 0.15)
            nearbyPeer.facing = actor.x >= nearbyPeer.x ? 'right' : 'left'
            actor.facing = nearbyPeer.x >= actor.x ? 'right' : 'left'
            void triggerRoomAmbience(true, [actor.id, nearbyPeer.id], undefined, true)
        } else {
            const landedInWater = Boolean(getSubmergeZoneAt(room, snapped))
            actor.bubbleText = pickBasicReactionLine({
                actorId: actor.id,
                situation: landedInWater ? 'onsenSplash' : 'drop',
                roomId,
                mood: actor.aftermathMood,
                customSet: ipariTownStore.reactionsByResident[actor.id],
            })
            actor.bubbleTimerMs = 2600
        }
    }
    if (sparkedHuddle) {
        actor.bubbleText = ''
        actor.bubbleTimerMs = 0
    }
}

export function tapIpariActor(actorId: string): void {
    noteUserInteraction()
    const actor = ipariTownStore.actors.find((a) => a.id === actorId)
    if (!actor) return

    // Persona triple-tap calls residents to race for seats next to the user!
    if (actor.isPersona) {
        const now = Date.now()
        personaTapCount = now - lastPersonaTapAt < 1800 ? personaTapCount + 1 : 1
        lastPersonaTapAt = now
        if (personaTapCount >= 3) {
            personaTapCount = 0
            const roomId = ipariTownStore.data.activeRoomId
            const room = getIpariRoom(roomId)
            const rivals = ipariTownStore.actors.filter((a) => !a.isPersona && a.state !== 'grabbed')
            rivals.forEach((r, idx) => {
                clearStackForActor(r.id)
                r.hiddenInSpot = false
                r.sleeping = false
                const offsetX = idx === 0 ? -9 : idx === 1 ? 9 : idx % 2 === 0 ? -15 : 15
                const dest = clampPointToRoomWalkable(room, { x: actor.x + offsetX, y: actor.y })
                r.targetX = dest.x
                r.targetY = dest.y
                r.state = 'walk'
                r.aftermathMood = idx === 0 ? 'determined' : 'grumpy'
                r.aftermathTimerMs = 15000
                r.emote = idx === 0 ? '🔥' : '💢'
                r.emoteTimerMs = 2600
                if (idx === 0) {
                    r.bubbleText = pickSimpleLine('seatWin')
                    r.bubbleTimerMs = 2800
                } else if (idx === 1) {
                    r.bubbleText = ''
                }
            })
            if (rivals.length >= 2) {
                recordTownActivity(roomId, '🏃', `유저 양옆 자리 쟁탈전 발발!`)
            }
            return
        }
    }

    // Found a hiding chibi!
    if (actor.hiddenInSpot) {
        actor.hiddenInSpot = false
        actor.stageReaction = 'shock'
        actor.stageReactionTimerMs = 950
        actor.vz = 0.048
        actor.z = 0.25
        actor.emote = '❗'
        actor.emoteTimerMs = 2600
        actor.bubbleText = pickSimpleLine('hideFound')
        actor.bubbleTimerMs = 3000
        recordTownActivity(ipariTownStore.data.activeRoomId, '🫣', `숨바꼭질하던 ${actor.name} 발견!`)
        return
    }

    // If this actor is currently in an active unviewed huddle, tapping them opens Eavesdrop Focus Mode!
    const roomId = ipariTownStore.data.activeRoomId
    const huddle = ipariTownStore.huddlesByRoom[roomId]
    if (huddle && !huddle.viewed && huddle.participantIds.includes(actorId)) {
        openEavesdropSession(roomId)
        return
    }

    // Gentle 1st tap while sleeping = eavesdrop sleep talk without waking!
    if (!actor.isPersona && actor.sleeping && actor.sleepTapCount === 0) {
        actor.sleepTapCount = 1
        ipariTownStore.selectedActorId = actorId
        actor.emote = '💤'
        actor.emoteTimerMs = 2600
        actor.bubbleText = pickSimpleLine('sleepTalk')
        actor.bubbleTimerMs = 3000
        return
    }

    ipariTownStore.selectedActorId = actorId
    const wasSleeping = actor.sleeping
    actor.sleeping = false
    actor.sleepTapCount = 0
    actor.kotatsuOrange = false
    actor.vz = 0.044
    actor.z = Math.max(actor.z, 0.25)
    actor.state = 'hop'
    actor.squashX = 0.91
    actor.squashY = 1.11

    // Interactive Mood Cheering Gimmick: tapping a sulking/grumpy resident cheers them up!
    if (!actor.isPersona && (actor.aftermathMood === 'sulk' || actor.aftermathMood === 'grumpy')) {
        actor.moodTapCount += 1
        const threshold = actor.aftermathMood === 'sulk' ? 1 : 2
        if (actor.moodTapCount >= threshold) {
            const resolvedMood: IpariAftermathMood = Math.random() < 0.5 ? 'blush' : 'happy'
            actor.aftermathMood = resolvedMood
            actor.aftermathTimerMs = 22000
            actor.moodTapCount = 0
            actor.pose = resolvedMood === 'happy' ? 'happy' : 'normal'
            actor.emote = resolvedMood === 'happy' ? '🌸' : '💕'
            actor.emoteTimerMs = 2800
            actor.bubbleText = pickBasicReactionLine({
                actorId: actor.id,
                situation: 'comfort',
                roomId,
                mood: resolvedMood,
            })
            actor.bubbleTimerMs = 3100
            return
        }
    }

    actor.pose = actor.aftermathMood === 'grumpy' ? 'jealous' : 'happy'
    actor.emote = wasSleeping ? '❗' : actor.isPersona ? '✨' : '❤️'
    actor.emoteTimerMs = 2200
    if (!actor.isPersona) {
        actor.bubbleText = pickBasicReactionLine({
            actorId: actor.id,
            situation: wasSleeping ? 'wake' : 'pat',
            roomId,
            mood: actor.aftermathMood,
            customSet: ipariTownStore.reactionsByResident[actor.id],
        })
        actor.bubbleTimerMs = 2800
    }
}

export function movePersonaToStagePoint(pt: IpariPoint): void {
    noteUserInteraction()
    const roomId = ipariTownStore.data.activeRoomId
    const room = getIpariRoom(roomId)
    const clamped = clampPointToRoomWalkable(room, pt)
    const persona = ipariTownStore.actors.find((a) => a.isPersona)
    if (!persona) return
    persona.targetX = clamped.x
    persona.targetY = clamped.y
    persona.facing = clamped.x >= persona.x ? 'right' : 'left'
    persona.state = 'walk'

    // Curious / determined residents subtly notice and drift toward the user!
    for (const actor of ipariTownStore.actors) {
        if (actor.isPersona || actor.state === 'grabbed' || actor.state === 'huddle') continue
        if (actor.aftermathMood === 'curious' || actor.aftermathMood === 'determined') {
            const dist = Math.hypot(actor.x - clamped.x, actor.y - clamped.y)
            if (dist > 14 && dist < 70 && Math.random() < 0.72) {
                const offsetX = actor.x < clamped.x ? -10 : 10
                const followPt = clampPointToRoomWalkable(room, {
                    x: clamped.x + offsetX,
                    y: clamped.y + (Math.random() - 0.5) * 4,
                })
                actor.targetX = followPt.x
                actor.targetY = followPt.y
                actor.state = 'walk'
            }
        }
    }

    // "Caught talking about user!" reaction if persona walks right next to huddling chibis
    const huddle = ipariTownStore.huddlesByRoom[roomId]
    if (huddle && !huddle.viewed) {
        const huddleActors = huddle.participantIds
            .map((id) => ipariTownStore.actors.find((a) => a.id === id))
            .filter((a): a is IpariRuntimeActor => Boolean(a))
        const closeToHuddle = huddleActors.some(
            (a) => Math.hypot(a.x - clamped.x, a.y - clamped.y) < 12
        )
        if (closeToHuddle) {
            huddleActors.forEach((a, idx) => {
                a.vz = 0.036
                a.z = Math.max(a.z, 0.12)
                a.emote = '❗'
                a.emoteTimerMs = 1700
                if (idx === 0) {
                    a.bubbleText = pickBasicReactionLine({
                        actorId: a.id,
                        situation: 'caught',
                        roomId,
                    })
                    a.bubbleTimerMs = 2600
                }
            })
        }
    }
}

/**
 * Advances calm, cozy 60fps Shimeji physics, ambient mumbles, room-specific gimmicks,
 * and Animal-Crossing style aftermath moods.
 */
export function stepIpariTownSimulation(dtMs: number): void {
    const dt = Math.min(50, Math.max(4, dtMs))
    const roomId = ipariTownStore.data.activeRoomId
    const room = getIpariRoom(roomId)
    const actors = ipariTownStore.actors
    const now = Date.now()

    // Expire old dropped props & RPS showdown
    if (ipariTownStore.droppedProps.some((p) => p.expiresAt <= now)) {
        ipariTownStore.droppedProps = ipariTownStore.droppedProps.filter((p) => p.expiresAt > now)
    }
    if (ipariTownStore.rpsShowdown && ipariTownStore.rpsShowdown.expiresAt <= now) {
        ipariTownStore.rpsShowdown = null
    }

    const anyoneSpeaking = actors.some((a) => Boolean(a.bubbleText))

    // 0-A. Idle Check-in Gimmick (after 90s without tapping, someone walks over to check on you!)
    if (
        !idleCheckSentThisPeriod &&
        !ipariTownStore.eavesdropSession &&
        !anyoneSpeaking &&
        now - lastUserInteractionAt > 90000
    ) {
        const persona = actors.find((a) => a.isPersona)
        const helper = actors.find((a) => !a.isPersona && a.state !== 'grabbed' && !a.hiddenInSpot)
        if (persona && helper) {
            idleCheckSentThisPeriod = true
            const dest = clampPointToRoomWalkable(room, {
                x: persona.x + (helper.x < persona.x ? -9 : 9),
                y: persona.y,
            })
            helper.targetX = dest.x
            helper.targetY = dest.y
            helper.state = 'walk'
            helper.emote = '👀'
            helper.emoteTimerMs = 3400
            helper.bubbleText = pickSimpleLine('idleCheck')
            helper.bubbleTimerMs = 3800
        }
    }

    // 0-B. Periodic Room-Specific Mini Happenings (zero API calls!)
    miniHappeningCooldownMs -= dt
    if (miniHappeningCooldownMs <= 0 && !ipariTownStore.eavesdropSession && !anyoneSpeaking) {
        miniHappeningCooldownMs = 24000 + Math.random() * 16000
        const free = actors.filter((a) => !a.isPersona && a.state !== 'grabbed' && !a.stackedOnId && !a.hiddenInSpot)
        if (roomId === 'starry_onsen') {
            const bathers = free.filter((a) => Boolean(getSubmergeZoneAt(room, { x: a.x, y: a.y })))
            if (bathers.length >= 2) {
                const [atk, hit] = bathers
                atk.splashTimerMs = 700
                atk.emote = '💦'
                atk.emoteTimerMs = 2600
                atk.bubbleText = pickSimpleLine('waterAttack')
                atk.bubbleTimerMs = 3000
                hit.stageReaction = 'shock'
                hit.stageReactionTimerMs = 950
                hit.emote = '💢'
                hit.emoteTimerMs = 2800
                hit.aftermathMood = 'grumpy'
                hit.aftermathTimerMs = 15000
                recordTownActivity(roomId, '💦', `${atk.name}가 ${hit.name}에게 물장구 공격!`)
            }
        } else if (roomId === 'kotatsu_lounge') {
            const sleeper = free.find((a) => a.sleeping)
            const neighbor = free.find((a) => !a.sleeping && a.id !== sleeper?.id)
            if (sleeper && neighbor) {
                neighbor.sleeping = true
                neighbor.aftermathMood = 'sleepy'
                neighbor.aftermathTimerMs = 18000
                neighbor.emote = '💤'
                neighbor.emoteTimerMs = 3200
                recordTownActivity(roomId, '💤', `${sleeper.name} 졸음이 ${neighbor.name}에게 전염됨`)
            }
        } else if (roomId === 'sakura_garden' && free.length >= 2) {
            const [p1, p2] = free
            p1.vz = 0.044
            p1.z = 0.12
            p1.state = 'hop'
            p1.aftermathMood = 'smug'
            p1.aftermathTimerMs = 14000
            p1.emote = '🌸'
            p1.emoteTimerMs = 2800
            p2.vz = 0.04
            p2.z = 0.12
            p2.state = 'hop'
            p2.aftermathMood = 'sulk'
            p2.aftermathTimerMs = 14000
            p2.emote = '🌧️'
            p2.emoteTimerMs = 2800
            recordTownActivity(roomId, '🌸', `${p1.name}가 꽃잎 잡기 시합에서 ${p2.name}를 이김`)
        } else if (free.length >= 1 && Math.random() < 0.28) {
            // Hide-and-seek gimmick!
            const hider = free[Math.floor(Math.random() * free.length)]
            hider.hiddenInSpot = true
            hider.emote = '…'
            hider.emoteTimerMs = 4000
            recordTownActivity(roomId, '🫣', `${hider.name}가 어딘가에 쏙 숨음`)
        }
    }

    // 0-C. Periodic Secret Treasure Gift left near the user!
    treasureDropCooldownMs -= dt
    if (treasureDropCooldownMs <= 0 && ipariTownStore.treasureGifts.filter((g) => g.roomId === roomId).length === 0) {
        treasureDropCooldownMs = 68000 + Math.random() * 28000
        const giver = actors.find((a) => !a.isPersona && a.state !== 'grabbed' && !a.hiddenInSpot)
        const persona = actors.find((a) => a.isPersona)
        if (giver && persona) {
            const gx = Math.max(12, Math.min(88, persona.x + (Math.random() < 0.5 ? -8 : 8)))
            const gy = Math.max(66, Math.min(92, persona.y + 1))
            const gift = createTreasureGift({
                roomId,
                fromActorId: giver.id,
                fromActorName: giver.name,
                x: gx,
                y: gy,
            })
            ipariTownStore.treasureGifts = [...ipariTownStore.treasureGifts, gift]
            recordTownActivity(roomId, '🎁', `${giver.name}가 몰래 선물을 놓고 감`)
        }
    }

    // 0-D. Periodic Neighbor Room Visit (quietly strolls over to another room!)
    roamVisitCooldownMs -= dt
    if (roamVisitCooldownMs <= 0 && !ipariTownStore.eavesdropSession) {
        roamVisitCooldownMs = 56000 + Math.random() * 24000
        const currentIds = ipariTownStore.roomAssignments[roomId]
        const activeHuddleNow = ipariTownStore.huddlesByRoom[roomId]
        const wanderId = currentIds.find(
            (id) =>
                !(activeHuddleNow && !activeHuddleNow.viewed && activeHuddleNow.participantIds.includes(id))
        )
        const destRooms = IPARI_ROOMS.map((r) => r.id).filter(
            (rid) => rid !== roomId && (ipariTownStore.roomAssignments[rid]?.length ?? 0) < 3
        )
        if (wanderId && currentIds.length >= 2 && destRooms.length > 0) {
            const destRoom = destRooms[Math.floor(Math.random() * destRooms.length)]
            const prof = ipariTownStore.data.profiles[wanderId]
            ipariTownStore.roomAssignments[roomId] = currentIds.filter((id) => id !== wanderId)
            ipariTownStore.roomAssignments[destRoom] = [
                ...(ipariTownStore.roomAssignments[destRoom] ?? []),
                wanderId,
            ]
            ipariTownStore.actors = ipariTownStore.actors.filter((a) => a.id !== wanderId)
            clearStackForActor(wanderId)
            ipariTownStore.recentlyArrivedRooms[destRoom] = Date.now()
            recordTownActivity(
                destRoom,
                '🚶',
                `${prof?.name || '주민'}가 ${getIpariRoom(destRoom).name} 쪽으로 마실 감`
            )
        }
    }

    // 1. Calm ambient mumbles ("혼잣말 쫑알쫑알", zero extra API calls! Only 1 bubble at a time to prevent overlap)
    const activeHuddle = ipariTownStore.huddlesByRoom[roomId]
    const mumblePool = ipariTownStore.mumblesByRoom[roomId] ?? []
    if (!ipariTownStore.eavesdropSession && mumblePool.length > 0 && !anyoneSpeaking) {
        ipariTownStore.mumbleCooldownMs -= dt
        if (ipariTownStore.mumbleCooldownMs <= 0) {
            const eligible = actors.filter(
                (a) =>
                    !a.isPersona &&
                    a.state !== 'grabbed' &&
                    !a.bubbleText &&
                    !(activeHuddle && !activeHuddle.viewed && activeHuddle.participantIds.includes(a.id))
            )
            if (eligible.length > 0) {
                const chosenActor = eligible[Math.floor(Math.random() * eligible.length)]
                const matchingMumbles = mumblePool.filter((m) => m.speakerId === chosenActor.id)
                const pick =
                    matchingMumbles.length > 0
                        ? matchingMumbles[Math.floor(Math.random() * matchingMumbles.length)]
                        : undefined
                if (pick) {
                    chosenActor.bubbleText = pick.text
                    chosenActor.bubbleTimerMs = 3600
                    if (pick.emote && !chosenActor.emote) {
                        chosenActor.emote = pick.emote
                        chosenActor.emoteTimerMs = 3600
                    }
                }
            }
            ipariTownStore.mumbleCooldownMs = 6400 + Math.random() * 4800
        }
    }

    // 2. Step each actor's calm physics & room-specific gimmicks
    for (const actor of actors) {
        if (actor.bubbleTimerMs > 0) {
            actor.bubbleTimerMs = Math.max(0, actor.bubbleTimerMs - dt)
            if (actor.bubbleTimerMs === 0) {
                actor.bubbleText = ''
                if (actor.pose !== 'normal' && actor.state !== 'grabbed' && actor.aftermathMood === 'none') {
                    actor.pose = 'normal'
                }
            }
        }
        if (actor.emoteTimerMs > 0) {
            actor.emoteTimerMs = Math.max(0, actor.emoteTimerMs - dt)
            if (actor.emoteTimerMs === 0) actor.emote = ''
        }
        if (actor.splashTimerMs > 0) {
            actor.splashTimerMs = Math.max(0, actor.splashTimerMs - dt)
        }
        if (actor.stageReactionTimerMs > 0) {
            actor.stageReactionTimerMs = Math.max(0, actor.stageReactionTimerMs - dt)
            if (actor.stageReactionTimerMs === 0) actor.stageReaction = 'none'
        }
        if (actor.aftermathTimerMs > 0) {
            actor.aftermathTimerMs = Math.max(0, actor.aftermathTimerMs - dt)
            if (actor.aftermathTimerMs === 0) {
                actor.aftermathMood = 'none'
                if (actor.state !== 'grabbed') actor.pose = 'normal'
            }
        }

        actor.squashX += (1 - actor.squashX) * Math.min(1, dt * 0.015)
        actor.squashY += (1 - actor.squashY) * Math.min(1, dt * 0.015)

        if (actor.state === 'grabbed') {
            actor.swingDeg *= Math.pow(0.92, dt / 16)
            continue
        }

        // Stacked piggyback riders follow their host's head position smoothly!
        if (actor.stackedOnId) {
            const host = actors.find((a) => a.id === actor.stackedOnId)
            if (host && host.state !== 'grabbed') {
                actor.x = host.x
                actor.y = host.y
                actor.z = host.z + room.baseChibiHeightPct * 0.62
                actor.facing = host.facing
                continue
            }
            actor.stackedOnId = null
            actor.state = 'falling'
            actor.vz = -0.02
        }

        if (actor.hiddenInSpot) {
            continue
        }

        // Vertical gravity & landing bounce
        if (actor.z > 0 || actor.vz !== 0 || actor.state === 'falling' || actor.state === 'hop') {
            actor.z += actor.vz * dt
            actor.vz -= 0.00018 * dt
            if (actor.z <= 0) {
                const impactSpeed = Math.abs(actor.vz)
                actor.z = 0
                actor.vz = 0
                actor.squashX = 1.12
                actor.squashY = 0.88
                const subZone = getSubmergeZoneAt(room, { x: actor.x, y: actor.y })
                if (subZone && impactSpeed > 0.025) {
                    actor.splashTimerMs = 700
                    actor.emote = '♨️'
                    actor.emoteTimerMs = 2800
                }
                if (actor.state === 'falling' || actor.state === 'hop') {
                    actor.state = 'idle'
                    actor.pose =
                        actor.aftermathMood !== 'none'
                            ? IPARI_AFTERMATH_META[actor.aftermathMood].pose
                            : 'normal'
                    actor.idleTimerMs = 4500 + Math.random() * 4500
                }
            }
        }

        // Walk toward destination (for both normal walk and gathering into a huddle!)
        if (actor.state === 'walk' || actor.state === 'huddle') {
            const dx = actor.targetX - actor.x
            const dy = actor.targetY - actor.y
            const dist = Math.hypot(dx, dy)
            const moodSpeed =
                actor.aftermathMood !== 'none'
                    ? IPARI_AFTERMATH_META[actor.aftermathMood].speedMult
                    : 1
            const speedPctPerMs = (actor.isPersona ? 0.018 : 0.0074) * moodSpeed
            if (dist <= speedPctPerMs * dt + 0.35) {
                const wasSubmerged = Boolean(getSubmergeZoneAt(room, { x: actor.x, y: actor.y }))
                actor.x = actor.targetX
                actor.y = actor.targetY
                const nowSubmerged = Boolean(getSubmergeZoneAt(room, { x: actor.x, y: actor.y }))
                if (!wasSubmerged && nowSubmerged) {
                    actor.splashTimerMs = 700
                    actor.emote = '♨️'
                    actor.emoteTimerMs = 2800
                }
                if (!nowSubmerged) actor.onsenTowel = false
                actor.spotDwellMs = 0
                if (actor.state === 'walk') {
                    actor.state = 'idle'
                    actor.idleTimerMs = 5600 + Math.random() * 6800
                } else {
                    // Stay parked in huddle facing peer
                    const huddle = ipariTownStore.huddlesByRoom[roomId]
                    if (huddle) {
                        const peerId = huddle.participantIds.find((id) => id !== actor.id)
                        const peer = actors.find((a) => a.id === peerId)
                        if (peer) actor.facing = peer.x >= actor.x ? 'right' : 'left'
                    }
                }
            } else {
                const step = speedPctPerMs * dt
                actor.x += (dx / dist) * step
                actor.y += (dy / dist) * step
                actor.facing = dx >= 0 ? 'right' : 'left'
                actor.walkPhase += dt * 0.011
                actor.sleeping = false
                actor.kotatsuOrange = false
                actor.spotDwellMs = 0
            }
            continue
        }

        // Idle dwell: trigger charming room-specific gimmicks!
        if (!actor.isPersona && actor.state === 'idle') {
            actor.spotDwellMs += dt

            // 1) Onsen towel & blush after soaking, dizzy exit after long soak
            const inOnsen = Boolean(getSubmergeZoneAt(room, { x: actor.x, y: actor.y }))
            if (inOnsen) {
                if (actor.spotDwellMs > 4200 && !actor.onsenTowel) {
                    actor.onsenTowel = true
                }
                if (actor.spotDwellMs > 22000) {
                    actor.onsenTowel = false
                    actor.emote = '💫'
                    actor.emoteTimerMs = 3000
                    if (!actors.some((a) => Boolean(a.bubbleText))) {
                        actor.bubbleText = pickBasicReactionLine({
                            actorId: actor.id,
                            situation: 'onsenExit',
                            roomId,
                        })
                        actor.bubbleTimerMs = 3200
                    }
                    const deckPt = clampPointToRoomWalkable(room, { x: 20, y: 76 })
                    actor.targetX = deckPt.x
                    actor.targetY = deckPt.y
                    actor.state = 'walk'
                    continue
                }
            } else {
                actor.onsenTowel = false
            }

            // 2) Kotatsu cozy orange on head / sleepy doze
            if (
                roomId === 'kotatsu_lounge' &&
                actor.x > 50 &&
                actor.x < 81 &&
                actor.y > 56 &&
                actor.y < 76
            ) {
                if (actor.spotDwellMs > 5500 && !actor.kotatsuOrange && !actor.sleeping) {
                    if (Math.random() < 0.5) actor.kotatsuOrange = true
                    else actor.sleeping = true
                }
            }

            // 3) Mood-driven autonomous wandering & cute idle gimmicks!
            actor.idleTimerMs -= dt
            if (actor.idleTimerMs <= 0) {
                const mood = actor.aftermathMood
                if (mood === 'sleepy') {
                    actor.sleeping = true
                    actor.idleTimerMs = 7000 + Math.random() * 4000
                    continue
                }
                if (mood === 'sulk') {
                    // Prefer staying quietly near the corner
                    actor.pose = 'jealous'
                    actor.stageReaction = 'sulk'
                    actor.stageReactionTimerMs = 1100
                    actor.idleTimerMs = 6000 + Math.random() * 4000
                    continue
                }
                if (mood === 'grumpy' && Math.random() < 0.42) {
                    actor.stageReaction = 'fume'
                    actor.stageReactionTimerMs = 950
                    actor.idleTimerMs = 4200 + Math.random() * 3200
                    continue
                }
                const hopChance =
                    mood === 'happy' || mood === 'smug' || mood === 'determined' ? 0.34 : 0.22
                const roll = Math.random()
                if (roll < hopChance && actor.z === 0 && !actor.sleeping) {
                    actor.vz = 0.038
                    actor.z = 0.12
                    actor.state = 'hop'
                    actor.pose =
                        mood === 'grumpy'
                            ? 'jealous'
                            : mood === 'happy' || mood === 'smug'
                              ? 'happy'
                              : 'normal'
                    actor.squashX = 0.92
                    actor.squashY = 1.09
                    actor.idleTimerMs = 4800 + Math.random() * 4600
                } else if (roll < 0.72) {
                    actor.sleeping = false
                    actor.kotatsuOrange = false
                    const persona = actors.find((a) => a.isPersona)
                    let nextPt: IpariPoint
                    if (persona && (mood === 'determined' || mood === 'curious') && Math.random() < 0.7) {
                        const offsetX = actor.x < persona.x ? -10 : 10
                        nextPt = clampPointToRoomWalkable(room, {
                            x: persona.x + offsetX + (Math.random() - 0.5) * 4,
                            y: persona.y + (Math.random() - 0.5) * 5,
                        })
                    } else {
                        const others = actors
                            .filter((a) => a.id !== actor.id)
                            .map((a) => ({ x: a.x, y: a.y }))
                        nextPt = pickWellSpacedPoint(room, others, 14)
                    }
                    actor.targetX = nextPt.x
                    actor.targetY = nextPt.y
                    actor.facing = nextPt.x >= actor.x ? 'right' : 'left'
                    actor.state = 'walk'
                } else {
                    actor.idleTimerMs = 4500 + Math.random() * 4500
                }
            }
        }
    }
}

export async function openIpariVnDialogue(primaryId: string, secondaryId?: string): Promise<void> {
    const primary = ipariTownStore.data.profiles[primaryId]
    if (!primary || primary.kind === 'persona') return
    ipariTownStore.eavesdropSession = null

    const targetActor = ipariTownStore.actors.find((a) => a.id === primaryId)
    if (targetActor) {
        movePersonaToStagePoint({
            x: targetActor.x + (targetActor.x > 50 ? -9 : 9),
            y: targetActor.y + 1.5,
        })
    }

    const secondary = secondaryId ? ipariTownStore.data.profiles[secondaryId] : undefined

    ipariTownStore.vnSession = {
        primaryResidentId: primary.id,
        secondaryResidentId: secondary?.id,
        roomId: ipariTownStore.data.activeRoomId,
        turns: [],
        suggestedChoices: [],
        busy: true,
    }

    try {
        const payload = await requestIpariVnDialogueTurn({
            roomId: ipariTownStore.data.activeRoomId,
            primary,
            secondary,
            recentBanter: ipariTownStore.banterHistory,
            history: [],
        })
        if (!ipariTownStore.vnSession || ipariTownStore.vnSession.primaryResidentId !== primary.id) {
            return
        }
        ipariTownStore.vnSession.turns = payload.replies.map((r) => ({
            role: 'char',
            speakerId: r.speakerId,
            speakerName: r.speakerName,
            text: r.text,
            pose: r.pose,
        }))
        ipariTownStore.vnSession.suggestedChoices = payload.choices
        ipariTownStore.vnSession.busy = false
    } catch (err) {
        if (ipariTownStore.vnSession) {
            ipariTownStore.vnSession.busy = false
            ipariTownStore.vnSession.error =
                err instanceof Error ? err.message : '보조모델 대화 호출에 실패했습니다.'
        }
    }
}

export async function sendIpariVnUserMessage(messageText: string): Promise<void> {
    const session = ipariTownStore.vnSession
    if (!session || session.busy) return
    const trimmed = messageText.trim()
    if (!trimmed) return

    const primary = ipariTownStore.data.profiles[session.primaryResidentId]
    if (!primary) return
    const secondary = session.secondaryResidentId
        ? ipariTownStore.data.profiles[session.secondaryResidentId]
        : undefined

    session.turns = [
        ...session.turns,
        {
            role: 'user',
            speakerName: getActivePersonaName(),
            text: trimmed,
        },
    ]
    session.busy = true
    session.error = undefined

    try {
        const payload = await requestIpariVnDialogueTurn({
            roomId: session.roomId,
            primary,
            secondary,
            recentBanter: ipariTownStore.banterHistory,
            history: session.turns.slice(0, -1),
            userMessage: trimmed,
        })
        if (ipariTownStore.vnSession !== session) return
        session.turns = [
            ...session.turns,
            ...payload.replies.map((r) => ({
                role: 'char' as const,
                speakerId: r.speakerId,
                speakerName: r.speakerName,
                text: r.text,
                pose: r.pose,
            })),
        ]
        session.suggestedChoices = payload.choices
        session.busy = false
    } catch (err) {
        if (ipariTownStore.vnSession === session) {
            session.busy = false
            session.error = err instanceof Error ? err.message : '보조모델 응답 실패'
        }
    }
}

export function addCustomIpariResident(name: string, appearanceTags = ''): IpariResidentProfile {
    const id = `custom:${crypto.randomUUID()}`
    const profile: IpariResidentProfile = {
        id,
        kind: 'custom',
        name: name.trim() || '새 치비 주민',
        appearanceTags: appearanceTags.trim(),
        personalityHint: '',
        pinned: true,
        sprites: {},
        previousSprites: {},
        posePromptOverrides: {},
        lastUpdated: Date.now(),
    }
    ipariTownStore.data.profiles[id] = profile
    // Immediately place newly added resident in current room!
    const activeRoom = ipariTownStore.data.activeRoomId
    if (!ipariTownStore.roomAssignments[activeRoom].includes(id)) {
        ipariTownStore.roomAssignments[activeRoom] = [
            ...ipariTownStore.roomAssignments[activeRoom].slice(0, 2),
            id,
        ]
    }
    scheduleIpariTownSave()
    respawnRoomActors(activeRoom)
    return profile
}

export function openChibiStudio(residentId?: string | null): void {
    void syncResidentsWithDatabaseAsync()
    ipariTownStore.studioInitialResidentId = residentId ?? null
    ipariTownStore.studioOpen = true
}
