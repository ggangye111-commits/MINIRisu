import { describe, expect, it, vi } from 'vitest'

vi.mock('src/ts/stores.svelte', () => ({
    DBState: { db: { characters: [] } },
    selectedCharID: { subscribe: () => () => {} },
}))

import { getDefaultBubbleActionConfig, normalizeBubbleActionConfig } from 'src/ts/gui/chatBubbleActions.svelte'
import { applyMessagePatch, buildCharacterListLite, upsertLorebookEntryInList } from './minirisuPluginBridge.svelte'
import { preprocessModernChatCss } from 'src/ts/parser/modernChatCss'

describe('chatBubbleActions', () => {
    it('places edit on bar and translate inside menu by default', () => {
        const def = getDefaultBubbleActionConfig()
        expect(def.edit).toBe('bar')
        expect(def.translate).toBe('menu')
        expect(def.copy).toBe('menu')
        expect(def.remove).toBe('menu')
    })

    it('normalizes persisted placements and ignores invalid values', () => {
        const norm = normalizeBubbleActionConfig({
            translate: 'hidden',
            copy: 'bar',
            edit: 'invalid_value',
        })
        expect(norm.translate).toBe('hidden')
        expect(norm.copy).toBe('bar')
        expect(norm.edit).toBe('bar')
    })
})

describe('minirisuPluginBridge helpers', () => {
    it('builds lightweight character summaries without copying chat arrays', () => {
        const list = buildCharacterListLite([
            { chaId: 'c1', name: 'Kazuki', type: 'character', image: 'assets/k.png', chats: [{}, {}], chatPage: 1, lastInteraction: 100 },
        ])
        expect(list).toEqual([
            { index: 0, chaId: 'c1', name: 'Kazuki', type: 'character', image: 'assets/k.png', trashTime: undefined, chatCount: 2, chatPage: 1, lastInteraction: 100 },
        ])
    })

    it('patches only allowed fields on a single message', () => {
        const msgs = [{ role: 'char', data: 'old', chatId: 'id-1' }]
        expect(applyMessagePatch(msgs, 0, { data: 'new', disabled: true, chatId: 'hacked' })).toBe(true)
        expect(msgs[0]).toEqual({ role: 'char', data: 'new', disabled: true, chatId: 'id-1' })
        expect(applyMessagePatch(msgs, 5, { data: 'x' })).toBe(false)
    })

    it('upserts lorebook entries by comment or key', () => {
        const lore: any[] = [{ comment: '현재 상황 메모', key: 'memo', content: 'v1' }]
        expect(upsertLorebookEntryInList(lore, { comment: '현재 상황 메모', content: 'v2' })).toEqual({ action: 'updated', index: 0 })
        expect(lore[0].content).toBe('v2')

        expect(upsertLorebookEntryInList(lore, { comment: '새 사건', key: 'ev1', content: 'hello' })).toEqual({ action: 'inserted', index: 1 })
        expect(lore).toHaveLength(2)
        expect(lore[1].content).toBe('hello')
    })
})

describe('preprocessModernChatCss', () => {
    it('encodes semicolons inside Google Fonts @import URLs and preserves @property blocks', () => {
        const css = `@import url('https://fonts.googleapis.com/css2?family=Noto+Serif+KR:wght@400;500;600&display=swap');\n@property --spin { syntax: '<angle>'; inherits: false; initial-value: 0deg; }\n.box { color: red; }`
        const res = preprocessModernChatCss(css)
        expect(res.cssForParser).toContain('wght@400%3B500%3B600')
        expect(res.cssForParser).not.toContain('@property')
        expect(res.preservedAtRules).toHaveLength(1)
        expect(res.preservedAtRules[0]).toContain('@property --spin')
    })
})

import { buildCharacterDirectory } from './minirisuPluginBridge.svelte'

describe('buildCharacterDirectory', () => {
    it('keeps character fields and chat metadata but drops messages and other heavy chat data', () => {
        const dir = buildCharacterDirectory([
            {
                chaId: 'kazuki', name: '카즈키', additionalAssets: [['a', 'assets/a.png']], globalLore: [{ key: 'k' }],
                chats: [{ id: 'room1', name: '방', modules: ['m'], bindedPersona: 'p', message: [{ data: 'hi' }],
                    scriptstate: { $x: 1 }, localLore: [{}], hypaV2Data: {}, hypaV3Data: {} }],
            },
        ])
        expect(dir[0].name).toBe('카즈키')
        expect(dir[0].additionalAssets).toEqual([['a', 'assets/a.png']])
        expect(dir[0].globalLore).toEqual([{ key: 'k' }])
        expect(dir[0].chats[0]).toEqual({ id: 'room1', name: '방', modules: ['m'], bindedPersona: 'p' })
    })
})

import { sliceChatMessages } from './minirisuPluginBridge.svelte'

describe('sliceChatMessages', () => {
    const list = [{ data: 'a' }, { data: 'b' }, { data: 'c' }]
    it('slices like Array.slice and reports the chat length', () => {
        expect(sliceChatMessages(list, 1, 2)).toEqual({ length: 3, start: 1, messages: [{ data: 'b' }] })
        expect(sliceChatMessages(list, -2)).toEqual({ length: 3, start: 1, messages: [{ data: 'b' }, { data: 'c' }] })
        expect(sliceChatMessages(list, 5, 9)).toEqual({ length: 3, start: 3, messages: [] })
        expect(sliceChatMessages(undefined)).toEqual({ length: 0, start: 0, messages: [] })
    })
})
