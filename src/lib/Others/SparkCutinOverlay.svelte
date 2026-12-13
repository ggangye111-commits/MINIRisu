<script lang="ts">
    // MINIRisu Spark entry cut-in.
    // - Themes with an AFTERTONE pack play AFTERTONE's own cut-in (src/ts/spark/cutins/<skinId>.json, made by
    //   tools/aftertone-cutins). It closes when its animations have finished (sparkCutins.svelte.ts).
    // - Spark's own skins (star, flower) have no AFTERTONE cut-in and show the thin text ribbon instead.
    // - pointer-events: none, so taps and scrolling are never blocked. onShown runs after the first painted frame
    //   (App.svelte records the day there; a preview from Spark settings records nothing).
    import { onMount } from "svelte";
    import { getSparkWorldPack } from "src/ts/spark/sparkWorldPacks";
    import {
        ensureCutinFonts,
        hasAftertoneCutin,
        loadAftertoneCutin,
        splitCssImports,
        waitForCutinAnimations,
        waitForQuietMoment,
        type SparkCutinFile,
    } from "src/ts/spark/sparkCutins.svelte";

    let {
        skinId = 'star',
        name = '',
        imageUrl = '',
        skinLabel = '',
        onShown = () => {},
        onClose = () => {},
    }: {
        skinId?: string
        name?: string
        imageUrl?: string
        skinLabel?: string
        onShown?: () => void
        onClose?: () => void
    } = $props()

    let pack = $derived(getSparkWorldPack(skinId))
    let fading = $state(false)
    // Decided once when the overlay opens: a new overlay is mounted for every cut-in.
    const useAftertone = hasAftertoneCutin(skinId)
    let cutin = $state<SparkCutinFile | null>(null)
    let stage = $state<HTMLDivElement | null>(null)

    function afterFirstPaint(run: () => void): () => void {
        let second = 0
        const first = requestAnimationFrame(() => { second = requestAnimationFrame(run) })
        return () => { cancelAnimationFrame(first); cancelAnimationFrame(second) }
    }

    onMount(() => {
        const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        if (reduced) {
            onShown()
            onClose()
            return
        }
        if (useAftertone) {
            let cancelled = false
            let cancelPaint = () => {}
            const play = async () => {
                const file = await loadAftertoneCutin(skinId)
                if (cancelled) return
                if (!file) {
                    onClose()
                    return
                }
                // Fonts first (once, cached) and only when the bot screen is done building: see sparkCutins.
                const { imports, css } = splitCssImports(file.css)
                await Promise.all([ensureCutinFonts(imports), waitForQuietMoment()])
                if (cancelled) return
                cutin = { ...file, css }
                cancelPaint = afterFirstPaint(() => {
                    if (cancelled) return
                    if (!stage) {
                        // Never leave a cut-in on screen that cannot be watched to its end.
                        onClose()
                        return
                    }
                    onShown()
                    const startedAt = performance.now()
                    waitForCutinAnimations(stage).then(() => {
                        const ms = Math.round(performance.now() - startedAt)
                        // Shows in the developer window: a cut-in that ran far longer than its animations means the
                        // phone was too busy to draw it (the lag/afterimage Jeongmin saw on Shigaraki).
                        if (ms > 4000) console.warn(`[Spark cut-in] ${skinId} stayed ${ms}ms on screen`)
                        if (!cancelled) onClose()
                    })
                })
            }
            play()
            return () => {
                cancelled = true
                cancelPaint()
            }
        }
        const cancelPaint = afterFirstPaint(() => onShown())
        const fadeTimer = setTimeout(() => { fading = true }, 720)
        const closeTimer = setTimeout(() => { onClose() }, 980)
        return () => {
            cancelPaint()
            clearTimeout(fadeTimer)
            clearTimeout(closeTimer)
        }
    })
</script>

{#if useAftertone}
    {#if cutin}
        <div class="spark-cutin-stage" data-spark-cutin={cutin.skinId} aria-hidden="true" bind:this={stage}>
            <!-- Generated from AFTERTONE's own theme pack by tools/aftertone-cutins (trusted, committed files). -->
            {@html `<style>${cutin.css}</style>${cutin.html}`}
        </div>
    {/if}
{:else}
<div
    class="spark-cutin-ribbon"
    class:fading
    data-cutin-kind={pack.cutinKind}
    aria-hidden="true"
    style="
        --sc-surface: {pack.surface};
        --sc-border: {pack.border};
        --sc-accent: {pack.accent};
        --sc-text: {pack.text};
        --sc-muted: {pack.muted};
    "
>
    <div class="spark-cutin-line"></div>
    <div class="spark-cutin-inner">
        <span class="spark-cutin-sub">{pack.cutinSubtitle}</span>
        <span class="spark-cutin-sep"></span>
        <strong class="spark-cutin-name">{name}</strong>
        {#if skinLabel}
            <span class="spark-cutin-skin">{skinLabel}</span>
        {/if}
    </div>
    <div class="spark-cutin-line bottom"></div>
</div>
{/if}

<style>
    .spark-cutin-stage {
        position: fixed;
        inset: 0;
        /* Above MINIRisu's full-screen windows (9990) so a preview from Spark settings shows; below alerts (10000). */
        z-index: 9995;
        pointer-events: none;
        overflow: hidden;
        contain: layout paint;
    }
    .spark-cutin-ribbon {
        position: fixed;
        top: 14%;
        left: 0;
        right: 0;
        z-index: 9995;
        pointer-events: none;
        display: flex;
        flex-direction: column;
        align-items: center;
        background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--sc-surface) 88%, transparent) 18%, color-mix(in srgb, var(--sc-surface) 88%, transparent) 82%, transparent);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        padding: 12px 18px;
        animation: sc-ribbon-in 320ms cubic-bezier(0.2, 0.85, 0.25, 1) both;
        transition: opacity 240ms ease, transform 240ms ease;
    }
    .spark-cutin-ribbon.fading {
        opacity: 0;
        transform: translateY(-6px);
    }
    .spark-cutin-line {
        width: min(92vw, 480px);
        height: 1px;
        background: linear-gradient(90deg, transparent, var(--sc-accent), transparent);
        opacity: 0.85;
        animation: sc-sweep 640ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
    }
    .spark-cutin-line.bottom {
        opacity: 0.45;
    }
    .spark-cutin-inner {
        display: flex;
        align-items: baseline;
        justify-content: center;
        flex-wrap: wrap;
        gap: 10px;
        padding: 8px 0;
        letter-spacing: 0.08em;
    }
    .spark-cutin-sub {
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.22em;
        color: var(--sc-accent);
        text-transform: uppercase;
    }
    .spark-cutin-sep {
        width: 14px;
        height: 1px;
        background: var(--sc-border);
        align-self: center;
    }
    .spark-cutin-name {
        font-size: 16px;
        font-weight: 700;
        color: var(--sc-text);
    }
    .spark-cutin-skin {
        font-size: 11px;
        color: var(--sc-muted);
    }
    @keyframes sc-ribbon-in {
        from { opacity: 0; transform: scaleX(0.92); }
        to { opacity: 1; transform: scaleX(1); }
    }
    @keyframes sc-sweep {
        from { transform: scaleX(0.15); opacity: 0; }
        to { transform: scaleX(1); opacity: 0.85; }
    }
</style>
