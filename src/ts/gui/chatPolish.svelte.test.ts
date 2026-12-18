import { beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'minirisu_chat_polish_v1'

async function freshModule() {
    vi.resetModules()
    return await import('./chatPolish.svelte')
}

describe('chatPolish settings', () => {
    beforeEach(() => {
        localStorage.clear()
        document.documentElement.className = ''
    })

    it('defaults every polish switch to on (what the old custom CSS did)', async () => {
        const { chatPolish } = await freshModule()
        expect({ ...chatPolish }).toEqual({ stickyMessageBar: true, keepAllWrap: true, tidySettings: true })
    })

    it('keeps saved choices and ignores broken values', async () => {
        localStorage.setItem(KEY, JSON.stringify({ stickyMessageBar: false, keepAllWrap: 'yes' }))
        const { chatPolish } = await freshModule()
        expect(chatPolish.stickyMessageBar).toBe(false)
        expect(chatPolish.keepAllWrap).toBe(true)
        expect(chatPolish.tidySettings).toBe(true)
    })

    it('survives a corrupted saved value', async () => {
        localStorage.setItem(KEY, '{not json')
        const { chatPolish } = await freshModule()
        expect(chatPolish.stickyMessageBar).toBe(true)
    })

    it('saves and mirrors switches as <html> classes', async () => {
        const { chatPolish, saveChatPolish, syncChatPolishRootClasses } = await freshModule()
        chatPolish.keepAllWrap = false
        saveChatPolish()
        syncChatPolishRootClasses(chatPolish)
        const root = document.documentElement
        expect(root.classList.contains('mr-sticky-msgbar')).toBe(true)
        expect(root.classList.contains('mr-keepall')).toBe(false)
        expect(root.classList.contains('mr-tidy-settings')).toBe(true)
        expect(JSON.parse(localStorage.getItem(KEY)!).keepAllWrap).toBe(false)
    })
})
