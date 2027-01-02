/**
 * MINIRisu Visual Novel Engine v2 — Dual-Deck Crossfade BGM, S2D.TTS Ducking & Lightweight SE
 *
 * Features:
 *  - Two HTMLAudioElement decks (`A` and `B`) crossfading smoothly over 1.4s
 *  - S2D.TTS voice ducking: observes external `<audio>` playback and dips BGM volume to 25%
 *  - Android lifecycle safe: pauses automatically when the app goes into background
 *  - Zero-asset subtle Web Audio UI/FX sounds for choice clicks, heartbeat, or flash cues
 */

import { saveAsset } from '../globalApi.svelte'
import { addBgmTrackToLibrary, vnEngineState } from './vnStore.svelte'
import type { VnBgmMoodId, VnBgmTrack } from './vnTypes'

const FADE_DURATION_MS = 1400
const DUCK_MULTIPLIER = 0.25

class VnBgmEngine {
    private decks: [HTMLAudioElement | null, HTMLAudioElement | null] = [null, null]
    private activeDeckIdx = 0
    private currentTrackKey = ''
    private currentTitle = ''
    private fadeRaf: number | null = null
    private duckingCount = 0
    private initialized = false
    private suspendedByVisibility = false
    private seCtx: AudioContext | null = null

    private boundOnExternalPlay = (e: Event) => {
        const target = e.target
        if (!(target instanceof HTMLMediaElement)) return
        if (target === this.decks[0] || target === this.decks[1]) return
        if (!vnEngineState.settings.bgmDuckOnTts) return
        this.duckingCount += 1
        this.applyTargetVolumeImmediate()
    }

    private boundOnExternalStop = (e: Event) => {
        const target = e.target
        if (!(target instanceof HTMLMediaElement)) return
        if (target === this.decks[0] || target === this.decks[1]) return
        if (this.duckingCount > 0) {
            this.duckingCount -= 1
            this.applyTargetVolumeImmediate()
        }
    }

    private boundOnVisibilityChange = () => {
        if (typeof document === 'undefined') return
        const active = this.decks[this.activeDeckIdx]
        if (!active) return
        if (document.hidden) {
            if (!active.paused) {
                active.pause()
                this.suspendedByVisibility = true
            }
        } else if (this.suspendedByVisibility) {
            this.suspendedByVisibility = false
            if (vnEngineState.settings.bgmEnabled && !vnEngineState.runtime.activeBgmMuted) {
                void active.play().catch(() => {})
            }
        }
    }

    private ensureInit() {
        if (this.initialized || typeof window === 'undefined' || typeof Audio === 'undefined') return
        this.initialized = true
        for (let i = 0; i < 2; i++) {
            const el = new Audio()
            el.loop = true
            el.preload = 'auto'
            el.volume = 0
            this.decks[i] = el
        }
        document.addEventListener('play', this.boundOnExternalPlay, true)
        document.addEventListener('ended', this.boundOnExternalStop, true)
        document.addEventListener('pause', this.boundOnExternalStop, true)
        document.addEventListener('visibilitychange', this.boundOnVisibilityChange)
    }

    private getEffectiveVolume(): number {
        if (!vnEngineState.settings.bgmEnabled || vnEngineState.runtime.activeBgmMuted) return 0
        const base = Math.max(0, Math.min(1, vnEngineState.settings.bgmVolume))
        return this.duckingCount > 0 && vnEngineState.settings.bgmDuckOnTts ? base * DUCK_MULTIPLIER : base
    }

    private applyTargetVolumeImmediate() {
        const active = this.decks[this.activeDeckIdx]
        if (active && !this.fadeRaf) {
            active.volume = this.getEffectiveVolume()
        }
    }

    public setVolume(vol: number) {
        const clamped = Math.max(0, Math.min(1, vol))
        vnEngineState.settings.bgmVolume = clamped
        this.applyTargetVolumeImmediate()
    }

    public setMuted(muted: boolean) {
        vnEngineState.runtime.activeBgmMuted = muted
        this.applyTargetVolumeImmediate()
    }

    public async playTrack(trackKey: string, title: string, url: string): Promise<void> {
        if (!vnEngineState.settings.bgmEnabled || !url) return
        this.ensureInit()
        if (!this.decks[0] || !this.decks[1]) return

        if (this.currentTrackKey === trackKey && !this.decks[this.activeDeckIdx]?.paused) {
            return
        }

        const prevIdx = this.activeDeckIdx
        const nextIdx = prevIdx === 0 ? 1 : 0
        const prevDeck = this.decks[prevIdx]!
        const nextDeck = this.decks[nextIdx]!

        if (this.fadeRaf !== null) {
            cancelAnimationFrame(this.fadeRaf)
            this.fadeRaf = null
        }

        this.currentTrackKey = trackKey
        this.currentTitle = title
        this.activeDeckIdx = nextIdx

        nextDeck.src = url
        nextDeck.currentTime = 0
        nextDeck.volume = 0
        nextDeck.loop = true

        try {
            await nextDeck.play()
        } catch {
            // Autoplay blocked until next user tap — store state gracefully
            vnEngineState.runtime.activeBgmTitle = title
            vnEngineState.runtime.activeBgmPlaying = false
            return
        }

        vnEngineState.runtime.activeBgmTitle = title
        vnEngineState.runtime.activeBgmPlaying = true

        const startTs = performance.now()
        const prevStartVol = prevDeck.volume

        const stepFade = (now: number) => {
            const t = Math.min(1, (now - startTs) / FADE_DURATION_MS)
            const targetVol = this.getEffectiveVolume()
            nextDeck.volume = targetVol * t
            prevDeck.volume = Math.max(0, prevStartVol * (1 - t))

            if (t < 1) {
                this.fadeRaf = requestAnimationFrame(stepFade)
            } else {
                this.fadeRaf = null
                prevDeck.pause()
                prevDeck.volume = 0
                nextDeck.volume = this.getEffectiveVolume()
            }
        }
        this.fadeRaf = requestAnimationFrame(stepFade)
    }

    public stop(fadeOut = true): void {
        if (this.fadeRaf !== null) {
            cancelAnimationFrame(this.fadeRaf)
            this.fadeRaf = null
        }
        this.currentTrackKey = ''
        this.currentTitle = ''
        vnEngineState.runtime.activeBgmPlaying = false
        vnEngineState.runtime.activeBgmTitle = ''

        const active = this.decks[this.activeDeckIdx]
        const other = this.decks[this.activeDeckIdx === 0 ? 1 : 0]
        other?.pause()
        if (!active || active.paused) return

        if (!fadeOut || typeof requestAnimationFrame === 'undefined') {
            active.pause()
            active.volume = 0
            return
        }

        const startVol = active.volume
        const startTs = performance.now()
        const fadeStep = (now: number) => {
            const t = Math.min(1, (now - startTs) / 500)
            active.volume = Math.max(0, startVol * (1 - t))
            if (t < 1) {
                this.fadeRaf = requestAnimationFrame(fadeStep)
            } else {
                this.fadeRaf = null
                active.pause()
                active.volume = 0
            }
        }
        this.fadeRaf = requestAnimationFrame(fadeStep)
    }

    public dispose(): void {
        this.stop(false)
        if (!this.initialized || typeof document === 'undefined') return
        document.removeEventListener('play', this.boundOnExternalPlay, true)
        document.removeEventListener('ended', this.boundOnExternalStop, true)
        document.removeEventListener('pause', this.boundOnExternalStop, true)
        document.removeEventListener('visibilitychange', this.boundOnVisibilityChange)
        this.decks = [null, null]
        this.duckingCount = 0
        this.initialized = false
    }

    public playSe(kind: 'choice' | 'heartbeat' | 'flash'): void {
        if (!vnEngineState.settings.bgmEnabled || vnEngineState.runtime.activeBgmMuted) return
        if (typeof window === 'undefined') return
        const Ctor =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Ctor) return
        try {
            if (!this.seCtx) this.seCtx = new Ctor()
            if (this.seCtx.state === 'suspended') {
                void this.seCtx.resume().catch(() => {})
            }
            const ctx = this.seCtx
            const now = ctx.currentTime
            const osc = ctx.createOscillator()
            const gain = ctx.createGain()
            const master = Math.max(0.03, vnEngineState.settings.bgmVolume * 0.22)

            if (kind === 'choice') {
                osc.type = 'sine'
                osc.frequency.setValueAtTime(660, now)
                osc.frequency.exponentialRampToValueAtTime(990, now + 0.08)
                gain.gain.setValueAtTime(master, now)
                gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14)
                osc.connect(gain)
                gain.connect(ctx.destination)
                osc.start(now)
                osc.stop(now + 0.15)
            } else if (kind === 'heartbeat') {
                osc.type = 'sine'
                osc.frequency.setValueAtTime(72, now)
                osc.frequency.exponentialRampToValueAtTime(42, now + 0.18)
                gain.gain.setValueAtTime(master * 1.4, now)
                gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22)
                osc.connect(gain)
                gain.connect(ctx.destination)
                osc.start(now)
                osc.stop(now + 0.24)
            } else {
                osc.type = 'triangle'
                osc.frequency.setValueAtTime(880, now)
                osc.frequency.exponentialRampToValueAtTime(320, now + 0.16)
                gain.gain.setValueAtTime(master * 0.9, now)
                gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18)
                osc.connect(gain)
                gain.connect(ctx.destination)
                osc.start(now)
                osc.stop(now + 0.2)
            }
        } catch {
            // Ignore audio synth errors on restricted WebViews
        }
    }
}

export const vnAudioEngine = new VnBgmEngine()

/**
 * Imports a user-selected audio file (`.mp3`, `.ogg`, `.wav`, `.m4a`) into the shared VN BGM Library
 * using the protected `vn_stage_bgm_` asset prefix.
 */
export async function importBgmTrackFile(file: File, mood: VnBgmMoodId): Promise<VnBgmTrack> {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const id = `bgm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
    const ext = file.name.split('.').pop()?.toLowerCase() || 'mp3'
    const assetId = await saveAsset(bytes, `vn_stage_${id}`, `vn_stage_${id}.${ext}`)
    const displayName = file.name.replace(/\.[^.]+$/, '')
    const track: VnBgmTrack = {
        id,
        name: displayName,
        mood,
        assetId,
        mimeType: file.type || undefined,
        addedAt: Date.now(),
    }
    await addBgmTrackToLibrary(track)
    return track
}
