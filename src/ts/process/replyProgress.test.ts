import { describe, expect, it, vi } from 'vitest'

vi.mock('../stores.svelte', () => ({
    DBState: {
        db: {
            characters: [
                { chaId: 'kazuki', name: '카즈키', chatPage: 0, chats: [{ id: 'room1', message: [{}, {}, {}] }] },
            ],
        },
    },
    selectedCharID: { subscribe: (fn: (v: number) => void) => { fn(0); return () => {} } },
}))

import { activeReplies, beginReply, endReply, onReplyProgress, tickReply, type ReplyProgressEvent } from './replyProgress'

describe('replyProgress', () => {
    it('reports start, ticks and the finished message index from one record', () => {
        const events: ReplyProgressEvent[] = []
        const stop = onReplyProgress((event) => events.push({ ...event, reply: { ...event.reply } } as ReplyProgressEvent))
        const target = { charIndex: 0, chatIndex: 0 }

        beginReply(target)
        expect(activeReplies()).toHaveLength(1)
        expect(activeReplies()[0].charName).toBe('카즈키')

        tickReply(target, 2, 120)
        endReply(target, 'done')
        stop()

        expect(events.map((event) => event.type)).toEqual(['start', 'tick', 'end'])
        expect(events[1].reply.receivedChars).toBe(120)
        const end = events[2] as Extract<ReplyProgressEvent, { type: 'end' }>
        expect(end.outcome).toBe('done')
        expect(end.reply.messageIndex).toBe(2)
        expect(activeReplies()).toHaveLength(0)
    })

    it('ignores ticks and ends for chats that are not replying', () => {
        const events: ReplyProgressEvent[] = []
        const stop = onReplyProgress((event) => events.push(event))
        tickReply({ charIndex: 0, chatIndex: 0 }, 1, 10)
        endReply({ charIndex: 0, chatIndex: 0 }, 'failed')
        stop()
        expect(events).toHaveLength(0)
    })
})
