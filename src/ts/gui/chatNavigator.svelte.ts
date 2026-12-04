// Settings for the floating chat navigation dots (src/lib/ChatScreens/ChatNavigator.svelte),
// built into MINIRisu in place of the NaviGod plugin. Kept on this device only.

const KEY = 'minirisu_chat_navigator'

export interface ChatNavigatorSettings {
    visible: boolean
    /** Dot button size in px. */
    size: number
    opacity: number
    /** Saved place as a fraction of the screen, so it survives rotation; null = default spot. */
    position: { x: number, y: number } | null
}

const defaults: ChatNavigatorSettings = { visible: true, size: 40, opacity: 0.6, position: null }

function load(): ChatNavigatorSettings {
    try {
        const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null')
        return { ...defaults, ...(saved && typeof saved === 'object' ? saved : {}) }
    } catch {
        return { ...defaults }
    }
}

export const chatNavigatorSettings: ChatNavigatorSettings = $state(load())

export function saveChatNavigatorSettings() {
    try { localStorage.setItem(KEY, JSON.stringify(chatNavigatorSettings)) } catch {}
}
