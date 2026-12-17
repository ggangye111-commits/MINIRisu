import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSelectedCharID, mockSettingsOpen, mockMobileSideBar } = vi.hoisted(() => {
    const makeStore = <T>(initial: T) => {
        let value = initial
        const subs = new Set<(v: T) => void>()
        return {
            subscribe(fn: (v: T) => void) {
                subs.add(fn)
                fn(value)
                return () => subs.delete(fn)
            },
            set(v: T) {
                value = v
                subs.forEach((fn) => fn(v))
            },
        }
    }
    return {
        mockSelectedCharID: makeStore(-1),
        mockSettingsOpen: makeStore(false),
        mockMobileSideBar: makeStore(0),
    }
})

vi.mock('../stores.svelte', () => ({
    DBState: {
        db: {
            characters: [
                { chaId: 'bot-a', name: 'A봇', chats: [{}], chatPage: 0 },
                { chaId: 'bot-b', name: 'B봇', chats: [{}], chatPage: 0 },
            ],
        } as any,
    },
    selectedCharID: mockSelectedCharID,
    settingsOpen: mockSettingsOpen,
    MobileSideBar: mockMobileSideBar,
}))

import {
    charActivityState,
    getCharActivityBadge,
    getFolderActivityBadge,
    handleReplyProgressForActivity,
    markCharActivitySeen,
    reloadPersistedCharUnread,
    resolveCharActivityPriority,
} from './charActivity.svelte'
import { chatQueueState } from './chatQueue.svelte'

describe('charActivity (character list simple activity dot)', () => {
    beforeEach(() => {
        for (const k of Object.keys(charActivityState.unread)) delete charActivityState.unread[k]
        for (const k of Object.keys(charActivityState.replying)) delete charActivityState.replying[k]
        if (typeof localStorage !== 'undefined') localStorage.clear()
        chatQueueState.items = []
        mockSelectedCharID.set(0) // viewing bot-a
        mockSettingsOpen.set(false)
        mockMobileSideBar.set(0)
    })

    it('shows queued dot for bot-b while queued, replying while generating, and unread when finished off-screen', () => {
        chatQueueState.items = [
            { key: 'bot-b::chat-0', target: { charIndex: 1, chatIndex: 0 }, continued: false, botName: 'B봇', enqueuedAt: 1 },
        ]
        expect(getCharActivityBadge('bot-b')).toBe('queued')

        chatQueueState.items = []
        handleReplyProgressForActivity({
            type: 'start',
            reply: { key: 'bot-b::chat-0', target: { charIndex: 1, chatIndex: 0 }, charName: 'B봇', startedAt: 1, receivedChars: 0, messageIndex: -1 },
        })
        expect(getCharActivityBadge('bot-b')).toBe('replying')

        handleReplyProgressForActivity({
            type: 'end',
            outcome: 'done',
            reply: { key: 'bot-b::chat-0', target: { charIndex: 1, chatIndex: 0 }, charName: 'B봇', startedAt: 1, receivedChars: 120, messageIndex: 2 },
        })
        expect(getCharActivityBadge('bot-b')).toBe('unread')

        // Opening bot-b clears unread immediately
        markCharActivitySeen('bot-b')
        expect(getCharActivityBadge('bot-b')).toBeNull()
    })

    it('does not mark bot-a as unread when reply finishes while actively viewing bot-a', () => {
        handleReplyProgressForActivity({
            type: 'end',
            outcome: 'done',
            reply: { key: 'bot-a::chat-0', target: { charIndex: 0, chatIndex: 0 }, charName: 'A봇', startedAt: 1, receivedChars: 80, messageIndex: 1 },
        })
        expect(getCharActivityBadge('bot-a')).toBeNull()
    })

    it('prioritizes unread > replying > queued for collapsed folders', () => {
        expect(resolveCharActivityPriority(['queued', 'replying', 'unread'])).toBe('unread')
        expect(resolveCharActivityPriority(['queued', 'replying'])).toBe('replying')
        expect(resolveCharActivityPriority(['queued', null])).toBe('queued')

        charActivityState.unread['bot-b'] = true
        expect(getFolderActivityBadge(['bot-a', 'bot-b'])).toBe('unread')
    })

    it('persists unread badge across app restarts and removes it from storage once opened', () => {
        const memStore = new Map<string, string>()
        const mockStorage = {
            getItem: (k: string) => memStore.get(k) ?? null,
            setItem: (k: string, v: string) => { memStore.set(k, v) },
            removeItem: (k: string) => { memStore.delete(k) },
            clear: () => { memStore.clear() },
        }
        vi.stubGlobal('localStorage', mockStorage)
        try {
            handleReplyProgressForActivity({
                type: 'end',
                outcome: 'done',
                reply: { key: 'bot-b::chat-0', target: { charIndex: 1, chatIndex: 0 }, charName: 'B봇', startedAt: 1, receivedChars: 120, messageIndex: 2 },
            })
            expect(getCharActivityBadge('bot-b')).toBe('unread')
            expect(memStore.get('minirisu_char_unread_v1')).toContain('bot-b')

            // Simulate app restart (in-memory state cleared, then restored from storage)
            delete charActivityState.unread['bot-b']
            expect(getCharActivityBadge('bot-b')).toBeNull()
            reloadPersistedCharUnread()
            expect(getCharActivityBadge('bot-b')).toBe('unread')

            // Opening bot-b clears both in-memory state and persisted storage
            markCharActivitySeen('bot-b')
            expect(getCharActivityBadge('bot-b')).toBeNull()
            expect(memStore.get('minirisu_char_unread_v1')).toBeUndefined()
        } finally {
            vi.unstubAllGlobals()
        }
    })
})
