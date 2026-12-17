import { beforeEach, describe, expect, it } from 'vitest'
import {
    compareVersionStrings,
    extractVersionLabel,
    getModuleSourceSpec,
    getPresetSourceSpec,
    mergePresetSafely,
    normalizePresetBaseName,
    parseContentSource,
    pickLatestContentFile,
    setModuleSourceUrl,
    setPresetSourceUrl,
} from './contentUpdater'
import type { botPreset } from './storage/database.svelte'

describe('contentUpdater (module .risum & preset .risup GitHub updater)', () => {
    beforeEach(() => {
        localStorage.clear()
    })

    it('parses GitHub directory, file, shorthand, raw, and direct HTTPS URLs', () => {
        const dir = parseContentSource('https://github.com/ggangye111-commits/Ipari_Status/tree/main/dist', '이파리_상태창_')
        expect(dir).toEqual({
            kind: 'github-dir',
            owner: 'ggangye111-commits',
            repo: 'Ipari_Status',
            ref: 'main',
            dirPath: 'dist',
            canonicalUrl: 'https://github.com/ggangye111-commits/Ipari_Status/tree/main/dist',
            filePrefix: '이파리_상태창_',
        })

        const shortDir = parseContentSource('ggangye111-commits/ipari-prompt:managem/build')
        expect(shortDir?.kind).toBe('github-dir')
        if (shortDir?.kind === 'github-dir') {
            expect(shortDir.owner).toBe('ggangye111-commits')
            expect(shortDir.repo).toBe('ipari-prompt')
            expect(shortDir.ref).toBe('main')
            expect(shortDir.dirPath).toBe('managem/build')
        }

        const shortFile = parseContentSource('ggangye111-commits/Ipari_Status@stable:dist/이파리_상태창_v2.4.risum')
        expect(shortFile?.kind).toBe('github-file')
        if (shortFile?.kind === 'github-file') {
            expect(shortFile.ref).toBe('stable')
            expect(shortFile.path).toBe('dist/이파리_상태창_v2.4.risum')
        }

        const https = parseContentSource('https://example.com/files/custom.risum')
        expect(https).toEqual({
            kind: 'https',
            url: 'https://example.com/files/custom.risum',
            canonicalUrl: 'https://example.com/files/custom.risum',
        })
    })

    it('extracts and compares semantic-like v/r versions naturally', () => {
        expect(extractVersionLabel('이파리_상태창_v2.4.risum')).toBe('v2.4')
        expect(extractVersionLabel('🌿콜라맛 이파리 r3.9.risup')).toBe('r3.9')
        expect(compareVersionStrings('v2.4', 'v2.3')).toBeGreaterThan(0)
        expect(compareVersionStrings('v1.10', 'v1.9')).toBeGreaterThan(0)
        expect(compareVersionStrings('r4.0', 'r3.9')).toBeGreaterThan(0)
        expect(compareVersionStrings('v2.4', 'v2.4')).toBe(0)
        expect(normalizePresetBaseName('🌿콜라맛 이파리 r3.9')).toBe('🌿콜라맛 이파리')
    })

    it('picks the highest versioned module or preset file from a GitHub directory listing', () => {
        const distEntries = [
            { name: 'module.json' },
            { name: '반짝이_이머헬퍼_v1.2.1.risum' },
            { name: '이파리_상태창_v1.9.risum' },
            { name: '이파리_상태창_v1.10.risum' },
            { name: '이파리_상태창_v2.3.risum' },
            { name: '이파리_상태창_v2.4.risum' },
        ]
        const latestMod = pickLatestContentFile(distEntries, 'module', '이파리_상태창_')
        expect(latestMod?.name).toBe('이파리_상태창_v2.4.risum')

        const presetEntries = [
            { name: 'README.md' },
            { name: '🌿콜라맛 이파리 r3.8.risup' },
            { name: '🌿콜라맛 이파리 r3.9.risup' },
            { name: '🌿콜라맛 이파리 r4.0.risup' },
        ]
        const latestPreset = pickLatestContentFile(presetEntries, 'preset', '🌿콜라맛 이파리')
        expect(latestPreset?.name).toBe('🌿콜라맛 이파리 r4.0.risup')
    })

    it('resolves built-in defaults for Ipari Status & Cola Ipari and respects custom overrides/clearing', () => {
        const mod = { id: '735c9eda-7861-481e-a4b3-6fa60eade337', namespace: 'ipari_status', name: '🌿 이파리 상태창' }
        expect(getModuleSourceSpec(mod)?.url).toContain('Ipari_Status/tree/main/dist')

        setModuleSourceUrl(mod.id, 'https://github.com/custom/repo/blob/main/test.risum')
        expect(getModuleSourceSpec(mod)?.url).toBe('https://github.com/custom/repo/blob/main/test.risum')

        setModuleSourceUrl(mod.id, '')
        expect(getModuleSourceSpec(mod)).toBeNull()

        const preset = { name: '🌿콜라맛 이파리 r3.9' }
        expect(getPresetSourceSpec(preset, 0)?.url).toContain('ipari-prompt/tree/main/managem/build')

        setPresetSourceUrl(preset.name, 0, '')
        expect(getPresetSourceSpec(preset, 0)).toBeNull()
    })

    it('safely merges preset updates while preserving personal API keys, models, and parameters', () => {
        const existing = {
            name: '🌿콜라맛 이파리 r3.8',
            mainPrompt: 'old prompt',
            customPromptTemplateToggle: 'old=toggle',
            regex: [{ comment: 'old', in: 'a', out: 'b', type: 'editdisplay', ableFlag: false }],
            apiType: 'openrouter',
            openAIKey: 'sk-secret-user-key',
            proxyKey: 'proxy-secret-key',
            aiModel: 'openrouter',
            openrouterRequestModel: 'anthropic/claude-sonnet-4',
            temperature: 85,
            maxResponse: 4096,
            thinkingTokens: 2048,
        } as unknown as botPreset

        const incoming = {
            name: '🌿콜라맛 이파리 r3.9',
            mainPrompt: 'new prompt v3.9',
            customPromptTemplateToggle: 'new=toggle',
            regex: [{ comment: 'new', in: 'x', out: 'y', type: 'editdisplay', ableFlag: true }],
            apiType: 'openai',
            openAIKey: '',
            proxyKey: '',
            aiModel: 'gpt-4o',
            openrouterRequestModel: '',
            temperature: 100,
            maxResponse: 1024,
            thinkingTokens: 0,
        } as unknown as botPreset

        const safeMerged = mergePresetSafely(existing, incoming, true)
        expect(safeMerged.name).toBe('🌿콜라맛 이파리 r3.9')
        expect(safeMerged.mainPrompt).toBe('new prompt v3.9')
        expect(safeMerged.customPromptTemplateToggle).toBe('new=toggle')
        expect(safeMerged.regex).toEqual(incoming.regex)
        // Personal model & parameter settings stay untouched
        expect(safeMerged.apiType).toBe('openrouter')
        expect(safeMerged.openAIKey).toBe('sk-secret-user-key')
        expect(safeMerged.proxyKey).toBe('proxy-secret-key')
        expect(safeMerged.openrouterRequestModel).toBe('anthropic/claude-sonnet-4')
        expect(safeMerged.temperature).toBe(85)
        expect(safeMerged.maxResponse).toBe(4096)
        expect(safeMerged.thinkingTokens).toBe(2048)

        // Full overwrite still protects API keys
        const fullMerged = mergePresetSafely(existing, incoming, false)
        expect(fullMerged.temperature).toBe(100)
        expect(fullMerged.openAIKey).toBe('sk-secret-user-key')
        expect(fullMerged.proxyKey).toBe('proxy-secret-key')
    })
})
