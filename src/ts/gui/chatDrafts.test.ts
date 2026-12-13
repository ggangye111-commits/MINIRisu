import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    DRAFT_MAX_AGE_MS,
    PERSIST_IDLE_MS,
    MAX_DRAFT_ROOMS,
    flushChatDrafts,
    parseStoredDrafts,
    readChatDraft,
    resetChatDraftsForTest,
    saveChatDraft,
} from './chatDrafts'

class MemoryStorage {
    data = new Map<string, string>()
    getItem(k: string) { return this.data.get(k) ?? null }
    setItem(k: string, v: string) { this.data.set(k, v) }
    removeItem(k: string) { this.data.delete(k) }
}

describe('chatDrafts', () => {
    beforeEach(() => {
        ;(globalThis as any).localStorage = new MemoryStorage()
        resetChatDraftsForTest()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('writes to storage once, only after typing pauses', () => {
        vi.useFakeTimers()
        const store = (globalThis as any).localStorage as MemoryStorage
        let writes = 0
        const setItem = store.setItem.bind(store)
        store.setItem = (k: string, v: string) => { writes++; setItem(k, v) }
        let text = ''
        for (const ch of '안녕하세요 오늘은') {
            text += ch
            saveChatDraft('bot:a', text, '')
            vi.advanceTimersByTime(200)
        }
        expect(writes).toBe(0)
        vi.advanceTimersByTime(PERSIST_IDLE_MS)
        expect(writes).toBe(1)
        expect(JSON.parse(store.getItem('minirisu_chat_drafts_v1')!)['bot:a'].input).toBe('안녕하세요 오늘은')
    })

    it('keeps a separate draft per room', () => {
        saveChatDraft('bot:a', '안녕', '')
        saveChatDraft('bot:b', 'hello', 'こんにちは')
        expect(readChatDraft('bot:a')).toEqual({ input: '안녕', translate: '' })
        expect(readChatDraft('bot:b')).toEqual({ input: 'hello', translate: 'こんにちは' })
        expect(readChatDraft('bot:c')).toEqual({ input: '', translate: '' })
    })

    it('forgets a room once both boxes are empty (after sending)', () => {
        saveChatDraft('bot:a', '보낼 글', '')
        saveChatDraft('bot:a', '', '')
        flushChatDrafts()
        resetChatDraftsForTest()
        expect(readChatDraft('bot:a').input).toBe('')
    })

    it('survives a restart through localStorage', () => {
        saveChatDraft('bot:a', '쓰다 만 글', '')
        flushChatDrafts()
        resetChatDraftsForTest()
        expect(readChatDraft('bot:a').input).toBe('쓰다 만 글')
    })

    it('keeps only the most recently typed rooms', () => {
        for (let i = 0; i < MAX_DRAFT_ROOMS + 5; i++) saveChatDraft(`room:${i}`, `t${i}`, '')
        expect(readChatDraft('room:0').input).toBe('')
        expect(readChatDraft(`room:${MAX_DRAFT_ROOMS + 4}`).input).toBe(`t${MAX_DRAFT_ROOMS + 4}`)
    })

    it('drops broken, empty and very old stored drafts', () => {
        const now = 10 * DRAFT_MAX_AGE_MS
        const raw = JSON.stringify({
            ok: { input: 'a', translate: '', updatedAt: now - 1 },
            old: { input: 'b', translate: '', updatedAt: now - DRAFT_MAX_AGE_MS - 1 },
            empty: { input: '', translate: '', updatedAt: now },
            bad: 5,
        })
        expect([...parseStoredDrafts(raw, now).keys()]).toEqual(['ok'])
        expect(parseStoredDrafts('not json', now).size).toBe(0)
    })
})
