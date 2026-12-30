import { getIpariRoom } from './ipariRooms'
import { formatTimeHHMM, getTodayDateKey } from './ipariTownGimmicks'
import { ipariTownStore, resolveIpariAssetUrl } from './ipariTownStore.svelte'

function loadImage(src: string): Promise<HTMLImageElement | null> {
    return new Promise((resolve) => {
        if (!src) {
            resolve(null)
            return
        }
        const img = new Image()
        img.crossOrigin = 'anonymous'
        img.onload = () => resolve(img)
        img.onerror = () => resolve(null)
        img.src = src
    })
}

function drawRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
): void {
    ctx.beginPath()
    ctx.moveTo(x + r, y)
    ctx.arcTo(x + w, y, x + w, y + h, r)
    ctx.arcTo(x + w, y + h, x, y + h, r)
    ctx.arcTo(x, y + h, x, y, r)
    ctx.arcTo(x, y, x + w, y, r)
    ctx.closePath()
}

/**
 * Renders the current Ipari Town room stage into a cozy Polaroid-framed PNG and downloads it!
 */
export async function saveIpariPolaroidSnapshot(): Promise<{ ok: boolean; error?: string }> {
    try {
        const room = getIpariRoom(ipariTownStore.data.activeRoomId)
        const stageW = 960
        const stageH = 540
        const padX = 36
        const padTop = 36
        const padBottom = 104

        const canvas = document.createElement('canvas')
        canvas.width = stageW + padX * 2
        canvas.height = stageH + padTop + padBottom
        const ctx = canvas.getContext('2d')
        if (!ctx) return { ok: false, error: '캔버스 컨텍스트를 만들 수 없습니다.' }

        // Cream polaroid card frame
        ctx.fillStyle = '#faf7f1'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.strokeStyle = 'rgba(40, 34, 30, 0.14)'
        ctx.lineWidth = 2
        ctx.strokeRect(1, 1, canvas.width - 2, canvas.height - 2)

        ctx.save()
        ctx.translate(padX, padTop)
        ctx.beginPath()
        ctx.rect(0, 0, stageW, stageH)
        ctx.clip()

        ctx.fillStyle = '#13141c'
        ctx.fillRect(0, 0, stageW, stageH)
        ctx.imageSmoothingEnabled = false

        const bg = await loadImage(room.bgUrl)
        if (bg) ctx.drawImage(bg, 0, 0, stageW, stageH)

        // Sort actors by foot Y and draw sprites
        const sortedActors = [...ipariTownStore.actors].sort((a, b) => a.y - b.y)
        for (const actor of sortedActors) {
            const prof = ipariTownStore.data.profiles[actor.id]
            const asset =
                prof?.sprites?.[actor.pose] ||
                prof?.sprites?.normal ||
                prof?.sprites?.happy ||
                prof?.fallbackAvatar
            const src = asset ? resolveIpariAssetUrl(asset) : ''
            const img = await loadImage(src)
            const drawH = (room.baseChibiHeightPct / 100) * stageH
            const fx = (actor.x / 100) * stageW
            const fy = ((actor.y - actor.z) / 100) * stageH

            if (img) {
                const ratio = img.width > 0 && img.height > 0 ? img.width / img.height : 1
                const drawW = drawH * ratio
                ctx.save()
                ctx.translate(fx, fy)
                if (actor.facing === 'left') ctx.scale(-1, 1)
                ctx.drawImage(img, -drawW / 2, -drawH, drawW, drawH)
                ctx.restore()
            } else {
                ctx.fillStyle = '#2a2e40'
                ctx.beginPath()
                ctx.arc(fx, fy - drawH * 0.45, drawH * 0.28, 0, Math.PI * 2)
                ctx.fill()
            }

            // Nameplate
            ctx.font = '600 18px sans-serif'
            const tag = actor.isPersona ? `🌿 ${actor.name}` : actor.name
            const tw = ctx.measureText(tag).width + 18
            ctx.fillStyle = actor.isPersona ? 'rgba(6, 52, 42, 0.85)' : 'rgba(0, 0, 0, 0.62)'
            drawRoundedRect(ctx, fx - tw / 2, fy + 4, tw, 24, 6)
            ctx.fill()
            ctx.fillStyle = '#f8f5ef'
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText(tag, fx, fy + 16)
        }

        // Foreground layers on top
        for (const fg of room.foregroundLayers) {
            const fgImg = await loadImage(fg.imageUrl)
            if (fgImg) ctx.drawImage(fgImg, 0, 0, stageW, stageH)
        }

        // Bubble texts (clamped neatly inside stage)
        ctx.imageSmoothingEnabled = true
        for (const actor of sortedActors) {
            if (!actor.bubbleText) continue
            const fx = (actor.x / 100) * stageW
            const fy = ((actor.y - actor.z - room.baseChibiHeightPct) / 100) * stageH
            const label = `${actor.name}: ${actor.bubbleText}`
            ctx.font = '600 20px sans-serif'
            const maxBw = stageW - 40
            const bw = Math.min(maxBw, ctx.measureText(label).width + 32)
            const bx = Math.max(16, Math.min(stageW - bw - 16, fx - bw / 2))
            const by = Math.max(16, fy - 48)
            ctx.fillStyle = 'rgba(24, 26, 36, 0.94)'
            drawRoundedRect(ctx, bx, by, bw, 42, 12)
            ctx.fill()
            ctx.strokeStyle = 'rgba(255,255,255,0.22)'
            ctx.lineWidth = 1.5
            ctx.stroke()
            ctx.fillStyle = '#f7f4ee'
            ctx.textAlign = 'left'
            ctx.textBaseline = 'middle'
            ctx.fillText(label.slice(0, 42), bx + 16, by + 21)
        }

        ctx.restore()

        // Polaroid caption footer
        const visitors = ipariTownStore.actors
            .filter((a) => !a.isPersona)
            .map((a) => a.name)
            .join(' · ')
        ctx.fillStyle = '#2d2825'
        ctx.font = '700 26px sans-serif'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(`🌿 ${room.name}${visitors ? ` — ${visitors}` : ''}`, padX + 4, stageH + padTop + 42)
        ctx.fillStyle = '#7c726a'
        ctx.font = '500 20px sans-serif'
        ctx.fillText(`${getTodayDateKey()} ${formatTimeHHMM()}`, padX + 4, stageH + padTop + 76)

        const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/png')
        )
        if (!blob) return { ok: false, error: 'PNG 변환에 실패했습니다.' }

        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `ipari_town_${room.id}_${getTodayDateKey()}.png`
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1500)
        return { ok: true }
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : '스냅샷 저장 실패' }
    }
}
