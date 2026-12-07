import { describe, expect, it, vi } from 'vitest'

vi.mock('./stores.svelte', () => ({
    DBState: { db: { characters: [], personas: [], selectedPersona: 0 } as any },
}))

vi.mock('./storage/saveTracker', () => ({
    markCharacterDirtyByIndex: vi.fn(),
}))

import { resolveEffectivePersona, type PersonaLike } from './personaBind'

describe('personaBind (resolveEffectivePersona)', () => {
    const personas: PersonaLike[] = [
        { id: 'p-default', name: '기본 정민' },
        { id: 'p-bot', name: '시노자키' },
        { id: 'p-chat', name: '히카루' },
    ]

    it('prefers chat.bindedPersona over bot default persona', () => {
        const char = { extentions: { minirisuDefaultPersonaId: 'p-bot' } }
        const chat = { bindedPersona: 'p-chat' }
        const res = resolveEffectivePersona(char, chat, personas)
        expect(res.source).toBe('chat')
        expect(res.persona?.name).toBe('히카루')
    })

    it('falls back to bot default persona when chat has no bind', () => {
        const char = { extentions: { minirisuDefaultPersonaId: 'p-bot' } }
        const chat = { bindedPersona: '' }
        const res = resolveEffectivePersona(char, chat, personas)
        expect(res.source).toBe('bot')
        expect(res.persona?.name).toBe('시노자키')
    })

    it('falls back to global when neither chat nor bot persona exists in list', () => {
        const char = { extentions: { minirisuDefaultPersonaId: 'missing-id' } }
        const chat = { bindedPersona: 'also-missing' }
        const res = resolveEffectivePersona(char, chat, personas)
        expect(res.source).toBe('global')
        expect(res.persona).toBeNull()
    })
})
