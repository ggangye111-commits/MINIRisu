import { describe, expect, it, vi } from 'vitest'

vi.mock('src/ts/stores.svelte', () => ({
    DBState: { db: { characters: [] } },
    selectedCharID: { subscribe: () => () => {} },
}))

import { getDefaultBubbleActionConfig, normalizeBubbleActionConfig } from 'src/ts/gui/chatBubbleActions.svelte'
import { applyMessagePatch, buildCharacterListLite, upsertLorebookEntryInList, replaceCharacterAssets, prepareCharacterForAdd } from './minirisuPluginBridge.svelte'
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

describe('replaceCharacterAssets', () => {
    const make = () => [{ chaId: 'a', additionalAssets: [['x', 'assets/x.png', 'png']], chats: [{ message: [{ data: 'hi' }] }] }]

    it('replaces only additionalAssets and leaves chats untouched', () => {
        const chars = make()
        const chats = chars[0].chats
        expect(replaceCharacterAssets(chars, 0, [['y', 'assets/y.png', 'png'], ['z', 'assets/z.png']], 'a')).toBe(true)
        expect(chars[0].additionalAssets).toEqual([['y', 'assets/y.png', 'png'], ['z', 'assets/z.png']])
        expect(chars[0].chats).toBe(chats)
    })

    it('refuses a wrong chaId, a missing character or malformed entries', () => {
        const chars = make()
        expect(replaceCharacterAssets(chars, 0, [], 'b')).toBe(false)
        expect(replaceCharacterAssets(chars, 3, [], 'a')).toBe(false)
        expect(replaceCharacterAssets(chars, 0, [['only-name']], 'a')).toBe(false)
        expect(replaceCharacterAssets(chars, 0, [[1, 2, 3]] as any, 'a')).toBe(false)
        expect(replaceCharacterAssets(chars, 0, 'nope' as any, 'a')).toBe(false)
        expect(chars[0].additionalAssets).toEqual([['x', 'assets/x.png', 'png']])
    })

    it('does not share entry arrays with the caller', () => {
        const chars = make()
        const list = [['y', 'assets/y.png', 'png']]
        replaceCharacterAssets(chars, 0, list, 'a')
        list[0][0] = 'changed'
        expect(chars[0].additionalAssets[0][0]).toBe('y')
    })
})

describe('prepareCharacterForAdd', () => {
    const blank = () => ({ name: '', chaId: 'blank', type: 'character', chats: [{ message: [], name: 'Chat 1' }], chatPage: 0, globalLore: [] as any[] })
    let n = 0
    const newId = () => `new-${++n}`

    it('fills defaults and keeps the given fields', () => {
        const out = prepareCharacterForAdd({ name: 'Mod Bot', globalLore: [{ key: 'k' }] }, [], blank, newId)!
        expect(out.name).toBe('Mod Bot')
        expect(out.globalLore).toEqual([{ key: 'k' }])
        expect(out.chats.length).toBe(1)
        expect(out.type).toBe('character')
    })

    it('gives a fresh chaId when missing or already used', () => {
        expect(prepareCharacterForAdd({ name: 'a' }, [], blank, newId)!.chaId).toBe('blank')
        expect(prepareCharacterForAdd({ name: 'a', chaId: 'dup' }, [{ chaId: 'dup' }], blank, newId)!.chaId).toMatch(/^new-/)
        expect(prepareCharacterForAdd({ name: 'a', chaId: 'mine' }, [{ chaId: 'dup' }], blank, newId)!.chaId).toBe('mine')
    })

    it('refuses groups and non-objects', () => {
        expect(prepareCharacterForAdd({ type: 'group' }, [], blank, newId)).toBeNull()
        expect(prepareCharacterForAdd(null, [], blank, newId)).toBeNull()
        expect(prepareCharacterForAdd([1], [], blank, newId)).toBeNull()
    })
})
