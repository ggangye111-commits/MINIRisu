/**
 * Extracts structured Visual Novel (Otome/VN game stage) steps from a rendered Spark/Risu message HTML.
 *
 * Preserves:
 *  - Spark character portrait card (`img.x-risu-ssp-avatar`) as initial stage visual
 *  - Inline AssetMaid / markdown / bot-regex illustrations (`<img>` AND `background-image: url(...)`) switching
 *    the stage CG right at the moment they appear, while stripping illustration captions/quotes so they never
 *    leak into the dialogue box
 *  - POV / Scene / Volume-Chapter headings (`《Andrew》`, `[Scene|...]`, `Volume 1 · Chapter 2`, `<h1>~<h4>`)
 *    routed into the slim scene ribbon instead of awkward dialogue-box narration steps
 *  - Speaker name, Spark custom/auto speaker color, dialogue vs inner thought, and bilingual (original large + Korean translation small)
 *  - Rich custom HTML widgets (Ipari status window, skip record `.x-risu-jmr`, tables) intact as widget steps
 */

import { resolveSpeakerColor } from './sparkSettings.svelte'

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
    /** Active POV / Scene / Volume-Chapter caption (`2026년 ...`, `Andrew`, `Chapter 2 ...`) */
    sceneCaption?: string
    /** Raw sanitized HTML for `'widget'` steps (status windows, summary cards) */
    widgetHtml?: string
}

export interface ParsedVnScript {
    initialImageUrl?: string
    steps: VnStep[]
}

const WIDGET_CLASS_RE = /\b(?:x-risu-lb-|x-risu-jmr\b|x-risu-imh-|x-risu-status|x-risu-ip-status)/i
const ILLUSTRATION_CONTAINER_RE = /\b(?:x-risu-am-image|x-risu-am-slot|x-risu-am-card|x-risu-am-caption|x-risu-am-wrap|x-risu-inlay)/i
const STORY_HEADING_RE = /^(?:볼륨|Volume|Vol\.?|챕터|Chapter|Episode|Ep\.?|Act|Part)\b[\s\d.\-–—·•|:：]*.*$/iu
const ASSET_KEY_ONLY_RE = /^(?:[A-Za-z0-9-]+(?:\.[A-Za-z0-9_-]+)+|[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+)$/

function cleanVisibleText(el: Element | null | undefined): string {
    if (!el) return ''
    return (el.textContent ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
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

export function extractVnStepsFromRenderedHtml(
    renderedHtml: string,
    opts?: {
        roomKey?: string
        userName?: string
        defaultCharName?: string
    },
): ParsedVnScript {
    const doc = new DOMParser().parseFromString(`<body><div id="vn-root">${renderedHtml}</div></body>`, 'text/html')
    const root = doc.getElementById('vn-root')
    if (!root) return { steps: [] }

    // Strip pure metadata, ambient decoration, hidden helper nodes, and script/style tags
    root.querySelectorAll(
        '.x-risu-ssp-ambient, .x-risu-ssp-message-head, .x-risu-spark-tts, style, script, figcaption, .x-risu-am-caption, .x-risu-am-meta'
    ).forEach((n) => n.remove())
    root.querySelectorAll<HTMLElement>('*').forEach((n) => {
        if (isHiddenElement(n)) n.remove()
    })

    // 1. Check for Spark top portrait card (`img.x-risu-ssp-avatar`)
    let currentImageUrl: string | undefined
    const portraitImg = root.querySelector<HTMLImageElement>('img.x-risu-ssp-avatar')
    if (portraitImg) {
        const src = portraitImg.getAttribute('src')?.trim()
        if (src) currentImageUrl = src
        portraitImg.closest('.x-risu-ssp-image-shell')?.remove()
        portraitImg.remove()
    }

    const steps: VnStep[] = []
    let currentSceneCaption: string | undefined
    let pendingNewImage = false

    const copyContainer = root.querySelector<HTMLElement>('.x-risu-ssp-copy') ?? root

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
        const speakerColor = accentMatch?.[1] ?? (speaker ? resolveSpeakerColor(speaker, opts?.roomKey, opts?.userName) : '#B8CFF2')

        steps.push({
            kind: isThought ? 'thought' : 'dialogue',
            speaker,
            speakerColor,
            mainText,
            subText,
            imageUrl: currentImageUrl,
            isNewIllustration: pendingNewImage,
            sceneCaption: currentSceneCaption,
        })
        pendingNewImage = false
    }

    const walk = (container: Element) => {
        const children = Array.from(container.children)
        for (let i = 0; i < children.length; i++) {
            const el = children[i] as HTMLElement
            const tag = el.tagName.toLowerCase()
            const cls = typeof el.className === 'string' ? el.className : ''

            // Skip scene break dividers
            if (cls.includes('x-risu-spark-scene-break') || tag === 'hr') {
                continue
            }

            // POV, Scene, or Volume/Chapter headings update the scene ribbon instead of dialogue box
            if (
                cls.includes('x-risu-spark-pov') ||
                cls.includes('x-risu-ip-scene') ||
                /^h[1-4]$/.test(tag)
            ) {
                const cap = cleanVisibleText(el)
                if (cap) currentSceneCaption = cap
                continue
            }

            // AssetMaid / figure / inlay illustration containers: take ONLY their image(s), NEVER leak captions/quotes!
            if (isIllustrationContainer(el)) {
                const imgUrls = extractImageUrlsFromElement(el)
                if (imgUrls.length > 0) {
                    currentImageUrl = imgUrls[imgUrls.length - 1]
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
                    steps.push({
                        kind: 'widget',
                        mainText: txt.slice(0, 120),
                        widgetHtml: el.outerHTML,
                        imageUrl: currentImageUrl,
                        sceneCaption: currentSceneCaption,
                    })
                    pendingNewImage = false
                }
                continue
            }

            // Any element wrapping an illustration (`<img>` or CSS `background-image: url(...)`)
            const hasSparkDialogueOrNarration = Boolean(
                el.querySelector('.x-risu-spark-edit-cue-label, .x-risu-spark-edit-cue-dialogue, .x-risu-spark-edit-narration')
            )
            const imgUrls = extractImageUrlsFromElement(el)
            if (imgUrls.length > 0 && !hasSparkDialogueOrNarration) {
                currentImageUrl = imgUrls[imgUrls.length - 1]
                pendingNewImage = true
                // If this block is an image card (e.g. AssetMaid wrapped inside `<p>` or bot regex image div with caption),
                // do NOT emit its accompanying caption/alt text as a narration step!
                continue
            }

            // Direct Spark cue label + dialogue pair
            if (cls.includes('x-risu-spark-edit-cue-label')) {
                const next = children[i + 1] as HTMLElement | undefined
                if (next && (typeof next.className === 'string' && next.className.includes('x-risu-spark-edit-cue-dialogue'))) {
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
                if (STORY_HEADING_RE.test(text) && text.length <= 120) {
                    currentSceneCaption = text
                    continue
                }
                steps.push({
                    kind: 'narration',
                    mainText: text,
                    imageUrl: currentImageUrl,
                    isNewIllustration: pendingNewImage,
                    sceneCaption: currentSceneCaption,
                })
                pendingNewImage = false
                continue
            }

            // Walk into wrapper elements (`<p>`, `<div>`, `<blockquote>`) that hold inner Spark spans or illustrations
            if (
                hasSparkDialogueOrNarration ||
                el.querySelector(
                    '.x-risu-spark-pov, .x-risu-am-image, [data-am-slot-id], figure, p, blockquote, h1, h2, h3, h4'
                )
            ) {
                walk(el)
                continue
            }

            // Fallback plain paragraph / list item
            const plain = cleanVisibleText(el)
            if (!plain || ASSET_KEY_ONLY_RE.test(plain)) continue
            if (STORY_HEADING_RE.test(plain) && plain.length <= 120) {
                currentSceneCaption = plain
                continue
            }
            steps.push({
                kind: 'narration',
                mainText: plain,
                imageUrl: currentImageUrl,
                isNewIllustration: pendingNewImage,
                sceneCaption: currentSceneCaption,
            })
            pendingNewImage = false
        }
    }

    walk(copyContainer)

    if (steps.length === 0) {
        const rawFallback = cleanVisibleText(copyContainer)
        if (rawFallback) {
            for (const chunk of rawFallback.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean)) {
                if (ASSET_KEY_ONLY_RE.test(chunk)) continue
                steps.push({
                    kind: 'narration',
                    mainText: chunk,
                    imageUrl: currentImageUrl,
                    sceneCaption: currentSceneCaption,
                })
            }
        }
        if (steps.length === 0 && currentImageUrl) {
            steps.push({
                kind: 'narration',
                mainText: currentSceneCaption || opts?.defaultCharName || '…',
                imageUrl: currentImageUrl,
                isNewIllustration: true,
                sceneCaption: currentSceneCaption,
            })
            pendingNewImage = false
        }
    }

    if (pendingNewImage && currentImageUrl && steps.length > 0) {
        steps[steps.length - 1].imageUrl = currentImageUrl
    }

    return {
        initialImageUrl: portraitImg?.getAttribute('src')?.trim() || steps[0]?.imageUrl,
        steps,
    }
}
