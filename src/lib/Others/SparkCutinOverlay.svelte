<script lang="ts">
    // MINIRisu Theme-Specific Daily 1x Entry Cut-in Overlay (S6 fix)
    // - Non-blocking 780ms translucent motif (no full black blackout)
    // - Calls `onShown` inside requestAnimationFrame AFTER mount so `lastCutinDate` is only recorded once visible
    // - Dismisses immediately on tap or Android BackLayer; respects prefers-reduced-motion
    import { onMount } from "svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";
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
        const fadeTimer = setTimeout(() => { fading = true }, 620)
        const closeTimer = setTimeout(() => { onClose() }, 860)
        return () => {
            cancelAnimationFrame(raf)
            clearTimeout(fadeTimer)
            clearTimeout(closeTimer)
        }
    })
</script>

<BackLayer onback={onClose} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
    class="spark-cutin-root"
    class:fading
    data-cutin-kind={pack.cutinKind}
    style="
        --sc-surface: {pack.surface};
        --sc-border: {pack.border};
        --sc-accent: {pack.accent};
        --sc-text: {pack.text};
        --sc-muted: {pack.muted};
        --sc-radius: {pack.radius};
    "
    onclick={onClose}
>
    <div class="spark-cutin-beam"></div>
    <div class="spark-cutin-card">
        {#if imageUrl}
            <div class="spark-cutin-avatar">
                <img src={imageUrl} alt={name} />
            </div>
        {/if}
        <div class="spark-cutin-meta">
            <span class="spark-cutin-sub">{pack.cutinSubtitle}</span>
            <strong class="spark-cutin-name">{name}</strong>
            {#if skinLabel}
                <span class="spark-cutin-skin">{skinLabel}</span>
            {/if}
        </div>
    </div>
</div>

<style>
    .spark-cutin-root {
        position: fixed;
        inset: 0;
        z-index: 90;
        display: flex;
        align-items: center;
        justify-content: center;
        background: color-mix(in srgb, var(--sc-surface) 38%, transparent);
        backdrop-filter: blur(3px);
        -webkit-backdrop-filter: blur(3px);
        pointer-events: auto;
        animation: sc-in 260ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
        transition: opacity 220ms ease;
    }
    .spark-cutin-root.fading { opacity: 0; pointer-events: none; }
    .spark-cutin-beam {
        position: absolute;
        left: 0; right: 0;
        height: 2px;
        background: linear-gradient(90deg, transparent, var(--sc-accent), transparent);
        box-shadow: 0 0 18px var(--sc-accent);
        animation: sc-sweep 680ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
    }
    .spark-cutin-card {
        position: relative;
        display: flex;
        align-items: center;
        gap: 14px;
        padding: 14px 20px;
        max-width: 86vw;
        background: color-mix(in srgb, var(--sc-surface) 92%, transparent);
        border: 1px solid var(--sc-border);
        border-left: 3px solid var(--sc-accent);
        border-radius: var(--sc-radius);
        box-shadow: 0 18px 46px rgba(0, 0, 0, 0.48);
        animation: sc-slide 340ms cubic-bezier(0.2, 0.85, 0.25, 1) both;
    }
    .spark-cutin-avatar {
        width: 56px; height: 56px;
        border-radius: var(--sc-radius);
        overflow: hidden;
        border: 1px solid var(--sc-accent);
        flex-shrink: 0;
    }
    .spark-cutin-avatar img { width: 100%; height: 100%; object-fit: cover; }
    .spark-cutin-meta { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .spark-cutin-sub {
        font-size: 10px; font-weight: 700; letter-spacing: 0.22em;
        color: var(--sc-accent); text-transform: uppercase;
    }
    .spark-cutin-name {
        font-size: 17px; font-weight: 700; color: var(--sc-text);
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .spark-cutin-skin { font-size: 11px; color: var(--sc-muted); }

    [data-cutin-kind="slash"] .spark-cutin-card,
    [data-cutin-kind="trial"] .spark-cutin-card {
        transform: skewX(-8deg);
    }
    [data-cutin-kind="eclipse"] .spark-cutin-avatar,
    [data-cutin-kind="fullmoon"] .spark-cutin-avatar {
        border-radius: 50%;
        box-shadow: 0 0 16px var(--sc-accent);
    }
    [data-cutin-kind="pokedex"] .spark-cutin-card {
        border: 2px solid var(--sc-border);
        box-shadow: inset 0 0 0 2px var(--sc-accent), 0 14px 36px rgba(0,0,0,0.45);
    }

    @keyframes sc-in { from { opacity: 0; } to { opacity: 1; } }
    @keyframes sc-slide { from { opacity: 0; transform: translateY(10px) scale(0.96); } to { opacity: 1; transform: none; } }
    @keyframes sc-sweep { from { transform: scaleX(0); opacity: 0.9; } to { transform: scaleX(1); opacity: 0.35; } }
</style>
