import { beforeEach, describe, expect, it } from 'vitest'
import {
    applyBatchRenamePlan,
    buildBatchRenamePlan,
    buildModuleFromCharacter,
    copyAssetsToClipboard,
    createAssetFolder,
    deleteAssetFolder,
    findDuplicateAssets,
    pasteClipboardAssets,
    renameAssetFolder,
    resetAssetGodClipboardForTest,
    type AssetEntry,
} from './assetGodCore'

describe('assetGodCore', () => {
    beforeEach(() => {
        resetAssetGodClipboardForTest()
    })

    it('builds and applies batch rename plans while skipping Asset Maid chat illustrations', () => {
        const entries: AssetEntry[] = [
            ['gojo_happy.png', 'assets/1.png', 'png'],
            ['gojo_sad.webp', 'assets/2.webp', 'webp'],
            ['gojo.__am__.chat.00000000-0000-4000-8000-000000000001', 'assets/3.png', 'png'],
        ]
        const stripPlan = buildBatchRenamePlan(entries, [0, 1, 2], { mode: 'stripExt' })
        expect(stripPlan).toEqual([
            { index: 0, oldName: 'gojo_happy.png', newName: 'gojo_happy' },
            { index: 1, oldName: 'gojo_sad.webp', newName: 'gojo_sad' },
        ])
        expect(applyBatchRenamePlan(entries, stripPlan)).toBe(2)

        const repPlan = buildBatchRenamePlan(entries, [0, 1], { mode: 'replace', find: 'gojo_', replaceWith: 'satoru_' })
        applyBatchRenamePlan(entries, repPlan)
        expect(entries[0][0]).toBe('satoru_happy')
        expect(entries[1][0]).toBe('satoru_sad')
        expect(entries[2][0]).toBe('gojo.__am__.chat.00000000-0000-4000-8000-000000000001')
    })

    it('detects duplicate assets by path and by name', () => {
        const entries: AssetEntry[] = [
            ['smile', 'assets/a.png', 'png'],
            ['smile_copy', 'assets/a.png', 'png'],
            ['SMILE', 'assets/b.png', 'png'],
            ['angry', 'assets/c.png', 'png'],
        ]
        const res = findDuplicateAssets(entries)
        expect(res.duplicateIndices).toEqual([1, 2])
        expect(res.byPathCount).toBe(1)
        expect(res.byNameCount).toBe(1)
    })

    it('copies and pastes assets across targets with rename/skip/overwrite policies', () => {
        const src: AssetEntry[] = [['hero', 'assets/1.png', 'png'], ['bg', 'assets/2.png', 'png']]
        expect(copyAssetsToClipboard(src, [0, 1])).toBe(2)

        const dest: AssetEntry[] = [['hero', 'assets/old.png', 'png']]
        const r = pasteClipboardAssets(dest, 'rename')
        expect(r).toEqual({ added: 2, overwritten: 0, skipped: 0 })
        expect(dest.map((e) => e[0])).toEqual(['hero', 'hero_2', 'bg'])
    })

    it('manages folder creation, rename, and deletion cleanly', () => {
        let state = createAssetFolder({ folders: [], map: { 'assets/1.png': '표정' }, collapsed: {} }, '표정')
        state = renameAssetFolder(state, '표정', '기본 표정')
        expect(state.folders).toEqual(['기본 표정'])
        expect(state.map['assets/1.png']).toBe('기본 표정')

        state = deleteAssetFolder(state, '기본 표정')
        expect(state.folders).toEqual([])
        expect(state.map['assets/1.png']).toBeUndefined()
    })

    it('converts a character to a module while excluding Asset Maid illustrations', () => {
        const mod = buildModuleFromCharacter({
            name: '카즈키',
            additionalAssets: [
                ['smile', 'assets/1.png', 'png'],
                ['kazuki.__am__.chat.00000000-0000-4000-8000-000000000001', 'assets/am.png', 'png'],
            ],
            customscript: [],
            globalLore: [],
            backgroundHTML: '',
        } as any)
        expect(mod.name).toBe('카즈키')
        expect(mod.assets).toEqual([['smile', 'assets/1.png', 'png']])
    })
})
