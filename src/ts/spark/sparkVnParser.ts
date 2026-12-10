/**
 * Extracts structured Visual Novel (Otome/VN game stage) steps from a rendered Spark/Risu message HTML.
 *
 * Preserves:
 *  - Spark character portrait card (`img.x-risu-ssp-avatar`) as initial stage visual
 *  - Inline AssetMaid / markdown illustrations (`img`) switching the stage CG right at the moment they appear
 *  - POV / Scene headers (`《Andrew》`, `[Scene|...]`) as ambient scene ribbons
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
    /** Active POV or Scene caption (`Andrew`, `2026-11-04 · 신주쿠 본사`, etc.) */
    sceneCaption?: string
    /** Raw sanitized HTML for `'widget'` steps (status windows, summary cards) */
    widgetHtml?: string
}

export interface ParsedVnScript {
    initialImageUrl?: string
    steps: VnStep[]
}

const WIDGET_CLASS_RE = /\b(?:x-risu-lb-|x-risu-jmr\b|x-risu-imh-|x-risu-status|x-risu-ip-status)/i

function cleanVisibleText(el: Element | null | undefined): string {
    if (!el) return ''
    return (el.textContent ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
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

    // Strip pure metadata/ambient decoration nodes
    root.querySelectorAll('.x-risu-ssp-ambient, .x-risu-ssp-message-head, .x-risu-spark-tts, style, script').forEach((n) => n.remove())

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

        // Extract accent color from inline `--spark-accent:#HEX` or resolve from Spark palette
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
            const cls = el.className || ''

            // Skip scene break dividers (visual pause only)
            if (cls.includes('x-risu-spark-scene-break') || tag === 'hr') {
                continue
            }

            // POV or Scene header updates the ambient ribbon caption
            if (cls.includes('x-risu-spark-pov') || cls.includes('x-risu-ip-scene')) {
                const cap = cleanVisibleText(el)
                if (cap) currentSceneCaption = cap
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

            // Standalone or AssetMaid illustration image (`img` or `.x-risu-am-image`)
            const imgs = tag === 'img' ? [el as HTMLImageElement] : Array.from(el.querySelectorAll<HTMLImageElement>('img'))
            if (imgs.length > 0) {
                // Check if this element is purely an image container (no meaningful dialogue/narration text)
                const clone = el.cloneNode(true) as HTMLElement
                clone.querySelectorAll('img').forEach((im) => im.remove())
                const leftoverText = cleanVisibleText(clone)
                for (const im of imgs) {
                    const src = im.getAttribute('src')?.trim()
                    if (src) {
                        currentImageUrl = src
                        pendingNewImage = true
                    }
                }
                if (!leftoverText) {
                    continue
                }
            }

            // Direct Spark cue label + dialogue pair
            if (cls.includes('x-risu-spark-edit-cue-label')) {
                const next = children[i + 1] as HTMLElement | undefined
                if (next && (next.className || '').includes('x-risu-spark-edit-cue-dialogue')) {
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
                if (text) {
                    steps.push({
                        kind: 'narration',
                        mainText: text,
                        imageUrl: currentImageUrl,
                        isNewIllustration: pendingNewImage,
                        sceneCaption: currentSceneCaption,
                    })
                    pendingNewImage = false
                }
                continue
            }

            // If this container wraps inner Spark spans or multiple paragraphs (e.g. `<p>` containing cue label + dialogue), walk inside!
            if (
                el.querySelector(
                    '.x-risu-spark-edit-cue-label, .x-risu-spark-edit-cue-dialogue, .x-risu-spark-edit-narration, .x-risu-spark-pov, p, blockquote'
                )
            ) {
                walk(el)
                continue
            }

            // Fallback plain paragraph / list item (when Spark is disabled or custom plain block)
            const plain = cleanVisibleText(el)
            if (plain) {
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
    }

    walk(copyContainer)

    // If the entire message had raw text directly on root with zero element wrappers
    if (steps.length === 0) {
        const rawFallback = cleanVisibleText(copyContainer)
        if (rawFallback) {
            for (const chunk of rawFallback.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean)) {
                steps.push({
                    kind: 'narration',
                    mainText: chunk,
                    imageUrl: currentImageUrl,
                })
            }
        }
    }

    // If an image appeared after the very last text line, attach it to the final step so it isn't missed
    if (pendingNewImage && currentImageUrl && steps.length > 0) {
        steps[steps.length - 1].imageUrl = currentImageUrl
    }

    return {
        initialImageUrl: portraitImg?.getAttribute('src')?.trim() || steps[0]?.imageUrl,
        steps,
    }
}
