import { describe, expect, it, beforeEach } from 'vitest'
import {
    appendLoreEntriesPreservingFolders,
    applyBulkLorePatch,
    applyBulkRegexPatch,
    applyDragReorder,
    buildLoreFolderTree,
    collectDescendantLoreIndices,
    collectLoreWithFolderContext,
    computeDragReorderTargetIndex,
    computeInvertedSelection,
    computeRangeSelection,
    copyLoreEntries,
    copyRegexScripts,
    createNewLoreEntry,
    createNewLoreFolder,
    createNewRegexScript,
    detectModuleConflicts,
    findDuplicateLoreIndices,
    getRegexOriginalStage,
    getRegexStageBadgeLabel,
    isLoreUnreachableNoKey,
    moveItemInVisibleOrder,
    moveItemToPosition,
    moveLoreFolderAmongSiblings,
    moveSelectedBlockInVisibleOrder,
    parseRegexImport,
    pasteLoreEntries,
    pasteRegexScripts,
    pickLoreEntriesForExport,
    previewLoreSearchReplace,
    previewRegexSearchReplace,
    resetOrganizeGodClipboardsForTest,
    searchGlobalLore,
    searchGlobalRegex,
    serializeLoreExport,
    serializeRegexExport,
    setRegexScriptEnabled,
    setRegexScriptStage,
    validateAndSanitizeLoreImport,
} from './organizeGodCore'
import {
    countLoreDecorators,
    createLoreTemplateFromEntries,
    hasLoreDecorator,
    readLoreTemplates,
    splitLoreDecorators,
    toggleOrUpsertLoreDecorator,
    writeLoreTemplates,
} from './loreDecorators'
import {
    getEffectiveJsRegexFlags,
    parseRegexScriptFlags,
    setRegexOrderOption,
    testSingleRegexScript,
    toggleRegexMetaOption,
    toggleRegexVisualFlag,
    traceDisappearingWordSuspects,
    validateCbsTemplatePairs,
    validateRegexPatternSyntax,
} from './regexForensicTrace'
import type { customscript, loreBook } from '../storage/database.svelte'
import type { RisuModule } from '../process/modules'

describe('organizeGodCore — Complete Built-in OrganizeGod Suite (P0 · P1 · P2)', () => {
    beforeEach(() => {
        resetOrganizeGodClipboardsForTest()
    })

    it('P0: exports standard Risu lorebook format { type: "risu", ver: 1, data } and preserves ancestor folders on partial export', () => {
        const rootFolder = createNewLoreFolder('세계관')
        const subFolder = createNewLoreFolder('도쿄 지부', rootFolder.key)
        const child = createNewLoreEntry(subFolder.key)
        child.comment = '아지트 설정'
        const unrelated = createNewLoreEntry()
        unrelated.comment = '다른 로어'

        const list: loreBook[] = [rootFolder, subFolder, child, unrelated]
        const picked = pickLoreEntriesForExport(list, new Set([2]))
        expect(picked).toHaveLength(3)
        expect(picked.map((x) => x.comment)).toEqual(['세계관', '도쿄 지부', '아지트 설정'])

        const exported = serializeLoreExport(picked)
        expect(exported.type).toBe('risu')
        expect(exported.ver).toBe(1)
        expect(exported.data).toHaveLength(3)

        const reimported = validateAndSanitizeLoreImport(exported)!
        expect(reimported).toHaveLength(3)
        expect(reimported[1].folder).toBe(rootFolder.key)
        expect(reimported[2].folder).toBe(subFolder.key)
    })

    it('P0: supports bidirectional regex disable/enable with BOTH disabledFrom (MINIRisu) and _prevType (OrganizeGod.js r011)', () => {
        // 1) Legacy OrganizeGod.js `_prevType` entry
        const legacyDisabled: any = {
            comment: '레거시 꺼진 정규식',
            in: 'foo',
            out: 'bar',
            type: 'disabled',
            _prevType: 'editoutput',
            ableFlag: false,
        }
        expect(getRegexOriginalStage(legacyDisabled)).toBe('editoutput')
        expect(getRegexStageBadgeLabel(legacyDisabled)).toBe('꺼짐 · 출력문 수정')
        expect(getRegexStageBadgeLabel(legacyDisabled, true)).toBe('꺼짐 · 출력')

        // Re-enabling restores editoutput and cleans both fields
        setRegexScriptEnabled(legacyDisabled, true)
        expect(legacyDisabled.type).toBe('editoutput')
        expect(legacyDisabled._prevType).toBeUndefined()
        expect(legacyDisabled.disabledFrom).toBeUndefined()

        // Disabling writes BOTH disabledFrom and _prevType for 100% round-trip compatibility
        setRegexScriptEnabled(legacyDisabled, false)
        expect(legacyDisabled.type).toBe('disabled')
        expect(legacyDisabled.disabledFrom).toBe('editoutput')
        expect(legacyDisabled._prevType).toBe('editoutput')

        // Changing stage while disabled updates remembered stage without accidentally turning it on
        setRegexScriptStage(legacyDisabled, 'editinput')
        expect(legacyDisabled.type).toBe('disabled')
        expect(getRegexOriginalStage(legacyDisabled)).toBe('editinput')

        // parseRegexImport preserves _prevType too
        const parsed = parseRegexImport([{ comment: ' imported ', in: 'a', out: 'b', type: 'disabled', _prevType: 'editprocess' }])!
        expect(parsed).toHaveLength(1)
        expect(getRegexOriginalStage(parsed[0])).toBe('editprocess')
    })

    it('O3 & O6: exports/imports regex JSON, sanitizes dangling lore folders, and swaps visible items safely', () => {
        const scripts: customscript[] = [
            { comment: 'A', in: 'foo', out: 'bar', type: 'editdisplay', ableFlag: true, flag: 'gm' },
        ]
        const exported = serializeRegexExport(scripts)
        expect(exported.type).toBe('regex')
        expect(parseRegexImport(exported)?.[0]?.comment).toBe('A')
        expect(parseRegexImport({ nope: true })).toBeNull()

        const raw = [
            { comment: 'Orphan', key: 'k', content: 'c', folder: 'non-existent-folder' },
            { comment: 'Real Folder', key: '\uf000folder:1', mode: 'folder' },
            { comment: 'Child', key: 'k2', content: 'c2', folder: '\uf000folder:1' },
        ]
        const clean = validateAndSanitizeLoreImport(raw)!
        expect(clean[0].folder).toBeUndefined()
        expect(clean[2].folder).toBe('\uf000folder:1')

        const list = ['A(hidden)', 'B(vis0)', 'C(hidden)', 'D(vis1)', 'E(vis2)']
        const visibleIndices = [1, 3, 4]
        expect(moveItemInVisibleOrder(list, visibleIndices, 3, -1)).toBe(true)
        expect(list).toEqual(['A(hidden)', 'D(vis1)', 'C(hidden)', 'B(vis0)', 'E(vis2)'])
        expect(moveItemToPosition(list, 4, 0)).toBe(true)
        expect(list[0]).toBe('E(vis2)')
    })

    it('P0 & P1: supports range selection, selection inversion, block ↑/↓ movement, and bulk regex stage/enable patching', () => {
        const visible = [0, 2, 4, 6, 8]
        const ranged = computeRangeSelection(visible, new Set([2, 6]))
        expect(Array.from(ranged).sort((a, b) => a - b)).toEqual([2, 4, 6])

        const inverted = computeInvertedSelection(visible, new Set([2, 6, 99]))
        expect(Array.from(inverted).sort((a, b) => a - b)).toEqual([0, 4, 8, 99])

        const items = ['R0', 'R1', 'R2', 'R3']
        const nextSelUp = moveSelectedBlockInVisibleOrder(items, [0, 1, 2, 3], new Set([1, 2]), -1)!
        expect(items).toEqual(['R1', 'R2', 'R0', 'R3'])
        expect(Array.from(nextSelUp).sort((a, b) => a - b)).toEqual([0, 1])

        // At top boundary, moving up returns null without mutating
        expect(moveSelectedBlockInVisibleOrder(items, [0, 1, 2, 3], nextSelUp, -1)).toBeNull()

        const rxList: customscript[] = [
            createNewRegexScript('editdisplay'),
            createNewRegexScript('editoutput'),
        ]
        applyBulkRegexPatch(rxList, [0, 1], { enabled: false })
        expect(rxList[0].type).toBe('disabled')
        expect(rxList[1].disabledFrom).toBe('editoutput')

        applyBulkRegexPatch(rxList, [0], { stage: 'editinput' })
        expect(rxList[0].type).toBe('editinput')
    })

    it('P1: builds cycle-safe nested folder trees, reorders sibling folders, and preserves nested subfolders on copy/paste', () => {
        const f1 = createNewLoreFolder('1장')
        const f1Sub = createNewLoreFolder('1-1절', f1.key)
        const f2 = createNewLoreFolder('2장')
        // Artificial cycle guard check
        const cyclicA = createNewLoreFolder('순환A')
        const cyclicB = createNewLoreFolder('순환B', cyclicA.key)
        cyclicA.folder = cyclicB.key

        const entry = createNewLoreEntry(f1Sub.key)
        entry.comment = '깊은 로어'

        const list: loreBook[] = [f1, f1Sub, f2, entry, cyclicA, cyclicB]
        const tree = buildLoreFolderTree(list)
        expect(tree.folderByKey.get(f1Sub.key)?.depth).toBe(1)
        expect(collectDescendantLoreIndices(tree, f1.key, false)).toEqual([3])

        // Sibling folder move swaps f1 and f2
        expect(moveLoreFolderAmongSiblings(list, 0, 1)).toBe(true)
        expect(list[0].comment).toBe('2장')

        // Copy f1 brings f1Sub and entry with fresh remapped folder keys
        const f1IdxNow = list.findIndex((x) => x.key === f1.key)
        copyLoreEntries(list, [f1IdxNow])
        const dest: loreBook[] = []
        pasteLoreEntries(dest)
        expect(dest).toHaveLength(3)
        const pastedRoot = dest.find((x) => x.comment === '1장')!
        const pastedSub = dest.find((x) => x.comment === '1-1절')!
        const pastedEntry = dest.find((x) => x.comment === '깊은 로어')!
        expect(pastedRoot.key).not.toBe(f1.key)
        expect(pastedSub.folder).toBe(pastedRoot.key)
        expect(pastedEntry.folder).toBe(pastedSub.key)

        // Selecting a deeply nested item with ancestor context pulls parent folders along
        const pastedEntryIdx = dest.indexOf(pastedEntry)
        const contextual = collectLoreWithFolderContext(dest, [pastedEntryIdx], true)
        expect(contextual).toHaveLength(3)
    })

    it('P1: searches Global Lore & Global Regex across All Bots, Loaded Chats, Modules, Preset Regex, and Global Lore/Regex', () => {
        const chars = [
            {
                name: '카즈키',
                globalLore: [{ ...createNewLoreEntry(), comment: '카즈키 프로필', content: '비밀 키워드 알파' }],
                customscript: [{ ...createNewRegexScript('editdisplay'), comment: '카즈키 연출', in: '알파' }],
                chatPage: 1,
                chats: [
                    { name: '1화', localLore: [{ ...createNewLoreEntry(), comment: '과거 채팅 로어', content: '알파 기록' }] },
                    { name: '2화', localLore: [{ ...createNewLoreEntry(), comment: '현재 채팅 로어', content: '알파 현재' }] },
                ],
            },
            {
                name: '세이렌',
                globalLore: [{ ...createNewLoreEntry(), comment: '세이렌 설정', content: '알파 바다' }],
                customscript: [{ ...createNewRegexScript('editoutput'), comment: '세이렌 필터', in: '알파' }],
                chats: [],
            },
        ]
        const mods: RisuModule[] = [
            {
                id: 'mod-1',
                name: '스파크 모듈',
                description: '',
                lorebook: [{ ...createNewLoreEntry(), comment: '모듈 로어', content: '알파 테마' }],
                regex: [{ ...createNewRegexScript('editdisplay'), comment: '모듈 정규식', in: '알파' }],
            },
        ]

        const loreHits = searchGlobalLore('알파', chars, mods, new Set(['mod-1']), 0, 100, {
            globalLoreBooks: [{ name: '공통 세계관', data: [{ ...createNewLoreEntry(), comment: '전역 항목', content: '알파 전역' }] }],
        })
        expect(loreHits.map((h) => h.scope)).toEqual([
            'charLore',
            'chatLore',
            'chatLore',
            'globalLore',
            'moduleLore',
            'charLore',
        ])
        expect(loreHits[1].chatIndex).toBe(1)
        expect(loreHits[2].chatIndex).toBe(0)

        const rxHits = searchGlobalRegex('알파', chars, mods, new Set(['mod-1']), 0, 100, {
            presetRegex: [{ ...createNewRegexScript('editprocess'), comment: '프리셋 알파', in: '알파' }],
            presetName: '메인 프리셋',
            globalRegex: [{ ...createNewRegexScript('editinput'), comment: '전역 알파', in: '알파' }],
        })
        expect(rxHits.map((h) => h.scope)).toEqual([
            'charRegex',
            'presetRegex',
            'globalRegex',
            'moduleRegex',
            'charRegex',
        ])
    })

    it('P1: previews selection-scoped Bulk Search & Replace for both Lorebook and Regex', () => {
        const lores: loreBook[] = [
            { ...createNewLoreEntry(), comment: '도쿄 타워', key: '도쿄', content: '도쿄의 밤' },
            { ...createNewLoreEntry(), comment: '도쿄 역', key: '신주쿠', content: '도쿄 출발' },
        ]
        const srOnlyFirst = previewLoreSearchReplace(lores, '도쿄', '오사카', {
            fields: ['comment', 'content'],
            onlyIndices: new Set([0]),
        })
        expect(srOnlyFirst.matches).toHaveLength(2)
        expect(srOnlyFirst.matches[0].after).toBe('오사카 타워')

        const rxs: customscript[] = [
            { ...createNewRegexScript(), comment: '태그 A', in: '\\[OldTag\\]', out: '<div class="OldTag">' },
        ]
        const rxPreview = previewRegexSearchReplace(rxs, 'OldTag', 'NewTag', {
            fields: ['in', 'out'],
            caseSensitive: true,
        })
        expect(rxPreview.matches).toHaveLength(2)
        expect(rxPreview.matches[1].after).toBe('<div class="NewTag">')
    })

    it('P1: handles @@ decorators, no-key unreachable warnings, and localStorage Lore Template Vault', () => {
        const item = createNewLoreEntry()
        expect(isLoreUnreachableNoKey(item)).toBe(true)

        item.content = toggleOrUpsertLoreDecorator('본문 첫 줄', '@@depth 0')
        item.content = toggleOrUpsertLoreDecorator(item.content, '@@position after_desc')
        expect(countLoreDecorators(item.content)).toBe(2)
        expect(hasLoreDecorator(item.content, '@@depth 0')).toBe(true)

        // Upserting same decorator name replaces value instead of duplicating
        item.content = toggleOrUpsertLoreDecorator(item.content, '@@position before_desc')
        expect(countLoreDecorators(item.content)).toBe(2)
        expect(hasLoreDecorator(item.content, '@@position before_desc')).toBe(true)
        expect(splitLoreDecorators(item.content).body).toBe('본문 첫 줄')

        // @@activate suppresses unreachable no-key warning
        item.content = toggleOrUpsertLoreDecorator(item.content, '@@activate')
        expect(isLoreUnreachableNoKey(item)).toBe(false)

        // Template vault round-trip
        const memStore = new Map<string, string>()
        const mockStorage = {
            getItem: (k: string) => memStore.get(k) ?? null,
            setItem: (k: string, v: string) => { memStore.set(k, v) },
        }
        item.folder = '\uf000folder:temp'
        const tpl = createLoreTemplateFromEntries('상태창 기본', [item])!
        expect(tpl.entries[0].folder).toBeUndefined()
        expect(writeLoreTemplates([tpl], mockStorage)).toBe(true)
        const loaded = readLoreTemplates(mockStorage)
        expect(loaded).toHaveLength(1)
        expect(loaded[0].name).toBe('상태창 기본')
    })

    it('P1: syncs visual regex flags + <cbs>/<order N>, validates regex/CBS pairs, tests single regex, and traces disappearing words!', () => {
        const s = createNewRegexScript('editdisplay')
        expect(getEffectiveJsRegexFlags(s)).toBe('g') // ableFlag false -> default 'g'

        toggleRegexVisualFlag(s, 'i')
        toggleRegexMetaOption(s, 'cbs')
        setRegexOrderOption(s, 3)
        expect(s.ableFlag).toBe(true)

        const parsed = parseRegexScriptFlags(s)
        expect(parsed.letters).toEqual(['g', 'i'])
        expect(parsed.metaTags).toContain('cbs')
        expect(parsed.order).toBe(3)

        // Live validation catches broken regex & mismatched {{#if}} / {{}}
        expect(validateRegexPatternSyntax('([unclosed', s)).toContain('정규식 문법 오류')
        expect(validateCbsTemplatePairs('{{#if a}}열기만 함')).toContain('불일치')
        expect(validateCbsTemplatePairs('{{#if a}}정상{{/if}}')).toBeNull()

        // Single script instant lab
        s.in = 'hello (\\w+)'
        s.out = '안녕 $1!'
        const lab = testSingleRegexScript(s, 'HELLO world')
        expect(lab.matched).toBe(true)
        expect(lab.output).toBe('안녕 world!')

        // Disappearing-Word Forensic Tracer finds the exact culprit deleting "마치"
        const innocent: customscript = { comment: '무해한 연출', in: '\\*([^*]+)\\*', out: '<i>$1</i>', type: 'editdisplay', ableFlag: true, flag: 'g' }
        const culprit: customscript = { comment: '번역투 제거기', in: '마치\\s*', out: '', type: 'editoutput', ableFlag: true, flag: 'g' }
        const suspects = traceDisappearingWordSuspects({
            query: '마치',
            presetRegex: [innocent],
            modules: [{ id: 'm-clean', name: '문체 교정 모듈', description: '', regex: [culprit] }],
            enabledModuleIds: new Set(['m-clean']),
        })
        expect(suspects.length).toBeGreaterThanOrEqual(1)
        expect(suspects[0].targetName).toBe('문체 교정 모듈')
        expect(suspects[0].behavior?.removedOrChanged).toBe(true)
    })

    it('O4 & selection-scoped dedupe: detects module conflicts and deduplicates only selected subset when provided', () => {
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

        const list: loreBook[] = [
            { ...createNewLoreEntry(), comment: 'A', key: 'k', content: 'same' },
            { ...createNewLoreEntry(), comment: 'A', key: 'k', content: 'same' },
            { ...createNewLoreEntry(), comment: 'B', key: 'k2', content: 'same2' },
            { ...createNewLoreEntry(), comment: 'B', key: 'k2', content: 'same2' },
        ]
        // Only deduplicate within selected indices {2, 3} -> leaves index 1 untouched!
        expect(findDuplicateLoreIndices(list, new Set([2, 3]))).toEqual([3])
        applyBulkLorePatch(list, [0], { alwaysActive: true, insertorder: 500 })
        expect(list[0].alwaysActive).toBe(true)
        expect(list[0].insertorder).toBe(500)
    })

    it('Svelte 5 $state Proxy safety (#31-1): clones, exports, copies, pastes, and templates reactive Proxy items without DataCloneError', () => {
        function wrapDeepProxy<T extends object>(obj: T): T {
            return new Proxy(obj, {
                get(target, prop, receiver) {
                    const val = Reflect.get(target, prop, receiver)
                    if (val && typeof val === 'object') return wrapDeepProxy(val)
                    return val
                },
            })
        }

        const folder = wrapDeepProxy(createNewLoreFolder('프록시 폴더'))
        const entry = wrapDeepProxy({
            ...createNewLoreEntry(folder.key),
            comment: '프록시 로어',
            key: '키워드',
            content: '내용',
            extentions: { risu_case_sensitive: true },
        })
        const proxiedLoreList = wrapDeepProxy([folder, entry])

        // Native structuredClone on Proxy throws DataCloneError in browsers/Node:
        expect(() => structuredClone(proxiedLoreList)).toThrow()

        // All OrganizeGod helpers must succeed cleanly without DataCloneError!
        const picked = pickLoreEntriesForExport(proxiedLoreList, new Set([1]))
        expect(picked).toHaveLength(2)
        const loreExport = serializeLoreExport(picked)
        expect(loreExport.type).toBe('risu')
        expect(loreExport.data[1].comment).toBe('프록시 로어')

        expect(copyLoreEntries(proxiedLoreList, [0, 1])).toBe(2)
        const pastedLoreDest: loreBook[] = []
        expect(pasteLoreEntries(pastedLoreDest)).toBe(2)
        expect(pastedLoreDest[1].comment).toBe('프록시 로어')

        const transferredDest: loreBook[] = []
        const withCtx = collectLoreWithFolderContext(proxiedLoreList, [1], true)
        expect(appendLoreEntriesPreservingFolders(transferredDest, withCtx)).toBe(2)

        const tpl = createLoreTemplateFromEntries('프록시 템플릿', [entry])!
        expect(tpl.entries[0].comment).toBe('프록시 로어')

        const proxiedRegex = wrapDeepProxy([
            { ...createNewRegexScript('editdisplay'), comment: '프록시 정규식', in: 'a', out: 'b' },
        ])
        expect(() => structuredClone(proxiedRegex)).toThrow()
        const rxExport = serializeRegexExport(proxiedRegex)
        expect(rxExport.type).toBe('regex')
        expect(rxExport.data[0].comment).toBe('프록시 정규식')

        expect(copyRegexScripts(proxiedRegex, [0])).toBe(1)
        const pastedRxDest: customscript[] = []
        expect(pasteRegexScripts(pastedRxDest)).toBe(1)
        expect(pastedRxDest[0].comment).toBe('프록시 정규식')
    })

    it('applyDragReorder moves items cleanly before/after target without off-by-one drift', () => {
        expect(computeDragReorderTargetIndex(0, 2, 'before', 4)).toBe(1)
        expect(computeDragReorderTargetIndex(0, 2, 'after', 4)).toBe(2)
        expect(computeDragReorderTargetIndex(3, 1, 'before', 4)).toBe(1)
        expect(computeDragReorderTargetIndex(3, 1, 'after', 4)).toBe(2)

        const list1 = ['A', 'B', 'C', 'D']
        const r1 = applyDragReorder(list1, 0, 2, 'before')
        expect(r1).toEqual({ moved: true, finalIndex: 1 })
        expect(list1).toEqual(['B', 'A', 'C', 'D'])

        const list2 = ['A', 'B', 'C', 'D']
        const r2 = applyDragReorder(list2, 3, 1, 'before')
        expect(r2).toEqual({ moved: true, finalIndex: 1 })
        expect(list2).toEqual(['A', 'D', 'B', 'C'])

        // Dropping adjacent to itself is a no-op
        const list3 = ['A', 'B', 'C', 'D']
        expect(applyDragReorder(list3, 1, 2, 'before')).toEqual({ moved: false, finalIndex: 1 })
        expect(applyDragReorder(list3, 2, 1, 'after')).toEqual({ moved: false, finalIndex: 2 })
        expect(list3).toEqual(['A', 'B', 'C', 'D'])
    })
})
