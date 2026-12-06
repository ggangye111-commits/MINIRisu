import { describe, expect, it, beforeEach } from 'vitest'
import {
    appendLoreEntriesPreservingFolders,
    applyBulkLorePatch,
    copyLoreEntries,
    createNewLoreEntry,
    createNewLoreFolder,
    detectModuleConflicts,
    findDuplicateLoreIndices,
    moveItemInVisibleOrder,
    moveItemToPosition,
    parseRegexImport,
    pasteLoreEntries,
    resetOrganizeGodClipboardsForTest,
    searchGlobalLore,
    serializeRegexExport,
    validateAndSanitizeLoreImport,
} from './organizeGodCore'
import type { customscript, loreBook } from '../storage/database.svelte'
import type { RisuModule } from '../process/modules'

describe('organizeGodCore (O1~O7 fixes)', () => {
    beforeEach(() => {
        resetOrganizeGodClipboardsForTest()
    })

    it('O3: exports & imports Risu { type: "regex", data } format and raw arrays with validation', () => {
        const scripts: customscript[] = [
            { comment: 'A', in: 'foo', out: 'bar', type: 'editdisplay', ableFlag: true, flag: 'gm' },
        ]
        const exported = serializeRegexExport(scripts)
        expect(exported.type).toBe('regex')
        expect(exported.data).toHaveLength(1)

        const fromRisuFormat = parseRegexImport(exported)
        expect(fromRisuFormat).toHaveLength(1)
        expect(fromRisuFormat![0].comment).toBe('A')

        const fromRawArray = parseRegexImport(scripts)
        expect(fromRawArray).toHaveLength(1)

        expect(parseRegexImport({ nope: true })).toBeNull()
    })

    it('O3: sanitizes imported lorebooks and clears dangling folder references', () => {
        const raw = [
            { comment: 'Orphan', key: 'k', content: 'c', folder: 'non-existent-folder' },
            { comment: 'Real Folder', key: '\uf000folder:1', mode: 'folder' },
            { comment: 'Child', key: 'k2', content: 'c2', folder: '\uf000folder:1' },
        ]
        const clean = validateAndSanitizeLoreImport(raw)!
        expect(clean[0].folder).toBeUndefined()
        expect(clean[2].folder).toBe('\uf000folder:1')
    })

    it('O6: swaps adjacent visible items when filters are active without touching hidden entries', () => {
        const list = ['A(hidden)', 'B(vis0)', 'C(hidden)', 'D(vis1)', 'E(vis2)']
        const visibleIndices = [1, 3, 4]
        expect(moveItemInVisibleOrder(list, visibleIndices, 3, -1)).toBe(true)
        expect(list).toEqual(['A(hidden)', 'D(vis1)', 'C(hidden)', 'B(vis0)', 'E(vis2)'])

        expect(moveItemToPosition(list, 4, 0)).toBe(true)
        expect(list[0]).toBe('E(vis2)')
    })

    it('O7: preserves folder structure on copy/paste with fresh folder keys and remapped children', () => {
        const folder = createNewLoreFolder('세계관')
        const child = createNewLoreEntry(folder.key)
        child.comment = '규칙 1'
        const src: loreBook[] = [folder, child]

        // Selecting just the folder automatically brings its children along
        copyLoreEntries(src, [0])

        const target: loreBook[] = []
        pasteLoreEntries(target)
        expect(target).toHaveLength(2)
        expect(target[0].mode).toBe('folder')
        expect(target[0].key).not.toBe(folder.key) // fresh key!
        expect(target[1].folder).toBe(target[0].key) // remapped to fresh key!

        // Pasting a second time produces another distinct folder key
        pasteLoreEntries(target)
        expect(target).toHaveLength(4)
        expect(target[2].key).not.toBe(target[0].key)
        expect(target[3].folder).toBe(target[2].key)
    })

    it('O4: detects overlapping lore keys and duplicate regex patterns across enabled modules', () => {
        const mods: RisuModule[] = [
            {
                id: 'm1',
                name: '모듈 A',
                description: '',
                lorebook: [{ ...createNewLoreEntry(), key: '카즈키, 저택', comment: 'A-카즈키' }],
                regex: [{ comment: 'R1', in: '\\[Scene\\]', out: '<div>', type: 'editdisplay', ableFlag: false }],
            },
            {
                id: 'm2',
                name: '모듈 B',
                description: '',
                lorebook: [{ ...createNewLoreEntry(), key: '카즈키', comment: 'B-카즈키' }],
                regex: [{ comment: 'R2', in: '\\[Scene\\]', out: '<span>', type: 'editdisplay', ableFlag: false }],
            },
        ]
        const conflicts = detectModuleConflicts(mods, new Set(['m1', 'm2']))
        expect(conflicts.some((c) => c.kind === 'loreKeyOverlap' && c.signature === '카즈키')).toBe(true)
        expect(conflicts.some((c) => c.kind === 'regexDuplicatePattern')).toBe(true)
    })

    it('handles duplicate lore cleanup, bulk patch, and capped global search', () => {
        const list: loreBook[] = [
            { ...createNewLoreEntry(), comment: 'A', key: 'k', content: 'same' },
            { ...createNewLoreEntry(), comment: 'A', key: 'k', content: 'same' },
        ]
        expect(findDuplicateLoreIndices(list)).toEqual([1])
        applyBulkLorePatch(list, [0], { alwaysActive: true, insertorder: 500 })
        expect(list[0].alwaysActive).toBe(true)
        expect(list[0].insertorder).toBe(500)

        const hits = searchGlobalLore('same', [{ name: 'Bot', globalLore: list, chats: [] }], [], new Set(), 0)
        expect(hits).toHaveLength(2)
    })
})
