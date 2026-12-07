// MINIRisu: Unified Persona Binding helper
// Supports both per-chat binding (`chat.bindedPersona`, standard RisuAI) and per-bot default
// binding (`char.extentions.minirisuDefaultPersonaId`, persists across new chats for the same bot).

import { v4 } from 'uuid'
import { DBState } from './stores.svelte'
import { markCharacterDirtyByIndex } from './storage/saveTracker'

export type PersonaBindSource = 'chat' | 'bot' | 'global'

export interface PersonaLike {
    id?: string
    name: string
    icon?: string
    personaPrompt?: string
    note?: string
    largePortrait?: boolean
}

export interface EffectivePersonaResolution {
    persona: PersonaLike | null
    source: PersonaBindSource
}

export function ensurePersonaId(persona: PersonaLike | undefined | null): string {
    if (!persona) return ''
    if (!persona.id) {
        persona.id = v4()
    }
    return persona.id
}

export function getBotDefaultPersonaId(char: any): string {
    const raw = char?.extentions?.minirisuDefaultPersonaId
    return typeof raw === 'string' ? raw.trim() : ''
}

export function resolveEffectivePersona(
    char: any,
    chat: any,
    personas: PersonaLike[] | undefined
): EffectivePersonaResolution {
    const list = Array.isArray(personas) ? personas : []
    const chatBindId = typeof chat?.bindedPersona === 'string' ? chat.bindedPersona.trim() : ''
    if (chatBindId) {
        const found = list.find((p) => p?.id === chatBindId)
        if (found) return { persona: found, source: 'chat' }
    }
    const botBindId = getBotDefaultPersonaId(char)
    if (botBindId) {
        const found = list.find((p) => p?.id === botBindId)
        if (found) return { persona: found, source: 'bot' }
    }
    return { persona: null, source: 'global' }
}

/**
 * Binds a persona to either the current chat (`chat`), the bot as default across all chats (`bot`),
 * or clears the binding (`clear`). Marks the character dirty so incremental save persists it immediately.
 */
export function setPersonaBindForChar(
    charIndex: number,
    scope: 'bot' | 'chat' | 'clear',
    personaIndex?: number
): boolean {
    const chars = DBState.db?.characters
    const char = chars?.[charIndex] as any
    if (!char) return false
    const chat = char.chats?.[char.chatPage ?? 0]

    if (scope === 'clear') {
        if (chat && chat.bindedPersona) {
            chat.bindedPersona = ''
        }
        if (char.extentions && 'minirisuDefaultPersonaId' in char.extentions) {
            delete char.extentions.minirisuDefaultPersonaId
        }
        markCharacterDirtyByIndex(chars, charIndex)
        return true
    }

    const personas = DBState.db?.personas ?? []
    const targetPersona = typeof personaIndex === 'number' ? personas[personaIndex] : personas[DBState.db.selectedPersona ?? 0]
    if (!targetPersona) return false
    const pid = ensurePersonaId(targetPersona)

    if (scope === 'chat') {
        if (!chat) return false
        chat.bindedPersona = pid
        markCharacterDirtyByIndex(chars, charIndex)
        return true
    }

    // scope === 'bot': set bot-wide default and clear conflicting current-chat override so it takes effect immediately
    char.extentions ??= {}
    char.extentions.minirisuDefaultPersonaId = pid
    if (chat && chat.bindedPersona && chat.bindedPersona !== pid) {
        chat.bindedPersona = ''
    }
    markCharacterDirtyByIndex(chars, charIndex)
    return true
}
