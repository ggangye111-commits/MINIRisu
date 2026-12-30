import { pluginStorage } from '../process/coldstorage.svelte'
import type { character } from '../storage/database.svelte'

export interface AssetMaidNovelAiConfig {
    apiKey: string
    naiModel: string
    endpoint: string
    sampler: string
    noiseSchedule: string
    steps: number
    scale: number
    cfgRescale: number
}

export interface AssetMaidExtractedActor {
    /** `'self'` for the main bot, or custom actor id for multi-character sim bots */
    actorId: string
    name: string
    genderTag: '1boy' | '1girl' | ''
    appearanceTags: string
}

function safeJsonParse(raw: unknown): Record<string, any> | null {
    if (!raw) return null
    if (typeof raw === 'object' && !Array.isArray(raw)) {
        return raw as Record<string, any>
    }
    if (typeof raw === 'string') {
        const trimmed = raw.trim()
        if (!trimmed) return null
        try {
            const parsed = JSON.parse(trimmed)
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
        } catch {
            return null
        }
    }
    return null
}

/**
 * Reads NovelAI credentials & model configuration from AssetMaid's pluginStorage
 * strictly read-only without mutating pluginStorage or DBState.
 */
export async function readAssetMaidNovelAiConfig(): Promise<AssetMaidNovelAiConfig | null> {
    const candidateKeys = [
        'asset_maid:v1:config:model',
        'asset_maid:v1:config:settings',
    ]
    for (const key of candidateKeys) {
        try {
            const raw = await pluginStorage.getItem(key)
            const doc = safeJsonParse(raw)
            const nai = doc?.novelai
            if (nai && typeof nai === 'object' && typeof nai.apiKey === 'string' && nai.apiKey.trim()) {
                return {
                    apiKey: nai.apiKey.trim(),
                    naiModel:
                        typeof nai.naiModel === 'string' && nai.naiModel.trim()
                            ? nai.naiModel.trim()
                            : 'nai-diffusion-4-5-full',
                    endpoint:
                        typeof nai.endpoint === 'string' && nai.endpoint.trim()
                            ? nai.endpoint.trim()
                            : 'https://image.novelai.net/ai/generate-image',
                    sampler:
                        typeof nai.sampler === 'string' && nai.sampler.trim()
                            ? nai.sampler.trim()
                            : 'k_euler_ancestral',
                    noiseSchedule:
                        typeof nai.noiseSchedule === 'string' && nai.noiseSchedule.trim()
                            ? nai.noiseSchedule.trim()
                            : 'karras',
                    steps: Number.isFinite(Number(nai.steps)) ? Math.round(Number(nai.steps)) : 28,
                    scale: Number.isFinite(Number(nai.scale)) ? Number(nai.scale) : 6,
                    cfgRescale: Number.isFinite(Number(nai.cfgRescale)) ? Number(nai.cfgRescale) : 0.5,
                }
            }
        } catch {
            // Ignore unreadable coldstorage shard and try next candidate
        }
    }
    return null
}

function flattenPositivePromptValue(pos: any): string {
    if (!pos || typeof pos !== 'object') return ''
    if (pos.kind === 'text' && typeof pos.value === 'string') {
        return pos.value.trim()
    }
    if (pos.kind === 'structured' && pos.groups && typeof pos.groups === 'object') {
        const tags: string[] = []
        for (const val of Object.values(pos.groups)) {
            if (Array.isArray(val)) {
                for (const item of val) {
                    if (typeof item === 'string' && item.trim()) {
                        tags.push(item.trim())
                    }
                }
            }
        }
        return tags.join(', ')
    }
    return ''
}

function flattenDefaultOutfit(outfitsEntries: any[], targetKey: string): string {
    if (!Array.isArray(outfitsEntries)) return ''
    const matching = outfitsEntries.filter(
        (e) => e && typeof e === 'object' && e.target === targetKey && e.candidateEnabled !== false
    )
    const first = matching[0]
    if (!first) return ''
    const parts: string[] = []
    for (const partKey of ['head', 'top', 'bottom', 'legs', 'feet']) {
        const v = first[partKey]
        if (typeof v === 'string' && v.trim()) {
            parts.push(v.trim())
        }
    }
    return parts.join(', ')
}

function genderToTag(gender: unknown): '1boy' | '1girl' | '' {
    if (gender === 'male') return '1boy'
    if (gender === 'female') return '1girl'
    return ''
}

/**
 * Extracts main character AND multi-character sim-bot actor prompts stored inside
 * a character's `__ASSET_MAID_DATA__` (`asset-maid:data`) lorebook entry.
 */
export function extractAssetMaidActorsFromCharacter(char: character | null | undefined): AssetMaidExtractedActor[] {
    if (!char || !Array.isArray(char.globalLore)) return []
    const entry = char.globalLore.find(
        (l: any) =>
            l &&
            (l.id === 'asset-maid:data' ||
                l.comment === '__ASSET_MAID_DATA__') &&
            typeof l.content === 'string'
    )
    if (!entry || typeof entry.content !== 'string') return []

    let jsonText = entry.content.trim()
    if (jsonText.startsWith('@@dont_activate')) {
        jsonText = jsonText.slice('@@dont_activate'.length).trim()
    }
    const doc = safeJsonParse(jsonText)
    if (!doc) return []

    const results: AssetMaidExtractedActor[] = []
    const features = doc.features
    if (features && typeof features === 'object') {
        const promptEntries: any[] = Array.isArray(features.prompts?.entries) ? features.prompts.entries : []
        const outfitEntries: any[] = Array.isArray(features.outfits?.entries) ? features.outfits.entries : []
        const customChars: any[] = Array.isArray(features.characters?.entries) ? features.characters.entries : []

        const customNameMap = new Map<string, string>()
        for (const cc of customChars) {
            if (cc && typeof cc.id === 'string') {
                const label = (cc.name ?? cc.label ?? cc.id).toString().trim()
                if (label) customNameMap.set(`custom:${cc.id}`, label)
            }
        }

        // Also map lorebook entity names when AssetMaid attached prompts to lore:<id>
        const loreEntities = doc.entities?.lorebooks
        const loreNameMap = new Map<string, string>()
        if (loreEntities && typeof loreEntities === 'object') {
            for (const [loreToken, meta] of Object.entries<any>(loreEntities)) {
                const comment = typeof meta?.comment === 'string' ? meta.comment.trim() : ''
                const key = typeof meta?.key === 'string' ? meta.key.split(',')[0]?.trim() : ''
                const label = comment || key
                if (label) loreNameMap.set(loreToken, label)
            }
        }

        for (const pe of promptEntries) {
            if (!pe || typeof pe.target !== 'string') continue
            const target = pe.target
            const baseTags = flattenPositivePromptValue(pe.positive)
            const outfitTags = flattenDefaultOutfit(outfitEntries, target)
            const gTag = genderToTag(pe.gender)
            const combined = [
                'solo',
                gTag,
                baseTags,
                outfitTags,
            ]
                .filter(Boolean)
                .join(', ')

            if (!baseTags && !outfitTags) continue

            if (target === 'self' || target.includes('charx-description')) {
                results.push({
                    actorId: 'self',
                    name: char.name || 'Character',
                    genderTag: gTag,
                    appearanceTags: combined,
                })
            } else if (target.startsWith('custom:')) {
                const rawId = target.slice('custom:'.length)
                const actorName = customNameMap.get(target) || rawId
                results.push({
                    actorId: rawId,
                    name: actorName,
                    genderTag: gTag,
                    appearanceTags: combined,
                })
            } else if (target.startsWith('lore:')) {
                const actorName = loreNameMap.get(target)
                if (actorName) {
                    results.push({
                        actorId: target,
                        name: actorName,
                        genderTag: gTag,
                        appearanceTags: combined,
                    })
                }
            }
        }

        // Include custom characters even if they didn't have a separate prompt entry yet
        for (const cc of customChars) {
            if (!cc || typeof cc.id !== 'string') continue
            if (results.some((r) => r.actorId === cc.id)) continue
            const actorName = (cc.name ?? cc.label ?? '').toString().trim()
            if (!actorName) continue
            results.push({
                actorId: cc.id,
                name: actorName,
                genderTag: genderToTag(cc.gender),
                appearanceTags: typeof cc.prompt === 'string' ? cc.prompt.trim() : '',
            })
        }
    }

    return results
}
