import type { IpariRoomId } from './ipariTownTypes'

let ctx: AudioContext | null = null
let masterGain: GainNode | null = null
let activeSource: AudioNode | null = null
let activeExtraNodes: AudioNode[] = []

function ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null
    const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return null
    if (!ctx) {
        ctx = new Ctor()
        masterGain = ctx.createGain()
        masterGain.gain.value = 0.08
        masterGain.connect(ctx.destination)
    }
    return ctx
}

export function stopIpariAmbienceAudio(): void {
    try {
        if (activeSource && 'stop' in activeSource && typeof (activeSource as AudioBufferSourceNode).stop === 'function') {
            ;(activeSource as AudioBufferSourceNode).stop()
        }
        activeSource?.disconnect()
    } catch {
        // Ignore stopped node errors
    }
    activeSource = null
    for (const node of activeExtraNodes) {
        try {
            if ('stop' in node && typeof (node as OscillatorNode).stop === 'function') {
                ;(node as OscillatorNode).stop()
            }
            node.disconnect()
        } catch {
            // Ignore cleanup errors
        }
    }
    activeExtraNodes = []
}

function createNoiseBuffer(audioCtx: AudioContext, seconds = 3, brown = false): AudioBuffer {
    const length = audioCtx.sampleRate * seconds
    const buf = audioCtx.createBuffer(1, length, audioCtx.sampleRate)
    const data = buf.getChannelData(0)
    let lastOut = 0
    for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1
        if (brown) {
            lastOut = (lastOut + 0.02 * white) / 1.02
            data[i] = lastOut * 3.0
        } else {
            data[i] = white * 0.45
        }
    }
    return buf
}

/**
 * Lightweight zero-asset ambient room soundscape via Web Audio API.
 * OFF by default — only starts when the user taps the sound button!
 */
export function startIpariAmbienceAudio(roomId: IpariRoomId): boolean {
    const audioCtx = ensureAudioContext()
    if (!audioCtx || !masterGain) return false
    stopIpariAmbienceAudio()
    if (audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => {})
    }

    const src = audioCtx.createBufferSource()
    src.loop = true
    const filter = audioCtx.createBiquadFilter()
    const gain = audioCtx.createGain()

    if (roomId === 'starry_onsen') {
        src.buffer = createNoiseBuffer(audioCtx, 3, true)
        filter.type = 'lowpass'
        filter.frequency.value = 520
        gain.gain.value = 0.75
    } else if (roomId === 'sakura_garden') {
        src.buffer = createNoiseBuffer(audioCtx, 3, false)
        filter.type = 'bandpass'
        filter.frequency.value = 780
        filter.Q.value = 0.65
        gain.gain.value = 0.25
    } else if (roomId === 'midnight_cafe') {
        src.buffer = createNoiseBuffer(audioCtx, 3, true)
        filter.type = 'lowpass'
        filter.frequency.value = 340
        gain.gain.value = 0.42
        const lfo = audioCtx.createOscillator()
        const lfoGain = audioCtx.createGain()
        lfo.frequency.value = 0.18
        lfoGain.gain.value = 60
        lfo.connect(lfoGain)
        lfoGain.connect(filter.frequency)
        lfo.start()
        activeExtraNodes.push(lfo, lfoGain)
    } else {
        // kotatsu_lounge: soft warm low rumble
        src.buffer = createNoiseBuffer(audioCtx, 3, true)
        filter.type = 'lowpass'
        filter.frequency.value = 260
        gain.gain.value = 0.5
    }

    src.connect(filter)
    filter.connect(gain)
    gain.connect(masterGain)
    src.start()
    activeSource = src
    activeExtraNodes.push(filter, gain)
    return true
}
