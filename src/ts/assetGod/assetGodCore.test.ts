import { describe, expect, it, beforeEach } from 'vitest'
import {
    analyzeAssetSlimming,
    applyBatchRenamePlan,
    assetEntriesToEmotionTuples,
    assignAssetsToFolder,
    buildBatchRenamePlan,
    buildCharacterFromModule,
    buildModuleFromCharacter,
    captureOwnerReferenceTexts,
    computeInvertedSelectionIndices,
    computeRangeSelectionIndices,
    copyAssetsToClipboard,
    createAssetFolder,
    detectCommonAffixes,
    detectRenameCollisions,
    emotionTuplesToAssetEntries,
    findDuplicateAssets,
    findDuplicateAssetsByContent,
    findUnusedAssetIndices,
    folderOfAsset,
    getLastImportBatchRecords,
    getRecentImportRecordsWithinMinutes,
    getScopedRecentImports,
    inferAssetExtension,
    inspectImageMetadata,
    isAssetMaidProtectedAsset,
    loadAssetFoldersFromOwner,
    matchRecentImportIndices,
    pasteClipboardAssets,
    pruneFolderMapForAssets,
    recordScopedRecentImports,
    replaceAssetReferences,
    resetAssetGodClipboardForTest,
    resetScopedRecentImportsForTest,
    restoreOwnerReferenceTexts,
    scanAssetReferences,
    smartCleanAssetName,
    sortIndexedAssetItems,
    syncFolderMapOnRename,
    transferAssetsBetweenCollections,
    validateBatchRenameRegex,
    writeAssetFoldersToOwner,
    type AssetEntry,
    type AssetOwner,
} from './assetGodCore'
import { buildAssetZipBlob, forEachZipEntry, parseZipManifest, ZIP_MANIFEST_NAME } from './assetGodZip'

describe('assetGodCore (r017 lossless + complete mobile restoration)', () => {
    beforeEach(() => {
        resetAssetGodClipboardForTest()
        resetScopedRecentImportsForTest()
    })

    it('A1/X1: reads & writes plugin-compatible extensions.assetGod.folders and isolated emotionFolders', () => {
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

        // Emotion folders are stored separately under emotionFolders without touching bot folders
        const emoLoaded = loadAssetFoldersFromOwner(owner, [], 'emo:bot-1', true)
        expect(emoLoaded.folders).toEqual([])
        const emoUpdated = assignAssetsToFolder(createAssetFolder(emoLoaded, '기본감정'), [['happy', 'assets/e1.webp', 'webp']], [0], '기본감정')
        writeAssetFoldersToOwner(owner, emoUpdated, true)
        expect(owner.extensions.assetGod.emotionFolders['happy']).toBe('기본감정')
        expect(owner.extensions.assetGod.folders['room.png']).toBe('배경')
    })

    it('supports emotionImages ([string, string][]) roundtrip conversion & extension inference', () => {
        const rawEmotions: [string, string][] = [
            ['happy', 'assets/emo_happy.webp'],
            ['sad', 'assets/opaque_hash_no_ext'],
        ]
        const entries = emotionTuplesToAssetEntries(rawEmotions)
        expect(entries).toEqual([
            ['happy', 'assets/emo_happy.webp', 'webp'],
            ['sad', 'assets/opaque_hash_no_ext', 'png'],
        ])
        expect(inferAssetExtension(['x', 'no_ext'], new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe('webp')
        expect(assetEntriesToEmotionTuples(entries)).toEqual(rawEmotions)
    })

    it('P0-2: isolates recentImportLog by scopeKey and matches by unique saved path instead of duplicate name', () => {
        const t0 = 1_000_000
        recordScopedRecentImports('char:botA', [{ path: 'assets/new_a1.png', name: 'smile.png' }], t0, 101)
        recordScopedRecentImports('char:botB', [{ path: 'assets/other_b.png', name: 'angry.png' }], t0 + 1000, 102)

        const botBAssets: AssetEntry[] = [
            ['smile.png', 'assets/old_b_smile.png', 'png'], // Same name as botA's upload, DIFFERENT path!
            ['angry.png', 'assets/other_b.png', 'png'],
        ]
        // Bot A's log must never pollute Bot B
        const botBRecords = getScopedRecentImports('char:botB')
        expect(matchRecentImportIndices(botBAssets, botBRecords)).toEqual([1])

        // Even within Bot A, if two assets share the name 'smile.png', only the newly uploaded path is matched!
        const botAAssets: AssetEntry[] = [
            ['smile.png', 'assets/old_a0.png', 'png'],
            ['smile.png', 'assets/new_a1.png', 'png'],
        ]
        const botARecords = getScopedRecentImports('char:botA')
        expect(matchRecentImportIndices(botAAssets, botARecords)).toEqual([1])

        // Batch & time window filtering
        recordScopedRecentImports('char:botA', [{ path: 'assets/new_a2.png', name: 'laugh.png' }], t0 + 5 * 60_000, 103)
        const latestA = getScopedRecentImports('char:botA')
        expect(getLastImportBatchRecords(latestA).map((r) => r.path)).toEqual(['assets/new_a2.png'])
        expect(getRecentImportRecordsWithinMinutes(latestA, 3, t0 + 6 * 60_000).map((r) => r.path)).toEqual(['assets/new_a2.png'])
        expect(getRecentImportRecordsWithinMinutes(latestA, 10, t0 + 6 * 60_000)).toHaveLength(2)
    })

    it('P0-1 & P1-2: supports natural/recent sorting, 2-point range selection, inversion, and scoped tools', async () => {
        const entries: AssetEntry[] = [
            ['pose_10.png', 'assets/10.png', 'png'],
            ['pose_2.png', 'assets/2.png', 'png'],
            ['pose_1.png', 'assets/1.png', 'png'],
            ['pose_2_dup.png', 'assets/2.png', 'png'], // duplicate of index 1
        ]
        const indexed = entries.map((entry, index) => ({ index, entry }))

        expect(sortIndexedAssetItems(indexed, 'nameAsc').map((x) => x.entry[0])).toEqual([
            'pose_1.png',
            'pose_2.png',
            'pose_2_dup.png',
            'pose_10.png',
        ])
        expect(sortIndexedAssetItems(indexed, 'recent').map((x) => x.index)).toEqual([3, 2, 1, 0])

        // Range selection fills items between first & last checked visible positions
        const orderedVisible = [2, 1, 3, 0] // nameAsc order
        const rangeRes = computeRangeSelectionIndices(orderedVisible, new Set([2, 3]))
        expect(rangeRes.validRange).toBe(true)
        expect(rangeRes.addedCount).toBe(1)
        expect(Array.from(rangeRes.nextSelected).sort()).toEqual([1, 2, 3])

        // Invert selection within visible scope
        const inverted = computeInvertedSelectionIndices(orderedVisible, new Set([1, 2, 3]))
        expect(Array.from(inverted)).toEqual([0])

        // Scoped duplicate scan only checks passed targetIndices
        const scopedDup = findDuplicateAssets(entries, true, [0, 1, 2])
        expect(scopedDup.duplicateIndices).toEqual([])
        const fullDup = findDuplicateAssets(entries, true, [1, 3])
        expect(fullDup.duplicateIndices).toEqual([3])

        // Scoped character -> module split only includes selected indices AND safely clones Svelte 5 Proxy lore/regex without DataCloneError!
        const proxyLore = new Proxy([{ comment: 'L1', content: 'hello' }], {})
        const proxyRegex = new Proxy([{ comment: 'R1', in: 'a', out: 'b', type: 'editoutput' }], {})
        const fakeChar: any = {
            name: '카즈키',
            chaId: 'kazuki-1',
            additionalAssets: entries,
            customscript: proxyRegex,
            globalLore: proxyLore,
            extensions: { assetGod: { folders: { 'pose_2.png': '포즈', 'pose_10.png': '기타', __folders__: ['포즈', '기타'] } } },
        }
        const splitMod = buildModuleFromCharacter(fakeChar, {
            name: '카즈키 포즈만',
            onlyIndices: [1, 2],
            includeLorebook: true,
            includeRegex: true,
        })
        expect(splitMod.assets?.map((a) => a[0])).toEqual(['pose_2.png', 'pose_1.png'])
        expect(splitMod.lorebook).toHaveLength(1)
        expect(splitMod.regex).toHaveLength(1)
        expect((splitMod as any).extensions.assetGod.folders['pose_2.png']).toBe('포즈')
        expect((splitMod as any).extensions.assetGod.folders['pose_10.png']).toBeUndefined()

        // Empty filter `onlyIndices: []` yields 0 assets rather than falling back to all assets
        const emptyFilteredMod = buildModuleFromCharacter(fakeChar, { name: '빈 필터', onlyIndices: [] })
        expect(emptyFilteredMod.assets).toEqual([])

        const splitChar = buildCharacterFromModule(
            { ...splitMod, lorebook: new Proxy(splitMod.lorebook ?? [], {}), regex: new Proxy(splitMod.regex ?? [], {}) } as any,
            { name: '', chaId: '' } as any,
            {
                name: '다시 캐릭터',
                onlyIndices: [0],
                includeLorebook: true,
                includeRegex: true,
            }
        )
        expect(splitChar.additionalAssets.map((a) => a[0])).toEqual(['pose_2.png'])
        expect(splitChar.globalLore).toHaveLength(1)
        expect(splitChar.customscript).toHaveLength(1)
    })

    it('P1-3: upgrades BatchRename (regex/case/keepExt/allowDuplicates, common affixes, 5-sep sequential, randomSet, smartClean)', () => {
        // 1. Replace with case-insensitive, regex, keepExtension, and allowDuplicateNames
        const entries1: AssetEntry[] = [
            ['Kazuki_Smile_01.PNG', 'p1', 'png'],
            ['kazuki_smile_02.png', 'p2', 'png'],
        ]
        expect(validateBatchRenameRegex({ mode: 'replace', find: '[unclosed', useRegex: true })).toContain('정규식')

        const regexPlan = buildBatchRenamePlan(entries1, [0, 1], {
            mode: 'replace',
            find: '^kazuki_smile_\\d+$',
            replaceWith: 'smile',
            caseSensitive: false,
            useRegex: true,
            keepExtension: true,
        })
        expect(regexPlan.map((p) => p.newName)).toEqual(['smile.PNG', 'smile.png'])
        // Without allowDuplicateNames, collision is blocked
        expect(detectRenameCollisions(entries1, regexPlan).hasCollisions).toBe(true)
        // With allowDuplicateNames, same-name random set is permitted!
        expect(detectRenameCollisions(entries1, regexPlan, { allowDuplicateNames: true }).hasCollisions).toBe(false)

        // 2. Auto-detect common prefix & suffix and replace in one step
        const entries2: AssetEntry[] = [
            ['char_kazuki_happy_v2.webp', 'p1', 'webp'],
            ['char_kazuki_angry_v2.webp', 'p2', 'webp'],
            ['char_kazuki_shy_v2.webp', 'p3', 'webp'],
        ]
        const affixes = detectCommonAffixes(entries2, [0, 1, 2])
        expect(affixes.commonPrefix).toBe('char_kazuki_')
        expect(affixes.commonSuffix).toBe('_v2')
        const affixPlan = buildBatchRenamePlan(entries2, [0, 1, 2], {
            mode: 'prefixSuffix',
            removePrefix: affixes.commonPrefix,
            removeSuffix: affixes.commonSuffix,
            prefix: 'kzk_',
            keepExtension: true,
        })
        expect(affixPlan.map((p) => p.newName)).toEqual(['kzk_happy.webp', 'kzk_angry.webp', 'kzk_shy.webp'])

        // 3. Sequential renumbering with 5 separators & auto strip trailing numbers
        const entries3: AssetEntry[] = [
            ['smile_09.png', 'p1', 'png'],
            ['smile-12.png', 'p2', 'png'],
        ]
        const seqPlan = buildBatchRenamePlan(entries3, [0, 1], {
            mode: 'sequential',
            seqSeparator: '.',
            seqStart: 1,
            seqPad: 1,
            stripTrailingNumber: true,
            keepExtension: true,
        })
        expect(seqPlan.map((p) => p.newName)).toEqual(['smile.1.png', 'smile.2.png'])

        // 4. Random set unification (numbered -> same name, and same name -> numbered)
        const toSamePlan = buildBatchRenamePlan(entries3, [0, 1], {
            mode: 'randomSet',
            randomDirection: 'toSame',
            keepExtension: true,
        })
        expect(toSamePlan.map((p) => p.newName)).toEqual(['smile.png', 'smile.png'])
        const sameEntries: AssetEntry[] = [
            ['smile.png', 'p1', 'png'],
            ['smile.png', 'p2', 'png'],
            ['solo.png', 'p3', 'png'],
        ]
        const toNumPlan = buildBatchRenamePlan(sameEntries, [0, 1, 2], {
            mode: 'randomSet',
            randomDirection: 'toNumbered',
            randomSeparator: '_',
            keepExtension: true,
        })
        expect(toNumPlan.map((p) => p.newName)).toEqual(['smile_1.png', 'smile_2.png'])

        // 5. Smart Clean (double extension, OS copy tag, duplicate underscores, leading/trailing spaces)
        expect(smartCleanAssetName('  __kazuki__smile (1).png.webp  ')).toBe('kazuki_smile.webp')
    })

    it('P1-4: transfers assets directly between Bot and Module (copy & move, prefix, skip/rename/overwrite, AssetMaid move guard)', () => {
        const srcEntries: AssetEntry[] = [
            ['smile.png', 'assets/s1.png', 'png'],
            ['angry.png', 'assets/s2.png', 'png'],
            ['scene.__am__.chat.11111111-2222-4333-8444-555555555555', 'assets/am1.png', 'png'],
        ]
        const srcFolders = { folders: ['표정'], map: { 'smile.png': '표정' }, collapsed: {} }
        const dstEntries: AssetEntry[] = [['kazuki_smile.png', 'assets/old.png', 'png']]
        const dstFolders = { folders: [], map: {}, collapsed: {} }

        const moveRes = transferAssetsBetweenCollections(
            srcEntries,
            [0, 1, 2],
            srcFolders,
            dstEntries,
            dstFolders,
            {
                mode: 'move',
                prefix: 'kazuki_',
                duplicatePolicy: 'rename',
                includeFolders: true,
            }
        )
        // Protected AssetMaid item (index 2) is never cut out of its bot on move!
        expect(moveRes.movedRemoved).toBe(2)
        expect(moveRes.skipped).toBe(1)
        expect(moveRes.nextSourceEntries.map((a) => a[0])).toEqual([
            'scene.__am__.chat.11111111-2222-4333-8444-555555555555',
        ])
        expect(moveRes.nextTargetEntries.map((a) => a[0])).toEqual([
            'kazuki_smile.png',
            'kazuki_smile_2.png',
            'kazuki_angry.png',
        ])
        expect(moveRes.nextTargetFolders.map['kazuki_smile_2.png']).toBe('표정')

        // F3 regression: moving 3 same-name distinct files with 'overwrite' keeps displaced items in source instead of deleting all 3!
        const sameNameSrc: AssetEntry[] = [
            ['smile', 'assets/v1.png', 'png'],
            ['smile', 'assets/v2.png', 'png'],
            ['smile', 'assets/v3.png', 'png'],
        ]
        const overwriteMove = transferAssetsBetweenCollections(
            sameNameSrc,
            [0, 1, 2],
            { folders: [], map: {}, collapsed: {} },
            [],
            { folders: [], map: {}, collapsed: {} },
            { mode: 'move', duplicatePolicy: 'overwrite' }
        )
        // Target receives the final winner (v3.png); v1.png and v2.png were displaced so they MUST remain in source!
        expect(overwriteMove.nextTargetEntries).toEqual([['smile', 'assets/v3.png', 'png']])
        expect(overwriteMove.movedRemoved).toBe(1)
        expect(overwriteMove.nextSourceEntries).toEqual([
            ['smile', 'assets/v1.png', 'png'],
            ['smile', 'assets/v2.png', 'png'],
        ])
    })

    it('F2: captures and restores owner reference texts (lore/regex/firstMessage) for lossless rename undo', () => {
        const owner: any = {
            chaId: 'bot-ref-undo',
            firstMessage: 'Greeting {{img::smile.png}}',
            alternateGreetings: ['Alt {{raw::smile.png}}'],
            backgroundHTML: '<img src="smile.png">',
            globalLore: [{ comment: 'LoreA', content: 'Lore {{img::smile.png}}' }],
            customscript: [{ comment: 'RegexA', in: 'x', out: '{{image::smile.png}}' }],
        }
        const snap = captureOwnerReferenceTexts(owner)
        const count = replaceAssetReferences(owner, 'smile.png', 'happy.png')
        expect(count).toBe(5)
        expect(owner.firstMessage).toBe('Greeting {{img::happy.png}}')
        expect(owner.globalLore[0].content).toBe('Lore {{img::happy.png}}')

        const restored = restoreOwnerReferenceTexts(owner, snap)
        expect(restored).toBe(5)
        expect(owner.firstMessage).toBe('Greeting {{img::smile.png}}')
        expect(owner.alternateGreetings[0]).toBe('Alt {{raw::smile.png}}')
        expect(owner.backgroundHTML).toBe('<img src="smile.png">')
        expect(owner.globalLore[0].content).toBe('Lore {{img::smile.png}}')
        expect(owner.customscript[0].out).toBe('{{image::smile.png}}')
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

    it('A5/A6: protects AssetMaid assets, updates references & chain-renamed folders, and finds scoped unused assets', () => {
        expect(isAssetMaidProtectedAsset('scene.__am__.chat.11111111-2222-4333-8444-555555555555')).toBe(true)
        expect(isAssetMaidProtectedAsset('__asset_maid_crop_kazuki_1')).toBe(true)
        expect(isAssetMaidProtectedAsset('normal_smile.png')).toBe(false)

        const entries: AssetEntry[] = [
            ['a.png', 'p1', 'png'],
            ['b.png', 'p2', 'png'],
            ['unused_pic', 'p3', 'png'],
        ]
        const owner: any = {
            chaId: 'bot-2',
            firstMessage: 'Hello {{img::a.png}} and <img src="a.png">',
            alternateGreetings: [],
            backgroundHTML: '',
            globalLore: [{ comment: 'L1', content: '{{raw::b}}' }],
            customscript: [],
        }
        expect(scanAssetReferences(owner, 'a.png').count).toBe(2)
        expect(replaceAssetReferences(owner, 'a.png', 'c.png')).toBe(2)
        expect(owner.firstMessage).toBe('Hello {{img::c.png}} and <img src="c.png">')

        expect(findUnusedAssetIndices(owner, entries, [1, 2])).toEqual([2])

        // Chain rename A -> B, B -> C preserves folder mapping without clobbering!
        let folderState = loadAssetFoldersFromOwner({
            extensions: { assetGod: { folders: { 'a.png': '표정A', 'b.png': '표정B' } } },
        } as any)
        const chainPlan = [
            { index: 0, oldName: 'a.png', newName: 'b.png' },
            { index: 1, oldName: 'b.png', newName: 'c.png' },
        ]
        folderState = syncFolderMapOnRename(folderState, chainPlan, entries)
        applyBatchRenamePlan(entries, chainPlan)
        expect(folderState.map['b.png']).toBe('표정A')
        expect(folderState.map['c.png']).toBe('표정B')
        expect(folderState.map['a.png']).toBeUndefined()
        folderState = pruneFolderMapForAssets(folderState, entries)
        expect(Object.keys(folderState.map).sort()).toEqual(['b.png', 'c.png'])
    })

    it('A2/A3: streams ZIP with Central Directory & _assetgod_manifest.json even when image contains fake PK 03 04 bytes', async () => {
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

    it('analyzes scoped emotion slimming and preserves folders on copy/paste', () => {
        const entries: AssetEntry[] = [
            ['smile', 'p1', 'png'],
            ['smile_1', 'p2', 'png'],
            ['smile_2', 'p3', 'png'],
            ['angry_1', 'p4', 'png'],
            ['angry_2', 'p5', 'png'],
        ]
        const slim = analyzeAssetSlimming(entries, [0, 1, 2])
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

    it('detects PNG tEXt metadata chunks & alpha channel for r007 metadata cleaner', () => {
        const png = new Uint8Array([
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
            0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
            0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x02, 0x74, 0x45, 0x58, 0x74, 0x61, 0x62, 0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0x00, 0x00, 0x00, 0x00,
        ])
        const report = inspectImageMetadata(png)
        expect(report.supported).toBe(true)
        expect(report.hasAlpha).toBe(true)
        expect(report.hasMetadata).toBe(true)
        expect(report.animated).toBe(false)
    })
})
