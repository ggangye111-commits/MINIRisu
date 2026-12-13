// MINIRisu: AFTERTONE's own theme cut-ins, played by Spark when you enter a bot.
//
// tools/aftertone-cutins/render-cutins.mjs turns each AFTERTONE theme pack's cut-in (React) into
// static HTML + only the CSS it uses: src/ts/spark/cutins/<skinId>.json (images in public/spark-cutins/).
// The files are loaded only when a cut-in plays, so 36 themes cost nothing at start-up.
// Skins without an AFTERTONE pack (Spark's own `star`, `flower`) keep the text ribbon in SparkCutinOverlay.

export interface SparkCutinFile {
    skinId: string
    source: string
    html: string
    css: string
}

const cutinLoaders = import.meta.glob<SparkCutinFile>('./cutins/*.json', { import: 'default' })

function loaderKey(skinId: string): string {
    return `./cutins/${skinId}.json`
}

export function hasAftertoneCutin(skinId: string): boolean {
    return loaderKey(skinId) in cutinLoaders
}

export async function loadAftertoneCutin(skinId: string): Promise<SparkCutinFile | null> {
    const load = cutinLoaders[loaderKey(skinId)]
    if (!load) return null
    try {
        return await load()
    } catch (error) {
        console.warn('[MINIRisu Spark] cut-in failed to load:', skinId, error)
        return null
    }
}

// ------------------------------------------------------------------ Getting ready to play

/**
 * The generated CSS starts with AFTERTONE's Google Fonts `@import`. Inside the cut-in's own <style> that import
 * ran again on every play, and the fonts arrived while the cut-in was already moving. The imports are taken out
 * here and loaded once as <link>s in the page head (cached afterwards), before the cut-in starts.
 */
export function splitCssImports(css: string): { imports: string[]; css: string } {
    const imports: string[] = []
    const rest = css.replace(/@import\s+(?:url\(\s*)?["']([^"']+)["']\s*\)?[^;]*;\s*/g, (_all, url: string) => {
        imports.push(url)
        return ''
    })
    return { imports, css: rest }
}

const linkedFontSheets = new Map<string, Promise<void>>()

/** Loads the cut-in's web fonts once (at most `maxMs`; a cut-in plays with fallback fonts rather than waiting long). */
export async function ensureCutinFonts(urls: string[], maxMs = 1500): Promise<void> {
    if (typeof document === 'undefined' || urls.length === 0) return
    const loads = urls.map((url) => {
        let load = linkedFontSheets.get(url)
        if (!load) {
            load = new Promise<void>((resolve) => {
                const link = document.createElement('link')
                link.rel = 'stylesheet'
                link.href = url
                link.dataset.sparkCutinFonts = ''
                link.onload = () => resolve()
                link.onerror = () => resolve()
                document.head.appendChild(link)
            }).then(() => document.fonts?.ready.then(() => undefined))
            linkedFontSheets.set(url, load)
        }
        return load
    })
    await Promise.race([Promise.all(loads), new Promise<void>((resolve) => setTimeout(resolve, maxMs))])
}

/**
 * Waits until the page is quiet. A cut-in is shown when a bot opens, exactly while the chat is being built;
 * animations of SVG strokes run on that same busy thread, so they froze half-way and their lines stayed on
 * screen (Shigaraki's cracks). Starting after the busy part lets the whole cut-in run smoothly.
 */
export function waitForQuietMoment(maxMs = 2500): Promise<void> {
    return new Promise((resolve) => {
        const idle = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
        if (typeof idle === 'function') {
            idle(() => resolve(), { timeout: maxMs })
        } else {
            setTimeout(resolve, 300)
        }
    })
}

/** Longest a cut-in may stay on screen, for animations that never end on their own. */
export const CUTIN_MAX_MS = 4500

/**
 * Resolves when every finite animation inside `root` has finished (or after CUTIN_MAX_MS).
 * Infinite loops (a twinkle that repeats forever) are ignored, otherwise the cut-in would never close.
 */
export async function waitForCutinAnimations(root: Element, maxMs = CUTIN_MAX_MS): Promise<void> {
    const animations = typeof root.getAnimations === 'function' ? root.getAnimations({ subtree: true }) : []
    const finite = animations.filter((a) => {
        const end = a.effect?.getComputedTiming().endTime
        return typeof end === 'number' && Number.isFinite(end)
    })
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, maxMs))
    if (finite.length === 0) {
        // Nothing animates (motion reduced, or a still cut-in): show it briefly.
        await Promise.race([new Promise<void>((resolve) => setTimeout(resolve, 900)), timeout])
        return
    }
    await Promise.race([Promise.allSettled(finite.map((a) => a.finished)).then(() => undefined), timeout])
}

// ------------------------------------------------------------------ Preview from Spark settings

/** A preview request from the Spark settings panel; App.svelte plays it without recording the day. */
export const sparkCutinPreview = $state<{ request: { skinId: string; name: string; at: number } | null }>({ request: null })

export function previewSparkCutin(skinId: string, name: string): void {
    sparkCutinPreview.request = { skinId, name, at: Date.now() }
}
