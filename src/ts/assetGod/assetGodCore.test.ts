import { describe, expect, it, beforeEach } from 'vitest'
import {
    analyzeAssetSlimming,
    applyBatchRenamePlan,
    assignAssetsToFolder,
    buildBatchRenamePlan,
    copyAssetsToClipboard,
    createAssetFolder,
    detectRenameCollisions,
    findDuplicateAssets,
    findDuplicateAssetsByContent,
    findUnusedAssetIndices,
    folderOfAsset,
    inspectImageMetadata,
    isAssetMaidProtectedAsset,
    loadAssetFoldersFromOwner,
    pasteClipboardAssets,
    pruneFolderMapForAssets,
    replaceAssetReferences,
    resetAssetGodClipboardForTest,
    scanAssetReferences,
    syncFolderMapOnRename,
    writeAssetFoldersToOwner,
    type AssetEntry,
    type AssetOwner,
} from './assetGodCore'
import { buildAssetZipBlob, forEachZipEntry, parseZipManifest, ZIP_MANIFEST_NAME } from './assetGodZip'

describe('assetGodCore (r017 lossless)', () => {
    beforeEach(() => {
        resetAssetGodClipboardForTest()
    })

    it('A1/X1: reads & writes plugin-compatible extensions.assetGod.folders', () => {
        const owner: any = {
            chaId: 'bot-1',
            extensions: {
                assetGod: {
                    folders: {
                        'smile.png': '표정',
                        __folders__: ['표정', '의상'],
                    },
                },
            },
        } as unknown as AssetOwner

        const loaded = loadAssetFoldersFromOwner(owner)
        expect(loaded.folders).toEqual(['의상', '표정'])
        expect(folderOfAsset(loaded, ['smile.png', 'assets/1.png', 'png'])).toBe('표정')

        let updated = createAssetFolder(loaded, '배경')
        updated = assignAssetsToFolder(updated, [['room.png', 'assets/2.png', 'png']], [0], '배경')
        writeAssetFoldersToOwner(owner, updated)

        expect(owner.extensions.assetGod.folders['room.png']).toBe('배경')
        expect(owner.extensions.assetGod.folders.__folders__).toContain('배경')
    })

    it('A4: removes only identical file path/hash duplicates and keeps distinct same-name images', async () => {
        const entries: AssetEntry[] = [
            ['smile', 'assets/a.png', 'png'],
            ['smile_copy_path', 'assets/a.png', 'png'], // identical path -> duplicate
            ['smile', 'assets/b.png', 'png'], // same name, DIFFERENT image bytes -> NOT duplicate!
            ['happy', 'assets/c.png', 'png'], // different path, IDENTICAL bytes to a.png -> duplicate by hash!
        ]

        const syncRes = findDuplicateAssets(entries)
        expect(syncRes.duplicateIndices).toEqual([1])
        expect(syncRes.sameNameCollisions).toHaveLength(1)
        expect(syncRes.sameNameCollisions[0].indices).toEqual([0, 2])

        const fakeFiles: Record<string, Uint8Array> = {
            'assets/a.png': new Uint8Array([1, 2, 3, 4]),
            'assets/b.png': new Uint8Array([9, 8, 7, 6]),
            'assets/c.png': new Uint8Array([1, 2, 3, 4]),
        }
        const hashRes = await findDuplicateAssetsByContent(entries, async (p) => fakeFiles[p] ?? null)
        expect(hashRes.duplicateIndices).toEqual([1, 3])
        expect(hashRes.byPathCount).toBe(1)
        expect(hashRes.byHashCount).toBe(1)
        expect(hashRes.sameNameCollisions).toHaveLength(1)
    })

    it('A5: protects both AssetMaid chat/outfit UUIDs and __asset_maid_crop_ reference images', () => {
        expect(isAssetMaidProtectedAsset('scene.__am__.chat.11111111-2222-4333-8444-555555555555')).toBe(true)
        expect(isAssetMaidProtectedAsset('__asset_maid_crop_kazuki_1')).toBe(true)
        expect(isAssetMaidProtectedAsset('normal_smile.png')).toBe(false)

        const entries: AssetEntry[] = [
            ['normal.png', 'a1', 'png'],
            ['__asset_maid_crop_face', 'a2', 'png'],
            ['pic.__am__.chat.11111111-2222-4333-8444-555555555555', 'a3', 'png'],
        ]
        const plan = buildBatchRenamePlan(entries, [0, 1, 2], { mode: 'stripExt' })
        expect(plan).toHaveLength(1)
        expect(plan[0].oldName).toBe('normal.png')
    })

    it('A6: detects rename collisions, updates references & folders, and finds unused assets', () => {
        const entries: AssetEntry[] = [
            ['a.png', 'p1', 'png'],
            ['a', 'p2', 'png'],
            ['unused_pic', 'p3', 'png'],
        ]
        const plan = buildBatchRenamePlan(entries, [0], { mode: 'stripExt' })
        const report = detectRenameCollisions(entries, plan)
        expect(report.hasCollisions).toBe(true)

        const owner: any = {
            chaId: 'bot-2',
            firstMessage: 'Hello {{img::a.png}} and <img src="a.png">',
            alternateGreetings: [],
            backgroundHTML: '',
            globalLore: [{ comment: 'L1', content: '{{raw::a}}' }],
            customscript: [],
        }
        const refs = scanAssetReferences(owner, 'a.png')
        expect(refs.count).toBe(2)
        expect(replaceAssetReferences(owner, 'a.png', 'b.png')).toBe(2)
        expect(owner.firstMessage).toBe('Hello {{img::b.png}} and <img src="b.png">')

        // entries[0] ('a.png') shares stem 'a' with {{raw::a}} in globalLore; only index 2 ('unused_pic') is unused
        expect(findUnusedAssetIndices(owner, entries)).toEqual([2])

        let folderState = loadAssetFoldersFromOwner({ extensions: { assetGod: { folders: { 'a.png': '표정' } } } } as any)
        folderState = syncFolderMapOnRename(folderState, [{ index: 0, oldName: 'a.png', newName: 'b.png' }])
        expect(folderState.map['b.png']).toBe('표정')
        expect(folderState.map['a.png']).toBeUndefined()
        folderState = pruneFolderMapForAssets(folderState, [['b.png', 'p1', 'png']])
        expect(Object.keys(folderState.map)).toEqual(['b.png'])
    })

    it('A2/A3: streams ZIP with Central Directory & _assetgod_manifest.json even when image contains fake PK 03 04 bytes', async () => {
        // Fake PK\x03\x04 local file header bytes embedded inside an image payload!
        const trickyImage = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x50, 0x4b, 0x03, 0x04, 0x99, 0x99, 0x01, 0x02])
        const { blob, count } = await buildAssetZipBlob({
            items: [
                {
                    name: '카즈키 웃음',
                    ext: 'png',
                    folder: '표정',
                    readBytes: async () => trickyImage,
                },
            ],
            folders: ['표정'],
            sourceLabel: '카즈키',
        })
        expect(count).toBe(1)

        let manifestBytes: Uint8Array | null = null
        const extracted = new Map<string, Uint8Array>()
        const { skipped } = await forEachZipEntry(blob, (path, bytes) => {
            if (path === ZIP_MANIFEST_NAME) manifestBytes = bytes
            else extracted.set(path, bytes)
        })
        expect(skipped).toEqual([])
        const manifest = parseZipManifest(manifestBytes)
        expect(manifest?.folders).toEqual(['표정'])
        const [firstPath, firstBytes] = Array.from(extracted.entries())[0]
        expect(manifest?.byPath.get(firstPath)?.name).toBe('카즈키 웃음')
        expect(manifest?.byPath.get(firstPath)?.folder).toBe('표정')
        expect(Array.from(firstBytes)).toEqual(Array.from(trickyImage))
    })

    it('analyzes emotion slimming and preserves folders on copy/paste', () => {
        const entries: AssetEntry[] = [
            ['smile', 'p1', 'png'],
            ['smile_1', 'p2', 'png'],
            ['smile_2', 'p3', 'png'],
            ['angry', 'p4', 'png'],
        ]
        const slim = analyzeAssetSlimming(entries)
        expect(slim.groups).toHaveLength(1)
        expect(slim.groups[0].keepIndex).toBe(0)
        expect(slim.recommendedDropIndices).toEqual([1, 2])

        const srcFolders = { folders: ['표정'], map: { smile: '표정' }, collapsed: {} }
        copyAssetsToClipboard(entries, [0], srcFolders)
        const target: AssetEntry[] = []
        const dstFolders = { folders: [], map: {}, collapsed: {} }
        const res = pasteClipboardAssets(target, 'rename', dstFolders)
        expect(res.added).toBe(1)
        expect(res.nextFolderState?.map['smile']).toBe('표정')
    })

    it('detects PNG tEXt metadata chunks for r007 metadata cleaner', () => {
        // Minimal PNG header + tEXt chunk + IEND
        const png = new Uint8Array([
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
            0x00, 0x00, 0x00, 0x02, 0x74, 0x45, 0x58, 0x74, 0x61, 0x62, 0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0x00, 0x00, 0x00, 0x00,
        ])
        const report = inspectImageMetadata(png)
        expect(report.supported).toBe(true)
        expect(report.hasMetadata).toBe(true)
        expect(report.animated).toBe(false)
    })
})
