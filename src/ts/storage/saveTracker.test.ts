import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    drainExplicitDirty,
    flushPendingSaveNow,
    getSaveStats,
    hasExplicitDirty,
    markCharacterDirty,
    markCharacterDirtyByIndex,
    markChatDirty,
    recordSaveCompleted,
    resetSaveTrackerForTest,
    setImmediateFlushRunner,
    setSaveDirtySignalHandler,
} from './saveTracker'

describe('saveTracker', () => {
    beforeEach(() => {
        resetSaveTrackerForTest()
    })

    it('tracks non-selected character and chat mutations and drains them uniquely', () => {
        const signal = vi.fn()
        setSaveDirtySignalHandler(signal)

        const chars = [
            { chaId: 'bot-a', chats: [{ id: 'chat-a1' }, { id: 'chat-a2' }] },
            { chaId: 'bot-b', chats: [{ id: 'chat-b1' }] },
        ]
        expect(markCharacterDirtyByIndex(chars, 0, 1)).toBe(true)
        expect(markCharacterDirty('bot-b')).toBe(true)
        expect(markChatDirty('bot-a', 'chat-a2')).toBe(true)
        expect(hasExplicitDirty()).toBe(true)
        expect(signal).toHaveBeenCalledTimes(3)

        const target = { character: ['bot-b'], chat: [] as [string, string][] }
        const drained = drainExplicitDirty(target)
        expect(drained).toBe(2)
        expect(target.character).toEqual(['bot-a', 'bot-b'])
        expect(target.chat).toEqual([['bot-a', 'chat-a2']])
        expect(hasExplicitDirty()).toBe(false)
    })

    it('records save statistics and invokes the registered immediate flush runner', async () => {
        const flush = vi.fn(async () => {})
        setImmediateFlushRunner(flush)
        await flushPendingSaveNow()
        expect(flush).toHaveBeenCalledTimes(1)

        recordSaveCompleted(123.7, 2048, 1700000000000)
        expect(getSaveStats()).toEqual({
            lastSavedAt: 1700000000000,
            lastDurationMs: 124,
            lastSizeBytes: 2048,
            pendingDirtyCount: 0,
        })
    })
})
