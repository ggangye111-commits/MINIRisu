import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
    selected: 0,
    generatingKeys: new Set<string>(),
    queuedKeys: new Set<string>(),
    db: {
        characters: [] as any[],
    },
}))

vi.mock('@tauri-apps/plugin-fs', () => ({ BaseDirectory: { AppData: 14 }, exists: vi.fn(), mkdir: vi.fn() }))
vi.mock('../platform', () => ({ isTauri: true }))
vi.mock('../android/memoryTrim', () => ({ registerMemoryTrimHandler: vi.fn(() => () => {}) }))
vi.mock('./appDataFs', () => ({ readAppData: vi.fn(), writeAppData: vi.fn() }))
vi.mock('../stores.svelte', () => ({
    DBState: { get db() { return state.db } },
    selectedCharID: { subscribe: (run: (v: number) => void) => { run(state.selected); return () => {} } },
}))
vi.mock('../process/chatTarget', () => ({
    chatKey: ({ charIndex, chatIndex }: { charIndex: number; chatIndex: number }) => `${charIndex}::${chatIndex}`,
    isGenerating: ({ charIndex, chatIndex }: { charIndex: number; chatIndex: number }) => state.generatingKeys.has(`${charIndex}::${chatIndex}`),
}))
vi.mock('../process/chatQueue.svelte', () => ({
    isChatQueued: (key: string) => state.queuedKeys.has(key),
}))

import {
    evictInactiveChats,
    hydrateAllLazyChats,
    hydrateChat,
    isLazyChat,
    setLazyChatAdapterForTest,
    touchChatRoom,
    type LazyChatPayload,
} from './lazyChats.svelte'

function makeChat(id: string, count = 6) {
    return {
        id,
        name: `Chat ${id}`,
        note: 'keep-note',
        localLore: [{ key: 'k', content: 'v' }],
        scriptstate: { a: 1 },
        message: Array.from({ length: count }, (_, i) => ({ role: i % 2 ? 'char' : 'user', data: `msg-${id}-${i}`, time: 1000 + i })),
    }
}

describe('lazyChats', () => {
    const disk = new Map<string, LazyChatPayload>()

    beforeEach(() => {
        disk.clear()
        state.selected = 0
        state.generatingKeys.clear()
        state.queuedKeys.clear()
        state.db.characters = [
            { chaId: 'c0', chatPage: 0, chats: [makeChat('r0'), makeChat('r1')] },
            { chaId: 'c1', chatPage: 0, chats: [makeChat('r2'), makeChat('r3', 2)] },
        ]
        setLazyChatAdapterForTest({
            async read(key) {
                const v = disk.get(key)
                return v ? structuredClone(v) : null
            },
            async write(key, payload) {
                disk.set(key, structuredClone(payload))
                return true
            },
        })
    })

    it('evicts only idle unprotected chats and hydrates them back intact', async () => {
        // Protect c0::r0 (viewed), touch c0::r1 recently, leave c1::r2 idle (> 5min)
        touchChatRoom(0, 1, 100_000)
        touchChatRoom(1, 0, 0)

        const evicted = await evictInactiveChats({ aggressive: false, idleMs: 300_000, now: 350_000 })
        expect(evicted).toBe(1)
        expect(isLazyChat(state.db.characters[0].chats[0])).toBe(false) // viewed
        expect(isLazyChat(state.db.characters[0].chats[1])).toBe(false) // touched < 5min ago
        expect(isLazyChat(state.db.characters[1].chats[0])).toBe(true)  // idle -> offloaded
        expect(isLazyChat(state.db.characters[1].chats[1])).toBe(false) // < 4 messages

        const restored = await hydrateChat(state.db.characters[1].chats[0])
        expect(restored).toBe(true)
        expect(isLazyChat(state.db.characters[1].chats[0])).toBe(false)
        expect(state.db.characters[1].chats[0].message).toHaveLength(6)
        expect(state.db.characters[1].chats[0].message[5].data).toBe('msg-r2-5')
        expect(state.db.characters[1].chats[0].localLore).toEqual([{ key: 'k', content: 'v' }])
    })

    it('never evicts generating or queued chats even during aggressive memory trim', async () => {
        state.generatingKeys.add('0::1')
        state.queuedKeys.add('1::0')

        const evicted = await evictInactiveChats({ aggressive: true })
        expect(evicted).toBe(0)
        expect(isLazyChat(state.db.characters[0].chats[1])).toBe(false)
        expect(isLazyChat(state.db.characters[1].chats[0])).toBe(false)
    })

    it('hydrates all lazy chats before backups or full DB reads', async () => {
        await evictInactiveChats({ aggressive: true })
        expect(isLazyChat(state.db.characters[0].chats[1])).toBe(true)
        expect(isLazyChat(state.db.characters[1].chats[0])).toBe(true)

        const count = await hydrateAllLazyChats()
        expect(count).toBe(2)
        expect(state.db.characters[0].chats[1].message).toHaveLength(6)
        expect(state.db.characters[1].chats[0].message).toHaveLength(6)
    })

    it('keeps memory intact if disk write fails', async () => {
        setLazyChatAdapterForTest({
            async read() { return null },
            async write() { return false },
        })
        const evicted = await evictInactiveChats({ aggressive: true })
        expect(evicted).toBe(0)
        expect(state.db.characters[1].chats[0].message).toHaveLength(6)
    })
})
