<script lang="ts">
    // MINIRisu Theme-Specific Touch & Drag Micro-Particle Effects (S6 fix)
    // Completely pointer-events: none so scrolling, text selection, and menus are never blocked.
    import { onMount } from "svelte";
    import { getSparkWorldPack } from "src/ts/spark/sparkWorldPacks";

    let {
        enabled = false,
        skinId = 'star',
    }: {
        enabled?: boolean
        skinId?: string
    } = $props()

    interface Particle {
        id: number
        x: number
        y: number
        dx: number
        dy: number
        rot: number
        size: number
        color: string
        kind: string
    }

    let particles = $state<Particle[]>([])
    let nextId = 1
    let lastDragAt = 0

    function spawn(x: number, y: number, count: number) {
        if (!enabled) return
        if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
        const pack = getSparkWorldPack(skinId)
        const batch: Particle[] = []
        for (let i = 0; i < count; i++) {
            const angle = Math.random() * Math.PI * 2
            const dist = 14 + Math.random() * 24
            const dx = Math.cos(angle) * dist
            const dy = pack.particleKind === 'bubble' || pack.particleKind === 'ember' || pack.particleKind === 'firefly'
                ? -(16 + Math.random() * 26)
                : pack.particleKind === 'petal' || pack.particleKind === 'drop' || pack.particleKind === 'feather'
                    ? (16 + Math.random() * 24)
                    : Math.sin(angle) * dist
            batch.push({
                id: nextId++,
                x,
                y,
                dx,
                dy,
                rot: Math.round((Math.random() - 0.5) * 90),
                size: 6 + Math.round(Math.random() * 5),
                color: i % 2 === 0 ? pack.particleColor : pack.particleSecondary,
                kind: pack.particleKind,
            })
        }
        particles = [...particles.slice(-24), ...batch]
        const ids = new Set(batch.map((p) => p.id))
        setTimeout(() => {
            particles = particles.filter((p) => !ids.has(p.id))
        }, 620)
    }

    onMount(() => {
        const onDown = (e: PointerEvent) => {
            if (!enabled) return
            spawn(e.clientX, e.clientY, 3)
        }
        const onMove = (e: PointerEvent) => {
            if (!enabled || e.buttons === 0) return
            const now = Date.now()
            if (now - lastDragAt < 85) return
            lastDragAt = now
            spawn(e.clientX, e.clientY, 1)
        }
        window.addEventListener('pointerdown', onDown, { passive: true })
        window.addEventListener('pointermove', onMove, { passive: true })
        return () => {
            window.removeEventListener('pointerdown', onDown)
            window.removeEventListener('pointermove', onMove)
        }
    })
</script>

{#if enabled && particles.length > 0}
    <div class="spark-touch-layer" aria-hidden="true">
        {#each particles as p (p.id)}
            <span
                class="spark-p spark-p-{p.kind}"
                style="
                    left: {p.x}px;
                    top: {p.y}px;
                    --sp-dx: {p.dx}px;
                    --sp-dy: {p.dy}px;
                    --sp-rot: {p.rot}deg;
                    --sp-size: {p.size}px;
                    --sp-color: {p.color};
                "
            ></span>
        {/each}
    </div>
{/if}

<style>
    .spark-touch-layer {
        position: fixed;
        inset: 0;
        z-index: 88;
        pointer-events: none;
        overflow: hidden;
    }
    .spark-p {
        position: absolute;
        width: var(--sp-size);
        height: var(--sp-size);
        background: var(--sp-color);
        opacity: 0;
        animation: sp-pop 600ms cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
    }
    .spark-p-sparkle {
        clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%);
    }
    .spark-p-petal {
        border-radius: 60% 40% 60% 40%;
        width: calc(var(--sp-size) * 1.15);
        height: calc(var(--sp-size) * 0.8);
    }
    .spark-p-ring {
        background: transparent;
        border: 1.5px solid var(--sp-color);
        border-radius: 50%;
        box-shadow: 0 0 6px var(--sp-color);
    }
    .spark-p-slash {
        width: calc(var(--sp-size) * 1.6);
        height: 2.5px;
        transform: skewX(-24deg);
    }
    .spark-p-bubble {
        background: transparent;
        border: 1px solid var(--sp-color);
        border-radius: 50%;
    }
    .spark-p-ember, .spark-p-firefly {
        border-radius: 50%;
        box-shadow: 0 0 8px var(--sp-color);
    }
    .spark-p-drop {
        border-radius: 50% 50% 50% 50% / 60% 60% 40% 40%;
    }
    .spark-p-diamond {
        transform: rotate(45deg);
    }
    .spark-p-flake, .spark-p-ink, .spark-p-feather {
        border-radius: 2px;
    }
    .spark-p-pixel {
        border-radius: 0;
    }

    @keyframes sp-pop {
        0% { opacity: 0.9; transform: translate(-50%, -50%) scale(0.5) rotate(0deg); }
        100% { opacity: 0; transform: translate(calc(-50% + var(--sp-dx)), calc(-50% + var(--sp-dy))) scale(1.15) rotate(var(--sp-rot)); }
    }
</style>
