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
    generateCrossChatJealousyBanter,
    getActivePersonaName,
    requestIpariVnDialogueTurn,
} from './ipariDialogue'
import {
    clampPointToRoomWalkable,
    getIpariRoom,
    getSubmergeZoneAt,
    type IpariPoint,
    type IpariRoomSpec,
} from './ipariRooms'
import {
    DEFAULT_CHIBI_BASE_POSITIVE_PROMPT,
    DEFAULT_CHIBI_NEGATIVE_PROMPT,
    type IpariBanterLine,
    type IpariChibiPose,
    type IpariResidentProfile,
    type IpariRoomId,
    type IpariTownPersistedState,
    type IpariVnSession,
} from './ipariTownTypes'

const IPARI_TOWN_STORAGE_KEY = 'minirisu_ipari_town_v1'

function createDefaultPersistedState(): IpariTownPersistedState {
    return {
        version: 1,
        activeRoomId: 'kotatsu_lounge',
        homeWidgetCollapsed: false,
        maxActiveResidents: 5,
        showPersonaChibi: true,
        autoBanterOnEnter: true,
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
    state: 'idle' | 'walk' | 'hop' | 'chat' | 'grabbed' | 'falling'
    pose: IpariChibiPose
    swingDeg: number
    squashX: number
    squashY: number
    walkPhase: number
    idleTimerMs: number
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
    actors: [] as IpariRuntimeActor[],
    selectedActorId: null as string | null,
    banterQueue: [] as IpariBanterLine[],
    banterHistory: [] as IpariBanterLine[],
    banterCooldownMs: 0,
    banterGenerating: false,
    banterLastRoomKey: '',
    vnSession: null as IpariVnSession | null,
    assetUrlCache: {} as Record<string, string>,
})

const pendingAssetLookups = new Set<string>()
let saveTimer: ReturnType<typeof setTimeout> | null = null
let loadPromise: Promise<void> | null = null
let banterAbort: AbortController | null = null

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
                    // Migrate accidental v2.3.0 default 'nai-diffusion-4-5-full' when using AssetMaid credentials
                    if (
                        loadedNai.useAssetMaidCredentials !== false &&
                        loadedNai.naiModel === 'nai-diffusion-4-5-full' &&
                        !loadedNai.apiKey
                    ) {
                        loadedNai.naiModel = ASSET_MAID_DEFAULT_NAI_MODEL
                    }
                    ipariTownStore.data = {
                        ...def,
                        ...parsed,
                        profiles:
                            parsed.profiles && typeof parsed.profiles === 'object'
                                ? parsed.profiles
                                : {},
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
            void pluginStorage.setItem(IPARI_TOWN_STORAGE_KEY, payload)
        } catch (err) {
            console.warn('[IpariTown] Save failed:', err)
        }
    }, 350)
}

let cachedGlobalPromptsCharPrompt: Record<string, any> | null = null
let cachedGlobalSettingsCharPrompt: Record<string, any> | null = null

export async function syncResidentsWithDatabaseAsync(): Promise<void> {
    const shards = await readAssetMaidGlobalPromptShards()
    cachedGlobalPromptsCharPrompt = shards.promptsCharPrompt
    cachedGlobalSettingsCharPrompt = shards.settingsCharPrompt
    syncResidentsWithDatabase()
}

/**
 * Syncs character cards, AssetMaid sim-bot actors (`characterForms` / `prompts` / global shards),
 * and user persona into `data.profiles` without losing custom uploaded/generated sprites or pinned flags.
 * IMPORTANT: Never call inside `$derived(...)`!
 */
export function syncResidentsWithDatabase(): void {
    const db = DBState.db
    if (!db) return

    const profiles = ipariTownStore.data.profiles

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

        // Multi-character simulation bot actors from AssetMaid
        for (const actor of extractedActors) {
            if (actor.actorId === 'self') continue
            const actorKey = `actor:${c.chaId}:${actor.actorId}`
            const prevActor = profiles[actorKey]
            profiles[actorKey] = {
                id: actorKey,
                kind: 'actor',
                name: prevActor?.name || actor.name,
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
 * Pure read-only selector safe to call inside `$derived(...)` without causing `state_unsafe_mutation`.
 */
export function getActiveRoomResidents(): IpariResidentProfile[] {
    const profiles = Object.values(ipariTownStore.data.profiles)
    const maxCount = Math.max(1, Math.min(8, ipariTownStore.data.maxActiveResidents || 5))

    const candidates = profiles.filter((p) => p.kind !== 'persona' && !p.hidden)

    const pinned = candidates
        .filter((p) => p.pinned)
        .sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0))

    const unpinnedWithSprites = candidates
        .filter((p) => !p.pinned && Object.keys(p.sprites || {}).length > 0)
        .sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0))

    const recentBots = candidates
        .filter((p) => !p.pinned && p.kind === 'bot' && Object.keys(p.sprites || {}).length === 0)
        .sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0))

    const chosen: IpariResidentProfile[] = []
    for (const item of [...pinned, ...unpinnedWithSprites, ...recentBots]) {
        if (chosen.length >= maxCount) break
        if (!chosen.some((x) => x.id === item.id)) {
            chosen.push(item)
        }
    }

    return chosen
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

export function respawnRoomActors(roomId: IpariRoomId): void {
    syncResidentsWithDatabase()
    const room = getIpariRoom(roomId)
    const residents = getActiveRoomResidents()
    warmActiveResidentAssets(residents)
    const nextActors: IpariRuntimeActor[] = []

    if (ipariTownStore.data.showPersonaChibi) {
        const persona = ipariTownStore.data.profiles['persona:user']
        const spawn = room.defaultPersonaSpawn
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
            squashX: 1,
            squashY: 1,
            walkPhase: 0,
            idleTimerMs: 999999,
            bubbleText: '',
            bubbleTimerMs: 0,
            emote: '',
            emoteTimerMs: 0,
            splashTimerMs: 0,
        })
    }

    residents.forEach((res, idx) => {
        const hs = room.hotspots[idx % Math.max(1, room.hotspots.length)]
        const pt = hs
            ? clampPointToRoomWalkable(room, {
                  x: hs.x + ((idx % 2 === 0 ? 1 : -1) * (idx > 2 ? 4 : 1.5)),
                  y: hs.y + (idx > 2 ? 2 : 0),
              })
            : pickRandomRoomPoint(room, 0.3)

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
            squashX: 1,
            squashY: 1,
            walkPhase: Math.random() * Math.PI * 2,
            idleTimerMs: 1400 + idx * 750,
            bubbleText: '',
            bubbleTimerMs: 0,
            emote: getSubmergeZoneAt(room, pt) ? '♨️' : '',
            emoteTimerMs: getSubmergeZoneAt(room, pt) ? 3500 : 0,
            splashTimerMs: 0,
        })
    })

    ipariTownStore.actors = nextActors

    if (ipariTownStore.data.autoBanterOnEnter && residents.length >= 1) {
        const key = `${roomId}:${residents.map((r) => r.id).join(',')}`
        if (ipariTownStore.banterLastRoomKey !== key) {
            ipariTownStore.banterLastRoomKey = key
            void triggerCrossChatBanter(false)
        }
    }
}

export function switchIpariRoom(roomId: IpariRoomId): void {
    if (ipariTownStore.data.activeRoomId === roomId && ipariTownStore.actors.length > 0) return
    ipariTownStore.data.activeRoomId = roomId
    ipariTownStore.banterQueue = []
    ipariTownStore.selectedActorId = null
    scheduleIpariTownSave()
    respawnRoomActors(roomId)
}

export async function triggerCrossChatBanter(forceManual = true): Promise<void> {
    if (ipariTownStore.banterGenerating) return
    const residents = getActiveRoomResidents()
    if (residents.length === 0) return

    banterAbort?.abort()
    const controller = new AbortController()
    banterAbort = controller
    ipariTownStore.banterGenerating = true

    try {
        const lines = await generateCrossChatJealousyBanter({
            roomId: ipariTownStore.data.activeRoomId,
            residents,
            signal: controller.signal,
        })
        if (controller.signal.aborted) return
        if (lines.length > 0) {
            ipariTownStore.banterQueue = [...lines]
            ipariTownStore.banterCooldownMs = forceManual ? 250 : 900
        }
    } catch (err) {
        if (!controller.signal.aborted && forceManual) {
            // Show cute fallback banter bubble so user gets immediate feedback even if submodel is offline
            const first = ipariTownStore.actors.find((a) => !a.isPersona)
            if (first) {
                first.bubbleText = `보조모델 연결을 확인해 줘! (${err instanceof Error ? err.message.slice(0, 36) : '오류'})`
                first.bubbleTimerMs = 4200
                first.emote = '💦'
                first.emoteTimerMs = 4200
            }
        }
    } finally {
        if (banterAbort === controller) {
            ipariTownStore.banterGenerating = false
        }
    }
}

const GRAB_REACTIONS = [
    '으앗, 갑자기 어디로 데려가는 거야?!',
    '잠깐, 목덜미 잡지 마...!',
    '대롱대롱 매달리는 거 은근 어지럽다고.',
    '내려놔...! 아니, 조금만 더 들고 있어도 되고.',
    '헛, 발이 땅에서 떨어졌잖아!',
]

const TAP_REACTIONS = [
    '왜, 나 부른 거야?',
    '톡톡 건드리지 말고 옆에 와서 얘기해.',
    '기다리고 있었어.',
    '음? 방금 나 쓰다듬은 거지?',
]

export function grabIpariActor(actorId: string): void {
    const actor = ipariTownStore.actors.find((a) => a.id === actorId)
    if (!actor) return
    actor.state = 'grabbed'
    actor.pose = 'dangling'
    actor.z = 5.5
    actor.vx = 0
    actor.vy = 0
    actor.vz = 0
    actor.emote = '❗'
    actor.emoteTimerMs = 2200
    if (!actor.isPersona) {
        actor.bubbleText = GRAB_REACTIONS[Math.floor(Math.random() * GRAB_REACTIONS.length)]
        actor.bubbleTimerMs = 2800
    }
}

export function dragIpariActor(actorId: string, nextFootX: number, nextFootY: number): void {
    const actor = ipariTownStore.actors.find((a) => a.id === actorId)
    if (!actor || actor.state !== 'grabbed') return
    const dx = nextFootX - actor.x
    actor.swingDeg = Math.max(-28, Math.min(28, dx * 6.5))
    if (Math.abs(dx) > 0.3) {
        actor.facing = dx > 0 ? 'right' : 'left'
    }
    actor.x = Math.max(5, Math.min(95, nextFootX))
    actor.y = Math.max(35, Math.min(96, nextFootY))
}

export function releaseIpariActor(actorId: string): void {
    const actor = ipariTownStore.actors.find((a) => a.id === actorId)
    if (!actor || actor.state !== 'grabbed') return
    const room = getIpariRoom(ipariTownStore.data.activeRoomId)
    const snapped = clampPointToRoomWalkable(room, { x: actor.x, y: actor.y })
    actor.x = snapped.x
    actor.y = snapped.y
    actor.targetX = snapped.x
    actor.targetY = snapped.y
    actor.state = 'falling'
    actor.vz = -0.02
    actor.swingDeg = 0
}

export function tapIpariActor(actorId: string): void {
    const actor = ipariTownStore.actors.find((a) => a.id === actorId)
    if (!actor) return
    ipariTownStore.selectedActorId = actorId
    actor.vz = 0.048
    actor.z = Math.max(actor.z, 0.3)
    actor.state = 'hop'
    actor.pose = 'happy'
    actor.squashX = 0.9
    actor.squashY = 1.12
    actor.emote = actor.isPersona ? '✨' : '❤️'
    actor.emoteTimerMs = 2200
    if (!actor.isPersona && !actor.bubbleText) {
        actor.bubbleText = TAP_REACTIONS[Math.floor(Math.random() * TAP_REACTIONS.length)]
        actor.bubbleTimerMs = 2600
    }
}

export function movePersonaToStagePoint(pt: IpariPoint): void {
    const room = getIpariRoom(ipariTownStore.data.activeRoomId)
    const clamped = clampPointToRoomWalkable(room, pt)
    const persona = ipariTownStore.actors.find((a) => a.isPersona)
    if (!persona) return
    persona.targetX = clamped.x
    persona.targetY = clamped.y
    persona.facing = clamped.x >= persona.x ? 'right' : 'left'
    persona.state = 'walk'
}

/**
 * Advances 60fps Shimeji physics, autonomous wandering, spontaneous jumps,
 * water submerge ripples, and cross-chat jealousy banter queue playback.
 */
export function stepIpariTownSimulation(dtMs: number): void {
    const dt = Math.min(50, Math.max(4, dtMs))
    const room = getIpariRoom(ipariTownStore.data.activeRoomId)
    const actors = ipariTownStore.actors

    // 1. Advance banter queue
    if (ipariTownStore.banterQueue.length > 0) {
        ipariTownStore.banterCooldownMs -= dt
        if (ipariTownStore.banterCooldownMs <= 0) {
            const line = ipariTownStore.banterQueue.shift()!
            ipariTownStore.banterHistory = [...ipariTownStore.banterHistory.slice(-18), line]
            const speaker = actors.find((a) => a.id === line.speakerId)
            const target = line.targetId ? actors.find((a) => a.id === line.targetId) : undefined
            if (speaker && speaker.state !== 'grabbed') {
                speaker.bubbleText = line.text
                speaker.bubbleTimerMs = Math.max(3600, Math.min(6200, line.text.length * 115))
                speaker.pose = line.pose
                speaker.emote = line.emote || (line.pose === 'jealous' ? '💢' : '💬')
                speaker.emoteTimerMs = speaker.bubbleTimerMs
                speaker.state = 'chat'
                speaker.idleTimerMs = speaker.bubbleTimerMs + 500
                // Cute mini hop when speaking!
                if (speaker.z <= 0.05) {
                    speaker.vz = line.pose === 'jealous' ? 0.042 : 0.034
                    speaker.z = 0.15
                }
                if (target && target.state !== 'grabbed') {
                    speaker.facing = target.x >= speaker.x ? 'right' : 'left'
                    target.facing = speaker.x >= target.x ? 'right' : 'left'
                    // Move slightly closer if far apart
                    const dist = Math.hypot(target.x - speaker.x, target.y - speaker.y)
                    if (dist > 34) {
                        const mid = clampPointToRoomWalkable(room, {
                            x: speaker.x + (target.x - speaker.x) * 0.35,
                            y: speaker.y + (target.y - speaker.y) * 0.35,
                        })
                        speaker.targetX = mid.x
                        speaker.targetY = mid.y
                        speaker.state = 'walk'
                    }
                }
                ipariTownStore.banterCooldownMs = speaker.bubbleTimerMs - 300
            } else {
                ipariTownStore.banterCooldownMs = 400
            }
        }
    }

    // 2. Step each actor's physics & AI
    for (const actor of actors) {
        if (actor.bubbleTimerMs > 0) {
            actor.bubbleTimerMs = Math.max(0, actor.bubbleTimerMs - dt)
            if (actor.bubbleTimerMs === 0) {
                actor.bubbleText = ''
                if (actor.pose !== 'normal' && actor.state !== 'grabbed') {
                    actor.pose = 'normal'
                }
            }
        }
        if (actor.emoteTimerMs > 0) {
            actor.emoteTimerMs = Math.max(0, actor.emoteTimerMs - dt)
            if (actor.emoteTimerMs === 0) {
                actor.emote = ''
            }
        }
        if (actor.splashTimerMs > 0) {
            actor.splashTimerMs = Math.max(0, actor.splashTimerMs - dt)
        }

        // Relax squash/stretch smoothly back to (1, 1)
        actor.squashX += (1 - actor.squashX) * Math.min(1, dt * 0.016)
        actor.squashY += (1 - actor.squashY) * Math.min(1, dt * 0.016)

        if (actor.state === 'grabbed') {
            actor.swingDeg *= Math.pow(0.92, dt / 16)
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
                actor.squashX = 1.14
                actor.squashY = 0.86
                const subZone = getSubmergeZoneAt(room, { x: actor.x, y: actor.y })
                if (subZone && impactSpeed > 0.025) {
                    actor.splashTimerMs = 650
                    actor.emote = '♨️'
                    actor.emoteTimerMs = 3200
                }
                if (actor.state === 'falling' || actor.state === 'hop') {
                    actor.state = 'idle'
                    actor.pose = actor.bubbleTimerMs > 0 ? actor.pose : 'normal'
                    actor.idleTimerMs = 1500 + Math.random() * 2400
                }
            }
        }

        // Horizontal walking towards target
        if (actor.state === 'walk') {
            const dx = actor.targetX - actor.x
            const dy = actor.targetY - actor.y
            const dist = Math.hypot(dx, dy)
            const speedPctPerMs = actor.isPersona ? 0.022 : 0.013
            if (dist <= speedPctPerMs * dt + 0.35) {
                const wasSubmerged = Boolean(getSubmergeZoneAt(room, { x: actor.x, y: actor.y }))
                actor.x = actor.targetX
                actor.y = actor.targetY
                const nowSubmerged = Boolean(getSubmergeZoneAt(room, { x: actor.x, y: actor.y }))
                if (!wasSubmerged && nowSubmerged) {
                    actor.splashTimerMs = 650
                    actor.emote = '♨️'
                    actor.emoteTimerMs = 3500
                }
                actor.state = 'idle'
                actor.idleTimerMs = 1800 + Math.random() * 3600
            } else {
                const step = speedPctPerMs * dt
                actor.x += (dx / dist) * step
                actor.y += (dy / dist) * step
                actor.facing = dx >= 0 ? 'right' : 'left'
                actor.walkPhase += dt * 0.014
            }
        } else if (!actor.isPersona) {
            // Autonomous wandering & spontaneous Shimeji hops ("점프점프")
            actor.idleTimerMs -= dt
            if (actor.idleTimerMs <= 0) {
                const roll = Math.random()
                if (roll < 0.24 && actor.z === 0) {
                    // Spontaneous happy double-hop in place!
                    actor.vz = 0.044
                    actor.z = 0.15
                    actor.state = 'hop'
                    actor.pose = actor.bubbleTimerMs > 0 ? actor.pose : 'happy'
                    actor.squashX = 0.91
                    actor.squashY = 1.11
                    actor.idleTimerMs = 1800 + Math.random() * 2500
                } else {
                    const nextPt = pickRandomRoomPoint(room, 0.58)
                    actor.targetX = nextPt.x
                    actor.targetY = nextPt.y
                    actor.facing = nextPt.x >= actor.x ? 'right' : 'left'
                    actor.state = 'walk'
                }
            }
        }
    }
}

export async function openIpariVnDialogue(primaryId: string, secondaryId?: string): Promise<void> {
    const primary = ipariTownStore.data.profiles[primaryId]
    if (!primary || primary.kind === 'persona') return

    // Move user persona chibi next to the character!
    const targetActor = ipariTownStore.actors.find((a) => a.id === primaryId)
    if (targetActor) {
        movePersonaToStagePoint({
            x: targetActor.x + (targetActor.x > 50 ? -9 : 9),
            y: targetActor.y + 1.5,
        })
    }

    // If no secondary specified, check if this character was just arguing/bantering with another resident!
    let rivalId = secondaryId
    if (!rivalId) {
        const recent = [...ipariTownStore.banterHistory]
            .reverse()
            .find((b) => b.speakerId === primaryId && b.targetId)
        if (recent?.targetId && ipariTownStore.actors.some((a) => a.id === recent.targetId)) {
            rivalId = recent.targetId
        }
    }
    const secondary = rivalId ? ipariTownStore.data.profiles[rivalId] : undefined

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
        lastUpdated: Date.now(),
    }
    ipariTownStore.data.profiles[id] = profile
    scheduleIpariTownSave()
    respawnRoomActors(ipariTownStore.data.activeRoomId)
    return profile
}

export function openChibiStudio(residentId?: string | null): void {
    void syncResidentsWithDatabaseAsync()
    ipariTownStore.studioInitialResidentId = residentId ?? null
    ipariTownStore.studioOpen = true
}
