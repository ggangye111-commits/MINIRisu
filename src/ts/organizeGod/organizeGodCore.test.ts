import { beforeEach, describe, expect, it } from 'vitest'
import {
    applyBulkLorePatch,
    copyLoreEntries,
    copyRegexScripts,
    findDuplicateLoreIndices,
    pasteLoreEntries,
    pasteRegexScripts,
    resetOrganizeGodClipboardsForTest,
    searchGlobalLore,
    traceRegexScripts,
} from './organizeGodCore'

describe('organizeGodCore', () => {
    beforeEach(() => {
        resetOrganizeGodClipboardsForTest()
    })

    it('detects duplicate lorebooks and applies bulk active/order/folder patches', () => {
        const list: any[] = [
            { comment: '세계관', key: 'world', content: '설명 A', alwaysActive: false, insertorder: 100, mode: 'normal' },
            { comment: '세계관', key: 'world', content: '설명 A', alwaysActive: false, insertorder: 100, mode: 'normal' },
            { comment: '폴더', key: '\uf000folder:1', content: '', mode: 'folder' },
        ]
        expect(findDuplicateLoreIndices(list)).toEqual([1])
        expect(applyBulkLorePatch(list, [0, 2], { alwaysActive: true, insertorder: 250, folder: '\uf000folder:1' })).toBe(1)
        expect(list[0].alwaysActive).toBe(true)
        expect(list[0].insertorder).toBe(250)
        expect(list[0].folder).toBe('\uf000folder:1')
    })

    it('copies and pastes lorebooks and regexes across bots and modules', () => {
        const srcLore: any[] = [{ comment: '인물', key: 'hero', content: '용사', mode: 'normal' }]
        const dstLore: any[] = []
        expect(copyLoreEntries(srcLore, [0])).toBe(1)
        expect(pasteLoreEntries(dstLore, 'folder-x')).toBe(1)
        expect(dstLore[0].folder).toBe('folder-x')

        const srcRegex: any[] = [{ comment: '태그 제거', in: '<foo>', out: '', type: 'editoutput' }]
        const dstRegex: any[] = []
        expect(copyRegexScripts(srcRegex, [0])).toBe(1)
        expect(pasteRegexScripts(dstRegex)).toBe(1)
        expect(dstRegex[0].in).toBe('<foo>')
    })

    it('searches global lore prioritizing enabled modules over disabled modules', () => {
        const chars = [{ chaId: 'c1', name: '카즈키', globalLore: [{ comment: '검술', key: 'sword', content: '비기', mode: 'normal' } as any], chats: [], chatPage: 0 }]
        const mods: any[] = [
            { id: 'm-off', name: '꺼진 모듈', lorebook: [{ comment: '검술2', key: 'sword', content: '보조', mode: 'normal' }] },
            { id: 'm-on', name: '켜진 모듈', lorebook: [{ comment: '검술1', key: 'sword', content: '핵심', mode: 'normal' }] },
        ]
        const hits = searchGlobalLore('sword', chars, mods, new Set(['m-on']), 0)
        expect(hits.map((h) => h.targetName)).toEqual(['카즈키', '켜진 모듈', '꺼진 모듈'])
        expect(hits[1].moduleEnabled).toBe(true)
        expect(hits[2].moduleEnabled).toBe(false)
    })

    it('traces regex scripts step by step and isolates invalid regex errors', () => {
        const scripts: any[] = [
            { comment: '치환 1', in: 'hello', out: 'hi', type: 'editoutput', ableFlag: true, flag: 'gi' },
            { comment: '깨진 정규식', in: '[unclosed', out: '', type: 'editoutput' },
            { comment: '치환 2', in: 'hi world', out: '안녕 세상', type: 'editoutput' },
        ]
        const { finalText, steps } = traceRegexScripts(scripts, 'Hello world', 'editoutput')
        expect(finalText).toBe('안녕 세상')
        expect(steps[0].matched).toBe(true)
        expect(steps[1].error).toBeTruthy()
        expect(steps[2].after).toBe('안녕 세상')
    })
})
