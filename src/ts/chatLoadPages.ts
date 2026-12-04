import { isTauriMobile } from './platform'

export const DEFAULT_CHAT_LOAD_INITIAL_PAGES = 30
export const DEFAULT_CHAT_LOAD_ADDITIONAL_PAGES = 15
export const MOBILE_DEFAULT_CHAT_LOAD_INITIAL_PAGES = 6
export const MOBILE_DEFAULT_CHAT_LOAD_ADDITIONAL_PAGES = 6

export function normalizeChatLoadPages(value: unknown, fallback: number): number {
    const fallbackValue = Number.isFinite(fallback) && fallback >= 1
        ? Math.floor(fallback)
        : 1
    const numberValue = typeof value === 'number' ? value : Number(value)

    if (!Number.isFinite(numberValue) || numberValue < 1) {
        return fallbackValue
    }

    return Math.floor(numberValue)
}

export function getInitialChatLoadPages(db: { chatLoadInitialPages?: number }): number {
    const fallback = isTauriMobile ? MOBILE_DEFAULT_CHAT_LOAD_INITIAL_PAGES : DEFAULT_CHAT_LOAD_INITIAL_PAGES
    return normalizeChatLoadPages(db.chatLoadInitialPages, fallback)
}

export function getAdditionalChatLoadPages(db: { chatLoadAdditionalPages?: number }): number {
    const fallback = isTauriMobile ? MOBILE_DEFAULT_CHAT_LOAD_ADDITIONAL_PAGES : DEFAULT_CHAT_LOAD_ADDITIONAL_PAGES
    return normalizeChatLoadPages(db.chatLoadAdditionalPages, fallback)
}
