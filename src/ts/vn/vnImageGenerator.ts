/**
 * MINIRisu Visual Novel Engine v2 — Real-Time NAI Scenery Background & Transparent Standing Generator
 *
 * Reuses AssetMaid's NovelAI API credentials, model (`nai-diffusion-5-full`), and character
 * appearance tags (`__ASSET_MAID_DATA__`) via `ipariAssetMaidBridge.ts`.
 *
 * Generated assets are saved with `vn_stage_` prefix (protected in `bootstrap.ts` `cleanChunks()`).
 */

import { unzipSync } from 'fflate'
import { fetchNative, saveAsset } from '../globalApi.svelte'
import type { character } from '../storage/database.svelte'
import {
    extractAssetMaidActorsFromCharacter,
    readAssetMaidGlobalPromptShards,
    readAssetMaidNovelAiConfig,
} from '../ipariTown/ipariAssetMaidBridge'
import { normalizeVnKey } from './vnProtocol'
import {
    findCachedBackground,
    findCachedStanding,
    saveCachedBackground,
    saveCachedStanding,
    vnEngineState,
} from './vnStore.svelte'
import {
    VN_EMOTION_META,
    type VnCachedBackground,
    type VnCachedStanding,
    type VnEmotionId,
    type VnTimeOfDay,
} from './vnTypes'

// ------------------------------------------------------------------ Korean -> English Scenery Tag Dictionary

const LOCATION_TAG_DICT: Array<[RegExp, string]> = [
    [/옥상|rooftop/i, 'school rooftop, chain link fence, open sky, concrete floor'],
    [/교실|classroom/i, 'japanese classroom, wooden desks, large windows, chalkboard'],
    [/복도|corridor|hallway/i, 'indoor hallway, polished floor, sunlit windows'],
    [/도서관|서재|library|study/i, 'grand library, tall wooden bookshelves, warm lamp light'],
    [/카페|커피|cafe|coffee/i, 'cozy cafe interior, wooden tables, coffee bar, warm ambient lighting'],
    [/침실|방|내\s*방|bedroom|room/i, 'cozy bedroom interior, bed with soft linens, window curtains'],
    [/거실|리빙|living\s*room/i, 'modern apartment living room, sofa, low table, window view'],
    [/부엌|주방|kitchen/i, 'clean home kitchen interior, counter, warm domestic atmosphere'],
    [/욕실|목욕|온천|bath|onsen/i, 'traditional wooden hot spring bath, rising steam, stone rocks'],
    [/정원|화원|garden/i, 'lush flower garden, stone path, blooming petals, foliage'],
    [/공원|park/i, 'city park, trees, wooden bench, paved walkway'],
    [/골목|뒷골목|alley/i, 'narrow back alley, urban walls, vending machine, ambient streetlights'],
    [/거리|시내|번화가|street|city/i, 'detailed city street, storefronts, pavement, atmospheric perspective'],
    [/바다|해변|백사장|beach|ocean|sea/i, 'scenic sandy beach, gentle ocean waves, wide horizon'],
    [/숲|산|forest|woods/i, 'dense atmospheric forest, tall trees, dappled light through leaves'],
    [/신사|사원|신전|shrine|temple/i, 'traditional shrine, torii gate, stone steps, ancient trees'],
    [/성|궁전|연회장|castle|palace|ballroom/i, 'ornate grand palace hall, chandeliers, marble columns, velvet drapes'],
    [/기숙사|dorm/i, 'cozy dormitory room, wooden desk, bookshelf, window'],
    [/병원|병실|의무실|hospital|infirmary/i, 'clean infirmary room, white curtains, hospital bed, window light'],
    [/술집|바|주점|라운지|bar|tavern|lounge/i, 'dimly lit stylish bar interior, glowing bottles, wooden counter'],
    [/식당|레스토랑|restaurant|dining/i, 'warm restaurant interior, set tables, soft pendant lighting'],
    [/지하철|전철|역|station|train/i, 'train station platform, tracks, benches, signage'],
    [/편의점|convenience/i, 'bright convenience store exterior at night, glowing glass windows'],
    [/사무실|집무실|office/i, 'refined private office, mahogany desk, large window, bookshelves'],
    [/차\s*안|자동차|car/i, 'view from inside a car, dashboard, street passing outside window'],
    [/무대|극장|공연장|stage|theater/i, 'grand theater stage, velvet curtains, dramatic spotlights'],
    [/저택|대저택|mansion/i, 'gothic aristocratic mansion interior, grand staircase, warm candlelight'],
]

const TIME_OF_DAY_TAGS: Record<VnTimeOfDay, string> = {
    morning: 'early morning, crisp pale blue sky, soft golden morning sunlight, fresh air',
    day: 'bright daytime, clear sky, natural sunlight, soft shadows',
    sunset: 'golden hour sunset, glowing orange and magenta sky, long warm shadows, twilight ambiance',
    night: 'deep night, starry sky, moonlight, warm glowing lamps and streetlights, atmospheric night shadows',
    rain: 'rainy weather, overcast sky, raindrops on glass, wet reflective surfaces, moody lighting',
    unknown: 'cinematic atmospheric lighting, soft depth of field',
}

export function buildVnBackgroundPrompt(location: string, timeOfDay: VnTimeOfDay): {
    positive: string
    negative: string
} {
    const matchedTags: string[] = []
    for (const [re, tags] of LOCATION_TAG_DICT) {
        if (re.test(location)) {
            matchedTags.push(tags)
        }
    }

    // Preserve ASCII English descriptors directly if the bot already wrote English location cues
    const asciiHint = location
        .replace(/[^\x20-\x7E]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

    const sceneCore =
        matchedTags.length > 0
            ? matchedTags.slice(0, 2).join(', ')
            : asciiHint.length >= 3
                ? asciiHint
                : 'atmospheric anime interior and scenic architectural view'

    const positive = [
        'no humans, scenery, visual novel background, background art',
        sceneCore,
        TIME_OF_DAY_TAGS[timeOfDay] || TIME_OF_DAY_TAGS.unknown,
        'detailed environment, rich architectural details, painterly anime background, cinematic lighting, depth of field, masterpiece, best quality, very aesthetic',
    ]
        .filter(Boolean)
        .join(', ')

    const negative =
        '1girl, 1boy, 2girls, 2boys, multiple boys, multiple girls, people, crowd, person, human, character, portrait, silhouette, face, hands, text, watermark, signature, logo, ui, dialogue box, frame, border, lowres, worst quality, blurry'

    return { positive, negative }
}

/**
 * Picks a chroma key background color that won't clash with the character's hair or clothing tags.
 */
export function pickStandingChromaKey(appearanceTags: string): 'green' | 'magenta' {
    const lower = appearanceTags.toLowerCase()
    const hasGreen = /\b(?:green\s*hair|emerald\s*hair|mint\s*hair|lime|green\s*jacket|green\s*coat|green\s*shirt|green\s*dress|green\s*kimono|green\s*uniform)\b/.test(
        lower,
    )
    return hasGreen ? 'magenta' : 'green'
}

export function buildVnStandingPrompt(args: {
    appearanceTags: string
    genderTag?: '1boy' | '1girl' | ''
    emotion: VnEmotionId
    outfit?: string
    chromaKey: 'green' | 'magenta'
}): { positive: string; negative: string } {
    const emoTags = VN_EMOTION_META[args.emotion]?.naiTags ?? VN_EMOTION_META.neutral.naiTags
    const bgTag =
        args.chromaKey === 'magenta'
            ? 'simple background, solid magenta background, chroma key magenta background, flat color background'
            : 'simple background, solid green background, chroma key green background, flat color background'

    const positive = [
        'solo',
        args.genderTag || '',
        args.appearanceTags.trim().replace(/^,+|,+$/g, ''),
        args.outfit?.trim() || '',
        emoTags,
        'cowboy shot, upper body, standing, facing viewer, looking at viewer, visual novel character sprite, clean crisp anime illustration, cel shaded, soft shading',
        bgTag,
        'masterpiece, best quality, very aesthetic',
    ]
        .filter(Boolean)
        .join(', ')

    const negative =
        'multiple boys, multiple girls, 2boys, 2girls, crowd, scenery, detailed background, furniture, shadow on background, drop shadow, gradient background, pattern background, text, watermark, signature, speech bubble, frame, border, cropped head, out of frame head, lowres, worst quality, bad anatomy'

    return { positive, negative }
}

// ------------------------------------------------------------------ Illustration Chroma-Key + Despill Cutout Engine

/**
 * Removes solid chroma-key background (green or magenta) from a high-resolution VN character illustration
 * using border-seeded BFS (protecting interior green/magenta eyes or accessories) + soft alpha feathering
 * + color spill neutralization (despill) along hair and clothing edges.
 *
 * Unlike chibi cropping, the bottom edge stays anchored so waist/thigh-up sprites sit cleanly on the stage floor.
 */
export function removeChromaKeyFromIllustration(
    srcData: Uint8ClampedArray,
    width: number,
    height: number,
    chromaKey: 'green' | 'magenta',
): { data: Uint8ClampedArray; width: number; height: number } {
    const total = width * height
    if (total === 0) return { data: srcData, width, height }

    const out = new Uint8ClampedArray(srcData)

    // Sample border pixels (top-left, top-right, mid-top) to calibrate exact generated chroma RGB
    const sampleCoords = [
        [2, 2],
        [Math.max(0, width - 3), 2],
        [Math.floor(width * 0.5), 2],
        [2, Math.floor(height * 0.25)],
        [Math.max(0, width - 3), Math.floor(height * 0.25)],
    ]
    let sumR = 0
    let sumG = 0
    let sumB = 0
    let validSamples = 0
    for (const [sx, sy] of sampleCoords) {
        const o = (sy * width + sx) * 4
        sumR += out[o]
        sumG += out[o + 1]
        sumB += out[o + 2]
        validSamples++
    }
    const bgR = validSamples ? sumR / validSamples : chromaKey === 'green' ? 0 : 255
    const bgG = validSamples ? sumG / validSamples : chromaKey === 'green' ? 255 : 0
    const bgB = validSamples ? sumB / validSamples : chromaKey === 'green' ? 0 : 255

    const chromaDistance = (r: number, g: number, b: number): number => {
        const dr = r - bgR
        const dg = g - bgG
        const db = b - bgB
        const euclid = Math.sqrt(dr * dr + dg * dg + db * db)
        // Strongly verify dominant channel matches intended chroma key so pale skin/white clothes stay safe
        if (chromaKey === 'green') {
            const greenLead = g - Math.max(r, b)
            if (greenLead < 18) return euclid + 140
        } else {
            const magentaLead = Math.min(r, b) - g
            if (magentaLead < 18) return euclid + 140
        }
        return euclid
    }

    const HARD_BG_DIST = 92
    const SOFT_BG_DIST = 148

    const visited = new Uint8Array(total)
    const isBg = new Uint8Array(total)
    const queue = new Int32Array(total)
    let head = 0
    let tail = 0

    const tryEnqueue = (idx: number) => {
        if (visited[idx]) return
        const o = idx * 4
        const d = chromaDistance(out[o], out[o + 1], out[o + 2])
        if (d <= HARD_BG_DIST) {
            visited[idx] = 1
            isBg[idx] = 1
            queue[tail++] = idx
        }
    }

    for (let x = 0; x < width; x++) {
        tryEnqueue(x)
        tryEnqueue((height - 1) * width + x)
    }
    for (let y = 0; y < height; y++) {
        tryEnqueue(y * width)
        tryEnqueue(y * width + (width - 1))
    }

    // 4-connected BFS flood fill through outer chroma key region only
    while (head < tail) {
        const idx = queue[head++]
        const x = idx % width
        const y = (idx - x) / width
        if (x > 0) tryEnqueue(idx - 1)
        if (x + 1 < width) tryEnqueue(idx + 1)
        if (y > 0) tryEnqueue(idx - width)
        if (y + 1 < height) tryEnqueue(idx + width)
    }

    // Erase flood-filled background pixels
    for (let idx = 0; idx < total; idx++) {
        if (isBg[idx]) {
            out[idx * 4 + 3] = 0
        }
    }

    // 2-pass edge feathering & color despill ONLY on pixels adjacent to the exterior background
    for (let pass = 0; pass < 2; pass++) {
        const edgeIndices: number[] = []
        for (let y = 1; y < height - 1; y++) {
            const row = y * width
            for (let x = 1; x < width - 1; x++) {
                const idx = row + x
                if (out[idx * 4 + 3] === 0) continue
                const touchesTransparent =
                    out[(idx - 1) * 4 + 3] === 0 ||
                    out[(idx + 1) * 4 + 3] === 0 ||
                    out[(idx - width) * 4 + 3] === 0 ||
                    out[(idx + width) * 4 + 3] === 0
                if (touchesTransparent) edgeIndices.push(idx)
            }
        }

        for (const idx of edgeIndices) {
            const o = idx * 4
            const r = out[o]
            const g = out[o + 1]
            const b = out[o + 2]
            const d = chromaDistance(r, g, b)

            if (d <= SOFT_BG_DIST) {
                const alphaFactor = Math.max(0, Math.min(1, (d - HARD_BG_DIST * 0.72) / (SOFT_BG_DIST - HARD_BG_DIST * 0.72)))
                out[o + 3] = Math.round(out[o + 3] * alphaFactor)
            }

            // Despill chroma fringe on remaining semi-transparent boundary pixels
            if (out[o + 3] > 0) {
                if (chromaKey === 'green') {
                    const maxRb = Math.max(r, b)
                    if (g > maxRb) {
                        out[o + 1] = Math.round(maxRb + (g - maxRb) * 0.18)
                    }
                } else {
                    const avgMg = (r + b) * 0.5
                    if (avgMg > g + 24) {
                        const clamp = Math.round(g + (avgMg - g) * 0.35)
                        out[o] = Math.min(r, clamp + 20)
                        out[o + 2] = Math.min(b, clamp + 20)
                    }
                }
            }
        }
    }

    // Tight crop left/right/top while keeping bottom flush so standing anchors cleanly to the stage bottom
    let minX = width
    let maxX = 0
    let minY = height
    for (let y = 0; y < height; y++) {
        const row = y * width
        for (let x = 0; x < width; x++) {
            if (out[(row + x) * 4 + 3] > 20) {
                if (x < minX) minX = x
                if (x > maxX) maxX = x
                if (y < minY) minY = y
            }
        }
    }

    if (minX >= maxX || minY >= height) {
        return { data: out, width, height }
    }

    const padX = 12
    const padTop = 10
    const cropX = Math.max(0, minX - padX)
    const cropW = Math.min(width - cropX, maxX - cropX + 1 + padX)
    const cropY = Math.max(0, minY - padTop)
    const cropH = height - cropY

    const cropped = new Uint8ClampedArray(cropW * cropH * 4)
    for (let y = 0; y < cropH; y++) {
        const srcRowStart = ((cropY + y) * width + cropX) * 4
        const dstRowStart = y * cropW * 4
        cropped.set(out.subarray(srcRowStart, srcRowStart + cropW * 4), dstRowStart)
    }

    return { data: cropped, width: cropW, height: cropH }
}

// ------------------------------------------------------------------ Shared NAI Request & Canvas Helpers

function extractFirstImageFromNaiZip(buf: Uint8Array, contentType: string): Uint8Array {
    if (contentType.includes('image/png') || contentType.includes('image/webp')) {
        return buf
    }
    const files = unzipSync(buf)
    for (const [name, bytes] of Object.entries(files)) {
        if (/\.(png|webp|jpg|jpeg)$/i.test(name) && bytes.byteLength > 0) {
            return bytes
        }
    }
    const first = Object.values(files)[0]
    if (first && first.byteLength > 0) return first
    throw new Error('NovelAI 응답에서 이미지를 추출하지 못했습니다.')
}

async function decodeBytesToCanvas(rawBytes: Uint8Array): Promise<HTMLCanvasElement | null> {
    if (typeof document === 'undefined') return null
    const blob = new Blob([rawBytes.slice().buffer], { type: 'image/png' })
    if (typeof createImageBitmap === 'function') {
        try {
            const bmp = await createImageBitmap(blob)
            try {
                const c = document.createElement('canvas')
                c.width = bmp.width
                c.height = bmp.height
                const ctx = c.getContext('2d', { willReadFrequently: true })
                if (!ctx) return null
                ctx.drawImage(bmp, 0, 0)
                return c
            } finally {
                bmp.close()
            }
        } catch {
            // Fall through to HTMLImageElement
        }
    }
    const url = URL.createObjectURL(blob)
    try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image()
            el.onload = () => resolve(el)
            el.onerror = () => reject(new Error('이미지 디코딩 실패'))
            el.src = url
        })
        const c = document.createElement('canvas')
        c.width = img.naturalWidth || img.width
        c.height = img.naturalHeight || img.height
        const ctx = c.getContext('2d', { willReadFrequently: true })
        if (!ctx) return null
        ctx.drawImage(img, 0, 0)
        return c
    } finally {
        URL.revokeObjectURL(url)
    }
}

async function processStandingPngCutout(
    rawBytes: Uint8Array,
    chromaKey: 'green' | 'magenta',
): Promise<Uint8Array> {
    const srcCanvas = await decodeBytesToCanvas(rawBytes)
    if (!srcCanvas) return rawBytes
    const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true })
    if (!srcCtx) return rawBytes
    const imgData = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height)
    const cut = removeChromaKeyFromIllustration(imgData.data, srcCanvas.width, srcCanvas.height, chromaKey)

    const outCanvas = document.createElement('canvas')
    outCanvas.width = cut.width
    outCanvas.height = cut.height
    const outCtx = outCanvas.getContext('2d')
    if (!outCtx) return rawBytes
    outCtx.putImageData(new ImageData(new Uint8ClampedArray(cut.data), cut.width, cut.height), 0, 0)

    const blob = await new Promise<Blob | null>((resolve) => outCanvas.toBlob((b) => resolve(b), 'image/png'))
    if (!blob) return rawBytes
    return new Uint8Array(await blob.arrayBuffer())
}

async function hashShortHex(bytes: Uint8Array): Promise<string> {
    try {
        if (typeof crypto !== 'undefined' && crypto.subtle) {
            const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer)
            return Array.from(new Uint8Array(digest))
                .slice(0, 10)
                .map((b) => b.toString(16).padStart(2, '0'))
                .join('')
        }
    } catch {
        // Fallback below
    }
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

async function callNovelAiImage(args: {
    positive: string
    negative: string
    width: number
    height: number
    signal?: AbortSignal
}): Promise<Uint8Array> {
    const cfg = await readAssetMaidNovelAiConfig()
    if (!cfg || !cfg.apiKey) {
        throw new Error('NovelAI API 키가 없습니다. 에셋메이드에 NAI API 키를 먼저 등록해 주세요.')
    }

    const seed = Math.floor(Math.random() * 4294967295)
    const isV4OrV5 = /nai-diffusion-(?:4|5)/i.test(cfg.naiModel)

    const parameters: Record<string, any> = {
        params_version: 3,
        width: args.width,
        height: args.height,
        scale: cfg.scale,
        sampler: cfg.sampler,
        steps: Math.min(28, Math.max(18, cfg.steps)),
        n_samples: 1,
        ucPreset: 0,
        qualityToggle: true,
        noise_schedule: cfg.noiseSchedule,
        cfg_rescale: cfg.cfgRescale,
        negative_prompt: args.negative,
        seed,
        extra_noise_seed: seed,
        dynamic_thresholding: false,
        controlnet_strength: 1,
        legacy: false,
        add_original_image: false,
        prefer_brownian: true,
        deliberate_euler_ancestral_bug: false,
        reference_image_multiple: [],
        reference_information_extracted_multiple: [],
        reference_strength_multiple: [],
        use_coords: false,
    }

    if (isV4OrV5) {
        parameters.v4_prompt = {
            caption: { base_caption: args.positive, char_captions: [] },
            use_coords: false,
            use_order: true,
        }
        parameters.v4_negative_prompt = {
            caption: { base_caption: args.negative, char_captions: [] },
            legacy_uc: false,
        }
        if (cfg.naiModel.includes('4-5')) {
            parameters.skip_cfg_above_sigma = 59.04722600415217
        }
    }

    const res = await fetchNative(cfg.endpoint, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/x-zip-compressed, image/png, */*',
        },
        body: JSON.stringify({
            input: args.positive,
            model: cfg.naiModel,
            action: 'generate',
            parameters,
        }),
        signal: args.signal,
    })

    if (!res.ok) {
        const errText = await res.text().catch(() => '')
        throw new Error(`NovelAI 생성 실패 (${res.status}): ${errText.slice(0, 120)}`)
    }

    const rawBuf = new Uint8Array(await res.arrayBuffer())
    const contentType = res.headers.get('content-type') || ''
    return extractFirstImageFromNaiZip(rawBuf, contentType)
}

// ------------------------------------------------------------------ Deduplicated Public Generators

const inFlightBg = new Map<string, Promise<VnCachedBackground>>()
const inFlightStanding = new Map<string, Promise<VnCachedStanding>>()

export async function generateAndCacheVnBackground(args: {
    botId?: string
    location: string
    timeOfDay: VnTimeOfDay
    cacheKey?: string
    forceRegenerate?: boolean
    customPromptHint?: string
}): Promise<VnCachedBackground> {
    const key = args.cacheKey || `${normalizeVnKey(args.location) || 'scene'}__${args.timeOfDay}`

    if (!args.forceRegenerate) {
        const cached = findCachedBackground(key, args.botId)
        if (cached) return cached
    }

    const inflightKey = `${args.botId ?? ''}::${key}`
    if (!args.forceRegenerate && inFlightBg.has(inflightKey)) {
        return inFlightBg.get(inflightKey)!
    }

    const task = (async () => {
        vnEngineState.runtime.bgGeneratingLabel = args.location
        try {
            const { positive, negative } = buildVnBackgroundPrompt(
                args.customPromptHint ? `${args.location}, ${args.customPromptHint}` : args.location,
                args.timeOfDay,
            )

            const orient = vnEngineState.settings.bgOrientation
            const isLandscape =
                orient === 'landscape' ||
                (orient === 'auto' && typeof window !== 'undefined' && window.innerWidth > window.innerHeight)
            const width = isLandscape ? 1216 : 832
            const height = isLandscape ? 832 : 1216

            const pngBytes = await callNovelAiImage({ positive, negative, width, height })
            const hash = await hashShortHex(pngBytes)
            const assetId = await saveAsset(pngBytes, `vn_stage_bg_${hash}`, `vn_stage_bg_${hash}.png`)

            const entry: VnCachedBackground = {
                key,
                label: args.location,
                location: args.location,
                timeOfDay: args.timeOfDay,
                assetId,
                promptUsed: positive,
                createdAt: Date.now(),
                botId: args.botId,
            }
            await saveCachedBackground(entry)
            return entry
        } finally {
            vnEngineState.runtime.bgGeneratingLabel = ''
            inFlightBg.delete(inflightKey)
        }
    })()

    inFlightBg.set(inflightKey, task)
    return task
}

export async function generateAndCacheVnStanding(args: {
    botId: string
    char: character | null | undefined
    charName: string
    emotion: VnEmotionId
    outfit?: string
    forceRegenerate?: boolean
}): Promise<VnCachedStanding> {
    const charKey = normalizeVnKey(args.charName) || 'char'
    const targetEmotion: VnEmotionId =
        vnEngineState.settings.autoGenerateEmotionVariants || args.forceRegenerate ? args.emotion : 'neutral'
    const cacheKey = `${args.botId}::${charKey}::${targetEmotion}`

    if (!args.forceRegenerate) {
        const cached = findCachedStanding(args.botId, charKey, targetEmotion)
        if (cached) return cached
    }

    if (!args.forceRegenerate && inFlightStanding.has(cacheKey)) {
        return inFlightStanding.get(cacheKey)!
    }

    const task = (async () => {
        vnEngineState.runtime.standingGeneratingName = args.charName
        try {
            const globalShards = await readAssetMaidGlobalPromptShards()
            const actors = extractAssetMaidActorsFromCharacter(args.char, globalShards.promptsCharPrompt)
            const matchedActor =
                actors.find((a) => normalizeVnKey(a.name) === charKey) ??
                actors.find((a) => normalizeVnKey(a.name).includes(charKey) || charKey.includes(normalizeVnKey(a.name))) ??
                actors.find((a) => a.actorId === 'self') ??
                actors[0]

            const appearanceTags =
                matchedActor?.appearanceTags?.trim() ||
                `${args.charName}, anime character, expressive eyes, detailed hair`
            const genderTag = matchedActor?.genderTag || ''
            const chromaKey = pickStandingChromaKey(appearanceTags)

            const { positive, negative } = buildVnStandingPrompt({
                appearanceTags,
                genderTag,
                emotion: targetEmotion,
                outfit: args.outfit,
                chromaKey,
            })

            const rawPng = await callNovelAiImage({
                positive,
                negative,
                width: 832,
                height: 1216,
            })

            const cutoutPng = await processStandingPngCutout(rawPng, chromaKey)
            const hash = await hashShortHex(cutoutPng)
            const assetId = await saveAsset(
                cutoutPng,
                `vn_stage_char_${hash}`,
                `vn_stage_char_${charKey}_${targetEmotion}.png`,
            )

            const entry: VnCachedStanding = {
                key: cacheKey,
                botId: args.botId,
                charName: args.charName,
                emotion: targetEmotion,
                outfit: args.outfit,
                assetId,
                promptUsed: positive,
                createdAt: Date.now(),
            }
            await saveCachedStanding(entry)
            return entry
        } finally {
            vnEngineState.runtime.standingGeneratingName = ''
            inFlightStanding.delete(cacheKey)
        }
    })()

    inFlightStanding.set(cacheKey, task)
    return task
}
