<script lang="ts">
    // MINIRisu Built-in Spark Theme: Aftertone-style subtle touch/drag sparkle effect.
    // Passive pointer listener + pointer-events:none overlay so it NEVER blocks taps, scroll, or long-press.
    import { onMount } from "svelte";

    let { enabled = false }: { enabled?: boolean } = $props()

    interface Ripple {
        id: number
        x: number
        y: number
    }

    let ripples = $state<Ripple[]>([])
    let seq = 0
    let lastMoveAt = 0

    function spawn(x: number, y: number) {
        const id = ++seq
        ripples = [...ripples.slice(-10), { id, x, y }]
        setTimeout(() => {
            ripples = ripples.filter((r) => r.id !== id)
        }, 520)
    }

    onMount(() => {
        const onDown = (e: PointerEvent) => {
            if (!enabled) return
            spawn(e.clientX, e.clientY)
        }
        const onMove = (e: PointerEvent) => {
            if (!enabled || e.buttons === 0) return
            const now = Date.now()
            if (now - lastMoveAt < 90) return
            lastMoveAt = now
            spawn(e.clientX, e.clientY)
        }
        window.addEventListener('pointerdown', onDown, { passive: true })
        window.addEventListener('pointermove', onMove, { passive: true })
        return () => {
            window.removeEventListener('pointerdown', onDown)
            window.removeEventListener('pointermove', onMove)
        }
    })
</script>

{#if enabled && ripples.length > 0}
    <div class="spark-touch-layer" aria-hidden="true">
        {#each ripples as r (r.id)}
            <span class="spark-touch-dot" style="left:{r.x}px;top:{r.y}px"></span>
        {/each}
    </div>
{/if}

<style>
    .spark-touch-layer {
        position: fixed;
        inset: 0;
        z-index: 9970;
        pointer-events: none;
        overflow: hidden;
    }
    .spark-touch-dot {
        position: absolute;
        width: 26px;
        height: 26px;
        margin-left: -13px;
        margin-top: -13px;
        border-radius: 999px;
        border: 1.5px solid rgba(var(--ssp-accent, 147, 197, 253), 0.7);
        background: radial-gradient(circle, rgba(var(--ssp-accent, 147, 197, 253), 0.35), transparent 70%);
        animation: spark-ripple 0.5s ease-out forwards;
    }
    @keyframes spark-ripple {
        0% { transform: scale(0.35); opacity: 0.9; }
        100% { transform: scale(1.65); opacity: 0; }
    }
</style>
