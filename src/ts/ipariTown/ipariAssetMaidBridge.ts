import { pluginStorage } from '../process/coldstorage.svelte'
import type { character } from '../storage/database.svelte'

export const ASSET_MAID_DEFAULT_NAI_MODEL = 'nai-diffusion-5-full'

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
    /** `'self'` for the main bot, or custom/lore actor id for multi-character sim bots */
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
 * Reads NovelAI credentials & model configuration from AssetMaid's pluginStorage.
 * Note: AssetMaid delta-compresses saved settings against its defaults (`Dee = Ev()`),
 * where `Dee.novelai.naiModel === "nai-diffusion-5-full"`. When `naiModel` is omitted
 * in the saved diff, the user is on AssetMaid's default `nai-diffusion-5-full`!
 */
export async function readAssetMaidNovelAiConfig(): Promise<AssetMaidNovelAiConfig | null> {
    const candidateKeys = [
        'asset_maid:v1:config:model',
        'asset_maid:v1:config:settings',
    ]
    let mergedNai: Record<string, any> | null = null

    for (const key of candidateKeys) {
        try {
            const raw = await pluginStorage.getItem(key)
            const doc = safeJsonParse(raw)
            if (doc?.novelai && typeof doc.novelai === 'object') {
                mergedNai = { ...(mergedNai ?? {}), ...doc.novelai }
            }
        } catch {
            // Ignore unreadable shard
        }
    }

    if (!mergedNai || typeof mergedNai.apiKey !== 'string' || !mergedNai.apiKey.trim()) {
        return null
    }

    return {
        apiKey: mergedNai.apiKey.trim(),
        naiModel:
            typeof mergedNai.naiModel === 'string' && mergedNai.naiModel.trim()
                ? mergedNai.naiModel.trim()
                : ASSET_MAID_DEFAULT_NAI_MODEL,
        endpoint:
            typeof mergedNai.endpoint === 'string' && mergedNai.endpoint.trim()
                ? mergedNai.endpoint.trim()
                : 'https://image.novelai.net/ai/generate-image',
        sampler:
            typeof mergedNai.sampler === 'string' && mergedNai.sampler.trim()
                ? mergedNai.sampler.trim()
                : 'k_euler_ancestral',
        noiseSchedule:
            typeof mergedNai.noiseSchedule === 'string' && mergedNai.noiseSchedule.trim()
                ? mergedNai.noiseSchedule.trim()
                : 'karras',
        steps: Number.isFinite(Number(mergedNai.steps)) ? Math.round(Number(mergedNai.steps)) : 28,
        scale: Number.isFinite(Number(mergedNai.scale)) ? Number(mergedNai.scale) : 6,
        cfgRescale: Number.isFinite(Number(mergedNai.cfgRescale)) ? Number(mergedNai.cfgRescale) : 0.5,
    }
}

/**
 * Reads AssetMaid's global `asset_maid:v1:config:prompts` & `settings` shards once so bots whose
 * prompts live in workspace pluginStorage (or user persona tags) are also picked up automatically.
 */
export async function readAssetMaidGlobalPromptShards(): Promise<{
    promptsCharPrompt: Record<string, any> | null
    settingsCharPrompt: Record<string, any> | null
}> {
    let promptsCharPrompt: Record<string, any> | null = null
    let settingsCharPrompt: Record<string, any> | null = null
    try {
        const rawPrompts = await pluginStorage.getItem('asset_maid:v1:config:prompts')
        const docP = safeJsonParse(rawPrompts)
        if (docP) {
            promptsCharPrompt =
                docP.characterPrompt && typeof docP.characterPrompt === 'object'
                    ? docP.characterPrompt
                    : docP
        }
    } catch {}
    try {
        const rawSettings = await pluginStorage.getItem('asset_maid:v1:config:settings')
        const docS = safeJsonParse(rawSettings)
        if (docS) {
            settingsCharPrompt =
                docS.characterPrompt && typeof docS.characterPrompt === 'object'
                    ? docS.characterPrompt
                    : docS
        }
    } catch {}
    return { promptsCharPrompt, settingsCharPrompt }
}

function flattenGroupsObject(groups: unknown): string {
    if (!groups || typeof groups !== 'object') return ''
    const tags: string[] = []
    for (const val of Object.values(groups as Record<string, unknown>)) {
        if (Array.isArray(val)) {
            for (const item of val) {
                if (typeof item === 'string' && item.trim()) {
                    tags.push(item.trim())
                }
            }
        } else if (typeof val === 'string' && val.trim()) {
            tags.push(val.trim())
        }
    }
    return [...new Set(tags)].join(', ')
}

function flattenPositivePromptValue(pos: any): string {
    if (!pos) return ''
    if (typeof pos === 'string') return pos.trim()
    if (typeof pos !== 'object') return ''
    if (pos.kind === 'text' && typeof pos.value === 'string') {
        return pos.value.trim()
    }
    if (pos.kind === 'structured' && pos.groups) {
        return flattenGroupsObject(pos.groups)
    }
    return flattenGroupsObject(pos)
}

function flattenOutfitRecord(outfit: any): string {
    if (!outfit || typeof outfit !== 'object') return ''
    const src = outfit.parts && typeof outfit.parts === 'object' ? outfit.parts : outfit
    const parts: string[] = []
    for (const partKey of ['head', 'top', 'bottom', 'legs', 'feet']) {
        const v = src[partKey]
        if (typeof v === 'string' && v.trim()) {
            parts.push(v.trim())
        }
    }
    return parts.join(', ')
}

function pickDefaultOutfitTagsFromList(outfits: unknown, defaultOutfitId?: unknown): string {
    if (!Array.isArray(outfits) || outfits.length === 0) return ''
    const enabled = outfits.filter((o) => o && typeof o === 'object' && o.candidateEnabled !== false)
    const pool = enabled.length > 0 ? enabled : outfits
    const preferred =
        (typeof defaultOutfitId === 'string' && defaultOutfitId
            ? pool.find((o: any) => o?.id === defaultOutfitId)
            : null) ?? pool[0]
    return flattenOutfitRecord(preferred)
}

function extractTagsFromFormContainer(formContainer: any): {
    genderTag: '1boy' | '1girl' | ''
    tags: string
} {
    if (!formContainer || typeof formContainer !== 'object') {
        return { genderTag: '', tags: '' }
    }
    const forms: any[] = Array.isArray(formContainer.forms) ? formContainer.forms : []
    if (forms.length === 0) return { genderTag: '', tags: '' }
    const defId = formContainer.defaultFormId
    const chosenForm =
        (typeof defId === 'string' && defId ? forms.find((f) => f?.id === defId) : null) ?? forms[0]
    if (!chosenForm || typeof chosenForm !== 'object') return { genderTag: '', tags: '' }

    const gTag = genderToTag(chosenForm.gender)
    const bodyTags = flattenGroupsObject(chosenForm.basePromptGroups)
    const fallbackText =
        typeof chosenForm.fallbackPrompt === 'string' ? chosenForm.fallbackPrompt.trim() : ''
    const outfitTags = pickDefaultOutfitTagsFromList(chosenForm.outfits, chosenForm.defaultOutfitId)
    const combined = ['solo', gTag, bodyTags || fallbackText, outfitTags]
        .filter(Boolean)
        .join(', ')
    return { genderTag: gTag, tags: combined }
}

function genderToTag(gender: unknown): '1boy' | '1girl' | '' {
    if (gender === 'male') return '1boy'
    if (gender === 'female') return '1girl'
    return ''
}

const META_LORE_NAME_RE =
    /(?:^__ASSET_MAID|^(?:lb-xnai|asset-maid)|tagging\s*guide|for\s*\{\{\s*user\s*\}\}|for\s+user\b|\buser\s*profile\b|\btr\.rule|image\s*tag|상태창|지침|프롬프트|규칙|system\s*prompt)/iu

function getLoreEntryDisplayName(char: character, loreIndex: number): string {
    const loreList = Array.isArray(char.globalLore) ? char.globalLore : []
    const item: any = loreList[loreIndex]
    if (!item || typeof item !== 'object') return ''
    const comment = typeof item.comment === 'string' ? item.comment.trim() : ''
    if (comment) {
        if (META_LORE_NAME_RE.test(comment)) return ''
        return comment.replace(/^(?:인물|캐릭터|Character)\s*[:：]\s*/i, '').trim()
    }
    const firstKey =
        typeof item.key === 'string'
            ? item.key
                  .split(',')[0]
                  ?.trim()
            : ''
    if (firstKey && META_LORE_NAME_RE.test(firstKey)) return ''
    return firstKey || ''
}

interface ParsedExtraGuideEntry {
    name: string
    persona: boolean
    tags: string
}

function cleanExtraGuideText(raw: string): string {
    return String(raw ?? '')
        .replace(/`/gu, ' ')
        .replace(/\s*\n\s*/gu, ' ')
        .replace(/,\s*,/gu, ',')
        .replace(/^[\s,.;]+|[\s,;]+$/gu, '')
        .trim()
}

function looksLikeTagList(text: string): boolean {
    const parts = text
        .split(',')
        .map((r) => r.trim())
        .filter(Boolean)
    return (
        parts.length >= 3 &&
        parts.reduce((sum, p) => sum + p.length, 0) / parts.length <= 40
    )
}

function parseExtraGuideSection(lines: string[]): { base: string; defaultOutfit: string } {
    const codeBlocks: string[] = []
    const outsideLines: string[] = []
    const looseLines: (string | null)[] = []
    let inFence = false
    let fenceBuf: string[] = []

    for (const line of lines) {
        if (/^\s*```/u.test(line)) {
            if (inFence) {
                codeBlocks.push(fenceBuf.join('\n'))
                fenceBuf = []
                inFence = false
            } else {
                inFence = true
            }
            continue
        }
        if (inFence) {
            fenceBuf.push(line)
            continue
        }
        outsideLines.push(line)
    }
    if (inFence && fenceBuf.length) {
        codeBlocks.push(fenceBuf.join('\n'))
    }

    let base = ''
    const groups: Record<string, string> = {}
    const outfits: { label: string; tags: string }[] = []

    const addGroup = (kind: string, val: string) => {
        const clean = cleanExtraGuideText(val)
        if (clean) groups[kind] = [groups[kind], clean].filter(Boolean).join(', ')
    }

    for (const line of outsideLines) {
        const kv = /^\s*(?:[-*•]\s*)?([A-Za-z][A-Za-z0-9 _/'-]{0,40}?)\s*[:：]\s*(.*)$/u.exec(line)
        if (kv) {
            const labelNorm = kv[1].toLowerCase().replace(/[\s_-]+/gu, ' ').trim()
            const val = cleanExtraGuideText(kv[2])
            if (labelNorm === 'always' || labelNorm === 'head' || labelNorm === 'body') {
                addGroup(labelNorm, val)
            } else if (labelNorm === 'base') {
                if (val.includes(',') && !base) base = val
            } else if (
                !/\b(note|notes|natural language|rules?|structure|description|memo)\b/u.test(labelNorm) &&
                val.split(',').filter((x) => x.trim()).length >= 2 &&
                !/\b(form|look)\b/u.test(labelNorm)
            ) {
                outfits.push({ label: kv[1].trim(), tags: val })
            }
            looseLines.push(null)
            continue
        }
        const parenOutfit = /^\s*[-*•]\s*(.+?)\s*[(（]([^()（）]*,[^()（）]*)[)）]\s*[.,]?\s*$/u.exec(line)
        if (parenOutfit) {
            outfits.push({
                label: parenOutfit[1].trim(),
                tags: cleanExtraGuideText(parenOutfit[2]),
            })
            looseLines.push(null)
            continue
        }
        looseLines.push(line)
    }

    // Parse always:/head:/body: blocks inside fenced code blocks (matches AssetMaid __jmGuideSection)
    const partRe = /^\s*(?:[-*•]\s*)?(always|head|body)\s*[:：]\s*(.*)$/iu
    for (const block of codeBlocks) {
        const bLines = block.split('\n').filter((x) => x.trim())
        if (!bLines.some((x) => partRe.test(x))) continue
        for (const bl of bLines) {
            const m = partRe.exec(bl)
            if (m) addGroup(m[1].toLowerCase(), m[2])
            else addGroup('always', bl)
        }
        break
    }

    if (Object.keys(groups).length > 0) {
        if (base) groups.always = [base, groups.always].filter(Boolean).join(', ')
        base = ['always', 'head', 'body']
            .map((k) => groups[k])
            .filter(Boolean)
            .join(', ')
    }

    if (!base) {
        for (const block of codeBlocks) {
            const clean = cleanExtraGuideText(block)
            if (looksLikeTagList(clean)) {
                base = clean
                break
            }
        }
    }

    if (!base) {
        const chunk: string[] = []
        for (const l of looseLines) {
            if (l === null || !l.trim()) {
                if (chunk.length) break
                continue
            }
            chunk.push(l.trim())
        }
        const clean = cleanExtraGuideText(chunk.join(' '))
        if (looksLikeTagList(clean)) base = clean
    }

    const chosenOutfit =
        outfits.find((o) => /everyday|casual|daily|default|평상|사복/iu.test(o.label)) ?? outfits[0]
    return { base, defaultOutfit: chosenOutfit?.tags ?? '' }
}

/**
 * Mirrors AssetMaid's `__jmParseGuide` parser for `lb-xnai.lb.extra` / `asset-maid.extra` lorebooks.
 * Strictly separates `## Tagging Guide for {{user}}` (`persona: true`) so user tags NEVER pollute character tags!
 */
export function parseAssetMaidExtraGuide(
    text: string,
    charName: string
): ParsedExtraGuideEntry[] {
    const lines = String(text ?? '')
        .replace(/\r\n?/gu, '\n')
        .replace(/([^\n#])(#{2,6}\s)/gu, '$1\n$2')
        .split('\n')
    const headingRe = /^\s{0,3}(#{2,6})\s+(.+?)\s*$/u
    const guideRe = /^tagging\s+guide\s+for\s+\S/iu

    let hasGuideHeadings = false
    let inFenceScan = false
    for (const line of lines) {
        if (/^\s*```/u.test(line)) {
            inFenceScan = !inFenceScan
            continue
        }
        const m = inFenceScan ? null : headingRe.exec(line)
        if (m && guideRe.test(m[2])) {
            hasGuideHeadings = true
            break
        }
    }

    const entries: ParsedExtraGuideEntry[] = []
    let currentHeading: string | null = null
    let buf: string[] = []
    let inFence = false

    const flush = () => {
        if (!currentHeading) return
        const sec = parseExtraGuideSection(buf)
        if (!sec.base) return
        const rawTarget = currentHeading
            .replace(/^#+\s*/u, '')
            .replace(/^tagging\s+guide\s+for\s+/iu, '')
            .replace(/[:：]\s*$/u, '')
            .trim()
        const isPersona = /^(?:\{\{\s*user\s*\}\}|user)$/iu.test(rawTarget)
        const resolvedName = isPersona
            ? '{{user}}'
            : rawTarget.replace(/\{\{\s*char\s*\}\}/giu, charName || '{{char}}').trim()
        const combined = [sec.base, sec.defaultOutfit].filter(Boolean).join(', ')
        if (
            combined &&
            !entries.some((e) => e.name.toLowerCase() === resolvedName.toLowerCase())
        ) {
            entries.push({
                name: resolvedName,
                persona: isPersona,
                tags: combined,
            })
        }
    }

    for (const line of lines) {
        if (/^\s*```/u.test(line)) {
            inFence = !inFence
            if (currentHeading) buf.push(line)
            continue
        }
        const m = inFence ? null : headingRe.exec(line)
        if (m) {
            flush()
            currentHeading = hasGuideHeadings && !guideRe.test(m[2]) ? null : m[2]
            buf = []
            continue
        }
        if (currentHeading) buf.push(line)
    }
    flush()
    return entries
}

const INTERNAL_UUID_NAME_RE = /^character_[0-9a-f-]{8,}$/iu

function pickCustomCharacterDisplayName(cc: any): string {
    if (!cc || typeof cc !== 'object') return ''
    const candidates = [
        cc.title,
        cc.displayName,
        cc.name,
        cc.label,
        Array.isArray(cc.recognitionKeys) ? cc.recognitionKeys[0] : '',
    ]
    for (const c of candidates) {
        const s = typeof c === 'string' ? c.trim() : ''
        if (s && !INTERNAL_UUID_NAME_RE.test(s) && !META_LORE_NAME_RE.test(s)) {
            return s
        }
    }
    return ''
}

function classifyTargetToken(
    target: string,
    char: character,
    customNameMap: Map<string, string>
): { actorId: string; name: string } | null {
    const clean = target.replace(/^member:\d+\//u, '')
    if (
        clean === 'self' ||
        clean === 'description:self' ||
        clean.includes('asset-maid:charx-description')
    ) {
        return { actorId: 'self', name: char.name || 'Character' }
    }
    if (clean.startsWith('custom:')) {
        const rawId = clean.slice('custom:'.length)
        const resolved = customNameMap.get(clean) || ''
        if (!resolved || INTERNAL_UUID_NAME_RE.test(resolved)) return null
        return { actorId: rawId, name: resolved }
    }
    const loreMatch = clean.match(/^lore:(\d+)$/u)
    if (loreMatch) {
        const idx = Number(loreMatch[1])
        const loreName = getLoreEntryDisplayName(char, idx)
        if (loreName) {
            return { actorId: `lore:${idx}`, name: loreName }
        }
    }
    return null
}

function extractFromRuntimeCharacterPromptObj(
    cp: Record<string, any>,
    char: character,
    keyPrefixFilter?: string
): Map<string, AssetMaidExtractedActor> {
    const found = new Map<string, AssetMaidExtractedActor>()
    const formsMap = cp.characterForms && typeof cp.characterForms === 'object' ? cp.characterForms : {}
    const groupsMap = cp.basePromptGroups && typeof cp.basePromptGroups === 'object' ? cp.basePromptGroups : {}
    const textMap = cp.lorebookPrompts && typeof cp.lorebookPrompts === 'object' ? cp.lorebookPrompts : {}
    const idPromptsMap =
        cp.characterIdentityPrompts && typeof cp.characterIdentityPrompts === 'object'
            ? cp.characterIdentityPrompts
            : {}
    const genderMap =
        cp.lorebookPromptGenders && typeof cp.lorebookPromptGenders === 'object'
            ? cp.lorebookPromptGenders
            : {}
    const outfitsMap = cp.outfitPrompts && typeof cp.outfitPrompts === 'object' ? cp.outfitPrompts : {}

    const allKeys = new Set([
        ...Object.keys(formsMap),
        ...Object.keys(groupsMap),
        ...Object.keys(textMap),
        ...Object.keys(idPromptsMap),
    ])

    for (const key of allKeys) {
        if (keyPrefixFilter && !key.startsWith(`${keyPrefixFilter}::`) && key !== keyPrefixFilter) {
            continue
        }
        let actorId = ''
        let actorName = ''
        if (
            key === 'self' ||
            key === 'description:self' ||
            key.includes('asset-maid:charx-description') ||
            key === char.chaId
        ) {
            actorId = 'self'
            actorName = char.name || 'Character'
        } else if (key.includes('::custom::')) {
            // Skip anonymous internal UUID keys from global shard (real custom actors have titles in __ASSET_MAID_DATA__)
            const rawId = key.split('::custom::')[1] || ''
            if (!rawId || INTERNAL_UUID_NAME_RE.test(rawId)) continue
            actorId = rawId
            actorName = rawId
        } else {
            continue
        }

        let gTag: '1boy' | '1girl' | '' = genderToTag(genderMap[key])
        let combined = ''
        if (formsMap[key]) {
            const fromForm = extractTagsFromFormContainer(formsMap[key])
            if (fromForm.tags) {
                combined = fromForm.tags
                gTag = fromForm.genderTag || gTag
            }
        }
        if (!combined) {
            const body =
                flattenGroupsObject(groupsMap[key]) ||
                (typeof textMap[key] === 'string' ? textMap[key].trim() : '') ||
                (typeof idPromptsMap[key] === 'string' ? idPromptsMap[key].trim() : '')
            const outfit = pickDefaultOutfitTagsFromList(outfitsMap[key])
            if (body || outfit) {
                combined = ['solo', gTag, body, outfit].filter(Boolean).join(', ')
            }
        }

        if (combined) {
            found.set(actorId, {
                actorId,
                name: actorName,
                genderTag: gTag,
                appearanceTags: combined,
            })
        }
    }

    return found
}

/**
 * Extracts main character AND multi-character sim-bot actor prompts from:
 * 1) `__ASSET_MAID_DATA__` (`semantic-v1`: `features.characterForms`, `features.prompts`, `features.outfits`, `features.characters`)
 * 2) Legacy `__ASSET_MAID_DATA__` (`0.9.3` `settings["asset_maid:v1:config:prompts"]`)
 * 3) Global `pluginStorage` (`asset_maid:v1:config:prompts` keyed by `<chaId>::lore::...`)
 * 4) LightBoard / AssetMaid extra lorebook (`lb-xnai.lb.extra` / `asset-maid.extra`) if present.
 */
export function extractAssetMaidActorsFromCharacter(
    char: character | null | undefined,
    globalPromptsCharPrompt?: Record<string, any> | null
): AssetMaidExtractedActor[] {
    if (!char) return []
    const byActorId = new Map<string, AssetMaidExtractedActor>()

    const loreList = Array.isArray(char.globalLore) ? char.globalLore : []
    const entry = loreList.find(
        (l: any) =>
            l &&
            (l.id === 'asset-maid:data' || l.comment === '__ASSET_MAID_DATA__') &&
            typeof l.content === 'string'
    )

    if (entry && typeof entry.content === 'string') {
        let jsonText = entry.content.trim()
        if (jsonText.startsWith('@@dont_activate')) {
            jsonText = jsonText.slice('@@dont_activate'.length).trim()
        }
        const doc = safeJsonParse(jsonText)

        if (doc?.features && typeof doc.features === 'object') {
            const features = doc.features
            const customChars: any[] = Array.isArray(features.characters?.entries)
                ? features.characters.entries
                : []
            const customNameMap = new Map<string, string>()
            for (const cc of customChars) {
                if (cc && typeof cc.id === 'string') {
                    const label = pickCustomCharacterDisplayName(cc)
                    if (label) customNameMap.set(`custom:${cc.id}`, label)
                }
            }

            // Build per-target outfits map from features.outfits.entries (supports nested `entry.outfits[]` AND flat parts)
            const outfitEntries: any[] = Array.isArray(features.outfits?.entries)
                ? features.outfits.entries
                : []
            const outfitsByTarget = new Map<string, string>()
            for (const oe of outfitEntries) {
                if (!oe || typeof oe.target !== 'string') continue
                const tags = Array.isArray(oe.outfits)
                    ? pickDefaultOutfitTagsFromList(oe.outfits, oe.defaultOutfitId)
                    : flattenOutfitRecord(oe)
                if (tags) outfitsByTarget.set(oe.target, tags)
            }

            // 1. Primary modern storage: features.characterForms.entries
            const formEntries: any[] = Array.isArray(features.characterForms?.entries)
                ? features.characterForms.entries
                : []
            for (const fe of formEntries) {
                if (!fe || typeof fe.target !== 'string') continue
                const meta = classifyTargetToken(fe.target, char, customNameMap)
                if (!meta) continue
                const extracted = extractTagsFromFormContainer(fe)
                const extraOutfit = outfitsByTarget.get(fe.target) || ''
                const finalTags =
                    extracted.tags && extraOutfit && !extracted.tags.includes(extraOutfit)
                        ? `${extracted.tags}, ${extraOutfit}`
                        : extracted.tags
                if (finalTags) {
                    byActorId.set(meta.actorId, {
                        actorId: meta.actorId,
                        name: meta.name,
                        genderTag: extracted.genderTag,
                        appearanceTags: finalTags,
                    })
                }
            }

            // 2. Secondary storage: features.prompts.entries
            const promptEntries: any[] = Array.isArray(features.prompts?.entries)
                ? features.prompts.entries
                : []
            for (const pe of promptEntries) {
                if (!pe || typeof pe.target !== 'string') continue
                const meta = classifyTargetToken(pe.target, char, customNameMap)
                if (!meta || byActorId.has(meta.actorId)) continue
                const baseTags = flattenPositivePromptValue(pe.positive)
                const outfitTags = outfitsByTarget.get(pe.target) || ''
                const gTag = genderToTag(pe.gender)
                if (!baseTags && !outfitTags) continue
                const combined = ['solo', gTag, baseTags, outfitTags].filter(Boolean).join(', ')
                byActorId.set(meta.actorId, {
                    actorId: meta.actorId,
                    name: meta.name,
                    genderTag: gTag,
                    appearanceTags: combined,
                })
            }

            // 3. Include custom characters from features.characters.entries even if prompts aren't generated yet
            for (const cc of customChars) {
                if (!cc || typeof cc.id !== 'string' || byActorId.has(cc.id)) continue
                const actorName = pickCustomCharacterDisplayName(cc)
                if (!actorName) continue
                const gTag = genderToTag(cc.gender)
                const rawPrompt =
                    typeof cc.prompt === 'string' && cc.prompt.trim()
                        ? cc.prompt.trim()
                        : typeof cc.appearanceDescription === 'string' && cc.appearanceDescription.trim()
                          ? cc.appearanceDescription.trim()
                          : ''
                byActorId.set(cc.id, {
                    actorId: cc.id,
                    name: actorName,
                    genderTag: gTag,
                    appearanceTags: rawPrompt ? ['solo', gTag, rawPrompt].filter(Boolean).join(', ') : '',
                })
            }
        }

        // 4. Legacy 0.9.3 settings format inside __ASSET_MAID_DATA__
        const legacyPromptsDoc = safeJsonParse(doc?.settings?.['asset_maid:v1:config:prompts'])
        const legacyCp = legacyPromptsDoc?.characterPrompt ?? legacyPromptsDoc
        if (legacyCp && typeof legacyCp === 'object') {
            for (const [id, actor] of extractFromRuntimeCharacterPromptObj(legacyCp, char)) {
                if (!byActorId.has(id) || !byActorId.get(id)?.appearanceTags) {
                    byActorId.set(id, actor)
                }
            }
        }
    }

    // 5. Parse AssetMaid / LightBoard `lb-xnai.lb.extra` & `asset-maid.extra` guides
    // (automatically filters out `Tagging Guide for {{user}}` so user tags never enter character actors!)
    const extraGuideLores = loreList.filter(
        (l: any) =>
            l &&
            typeof l.content === 'string' &&
            /^(?:lb-xnai\.lb\.extra|asset-maid\.extra)$/iu.test(String(l.comment ?? '').trim())
    )
    const normalizedCharName = (char.name || '').trim().toLowerCase()
    for (const gl of extraGuideLores) {
        const parsed = parseAssetMaidExtraGuide(gl.content, char.name || '')
        const nonPersonaEntries = parsed.filter((e) => !e.persona)
        for (const guideEntry of nonPersonaEntries) {
            const nameLower = guideEntry.name.toLowerCase()
            const isMainChar =
                nameLower === normalizedCharName ||
                nameLower === '{{char}}' ||
                (nonPersonaEntries.length === 1 &&
                    (normalizedCharName.includes(nameLower) || nameLower.includes(normalizedCharName)))
            const actorId = isMainChar ? 'self' : `guide:${guideEntry.name}`
            const existing = byActorId.get(actorId)
            if (!existing || !existing.appearanceTags) {
                const hasGender = /\b(?:1boy|1girl|solo)\b/iu.test(guideEntry.tags)
                const tags = hasGender ? guideEntry.tags : `solo, ${guideEntry.tags}`
                byActorId.set(actorId, {
                    actorId,
                    name: isMainChar ? char.name || guideEntry.name : guideEntry.name,
                    genderTag: /\b1girl\b/iu.test(tags)
                        ? '1girl'
                        : /\b1boy\b/iu.test(tags)
                          ? '1boy'
                          : '',
                    appearanceTags: tags,
                })
            }
        }
    }

    // 6. Fallback to global pluginStorage `asset_maid:v1:config:prompts` scoped by chaId
    if (globalPromptsCharPrompt && char.chaId) {
        for (const [id, actor] of extractFromRuntimeCharacterPromptObj(
            globalPromptsCharPrompt,
            char,
            char.chaId
        )) {
            if (!byActorId.has(id) || !byActorId.get(id)?.appearanceTags) {
                byActorId.set(id, actor)
            }
        }
    }

    return Array.from(byActorId.values())
}

export function extractPersonaPromptFromAssetMaidSettings(
    settingsCharPrompt: Record<string, any> | null | undefined,
    personaName: string
): string {
    if (!settingsCharPrompt || typeof settingsCharPrompt !== 'object') return ''
    const ps = settingsCharPrompt.personaSettings
    if (ps?.profiles && typeof ps.profiles === 'object') {
        const profiles = Object.values<any>(ps.profiles)
        const matched =
            profiles.find((p) => p?.name === personaName || p?.label === personaName) ??
            (ps.selectedPersonaKey ? ps.profiles[ps.selectedPersonaKey] : null) ??
            profiles[0]
        if (matched && typeof matched === 'object') {
            if (matched.characterForms) {
                const fromForm = extractTagsFromFormContainer(matched.characterForms)
                if (fromForm.tags) return fromForm.tags
            }
            const body =
                flattenGroupsObject(matched.basePromptGroups) ||
                (typeof matched.prompt === 'string' ? matched.prompt.trim() : '')
            if (body) {
                const gTag = genderToTag(matched.gender ?? settingsCharPrompt.personaGender)
                return ['solo', gTag, body].filter(Boolean).join(', ')
            }
        }
    }
    if (typeof settingsCharPrompt.malePersonaPrompt === 'string' && settingsCharPrompt.malePersonaPrompt.trim()) {
        const gTag = genderToTag(settingsCharPrompt.personaGender) || '1boy'
        return ['solo', gTag, settingsCharPrompt.malePersonaPrompt.trim()].filter(Boolean).join(', ')
    }
    return ''
}
