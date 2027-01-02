/**
 * Extracts structured Visual Novel (Otome/VN game stage) steps from a rendered Spark/Risu message HTML
 * AND optional raw message data (`msg.data`) for MINIRisu VN Engine v2.
 *
 * Preserves:
 *  - Spark character portrait card (`img.x-risu-ssp-avatar`) as initial portrait fallback
 *  - Inline AssetMaid / markdown / bot-regex illustrations (`<img>` AND `background-image: url(...)`)
 *    flagged as `isEventCg: true` so the stage hides standings and shows the illustration fullscreen like a real VN CG
 *  - Explicit hidden VN directives (`<!--VN: bg=... | char=... | bgm=... | cg=... | fx=... -->` or `[VN|...]`)
 *  - POV / Scene / Volume-Chapter headings (`《Andrew》`, `[Scene|...]`, `Volume 1 · Chapter 2`, `<h1>~<h4>`)
 *    routed into the slim scene ribbon AND parsed into normalized location + timeOfDay for live background lookup
 *  - Interactive `[Choices]` / `<choices>` blocks extracted into `parsed.choices` instead of leaking into narration
 *  - Speaker name, Spark custom/auto speaker color, dialogue vs inner thought, bilingual lines, and emotion/mood inference
 *  - Rich custom HTML widgets (Ipari status window, skip record `.x-risu-jmr`, tables) intact as widget steps
 */

import { resolveSpeakerColor } from './sparkSettings.svelte'
import {
    extractChoicesFromRaw,
    extractRawVnDirectives,
    extractSceneFromRaw,
    inferBgmMoodFromText,
    inferEmotionFromText,
    parseSceneHeader,
    stripVnDirectiveTags,
} from '../vn/vnProtocol'
import type {
    VnBgmMoodId,
    VnChoiceItem,
    VnDirective,
    VnEmotionId,
    VnParsedScene,
    VnTimeOfDay,
} from '../vn/vnTypes'

export interface VnStep {
    kind: 'narration' | 'dialogue' | 'thought' | 'widget'
    speaker?: string
    speakerColor?: string
    /** Primary text (or original foreign line when bilingual) */
    mainText: string
    /** Secondary Korean translation line when bilingual */
    subText?: string
    /** Active stage image URL as of this step (portrait or latest CG illustration) */
    imageUrl?: string
    /** True when a brand-new CG illustration appeared right on this step */
    isNewIllustration?: boolean
    /** True when `imageUrl` is a real inline/event CG (AssetMaid or bot illustration) rather than a portrait fallback */
    isEventCg?: boolean
    /** Separate portrait fallback URL from Spark's top portrait card */
    portraitFallbackUrl?: string
    /** Active POV / Scene / Volume-Chapter caption (`2026년 ...`, `Andrew`, `Chapter 2 ...`) */
    sceneCaption?: string
    /** Structured scene location & time of day for background matching / live generation */
    sceneLocation?: string
    sceneTimeOfDay?: VnTimeOfDay
    sceneCacheKey?: string
    /** Explicit VN directive triggered on this step (from `<!--VN:...-->` or `[VN|...]`) */
    directive?: VnDirective
    /** Inferred standard VN emotion for speaker standing expression */
    inferredEmotion?: VnEmotionId
    /** Inferred BGM mood for zero-config soundtrack matching */
    inferredBgmMood?: VnBgmMoodId
    /** Raw sanitized HTML for `'widget'` steps (status windows, summary cards) */
    widgetHtml?: string
}

export interface ParsedVnScript {
    initialImageUrl?: string
    portraitFallbackUrl?: string
    initialScene?: VnParsedScene | null
    initialDirective?: VnDirective | null
    choices: VnChoiceItem[]
    steps: VnStep[]
}

const WIDGET_CLASS_RE = /\b(?:x-risu-lb-|x-risu-jmr\b|x-risu-imh-|x-risu-status|x-risu-ip-status)/i
const ILLUSTRATION_CONTAINER_RE = /\b(?:x-risu-am-image|x-risu-am-slot|x-risu-am-card|x-risu-am-caption|x-risu-am-wrap|x-risu-inlay)/i
const STORY_HEADING_RE = /^(?:볼륨|Volume|Vol\.?|챕터|Chapter|Episode|Ep\.?|Act|Part)\b[\s\d.\-–—·•|:：]*.*$/iu
const ASSET_KEY_ONLY_RE = /^(?:[A-Za-z0-9-]+(?:\.[A-Za-z0-9_-]+)+|[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+)$/
const CHOICES_HEADER_RE = /^(?:\[\s*Choices?\s*\]|선택지|Choices?|【\s*선택지\s*】)$/i

function cleanVisibleText(el: Element | null | undefined): string {
    if (!el) return ''
    const raw = (el.textContent ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    return stripVnDirectiveTags(raw)
}

function isHiddenElement(el: HTMLElement): boolean {
    if (el.getAttribute('aria-hidden') === 'true' || el.hidden) return true
    const style = (el.getAttribute('style') ?? '').toLowerCase()
    if (/display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\s|;|$)/.test(style)) return true
    const cls = el.className || ''
    if (typeof cls === 'string' && /\b(?:sr-only|x-risu-sr-only|hidden)\b/.test(cls)) return true
    return false
}

/** Extracts an image URL from either `<img src>` or inline `style="background-image: url(...)"`. */
function extractImageUrlsFromElement(el: Element): string[] {
    const urls: string[] = []
    const pushUrl = (raw: string | null | undefined) => {
        const u = (raw ?? '').trim().replace(/^['"]|['"]$/g, '')
        if (u && !urls.includes(u)) urls.push(u)
    }

    if (el.tagName.toLowerCase() === 'img') {
        pushUrl(el.getAttribute('src'))
    }
    el.querySelectorAll<HTMLImageElement>('img[src]').forEach((im) => pushUrl(im.getAttribute('src')))

    const checkBg = (node: Element) => {
        const style = node.getAttribute('style')
        if (!style || !style.includes('url(')) return
        const m = style.match(/background(?:-image)?\s*:[^;]*url\(\s*(['"]?)([^'")]+)\1\s*\)/i)
        if (m?.[2]) pushUrl(m[2])
    }
    checkBg(el)
    el.querySelectorAll('[style*="url("]').forEach(checkBg)

    return urls
}

function isIllustrationContainer(el: HTMLElement): boolean {
    const tag = el.tagName.toLowerCase()
    const cls = typeof el.className === 'string' ? el.className : ''
    if (tag === 'figure' || tag === 'figcaption') return true
    if (el.hasAttribute('data-am-slot-id') || ILLUSTRATION_CONTAINER_RE.test(cls)) return true
    return false
}

function mergeDirectives(a: VnDirective | undefined, b: VnDirective): VnDirective {
    if (!a) return { ...b }
    return {
        ...a,
        ...b,
        chars: b.chars ? [...(a.chars ?? []), ...b.chars] : a.chars,
    }
}

export function extractVnStepsFromRenderedHtml(
    renderedHtml: string,
    opts?: {
        roomKey?: string
        userName?: string
        defaultCharName?: string
        rawData?: string
    },
): ParsedVnScript {
    const doc = new DOMParser().parseFromString(`<body><div id="vn-root">${renderedHtml}</div></body>`, 'text/html')
    const root = doc.getElementById('vn-root')
    if (!root) {
        return {
            choices: extractChoicesFromRaw(opts?.rawData),
            steps: [],
        }
    }

    const rawDirectives = extractRawVnDirectives(opts?.rawData)
    const rawInitialScene = extractSceneFromRaw(opts?.rawData)
    const choices = extractChoicesFromRaw(opts?.rawData)
    const choiceTextSet = new Set(choices.map((c) => c.text.trim().toLowerCase()))

    // Strip pure metadata, ambient decoration, hidden helper nodes, and script/style tags
    root.querySelectorAll(
        '.x-risu-ssp-ambient, .x-risu-ssp-message-head, .x-risu-spark-tts, style, script, figcaption, .x-risu-am-caption, .x-risu-am-meta, choices'
    ).forEach((n) => n.remove())
    root.querySelectorAll<HTMLElement>('*').forEach((n) => {
        if (isHiddenElement(n)) n.remove()
    })

    // 1. Check for Spark top portrait card (`img.x-risu-ssp-avatar`)
    let portraitFallbackUrl: string | undefined
    let currentImageUrl: string | undefined
    let currentImageIsEventCg = false
    let cgStepsRemaining = 0

    const portraitImg = root.querySelector<HTMLImageElement>('img.x-risu-ssp-avatar')
    if (portraitImg) {
        const src = portraitImg.getAttribute('src')?.trim()
        if (src) {
            portraitFallbackUrl = src
            currentImageUrl = src
            currentImageIsEventCg = false
        }
        portraitImg.closest('.x-risu-ssp-image-shell')?.remove()
        portraitImg.remove()
    }

    const steps: VnStep[] = []
    let currentSceneCaption: string | undefined = rawInitialScene?.raw
    let currentScene: VnParsedScene | null = rawInitialScene
    let pendingNewImage = false
    let skippingChoicesTail = false

    const copyContainer = root.querySelector<HTMLElement>('.x-risu-ssp-copy') ?? root

    const isChoiceLineText = (text: string): boolean => {
        if (choices.length === 0) return false
        const stripped = text
            .replace(/^(?:\[\d+\]|\d+[.)]|[A-Da-d][.)]|[-*•▸▶◆◇])\s+/, '')
            .replace(/^\*{1,2}(.+?)\*{1,2}$/, '$1')
            .trim()
            .toLowerCase()
        return choiceTextSet.has(stripped)
    }

    const attachSceneAndCgMeta = (step: VnStep): VnStep => {
        const activeEventCg = currentImageIsEventCg && (pendingNewImage || cgStepsRemaining > 0)
        const enriched: VnStep = {
            ...step,
            imageUrl: currentImageUrl,
            isNewIllustration: pendingNewImage,
            isEventCg: activeEventCg,
            portraitFallbackUrl,
            sceneCaption: currentSceneCaption,
            sceneLocation: currentScene?.location,
            sceneTimeOfDay: currentScene?.timeOfDay,
            sceneCacheKey: currentScene?.cacheKey,
            inferredEmotion: inferEmotionFromText(
                [step.mainText, step.subText].filter(Boolean).join(' '),
            ),
            inferredBgmMood: inferBgmMoodFromText(
                [step.mainText, step.subText, currentSceneCaption].filter(Boolean).join(' '),
                currentScene?.timeOfDay,
            ),
        }
        if (pendingNewImage) {
            pendingNewImage = false
            // Keep fullscreen Event CG active for this beat + 1 follow-up beat, then return to BG+Standing
            cgStepsRemaining = currentImageIsEventCg ? 2 : 0
        } else if (cgStepsRemaining > 0) {
            cgStepsRemaining -= 1
        }
        return enriched
    }

    const pushDialogueFromElements = (labelEl: HTMLElement | null, bodyEl: HTMLElement) => {
        const nameNode = labelEl?.querySelector('[x-risu-cue-name]') ?? labelEl
        const speaker = cleanVisibleText(nameNode) || undefined
        const isThought =
            bodyEl.classList.contains('x-risu-spark-edit-thought') ||
            bodyEl.getAttribute('x-risu-cue-kind') === 'thought'

        const origEl = bodyEl.querySelector('.x-risu-spark-bilingual-original')
        const transEl = bodyEl.querySelector('.x-risu-spark-bilingual-translation')
        let mainText = ''
        let subText: string | undefined

        if (origEl && transEl) {
            mainText = cleanVisibleText(origEl)
            subText = cleanVisibleText(transEl) || undefined
        } else {
            mainText = cleanVisibleText(bodyEl)
        }
        if (!mainText && subText) {
            mainText = subText
            subText = undefined
        }
        if (!mainText) return

        const inlineStyle = labelEl?.getAttribute('style') || bodyEl.getAttribute('style') || ''
        const accentMatch = inlineStyle.match(/--spark-accent\s*:\s*(#[0-9a-fA-F]{6})/)
        const speakerColor =
            accentMatch?.[1] ??
            (speaker ? resolveSpeakerColor(speaker, opts?.roomKey, opts?.userName) : '#B8CFF2')

        steps.push(
            attachSceneAndCgMeta({
                kind: isThought ? 'thought' : 'dialogue',
                speaker,
                speakerColor,
                mainText,
                subText,
            }),
        )
    }

    const walk = (container: Element) => {
        const children = Array.from(container.children)
        for (let i = 0; i < children.length; i++) {
            const el = children[i] as HTMLElement
            const tag = el.tagName.toLowerCase()
            const cls = typeof el.className === 'string' ? el.className : ''

            // Skip scene break dividers
            if (cls.includes('x-risu-spark-scene-break') || tag === 'hr') {
                // Scene breaks naturally close a lingering event CG beat
                cgStepsRemaining = 0
                continue
            }

            // Skip rendered `[Choices]` header & list when interactive choices were extracted
            if (choices.length > 0) {
                const probe = cleanVisibleText(el)
                if (CHOICES_HEADER_RE.test(probe)) {
                    skippingChoicesTail = true
                    continue
                }
                if (skippingChoicesTail && (tag === 'ol' || tag === 'ul' || isChoiceLineText(probe))) {
                    continue
                }
            }

            // POV, Scene, or Volume/Chapter headings update the scene ribbon instead of dialogue box
            if (
                cls.includes('x-risu-spark-pov') ||
                cls.includes('x-risu-ip-scene') ||
                /^h[1-4]$/.test(tag)
            ) {
                const cap = cleanVisibleText(el)
                if (cap) {
                    currentSceneCaption = cap
                    const parsedSc = parseSceneHeader(cap)
                    if (parsedSc) currentScene = parsedSc
                    cgStepsRemaining = 0
                }
                continue
            }

            // AssetMaid / figure / inlay illustration containers: take ONLY their image(s), NEVER leak captions/quotes!
            if (isIllustrationContainer(el)) {
                const imgUrls = extractImageUrlsFromElement(el)
                if (imgUrls.length > 0) {
                    currentImageUrl = imgUrls[imgUrls.length - 1]
                    currentImageIsEventCg = true
                    pendingNewImage = true
                }
                continue
            }

            // Rich custom widget blocks (Ipari status window, 야스스킵 .jmr card, tables, details)
            if (
                WIDGET_CLASS_RE.test(cls) ||
                tag === 'table' ||
                tag === 'details' ||
                el.querySelector('table, details')
            ) {
                const txt = cleanVisibleText(el)
                if (txt.length > 0) {
                    steps.push(
                        attachSceneAndCgMeta({
                            kind: 'widget',
                            mainText: txt.slice(0, 120),
                            widgetHtml: el.outerHTML,
                        }),
                    )
                }
                continue
            }

            // Any element wrapping an illustration (`<img>` or CSS `background-image: url(...)`)
            const hasSparkDialogueOrNarration = Boolean(
                el.querySelector('.x-risu-spark-edit-cue-label, .x-risu-spark-edit-cue-dialogue, .x-risu-spark-edit-narration'),
            )
            const imgUrls = extractImageUrlsFromElement(el)
            if (imgUrls.length > 0 && !hasSparkDialogueOrNarration) {
                currentImageUrl = imgUrls[imgUrls.length - 1]
                currentImageIsEventCg = true
                pendingNewImage = true
                continue
            }

            // Direct Spark cue label + dialogue pair
            if (cls.includes('x-risu-spark-edit-cue-label')) {
                const next = children[i + 1] as HTMLElement | undefined
                if (
                    next &&
                    typeof next.className === 'string' &&
                    next.className.includes('x-risu-spark-edit-cue-dialogue')
                ) {
                    pushDialogueFromElements(el, next)
                    i += 1
                    continue
                }
            }
            if (cls.includes('x-risu-spark-edit-cue-dialogue')) {
                pushDialogueFromElements(null, el)
                continue
            }

            // Direct Spark narration span
            if (cls.includes('x-risu-spark-edit-narration') || cls.includes('x-risu-spark-tip-box')) {
                const text = cleanVisibleText(el)
                if (!text || ASSET_KEY_ONLY_RE.test(text)) continue
                if (choices.length > 0 && (CHOICES_HEADER_RE.test(text) || isChoiceLineText(text))) {
                    skippingChoicesTail = true
                    continue
                }
                const sceneFromLine = parseSceneHeader(text)
                if (sceneFromLine && /^\[?\s*Scene\s*\|/i.test(text)) {
                    currentSceneCaption = sceneFromLine.raw
                    currentScene = sceneFromLine
                    cgStepsRemaining = 0
                    continue
                }
                if (STORY_HEADING_RE.test(text) && text.length <= 120) {
                    currentSceneCaption = text
                    continue
                }
                steps.push(
                    attachSceneAndCgMeta({
                        kind: 'narration',
                        mainText: text,
                    }),
                )
                continue
            }

            // Walk into wrapper elements (`<p>`, `<div>`, `<blockquote>`) that hold inner Spark spans or illustrations
            if (
                hasSparkDialogueOrNarration ||
                el.querySelector(
                    '.x-risu-spark-pov, .x-risu-am-image, [data-am-slot-id], figure, p, blockquote, h1, h2, h3, h4',
                )
            ) {
                walk(el)
                continue
            }

            // Fallback plain paragraph / list item
            const plain = cleanVisibleText(el)
            if (!plain || ASSET_KEY_ONLY_RE.test(plain)) continue
            if (choices.length > 0 && (CHOICES_HEADER_RE.test(plain) || isChoiceLineText(plain))) {
                skippingChoicesTail = true
                continue
            }
            const sceneFromPlain = parseSceneHeader(plain)
            if (sceneFromPlain && /^\[?\s*Scene\s*\|/i.test(plain)) {
                currentSceneCaption = sceneFromPlain.raw
                currentScene = sceneFromPlain
                cgStepsRemaining = 0
                continue
            }
            if (STORY_HEADING_RE.test(plain) && plain.length <= 120) {
                currentSceneCaption = plain
                continue
            }
            steps.push(
                attachSceneAndCgMeta({
                    kind: 'narration',
                    mainText: plain,
                }),
            )
        }
    }

    walk(copyContainer)

    if (steps.length === 0) {
        const rawFallback = cleanVisibleText(copyContainer)
        if (rawFallback) {
            for (const chunk of rawFallback.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean)) {
                if (ASSET_KEY_ONLY_RE.test(chunk)) continue
                steps.push(
                    attachSceneAndCgMeta({
                        kind: 'narration',
                        mainText: chunk,
                    }),
                )
            }
        }
        if (steps.length === 0 && currentImageUrl) {
            steps.push(
                attachSceneAndCgMeta({
                    kind: 'narration',
                    mainText: currentSceneCaption || opts?.defaultCharName || '…',
                }),
            )
            steps[0].isNewIllustration = true
            steps[0].isEventCg = currentImageIsEventCg
        }
    }

    if (pendingNewImage && currentImageUrl && steps.length > 0) {
        const last = steps[steps.length - 1]
        last.imageUrl = currentImageUrl
        last.isEventCg = currentImageIsEventCg
        last.isNewIllustration = true
    }

    // Map positioned explicit VN directives (`<!--VN:...-->`) onto corresponding steps
    let initialDirective: VnDirective | null = null
    if (rawDirectives.length > 0 && steps.length > 0) {
        for (const item of rawDirectives) {
            const targetIdx = Math.min(
                steps.length - 1,
                Math.max(0, Math.floor(item.ratio * steps.length)),
            )
            steps[targetIdx].directive = mergeDirectives(steps[targetIdx].directive, item.directive)
            if (targetIdx === 0) {
                initialDirective = mergeDirectives(initialDirective ?? undefined, item.directive)
            }
            // If explicit directive specifies `cg=` or `cg=clear`, honor it on that step
            if (item.directive.clearCg) {
                steps[targetIdx].isEventCg = false
            }
            if (item.directive.bg) {
                const dirParsed = parseSceneHeader(`[Scene|0|${item.directive.timeOfDay ?? ''}|${item.directive.bg}]`)
                if (dirParsed) {
                    steps[targetIdx].sceneLocation = item.directive.bg
                    steps[targetIdx].sceneTimeOfDay = item.directive.timeOfDay ?? dirParsed.timeOfDay
                    steps[targetIdx].sceneCacheKey = dirParsed.cacheKey
                }
            }
        }
    } else if (rawDirectives.length > 0) {
        initialDirective = rawDirectives[0].directive
    }

    return {
        initialImageUrl: portraitFallbackUrl || steps[0]?.imageUrl,
        portraitFallbackUrl,
        initialScene: rawInitialScene ?? currentScene,
        initialDirective,
        choices,
        steps,
    }
}
