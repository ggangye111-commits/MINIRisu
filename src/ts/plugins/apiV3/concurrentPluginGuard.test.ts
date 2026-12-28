import { describe, expect, it, vi, beforeEach } from 'vitest'

const mockState = vi.hoisted(() => ({
    selected: 1,
    db: {
        personas: [] as any[],
        selectedPersona: 0,
        characters: [] as any[],
    },
}))

vi.mock('src/ts/stores.svelte', () => ({
    DBState: mockState,
    selectedCharID: {
        subscribe: (run: (v: number) => void) => {
            run(mockState.selected)
            return () => {}
        },
        set: (v: number) => {
            mockState.selected = v
        },
    },
    selIdState: { selId: 1 },
}))

import { runForChat, withViewedChat } from 'src/ts/process/chatTarget'
import { resolveEffectivePersona } from 'src/ts/personaBind'
import { workingCharIndex, workingChatIndex } from 'src/ts/process/chatTarget'
import {
    canWriteCharacterToIndex,
    canWriteChatToIndex,
    resolveSafeCharacterWriteIndex,
} from './minirisuPluginBridge.svelte'

describe('MINIRisu concurrent multi-bot isolation & overwrite guard', () => {
    beforeEach(() => {
        mockState.selected = 1 // Viewing Bot B (서호월)
        mockState.db.personas = [
            { id: 'p-global', name: '전역유저', personaPrompt: 'global prompt', icon: '' },
            { id: 'p-bot-a', name: 'A전용페르소나', personaPrompt: 'bot A prompt', icon: '' },
            { id: 'p-bot-b', name: 'B전용페르소나', personaPrompt: 'bot B prompt', icon: '' },
        ]
        mockState.db.characters = [
            {
                chaId: 'cha-a',
                name: '캘런',
                type: 'character',
                chatPage: 0,
                extentions: { minirisuDefaultPersonaId: 'p-bot-a' },
                chats: [{ id: 'chat-a-0', message: [{ role: 'char', data: 'A reply' }] }],
            },
            {
                chaId: 'cha-b',
                name: '서호월',
                type: 'character',
                chatPage: 0,
                extentions: { minirisuDefaultPersonaId: 'p-bot-b' },
                chats: [{ id: 'chat-b-0', message: [{ role: 'char', data: 'B reply' }] }],
            },
        ]
    })

    it('routes setCharacter(botA) back to slot 0 instead of overwriting viewed slot 1', () => {
        const updatedBotA = { ...mockState.db.characters[0], additionalAssets: [['a', 'assets/a.png']] }
        expect(resolveSafeCharacterWriteIndex(mockState.db.characters, updatedBotA, 1)).toBe(0)
    })

    it('refuses unknown or missing chaId on setCharacter against a populated slot', () => {
        expect(resolveSafeCharacterWriteIndex(mockState.db.characters, { chaId: 'cha-ghost' }, 1)).toBe(-1)
        expect(resolveSafeCharacterWriteIndex(mockState.db.characters, { name: 'no-id' }, 1)).toBe(-1)
    })

    it('blocks setCharacterToIndex from duplicating live cha-a onto cha-b slot, while allowing unique orphan restore', () => {
        expect(canWriteCharacterToIndex(mockState.db.characters, 1, { chaId: 'cha-a', name: '캘런' })).toBe(false)
        expect(canWriteCharacterToIndex(mockState.db.characters, 1, { chaId: 'cha-b', name: '서호월' })).toBe(true)

        // Orphan rescue scenario: duplicate slot [1] has cha-a in trash, restoring unique cha-howol is allowed
        const dupChars = [
            mockState.db.characters[0],
            { ...mockState.db.characters[0], trashTime: 12345 },
        ]
        expect(canWriteCharacterToIndex(dupChars, 1, { chaId: 'cha-howol', name: '서호월' })).toBe(true)
    })

    it('blocks setChatToIndex when chat IDs mismatch', () => {
        expect(canWriteChatToIndex({ id: 'chat-b-0' }, { id: 'chat-a-0' })).toBe(false)
        expect(canWriteChatToIndex({ id: 'chat-b-0' }, { id: 'chat-b-0' })).toBe(true)
    })

    it('isolates effective persona resolution per generating chat while viewing another room', async () => {
        const checkActivePersona = () => {
            const c = mockState.db.characters[workingCharIndex()]
            const ch = c?.chats?.[workingChatIndex()]
            return resolveEffectivePersona(c, ch, mockState.db.personas).persona?.id
        }

        await runForChat({ charIndex: 0, chatIndex: 0 }, Symbol('genA'), async () => {
            expect(checkActivePersona()).toBe('p-bot-a')
            expect(withViewedChat(() => checkActivePersona())).toBe('p-bot-b')
        })
        expect(checkActivePersona()).toBe('p-bot-b')
    })
})
