// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../polyfill', () => ({ safeStructuredClone: <T>(v: T): T => JSON.parse(JSON.stringify(v)) }))
vi.mock('../storage/lazyChats.svelte', () => ({ hydrateChat: vi.fn(async () => true), isLazyChat: () => false }))

import { copyChatsToClipboard, pasteChatsInto, readChatClipboard } from './chatClipboard'

const bot = (chaId: string, names: string[]) => ({
    chaId,
    name: chaId,
    chats: names.map((name, i) => ({ id: `${chaId}-${i}`, name, message: [{ role: 'char', data: name }], folderId: 'f1' })),
}) as any

describe('chat clipboard', () => {
    beforeEach(() => localStorage.clear())

    it('copies by reference and pastes independent copies', async () => {
        const a = bot('A', ['도쿄 생활', '두 번째'])
        const b = bot('B', ['도쿄 생활'])
        copyChatsToClipboard(a, [1, 0])
        expect(readChatClipboard().map((e) => e.chatId)).toEqual(['A-0', 'A-1'])
        const res = await pasteChatsInto(b, [a, b])
        expect(res).toEqual({ pasted: 2, missing: 0 })
        expect(b.chats.map((c: any) => c.name)).toEqual(['도쿄 생활', '도쿄 생활 ▸ 2', '두 번째'])
        expect(b.chats[1].id).not.toBe('A-0')
        expect(b.chats[1].folderId).toBeUndefined()
        b.chats[1].message[0].data = 'changed'
        expect(a.chats[0].message[0].data).toBe('도쿄 생활')
    })

    it('skips chats whose source is gone', async () => {
        const a = bot('A', ['x'])
        copyChatsToClipboard(a, [0])
        a.chats = []
        expect(await pasteChatsInto(bot('B', []), [a])).toEqual({ pasted: 0, missing: 1 })
    })
})
