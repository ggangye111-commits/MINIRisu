import { unzipSync } from 'fflate'
import { fetchNative, saveAsset } from '../globalApi.svelte'
import { requestChatData } from '../process/request/request'
import type { character } from '../storage/database.svelte'
import {
    ASSET_MAID_DEFAULT_NAI_MODEL,
    readAssetMaidNovelAiConfig,
} from './ipariAssetMaidBridge'
import {
    IPARI_CHIBI_POSES,
    type IpariChibiPose,
    type IpariNaiOverrideSettings,
} from './ipariTownTypes'

/**
 * Pure pixel-level silhouette-sealing corner BFS flood-fill + white sticker-border trim + tight crop.
 * 1. Dilates definite character pixels (`hardBarrier`) by `SEAL_RADIUS` (4px) to seal 1-3px diagonal
 *    pixel-art outline gaps so white hair (Gojo), cream hair (Douma), and white jackets (Yoshida) never leak!
 * 2. Flood-fills exterior from image borders outside the dilated seal.
 * 3. Walks inward up to `SEAL_RADIUS + 2` steps through pale sticker border pixels while blocking
 *    pinched outline chokepoints, stripping the white sticker border right down to the pixel outline.
 */
export function removeBackgroundFromRgbaBuffer(
    srcData: Uint8ClampedArray,
    width: number,
    height: number
): { data: Uint8ClampedArray; width: number; height: number } {
    const total = width * height
    if (total === 0) {
        return { data: srcData, width, height }
    }

    const out = new Uint8ClampedArray(srcData)

    const cornerIndices = [
        0,
        (width - 1) * 4,
        (height - 1) * width * 4,
        ((height - 1) * width + (width - 1)) * 4,
    ]
    const rs = cornerIndices.map((i) => out[i]).sort((a, b) => a - b)
    const gs = cornerIndices.map((i) => out[i + 1]).sort((a, b) => a - b)
    const bs = cornerIndices.map((i) => out[i + 2]).sort((a, b) => a - b)
    const bgR = (rs[1] + rs[2]) * 0.5
    const bgG = (gs[1] + gs[2]) * 0.5
    const bgB = (bs[1] + bs[2]) * 0.5

    const hardBarrier = new Uint8Array(total)
    const lumArr = new Float32Array(total)
    const satArr = new Float32Array(total)

    for (let idx = 0; idx < total; idx++) {
        const o = idx * 4
        const r = out[o]
        const g = out[o + 1]
        const b = out[o + 2]
        const a = out[o + 3]

        const lum = 0.299 * r + 0.587 * g + 0.114 * b
        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b
        const sat = maxC - minC
        lumArr[idx] = lum
        satArr[idx] = sat

        const diff = Math.max(Math.abs(r - bgR), Math.abs(g - bgG), Math.abs(b - bgB))
        if (a >= 40 && (lum < 212 || sat >= 18 || diff >= 42)) {
            hardBarrier[idx] = 1
        }
    }

    // Dilate hardBarrier by SEAL_RADIUS = 4 (8-connected Chebyshev dilation) to seal diagonal pixel gaps
    const SEAL_RADIUS = 4
    let sealed = new Uint8Array(hardBarrier)
    let nextSealed = new Uint8Array(total)
    for (let step = 0; step < SEAL_RADIUS; step++) {
        nextSealed.set(sealed)
        for (let y = 0; y < height; y++) {
            const row = y * width
            for (let x = 0; x < width; x++) {
                if (!sealed[row + x]) continue
                const y0 = y > 0 ? y - 1 : 0
                const y1 = y < height - 1 ? y + 1 : height - 1
                const x0 = x > 0 ? x - 1 : 0
                const x1 = x < width - 1 ? x + 1 : width - 1
                for (let ny = y0; ny <= y1; ny++) {
                    const nRow = ny * width
                    for (let nx = x0; nx <= x1; nx++) {
                        nextSealed[nRow + nx] = 1
                    }
                }
            }
        }
        const tmp = sealed
        sealed = nextSealed
        nextSealed = tmp
    }

    const bgMask = new Uint8Array(total)
    const queue = new Int32Array(total)
    let head = 0
    let tail = 0

    const trySeed = (idx: number) => {
        if (!bgMask[idx] && !sealed[idx]) {
            bgMask[idx] = 1
            queue[tail++] = idx
        }
    }

    for (let x = 0; x < width; x++) {
        trySeed(x)
        trySeed((height - 1) * width + x)
    }
    for (let y = 0; y < height; y++) {
        trySeed(y * width)
        trySeed(y * width + (width - 1))
    }

    while (head < tail) {
        const cur = queue[head++]
        const cy = (cur / width) | 0
        const cx = cur - cy * width

        if (cy > 0) {
            const n = cur - width
            if (!bgMask[n] && !sealed[n]) {
                bgMask[n] = 1
                queue[tail++] = n
            }
        }
        if (cy < height - 1) {
            const n = cur + width
            if (!bgMask[n] && !sealed[n]) {
                bgMask[n] = 1
                queue[tail++] = n
            }
        }
        if (cx > 0) {
            const n = cur - 1
            if (!bgMask[n] && !sealed[n]) {
                bgMask[n] = 1
                queue[tail++] = n
            }
        }
        if (cx < width - 1) {
            const n = cur + 1
            if (!bgMask[n] && !sealed[n]) {
                bgMask[n] = 1
                queue[tail++] = n
            }
        }
    }

    // Precompute pinched chokepoints (opposite hardBarrier neighbors across a 1px gap)
    const canTrim = new Uint8Array(total)
    for (let y = 0; y < height; y++) {
        const row = y * width
        for (let x = 0; x < width; x++) {
            const idx = row + x
            if (hardBarrier[idx]) continue
            const up = y > 0 ? hardBarrier[idx - width] : 0
            const dn = y < height - 1 ? hardBarrier[idx + width] : 0
            const lf = x > 0 ? hardBarrier[idx - 1] : 0
            const rt = x < width - 1 ? hardBarrier[idx + 1] : 0
            const ul = y > 0 && x > 0 ? hardBarrier[idx - width - 1] : 0
            const dr = y < height - 1 && x < width - 1 ? hardBarrier[idx + width + 1] : 0
            const ur = y > 0 && x < width - 1 ? hardBarrier[idx - width + 1] : 0
            const dl = y < height - 1 && x > 0 ? hardBarrier[idx + width - 1] : 0
            const pinched = (up && dn) || (lf && rt) || (ul && dr) || (ur && dl)
            if (!pinched) {
                canTrim[idx] = 1
            }
        }
    }

    // Step inward up to SEAL_RADIUS + 2 pixels to strip the white sticker border cleanly down to the outline
    for (let pass = 0; pass < SEAL_RADIUS + 2; pass++) {
        const additions: number[] = []
        for (let y = 0; y < height; y++) {
            const row = y * width
            for (let x = 0; x < width; x++) {
                const idx = row + x
                if (bgMask[idx] || !canTrim[idx]) continue
                const touchesBg =
                    (y > 0 && bgMask[idx - width] === 1) ||
                    (y < height - 1 && bgMask[idx + width] === 1) ||
                    (x > 0 && bgMask[idx - 1] === 1) ||
                    (x < width - 1 && bgMask[idx + 1] === 1)
                if (touchesBg) {
                    additions.push(idx)
                }
            }
        }
        if (additions.length === 0) break
        for (const idx of additions) {
            bgMask[idx] = 1
        }
    }

    // Apply transparency and soft edge defringing
    let minX = width
    let minY = height
    let maxX = -1
    let maxY = -1

    for (let y = 0; y < height; y++) {
        const row = y * width
        for (let x = 0; x < width; x++) {
            const idx = row + x
            const o = idx * 4
            if (bgMask[idx]) {
                out[o + 3] = 0
                continue
            }
            const touchesBg =
                (y > 0 && bgMask[idx - width] === 1) ||
                (y < height - 1 && bgMask[idx + width] === 1) ||
                (x > 0 && bgMask[idx - 1] === 1) ||
                (x < width - 1 && bgMask[idx + 1] === 1)
            if (touchesBg && lumArr[idx] > 180 && satArr[idx] < 32) {
                out[o + 3] = Math.round(out[o + 3] * 0.35)
            }
            if (out[o + 3] > 16) {
                if (x < minX) minX = x
                if (x > maxX) maxX = x
                if (y < minY) minY = y
                if (y > maxY) maxY = y
            }
        }
    }

    if (maxX < minX || maxY < minY) {
        return { data: out, width, height }
    }

    const pad = 4
    const x0 = Math.max(0, minX - pad)
    const y0 = Math.max(0, minY - pad)
    const x1 = Math.min(width, maxX + 1 + pad)
    const y1 = Math.min(height, maxY + 1 + pad)
    const cropW = x1 - x0
    const cropH = y1 - y0
    const cropped = new Uint8ClampedArray(cropW * cropH * 4)

    for (let cy = 0; cy < cropH; cy++) {
        const srcStart = ((y0 + cy) * width + x0) * 4
        const dstStart = cy * cropW * 4
        cropped.set(out.subarray(srcStart, srcStart + cropW * 4), dstStart)
    }

    return { data: cropped, width: cropW, height: cropH }
}

async function decodeImageBytesToCanvas(rawBytes: Uint8Array): Promise<HTMLCanvasElement | null> {
    if (typeof document === 'undefined') return null
    const blob = new Blob([rawBytes as unknown as BlobPart], { type: 'image/png' })

    if (typeof createImageBitmap === 'function') {
        try {
            const bitmap = await createImageBitmap(blob)
            try {
                const c = document.createElement('canvas')
                c.width = bitmap.width
                c.height = bitmap.height
                const ctx = c.getContext('2d', { willReadFrequently: true })
                if (!ctx) return null
                ctx.drawImage(bitmap, 0, 0)
                return c
            } finally {
                bitmap.close()
            }
        } catch {
            // Fall through to HTMLImageElement loader on older Android WebViews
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

export async function processChibiImageBytes(
    rawBytes: Uint8Array,
    autoRemoveBg: boolean,
    maxDimension = 384
): Promise<Uint8Array> {
    if (typeof document === 'undefined') {
        return rawBytes
    }
    const srcCanvas = await decodeImageBytesToCanvas(rawBytes)
    if (!srcCanvas || srcCanvas.width === 0 || srcCanvas.height === 0) {
        return rawBytes
    }
    const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true })
    if (!srcCtx) return rawBytes
    const imgData = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height)

    const processed = autoRemoveBg
        ? removeBackgroundFromRgbaBuffer(imgData.data, srcCanvas.width, srcCanvas.height)
        : { data: imgData.data, width: srcCanvas.width, height: srcCanvas.height }

    const cropCanvas = document.createElement('canvas')
    cropCanvas.width = processed.width
    cropCanvas.height = processed.height
    const cropCtx = cropCanvas.getContext('2d')
    if (!cropCtx) return rawBytes
    const outImgData = new ImageData(new Uint8ClampedArray(processed.data), processed.width, processed.height)
    cropCtx.putImageData(outImgData, 0, 0)

    let finalCanvas = cropCanvas
    if (processed.width > maxDimension || processed.height > maxDimension) {
        const ratio = Math.min(maxDimension / processed.width, maxDimension / processed.height)
        const dstW = Math.max(1, Math.round(processed.width * ratio))
        const dstH = Math.max(1, Math.round(processed.height * ratio))
        const scaledCanvas = document.createElement('canvas')
        scaledCanvas.width = dstW
        scaledCanvas.height = dstH
        const sCtx = scaledCanvas.getContext('2d')
        if (sCtx) {
            sCtx.imageSmoothingEnabled = false
            sCtx.drawImage(cropCanvas, 0, 0, dstW, dstH)
            finalCanvas = scaledCanvas
        }
    }

    const outBlob = await new Promise<Blob | null>((resolve) =>
        finalCanvas.toBlob((b) => resolve(b), 'image/png')
    )
    if (!outBlob) return rawBytes
    return new Uint8Array(await outBlob.arrayBuffer())
}

async function hashChibiBytes(pngBytes: Uint8Array): Promise<string> {
    try {
        if (typeof crypto !== 'undefined' && crypto.subtle) {
            const digest = await crypto.subtle.digest(
                'SHA-256',
                pngBytes.slice().buffer
            )
            return Array.from(new Uint8Array(digest))
                .slice(0, 16)
                .map((b) => b.toString(16).padStart(2, '0'))
                .join('')
        }
    } catch {
        // Fallback below
    }
    return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Persist a chibi sprite PNG with an explicit `ipari_chibi_` prefix so `cleanChunks()`
 * never prunes it even if pluginStorage hasn't finished flushing yet.
 */
export async function saveIpariChibiAsset(
    pngBytes: Uint8Array,
    poseHint = 'chibi'
): Promise<string> {
    const hashPart = await hashChibiBytes(pngBytes)
    return await saveAsset(pngBytes, `ipari_chibi_${hashPart}`, `ipari_chibi_${poseHint}.png`)
}

export async function importChibiSpriteFromFile(
    file: File,
    autoRemoveBg = true
): Promise<string> {
    const raw = new Uint8Array(await file.arrayBuffer())
    const processed = await processChibiImageBytes(raw, autoRemoveBg)
    return await saveIpariChibiAsset(processed, 'upload')
}

export function buildChibiPositivePrompt(
    basePositivePrompt: string,
    appearanceTags: string,
    pose: IpariChibiPose,
    posePromptOverride?: string
): string {
    const poseSpec = IPARI_CHIBI_POSES.find((p) => p.id === pose) ?? IPARI_CHIBI_POSES[0]
    const cleanBase = basePositivePrompt.trim().replace(/,+$/, '')
    const cleanApp = appearanceTags.trim().replace(/^,+|,+$/g, '')
    const cleanPose = (posePromptOverride?.trim() || poseSpec.promptTags).replace(/^,+|,+$/g, '')
    return [cleanBase, cleanApp, cleanPose].filter(Boolean).join(', ')
}

function extractFirstImageFromNaiResponse(buf: Uint8Array, contentType: string): Uint8Array {
    if (contentType.includes('image/png') || contentType.includes('image/webp')) {
        return buf
    }
    // NovelAI returns a ZIP archive containing `image_0.png`
    const files = unzipSync(buf)
    for (const [name, bytes] of Object.entries(files)) {
        if (/\.(png|webp|jpg|jpeg)$/i.test(name) && bytes.byteLength > 0) {
            return bytes
        }
    }
    const first = Object.values(files)[0]
    if (first && first.byteLength > 0) return first
    throw new Error('NovelAI 응답 ZIP에서 이미지를 찾지 못했습니다.')
}

export async function resolveEffectiveNaiSettings(override: IpariNaiOverrideSettings) {
    const am = override.useAssetMaidCredentials ? await readAssetMaidNovelAiConfig() : null
    const apiKey = (am?.apiKey || override.apiKey || '').trim()
    const model = (
        (am?.apiKey ? am.naiModel : '') ||
        override.naiModel ||
        ASSET_MAID_DEFAULT_NAI_MODEL
    ).trim()
    const endpoint = am?.endpoint || 'https://image.novelai.net/ai/generate-image'
    return {
        apiKey,
        model,
        endpoint,
        sampler: am?.sampler || override.sampler || 'k_euler_ancestral',
        noiseSchedule: am?.noiseSchedule || override.noiseSchedule || 'karras',
        steps: override.steps || am?.steps || 28,
        scale: override.scale || am?.scale || 6,
        cfgRescale: override.cfgRescale ?? am?.cfgRescale ?? 0.5,
        width: override.width || 1024,
        height: override.height || 1024,
        basePositivePrompt: override.basePositivePrompt,
        negativePrompt: override.negativePrompt,
        autoRemoveBg: override.autoRemoveBg,
        fromAssetMaid: Boolean(am?.apiKey),
    }
}

export async function generateChibiPoseWithNovelAi(args: {
    appearanceTags: string
    pose: IpariChibiPose
    posePromptOverride?: string
    naiSettings: IpariNaiOverrideSettings
    signal?: AbortSignal
}): Promise<string> {
    const cfg = await resolveEffectiveNaiSettings(args.naiSettings)
    if (!cfg.apiKey) {
        throw new Error(
            'NovelAI API 키가 없습니다. 에셋메이드에 키를 등록하거나 이파리 타운 설정에서 NAI 키를 입력해 주세요.'
        )
    }
    if (!args.appearanceTags.trim()) {
        throw new Error('캐릭터 외형 태그(예: solo, 1boy, black hair...)를 먼저 입력하거나 추출해 주세요.')
    }

    const positive = buildChibiPositivePrompt(
        cfg.basePositivePrompt,
        args.appearanceTags,
        args.pose,
        args.posePromptOverride
    )
    const negative = cfg.negativePrompt.trim()
    const seed = Math.floor(Math.random() * 4294967295)
    const isV4OrV5 = /nai-diffusion-(?:4|5)/i.test(cfg.model)

    const parameters: Record<string, any> = {
        params_version: 3,
        width: cfg.width,
        height: cfg.height,
        scale: cfg.scale,
        sampler: cfg.sampler,
        steps: cfg.steps,
        n_samples: 1,
        ucPreset: 0,
        qualityToggle: true,
        noise_schedule: cfg.noiseSchedule,
        cfg_rescale: cfg.cfgRescale,
        negative_prompt: negative,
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
            caption: {
                base_caption: positive,
                char_captions: [],
            },
            use_coords: false,
            use_order: true,
        }
        parameters.v4_negative_prompt = {
            caption: {
                base_caption: negative,
                char_captions: [],
            },
            legacy_uc: false,
        }
        if (cfg.model.includes('4-5')) {
            parameters.skip_cfg_above_sigma = 59.04722600415217
        }
    }

    const body = JSON.stringify({
        input: positive,
        model: cfg.model,
        action: 'generate',
        parameters,
    })

    const res = await fetchNative(cfg.endpoint, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.apiKey}`,
        },
        body,
        signal: args.signal,
        requestTimeoutMs: 120000,
        logFetch: false,
    })

    if (!res.ok) {
        const errText = (await res.text().catch(() => '')).slice(0, 300)
        throw new Error(`NovelAI 요청 실패 (HTTP ${res.status}): ${errText || res.statusText}`)
    }

    const contentType = res.headers.get('content-type') ?? ''
    const rawZipOrPng = new Uint8Array(await res.arrayBuffer())
    const extractedPng = extractFirstImageFromNaiResponse(rawZipOrPng, contentType)
    const processedPng = await processChibiImageBytes(extractedPng, cfg.autoRemoveBg)
    return await saveIpariChibiAsset(processedPng, args.pose)
}

export function stripUserTaggingGuideSections(raw: string): string {
    if (!raw) return ''
    const lines = raw.replace(/\r\n?/gu, '\n').split('\n')
    const out: string[] = []
    let skippingUserSection = false
    let inFence = false

    for (const line of lines) {
        if (/^\s*```/u.test(line)) {
            inFence = !inFence
            if (!skippingUserSection) out.push(line)
            continue
        }
        if (!inFence) {
            const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*$/u.exec(line)
            if (heading) {
                const title = heading[1].trim()
                if (/^tagging\s+guide\s+for\s+(?:\{\{\s*user\s*\}\}|user\b)/iu.test(title)) {
                    skippingUserSection = true
                    continue
                }
                skippingUserSection = false
            }
        }
        if (!skippingUserSection) {
            out.push(line)
        }
    }
    return out.join('\n').trim()
}

/**
 * Extracts concise English Danbooru appearance tags for a character from their card description
 * via MINIRisu's subModel when AssetMaid tags aren't registered yet.
 */
export async function extractAppearanceTagsWithSubmodel(
    char: character,
    targetActorName?: string
): Promise<string> {
    const targetName = (targetActorName || char.name || 'Character').trim()
    const descSnippet = stripUserTaggingGuideSections(
        [char.desc, char.personality].filter(Boolean).join('\n')
    ).slice(0, 4000)

    const loreSnippets = (char.globalLore ?? [])
        .filter(
            (l: any) =>
                l &&
                typeof l.content === 'string' &&
                l.comment !== '__ASSET_MAID_DATA__' &&
                !/^(?:lb-xnai\.lb\.extra|asset-maid\.extra)$/iu.test(String(l.comment ?? '').trim()) &&
                !/tagging\s*guide\s*for\s*(?:\{\{\s*user\s*\}\}|user)/iu.test(String(l.comment ?? '')) &&
                (l.comment?.includes(targetName) || l.key?.includes(targetName))
        )
        .slice(0, 3)
        .map((l: any) => stripUserTaggingGuideSections(l.content).slice(0, 1200))
        .join('\n')

    const sourceContext = [descSnippet, loreSnippets].filter(Boolean).join('\n\n').trim()
    if (!sourceContext) {
        return `solo, 1boy`
    }

    const res = await requestChatData(
        {
            currentChar: char,
            formated: [
                {
                    role: 'system',
                    content:
                        'You convert a character profile into concise NovelAI / Danbooru English visual appearance tags for a full-body chibi sprite. STRICTLY ignore any {{user}} appearance or "Tagging Guide for {{user}}" sections — output visual tags ONLY for the named Target Character. Output ONLY a single comma-separated line of tags (start with "solo, 1boy" or "solo, 1girl", followed by canonical character name tag if from a known anime/manga, hair color, hair style, eye color, distinctive accessories, and signature default outfit). No markdown, no explanations, no pose or background tags.',
                },
                {
                    role: 'user',
                    content: `Target Character: ${targetName}\n\nProfile:\n${sourceContext}`,
                },
            ],
            bias: {},
            useStreaming: false,
            noMultiGen: true,
            maxTokens: 220,
            temperature: 0.2,
        },
        'submodel'
    )

    if (res.type !== 'success' || !res.result.trim()) {
        throw new Error(res.type === 'fail' ? res.result : '보조모델 응답이 비어 있습니다.')
    }

    const cleaned = res.result
        .replace(/<Thoughts>[\s\S]*?<\/Thoughts>/gi, '')
        .replace(/```[\s\S]*?```/g, '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)[0] ?? ''

    return cleaned.replace(/^tags:\s*/i, '').trim()
}
