<script lang="ts">
    // MINIRisu Theme-Specific Daily 1x Entry Cut-in Ribbon (opt-in, non-blocking)
    // - Sleek full-width horizontal atmospheric ribbon at the top of the chat (no square popup card, no blackout)
    // - pointer-events: none so chat scrolling and taps are never blocked
    // - Records lastCutinDate inside requestAnimationFrame AFTER mount
    import { onMount } from "svelte";
    import { getSparkWorldPack } from "src/ts/spark/sparkWorldPacks";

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

    onMount(() => {
        if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
            onShown()
            onClose()
            return
        }
        const raf = requestAnimationFrame(() => {
            onShown()
        })
        const fadeTimer = setTimeout(() => { fading = true }, 720)
        const closeTimer = setTimeout(() => { onClose() }, 980)
        return () => {
            cancelAnimationFrame(raf)
            clearTimeout(fadeTimer)
            clearTimeout(closeTimer)
        }
    })
</script>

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

<style>
    .spark-cutin-ribbon {
        position: fixed;
        top: 14%;
        left: 0;
        right: 0;
        z-index: 90;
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
