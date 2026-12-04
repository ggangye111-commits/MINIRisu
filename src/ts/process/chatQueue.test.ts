import { describe, expect, it, vi } from 'vitest'

vi.mock('../stores.svelte', () => ({
    DBState: { db: { characters: [
        { chaId: 'a', name: 'A봇', chatPage: 0, chats: [{ id: 'a0' }] },
        { chaId: 'b', name: 'B봇', chatPage: 0, chats: [{ id: 'b0' }] },
        { chaId: 'c', name: 'C봇', chatPage: 0, chats: [{ id: 'c0' }] },
    ] } },
    selectedCharID: { subscribe: (run: (v: number) => void) => { run(0); return () => {} } },
}))

import { ChatSendQueue, type QueuedChatSend } from './chatQueue.svelte'

const item = (key: string, charIndex: number, botName: string): QueuedChatSend => ({
    key,
    target: { charIndex, chatIndex: 0 },
    continued: false,
    botName,
    enqueuedAt: 1,
})

describe('ChatSendQueue', () => {
    it('starts the next queued bot after a clean completion', async () => {
        const started: string[] = []
        const q = new ChatSendQueue()
        q.setRunner((entry) => { started.push(entry.key) })

        q.enqueue(item('b::b0', 1, 'B봇'))
        q.enqueue(item('c::c0', 2, 'C봇'))
        expect(q.position('b::b0')).toBe(1)
        expect(q.position('c::c0')).toBe(2)

        const next = q.onGenerationFinished(true, false)
        expect(next?.key).toBe('b::b0')
        await Promise.resolve()
        expect(started).toEqual(['b::b0'])
        expect(q.position('c::c0')).toBe(1)
    })

    it('holds back queued sends when the active reply fails or is aborted', async () => {
        const started: string[] = []
        const heldList: string[][] = []
        const q = new ChatSendQueue({
            onHold: (held) => heldList.push(held.map((h) => h.key)),
        })
        q.setRunner((entry) => { started.push(entry.key) })

        q.enqueue(item('b::b0', 1, 'B봇'))
        q.enqueue(item('c::c0', 2, 'C봇'))

        expect(q.onGenerationFinished(false, false)).toBeNull()
        await Promise.resolve()
        expect(started).toEqual([])
        expect(heldList).toEqual([['b::b0', 'c::c0']])
        expect(q.items).toHaveLength(0)

        q.enqueue(item('b::b0', 1, 'B봇'))
        expect(q.onGenerationFinished(true, true)).toBeNull()
        await Promise.resolve()
        expect(started).toEqual([])
        expect(heldList).toEqual([['b::b0', 'c::c0'], ['b::b0']])
    })

    it('deduplicates the same chat room and supports cancelling', () => {
        const q = new ChatSendQueue()
        expect(q.enqueue(item('b::b0', 1, 'B봇'))).toBe(true)
        expect(q.enqueue(item('b::b0', 1, 'B봇'))).toBe(false)
        expect(q.items).toHaveLength(1)
        expect(q.cancel('b::b0')).toBe(true)
        expect(q.isQueued('b::b0')).toBe(false)
    })
})
