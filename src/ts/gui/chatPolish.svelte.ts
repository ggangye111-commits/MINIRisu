// Settings → MINIRisu → 채팅 화면 조작: small layout polish that used to live in Jeongmin's global custom CSS.
// Stored per device (like the big editor button), applied as classes on <html> and styled in styles.css
// against MINIRisu-owned hooks (risu-msg-head, risu-msg-tools, mr-settings-close, mr-sidebar-name),
// so upstream Tailwind class changes can no longer silently break them.

const KEY = 'minirisu_chat_polish_v1'

export interface ChatPolishSettings {
    /** Name + action buttons of each message stay visible while scrolling through a long reply. */
    stickyMessageBar: boolean
    /** Korean wraps between words (keep-all) instead of splitting a word across lines. */
    keepAllWrap: boolean
    /** Bot-settings side panel: inputs fill the row, empty/unchecked items are dimmed, bigger close button. */
    tidySettings: boolean
}

const DEFAULTS: ChatPolishSettings = {
    stickyMessageBar: true,
    keepAllWrap: true,
    tidySettings: true,
}

function load(): ChatPolishSettings {
    try {
        const raw = localStorage.getItem(KEY)
        if (!raw) return { ...DEFAULTS }
        const parsed = JSON.parse(raw) as Partial<ChatPolishSettings>
        return {
            stickyMessageBar: typeof parsed.stickyMessageBar === 'boolean' ? parsed.stickyMessageBar : DEFAULTS.stickyMessageBar,
            keepAllWrap: typeof parsed.keepAllWrap === 'boolean' ? parsed.keepAllWrap : DEFAULTS.keepAllWrap,
            tidySettings: typeof parsed.tidySettings === 'boolean' ? parsed.tidySettings : DEFAULTS.tidySettings,
        }
    } catch {
        return { ...DEFAULTS }
    }
}

export const chatPolish = $state<ChatPolishSettings>(load())

export function saveChatPolish() {
    try {
        localStorage.setItem(KEY, JSON.stringify(chatPolish))
    } catch {}
}

export const CHAT_POLISH_ROOT_CLASSES = {
    stickyMessageBar: 'mr-sticky-msgbar',
    keepAllWrap: 'mr-keepall',
    tidySettings: 'mr-tidy-settings',
} as const satisfies Record<keyof ChatPolishSettings, string>

export function syncChatPolishRootClasses(settings: ChatPolishSettings, root: HTMLElement = document.documentElement) {
    for (const key of Object.keys(CHAT_POLISH_ROOT_CLASSES) as (keyof ChatPolishSettings)[]) {
        root.classList.toggle(CHAT_POLISH_ROOT_CLASSES[key], settings[key])
    }
}
