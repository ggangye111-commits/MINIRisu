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
    let lastDragPos: { x: number; y: number } | null = null

    function spawn(x: number, y: number, count: number, dragAngleDeg?: number) {
        if (!enabled) return
        if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
        const pack = getSparkWorldPack(skinId)
        const batch: Particle[] = []
        if (pack.particleKind === 'chainsaw' && dragAngleDeg !== undefined) {
            batch.push({
                id: nextId++,
                x,
                y,
                dx: Math.cos((dragAngleDeg * Math.PI) / 180) * 10,
                dy: Math.sin((dragAngleDeg * Math.PI) / 180) * 10,
                rot: Math.round(dragAngleDeg),
                size: 22,
                color: nextId % 2 === 0 ? pack.particleColor : pack.particleSecondary,
                kind: 'chainsaw-drag',
            })
        } else {
            const actualCount = pack.particleKind === 'chainsaw' ? count + 2 : count
            for (let i = 0; i < actualCount; i++) {
                const angle = Math.random() * Math.PI * 2
                const dist = pack.particleKind === 'chainsaw' ? (18 + Math.random() * 32) : (14 + Math.random() * 24)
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
                    rot: Math.round((Math.random() - 0.5) * (pack.particleKind === 'chainsaw' ? 220 : 90)),
                    size: pack.particleKind === 'chainsaw' ? (7 + Math.round(Math.random() * 6)) : (6 + Math.round(Math.random() * 5)),
                    color: i % 2 === 0 ? pack.particleColor : pack.particleSecondary,
                    kind: pack.particleKind,
                })
            }
        }
        particles = [...particles.slice(-28), ...batch]
        const ids = new Set(batch.map((p) => p.id))
        setTimeout(() => {
            particles = particles.filter((p) => !ids.has(p.id))
        }, 620)
    }

    onMount(() => {
        const onDown = (e: PointerEvent) => {
            if (!enabled) return
            lastDragPos = { x: e.clientX, y: e.clientY }
            spawn(e.clientX, e.clientY, 3)
        }
        const onMove = (e: PointerEvent) => {
            if (!enabled || e.buttons === 0) return
            const now = Date.now()
            if (now - lastDragAt < 65) return
            lastDragAt = now
            let angleDeg: number | undefined
            if (lastDragPos) {
                const vx = e.clientX - lastDragPos.x
                const vy = e.clientY - lastDragPos.y
                if (Math.hypot(vx, vy) >= 4) {
                    angleDeg = (Math.atan2(vy, vx) * 180) / Math.PI
                }
            }
            lastDragPos = { x: e.clientX, y: e.clientY }
            spawn(e.clientX, e.clientY, 1, angleDeg)
        }
        const onUp = () => { lastDragPos = null }
        window.addEventListener('pointerdown', onDown, { passive: true })
        window.addEventListener('pointermove', onMove, { passive: true })
        window.addEventListener('pointerup', onUp, { passive: true })
        return () => {
            window.removeEventListener('pointerdown', onDown)
            window.removeEventListener('pointermove', onMove)
            window.removeEventListener('pointerup', onUp)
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
    .spark-p-chainsaw {
        width: calc(var(--sp-size) * 1.25);
        height: calc(var(--sp-size) * 0.95);
        clip-path: polygon(50% 0, 74% 30%, 100% 22%, 82% 58%, 100% 92%, 58% 78%, 22% 100%, 26% 62%, 0 38%, 34% 34%);
        filter: drop-shadow(0 0 5px var(--sp-color));
    }
    .spark-p-chainsaw-drag {
        width: calc(var(--sp-size) * 1.45);
        height: 3.5px;
        background: linear-gradient(90deg, transparent, var(--sp-color) 30%, #ffffff 72%, transparent);
        clip-path: polygon(0 50%, 18% 0, 34% 65%, 52% 0, 68% 65%, 86% 0, 100% 50%, 84% 100%, 62% 45%, 42% 100%, 20% 45%);
        filter: drop-shadow(0 0 6px var(--sp-color));
        animation: sp-chainsaw-slash 460ms cubic-bezier(0.15, 0.85, 0.25, 1) forwards;
    }

    @keyframes sp-chainsaw-slash {
        0% { opacity: 1; transform: translate(-50%, -50%) rotate(var(--sp-rot)) scaleX(0.35); }
        45% { opacity: 0.95; transform: translate(calc(-50% + var(--sp-dx)), calc(-50% + var(--sp-dy))) rotate(var(--sp-rot)) scaleX(1.2); }
        100% { opacity: 0; transform: translate(calc(-50% + var(--sp-dx)), calc(-50% + var(--sp-dy))) rotate(var(--sp-rot)) scaleX(1.4); }
    }

    @keyframes sp-pop {
        0% { opacity: 0.9; transform: translate(-50%, -50%) scale(0.5) rotate(0deg); }
        100% { opacity: 0; transform: translate(calc(-50% + var(--sp-dx)), calc(-50% + var(--sp-dy))) scale(1.15) rotate(var(--sp-rot)); }
    }
</style>
