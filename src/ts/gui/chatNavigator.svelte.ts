// Settings for the chat navigation dots (src/lib/ChatScreens/ChatNavigator.svelte).
// This is Jeongmin's NaviGod plugin (r003, v5.0.2) built into MINIRisu: same four plain dots,
// same size / spacing / color choices, same one-shot "move" from settings. Kept on this device.

import { pluginStorage } from '../process/coldstorage.svelte'

const KEY = 'minirisu_chat_navigator'
/** Where the NaviGod plugin kept its settings; read once so the dots look the way she set them. */
const NAVIGOD_KEY = 'chatnav_dot_settings'

export const DOT_COLORS = [
    { name: '검정', value: '#000000' },
    { name: '회색', value: '#808080' },
    { name: '흰색', value: '#FFFFFF' },
] as const

export interface ChatNavigatorSettings {
    visible: boolean
    /** Dot button size in px (NaviGod: 24-80). */
    buttonSize: number
    /** Space above and below each dot in px (NaviGod: 0-20). */
    buttonMargin: number
    dotColor: string
    /** Saved place in px from the top-left; null = NaviGod's default (right edge, middle). */
    position: { left: number, top: number } | null
}

const defaults: ChatNavigatorSettings = { visible: true, buttonSize: 40, buttonMargin: 4, dotColor: '#808080', position: null }

const clamp = (v: unknown, min: number, max: number, fallback: number) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

function normalize(raw: any): ChatNavigatorSettings {
    const pos = raw?.position ?? raw?.widgetPosition
    return {
        visible: (raw?.visible ?? raw?.widgetVisible) !== false,
        buttonSize: clamp(raw?.buttonSize, 24, 80, defaults.buttonSize),
        buttonMargin: clamp(raw?.buttonMargin, 0, 20, defaults.buttonMargin),
        dotColor: typeof raw?.dotColor === 'string' ? raw.dotColor : defaults.dotColor,
        position: pos && Number.isFinite(Number(pos.left)) && Number.isFinite(Number(pos.top))
            ? { left: Number(pos.left), top: Number(pos.top) }
            : null,
    }
}

function load(): { settings: ChatNavigatorSettings, saved: boolean } {
    try {
        const saved = localStorage.getItem(KEY)
        if (saved) return { settings: normalize(JSON.parse(saved)), saved: true }
    } catch {}
    return { settings: { ...defaults }, saved: false }
}

const initial = load()
export const chatNavigatorSettings: ChatNavigatorSettings = $state(initial.settings)

/** Set from the settings page: the next drag on the dots moves them (NaviGod "위치 이동"). */
export const chatNavigatorMove = $state({ armed: false })

export function saveChatNavigatorSettings() {
    try { localStorage.setItem(KEY, JSON.stringify(chatNavigatorSettings)) } catch {}
}

// First run: take over the NaviGod plugin's settings if it was used before.
if (!initial.saved) {
    pluginStorage.getItem(NAVIGOD_KEY).then((raw: unknown) => {
        if (!raw) return
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
        Object.assign(chatNavigatorSettings, normalize(parsed))
        saveChatNavigatorSettings()
    }).catch(() => {})
}
