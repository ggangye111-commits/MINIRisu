/**
 * MINIRisu Visual Novel Engine v2 — Bot Asset Resolver & Multi-Character Stage Slot Manager
 *
 * Indexes a character card's `additionalAssets` and `emotionImages` using the MINIRisu VN Protocol v1:
 *   - Standing: `vn_char_<name>[_<outfit>]_<emotion>`, `vn/standing/<name>/<emotion>`, or `emotionImages`
 *   - Background: `vn_bg_<location>[_<time>]`, `vn/bg/<location>`
 *   - Event CG: `vn_cg_<id>`, `vn/cg/<id>`
 *   - BGM: `vn_bgm_<id>`, `vn/bgm/<id>`, or any audio asset (`.mp3`, `.ogg`, `.wav`, `.m4a`, `.opus`)
 */

import type { character } from '../storage/database.svelte'
import type { VnStep } from '../spark/sparkVnParser'
import { normalizeBgmMood, normalizeVnEmotion, normalizeVnKey } from './vnProtocol'
import type {
    VnBgmMoodId,
    VnCharMotion,
    VnEmotionId,
    VnStageSlot,
    VnStandingActorState,
    VnTimeOfDay,
} from './vnTypes'

export interface BotVnStandingEntry {
    assetName: string
    assetPath: string
    charKey: string
    outfitKey: string
    emotion: VnEmotionId
}

export interface BotVnBgEntry {
    assetName: string
    assetPath: string
    locationKey: string
    timeOfDay: VnTimeOfDay
}

export interface BotVnCgEntry {
    assetName: string
    assetPath: string
    cgKey: string
}

export interface BotVnBgmEntry {
    assetName: string
    assetPath: string
    trackKey: string
    mood?: VnBgmMoodId
}

export interface BotVnAssetIndex {
    standings: BotVnStandingEntry[]
    backgrounds: BotVnBgEntry[]
    cgs: BotVnCgEntry[]
    bgms: BotVnBgmEntry[]
}

const AUDIO_EXT_RE = /\.(?:mp3|ogg|wav|m4a|opus|flac|aac)$/i

function stripExt(name: string): string {
    return name.replace(/\.[a-z0-9]{2,5}$/i, '')
}

function parseTimeFromTokens(tokens: string[]): { timeOfDay: VnTimeOfDay; remaining: string[] } {
    const timeMap: Record<string, VnTimeOfDay> = {
        morning: 'morning',
        dawn: 'morning',
        sunrise: 'morning',
        day: 'day',
        noon: 'day',
        afternoon: 'day',
        sunset: 'sunset',
        evening: 'sunset',
        dusk: 'sunset',
        twilight: 'sunset',
        night: 'night',
        midnight: 'night',
        rain: 'rain',
        rainy: 'rain',
        storm: 'rain',
    }
    const last = tokens[tokens.length - 1]?.toLowerCase()
    if (last && timeMap[last] && tokens.length >= 2) {
        return {
            timeOfDay: timeMap[last],
            remaining: tokens.slice(0, -1),
        }
    }
    return { timeOfDay: 'unknown', remaining: tokens }
}

/**
 * Indexes all VN-compatible assets from a RisuAI character card without copying or mutating the card.
 */
export function indexBotVnAssets(char: character | null | undefined): BotVnAssetIndex {
    const index: BotVnAssetIndex = {
        standings: [],
        backgrounds: [],
        cgs: [],
        bgms: [],
    }
    if (!char) return index

    const mainCharKey = normalizeVnKey((char as any).nickname || char.name || 'char')

    // 1. Classic RisuAI `emotionImages`: `[emotionName, assetPath]`
    if (Array.isArray(char.emotionImages)) {
        for (const item of char.emotionImages) {
            if (!Array.isArray(item) || item.length < 2) continue
            const rawName = String(item[0] ?? '').trim()
            const assetPath = String(item[1] ?? '').trim()
            if (!rawName || !assetPath) continue
            const emotion = normalizeVnEmotion(stripExt(rawName)) ?? 'neutral'
            index.standings.push({
                assetName: rawName,
                assetPath,
                charKey: mainCharKey,
                outfitKey: '',
                emotion,
            })
        }
    }

    // 2. `additionalAssets`: `[name, path, ext?]`
    if (Array.isArray(char.additionalAssets)) {
        for (const item of char.additionalAssets) {
            if (!Array.isArray(item) || item.length < 2) continue
            const rawName = String(item[0] ?? '').trim()
            const assetPath = String(item[1] ?? '').trim()
            const ext = String(item[2] ?? '').trim().toLowerCase()
            if (!rawName || !assetPath) continue
            // Skip AssetMaid ephemeral chat illustrations
            if (rawName.includes('.__am__.')) continue

            const cleanPath = rawName.replace(/\\/g, '/')
            const baseNoExt = stripExt(cleanPath)
            const lower = baseNoExt.toLowerCase()

            // A) BGM audio assets
            const isAudio =
                AUDIO_EXT_RE.test(rawName) ||
                ['mp3', 'ogg', 'wav', 'm4a', 'opus', 'aac', 'flac'].includes(ext) ||
                lower.startsWith('vn_bgm_') ||
                lower.startsWith('vn/bgm/') ||
                lower.startsWith('bgm_')
            if (isAudio) {
                const trackRaw = baseNoExt
                    .replace(/^(?:vn\/bgm\/|vn_bgm_|bgm_)/i, '')
                    .trim()
                const trackKey = normalizeVnKey(trackRaw || baseNoExt)
                index.bgms.push({
                    assetName: rawName,
                    assetPath,
                    trackKey,
                    mood: normalizeBgmMood(trackRaw),
                })
                continue
            }

            // B) Background assets (`vn_bg_*`, `vn/bg/*`)
            if (lower.startsWith('vn_bg_') || lower.startsWith('vn/bg/')) {
                const body = baseNoExt.replace(/^(?:vn\/bg\/|vn_bg_)/i, '')
                const tokens = body.split(/[/_-]+/).filter(Boolean)
                const { timeOfDay, remaining } = parseTimeFromTokens(tokens)
                const locationKey = normalizeVnKey(remaining.join('_') || body)
                index.backgrounds.push({
                    assetName: rawName,
                    assetPath,
                    locationKey,
                    timeOfDay,
                })
                continue
            }

            // C) Event CG assets (`vn_cg_*`, `vn/cg/*`)
            if (lower.startsWith('vn_cg_') || lower.startsWith('vn/cg/')) {
                const body = baseNoExt.replace(/^(?:vn\/cg\/|vn_cg_)/i, '')
                index.cgs.push({
                    assetName: rawName,
                    assetPath,
                    cgKey: normalizeVnKey(body),
                })
                continue
            }

            // D) Character standing assets (`vn_char_*`, `vn/standing/*`, `standing_*`)
            if (
                lower.startsWith('vn_char_') ||
                lower.startsWith('vn/standing/') ||
                lower.startsWith('standing_')
            ) {
                const body = baseNoExt.replace(/^(?:vn\/standing\/|vn_char_|standing_)/i, '')
                const segments = body.split(/[/_]+/).filter(Boolean)
                if (segments.length === 0) continue

                let charKey = normalizeVnKey(segments[0])
                let outfitKey = ''
                let emotion: VnEmotionId = 'neutral'

                if (segments.length === 1) {
                    const asEmo = normalizeVnEmotion(segments[0])
                    if (asEmo) {
                        charKey = mainCharKey
                        emotion = asEmo
                    }
                } else if (segments.length === 2) {
                    const lastEmo = normalizeVnEmotion(segments[1])
                    if (lastEmo) {
                        emotion = lastEmo
                    } else {
                        outfitKey = normalizeVnKey(segments[1])
                    }
                } else {
                    const lastEmo = normalizeVnEmotion(segments[segments.length - 1])
                    if (lastEmo) {
                        emotion = lastEmo
                        outfitKey = normalizeVnKey(segments.slice(1, -1).join('_'))
                    } else {
                        outfitKey = normalizeVnKey(segments.slice(1).join('_'))
                    }
                }

                index.standings.push({
                    assetName: rawName,
                    assetPath,
                    charKey,
                    outfitKey,
                    emotion,
                })
            }
        }
    }

    return index
}

function charNameMatches(candidateKey: string, queryKey: string): boolean {
    if (!candidateKey || !queryKey) return false
    if (candidateKey === queryKey) return true
    if (candidateKey.includes(queryKey) || queryKey.includes(candidateKey)) return true
    return false
}

export function resolveBotStandingEntry(
    index: BotVnAssetIndex,
    charName: string,
    emotion: VnEmotionId,
    outfit?: string,
    fallbackPrimaryCharName?: string,
): BotVnStandingEntry | undefined {
    if (index.standings.length === 0) return undefined
    const qChar = normalizeVnKey(charName)
    const qOutfit = outfit ? normalizeVnKey(outfit) : ''

    let pool = index.standings.filter((s) => charNameMatches(s.charKey, qChar))
    if (pool.length === 0 && fallbackPrimaryCharName) {
        const fbKey = normalizeVnKey(fallbackPrimaryCharName)
        if (charNameMatches(fbKey, qChar)) {
            pool = index.standings.filter((s) => charNameMatches(s.charKey, fbKey))
        }
    }
    if (pool.length === 0) return undefined

    if (qOutfit) {
        const exactOutfitEmo = pool.find((s) => s.outfitKey === qOutfit && s.emotion === emotion)
        if (exactOutfitEmo) return exactOutfitEmo
        const exactOutfitNeutral = pool.find((s) => s.outfitKey === qOutfit && s.emotion === 'neutral')
        if (exactOutfitNeutral) return exactOutfitNeutral
    }

    const exactEmo = pool.find((s) => !s.outfitKey && s.emotion === emotion) ?? pool.find((s) => s.emotion === emotion)
    if (exactEmo) return exactEmo

    const neutral = pool.find((s) => !s.outfitKey && s.emotion === 'neutral') ?? pool.find((s) => s.emotion === 'neutral')
    return neutral ?? pool[0]
}

export function resolveBotBackgroundEntry(
    index: BotVnAssetIndex,
    locationRaw: string,
    timeOfDay: VnTimeOfDay = 'unknown',
): BotVnBgEntry | undefined {
    if (index.backgrounds.length === 0 || !locationRaw) return undefined
    const qLoc = normalizeVnKey(locationRaw)
    if (!qLoc) return undefined

    // 1. Exact location + exact time
    if (timeOfDay !== 'unknown') {
        const exact = index.backgrounds.find((b) => b.locationKey === qLoc && b.timeOfDay === timeOfDay)
        if (exact) return exact
    }
    // 2. Exact location (any time)
    const exactLoc = index.backgrounds.find((b) => b.locationKey === qLoc)
    if (exactLoc) return exactLoc
    // 3. Partial match + time
    if (timeOfDay !== 'unknown') {
        const fuzzyTime = index.backgrounds.find(
            (b) => (b.locationKey.includes(qLoc) || qLoc.includes(b.locationKey)) && b.timeOfDay === timeOfDay,
        )
        if (fuzzyTime) return fuzzyTime
    }
    // 4. Partial match
    return index.backgrounds.find((b) => b.locationKey.includes(qLoc) || qLoc.includes(b.locationKey))
}

export function resolveBotCgEntry(index: BotVnAssetIndex, cgId: string): BotVnCgEntry | undefined {
    if (index.cgs.length === 0 || !cgId) return undefined
    const q = normalizeVnKey(cgId)
    return index.cgs.find((c) => c.cgKey === q) ?? index.cgs.find((c) => c.cgKey.includes(q) || q.includes(c.cgKey))
}

export function resolveBotBgmEntry(
    index: BotVnAssetIndex,
    trackOrMood: string,
    moodFallback?: VnBgmMoodId,
): BotVnBgmEntry | undefined {
    if (index.bgms.length === 0) return undefined
    const q = normalizeVnKey(trackOrMood)
    if (q) {
        const exact = index.bgms.find((b) => b.trackKey === q)
        if (exact) return exact
        const partial = index.bgms.find((b) => b.trackKey.includes(q) || q.includes(b.trackKey))
        if (partial) return partial
    }
    const targetMood = moodFallback ?? normalizeBgmMood(trackOrMood)
    if (targetMood) {
        const byMood = index.bgms.find((b) => b.mood === targetMood)
        if (byMood) return byMood
    }
    return undefined
}

/**
 * Replays steps `0..currentStepIdx` to calculate up to 3 active standing actors (`left`, `center`, `right`),
 * highlighting the active speaker while smoothly dimming listeners.
 */
export function computeStageStandingSlots(
    steps: readonly VnStep[],
    currentStepIdx: number,
    opts: {
        defaultCharName: string
        userName?: string
    },
): VnStandingActorState[] {
    if (steps.length === 0 || currentStepIdx < 0) return []
    const clampedIdx = Math.min(currentStepIdx, steps.length - 1)
    const userKey = opts.userName ? normalizeVnKey(opts.userName) : ''

    interface InternalActor {
        name: string
        key: string
        slot?: VnStageSlot
        emotion: VnEmotionId
        outfit?: string
        motion: VnCharMotion
        lastSpokeStep: number
    }

    const actors = new Map<string, InternalActor>()

    const isUserSpeaker = (speakerName: string): boolean => {
        if (!userKey) return false
        const sk = normalizeVnKey(speakerName)
        return Boolean(sk) && sk === userKey
    }

    for (let i = 0; i <= clampedIdx; i++) {
        const st = steps[i]
        const isCurrent = i === clampedIdx

        // Apply explicit VN char directives first
        if (st.directive?.chars) {
            for (const cd of st.directive.chars) {
                const k = normalizeVnKey(cd.name)
                if (!k) continue
                if (cd.action === 'exit') {
                    actors.delete(k)
                    continue
                }
                const prev = actors.get(k)
                actors.set(k, {
                    name: cd.name,
                    key: k,
                    slot: cd.slot ?? prev?.slot,
                    emotion: cd.emotion ?? prev?.emotion ?? 'neutral',
                    outfit: cd.outfit ?? prev?.outfit,
                    motion: isCurrent ? (cd.motion ?? (prev ? 'none' : 'enter')) : 'none',
                    lastSpokeStep: prev?.lastSpokeStep ?? i,
                })
            }
        }

        // Auto-place non-user speaker so zero-config bots get natural multi-character staging
        if (st.speaker && !isUserSpeaker(st.speaker)) {
            const sk = normalizeVnKey(st.speaker)
            if (sk) {
                const prev = actors.get(sk)
                const emo = st.inferredEmotion ?? prev?.emotion ?? 'neutral'
                actors.set(sk, {
                    name: st.speaker,
                    key: sk,
                    slot: prev?.slot,
                    emotion: prev && emo === 'neutral' ? prev.emotion : emo,
                    outfit: prev?.outfit,
                    motion: isCurrent
                        ? prev
                            ? emo === 'surprised' || emo === 'flustered'
                                ? 'hop'
                                : emo === 'angry'
                                    ? 'shake'
                                    : 'none'
                            : 'enter'
                        : 'none',
                    lastSpokeStep: i,
                })
            }
        }
    }

    // If nobody has spoken yet (pure narration opening), place the main bot character in center
    if (actors.size === 0 && opts.defaultCharName) {
        const mainKey = normalizeVnKey(opts.defaultCharName)
        if (mainKey && mainKey !== userKey) {
            actors.set(mainKey, {
                name: opts.defaultCharName,
                key: mainKey,
                slot: 'center',
                emotion: steps[clampedIdx]?.inferredEmotion ?? 'neutral',
                motion: clampedIdx === 0 ? 'enter' : 'none',
                lastSpokeStep: -1,
            })
        }
    }

    // Cap visible stage to 3 most recently active actors
    const list = Array.from(actors.values())
        .sort((a, b) => b.lastSpokeStep - a.lastSpokeStep)
        .slice(0, 3)

    // Assign balanced slots (`1 -> center`, `2 -> left + right`, `3 -> left + center + right`)
    const usedSlots = new Set<VnStageSlot>()
    for (const a of list) {
        if (a.slot) usedSlots.add(a.slot)
    }
    const preferredOrder: VnStageSlot[] =
        list.length === 1
            ? ['center']
            : list.length === 2
                ? ['left', 'right', 'center']
                : ['center', 'left', 'right']

    for (const a of list) {
        if (!a.slot) {
            const free = preferredOrder.find((s) => !usedSlots.has(s)) ?? 'center'
            a.slot = free
            usedSlots.add(free)
        }
    }

    const currentSpeakerKey = steps[clampedIdx]?.speaker ? normalizeVnKey(steps[clampedIdx].speaker!) : ''
    const hasActiveNonUserSpeaker = Boolean(currentSpeakerKey) && currentSpeakerKey !== userKey

    const slotSortOrder: Record<VnStageSlot, number> = { left: 0, center: 1, right: 2 }

    return list
        .sort((a, b) => slotSortOrder[a.slot!] - slotSortOrder[b.slot!])
        .map((a) => ({
            name: a.name,
            slot: a.slot!,
            emotion: a.emotion,
            outfit: a.outfit,
            source: 'none',
            isSpeaking: hasActiveNonUserSpeaker ? a.key === currentSpeakerKey : true,
            motion: a.motion,
        }))
}
