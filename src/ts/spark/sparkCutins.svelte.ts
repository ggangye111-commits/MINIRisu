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
