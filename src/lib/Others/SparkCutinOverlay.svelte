<script lang="ts">
    // MINIRisu Built-in Spark Theme: Aftertone-style character-entry cut-in (1x/day per bot).
    // Tap anywhere or press Android Back to skip immediately.
    import { onMount } from "svelte";
    import BackLayer from "../UI/BackLayer.svelte";

    let {
        botName,
        botImageUrl = '',
        skinLabel = '',
        onDone,
    }: {
        botName: string
        botImageUrl?: string
        skinLabel?: string
        onDone: () => void
    } = $props()

    let leaving = $state(false)
    let timer: ReturnType<typeof setTimeout> | undefined

    function dismiss() {
        if (leaving) return
        leaving = true
        clearTimeout(timer)
        setTimeout(onDone, 240)
    }

    onMount(() => {
        timer = setTimeout(dismiss, 2200)
        return () => clearTimeout(timer)
    })
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="spark-cutin" class:leaving onclick={dismiss}>
    <div class="spark-cutin-inner">
        {#if botImageUrl}
            <div class="spark-cutin-avatar">
                <img src={botImageUrl} alt={botName} />
            </div>
        {/if}
        <div class="spark-cutin-kicker">{skinLabel || 'SPARK'}</div>
        <div class="spark-cutin-name">{botName}</div>
        <div class="spark-cutin-hint">탭하여 건너뛰기</div>
    </div>
</div>
<BackLayer onback={dismiss} />

<style>
    .spark-cutin {
        position: fixed;
        inset: 0;
        z-index: 9980;
        display: flex;
        align-items: center;
        justify-content: center;
        background: radial-gradient(circle at 50% 42%, rgba(var(--ssp-accent, 111, 212, 255), 0.22), rgba(8, 10, 18, 0.92) 72%);
        backdrop-filter: blur(8px);
        animation: spark-cutin-in 0.35s ease-out forwards;
    }
    .spark-cutin.leaving {
        animation: spark-cutin-out 0.24s ease-in forwards;
    }
    .spark-cutin-inner {
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        padding: 24px;
        gap: 10px;
    }
    .spark-cutin-avatar {
        width: 112px;
        height: 112px;
        border-radius: 999px;
        overflow: hidden;
        border: 2px solid rgba(var(--ssp-accent, 111, 212, 255), 0.75);
        box-shadow: 0 0 28px rgba(var(--ssp-accent, 111, 212, 255), 0.45);
    }
    .spark-cutin-avatar img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center 20%;
    }
    .spark-cutin-kicker {
        font-size: 11px;
        letter-spacing: 0.28em;
        color: rgb(var(--ssp-accent, 147, 197, 253));
        text-transform: uppercase;
    }
    .spark-cutin-name {
        font-size: 24px;
        font-weight: 700;
        color: #f8fafc;
        letter-spacing: 0.06em;
        text-shadow: 0 0 18px rgba(var(--ssp-accent, 111, 212, 255), 0.45);
    }
    .spark-cutin-hint {
        margin-top: 12px;
        font-size: 11px;
        color: rgba(226, 232, 240, 0.55);
    }
    @keyframes spark-cutin-in {
        from { opacity: 0; transform: scale(1.03); }
        to { opacity: 1; transform: scale(1); }
    }
    @keyframes spark-cutin-out {
        from { opacity: 1; }
        to { opacity: 0; }
    }
</style>
