import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/plugin-http', () => ({
    fetch: vi.fn(),
}))

vi.mock('../platform', () => ({
    isTauri: false,
}))

vi.mock('../stores.svelte', () => ({
    DBState: { db: { plugins: [] } as any },
}))

vi.mock('./plugins.svelte', () => ({
    loadPlugins: vi.fn(async () => {}),
}))

vi.mock('./apiV3/transpiler', () => ({
    pluginCodeTranspiler: vi.fn(async (s: string) => s),
}))

import { DBState } from '../stores.svelte'
import { loadPlugins } from './plugins.svelte'
import {
    checkPluginUpdateAvailable,
    downloadPluginCode,
    extractScriptCommentChangelog,
    fetchPluginChangelog,
    getEffectivePluginSourceUrl,
    installPluginFromUrl,
    parseAndValidatePluginHeaders,
    resolvePluginSource,
    updateExistingPluginFromSource,
} from './pluginUpdater'

describe('pluginUpdater (safe one-click GitHub & URL plugin update)', () => {
    beforeEach(() => {
        localStorage.clear()
        vi.clearAllMocks()
        DBState.db = {
            plugins: [
                {
                    name: 'AssetMaid',
                    displayName: 'Asset Maid 0.9.89.6 (정민판 r93)',
                    script: '//@name AssetMaid\n//@api 3.0\nconsole.log("r93")',
                    arguments: { every_turns: 'int', custom_tag: 'string' },
                    realArg: { every_turns: 7, custom_tag: 'keep-me' },
                    version: '3.0',
                    customLink: [],
                    argMeta: {},
                    enabled: false,
                },
                {
                    name: 'memory_note',
                    displayName: '기억 노트 v1.11.0',
                    script: '//@name memory_note\n//@api 3.0\nconsole.log("mem")',
                    arguments: {},
                    realArg: {},
                    version: '3.0',
                    customLink: [],
                    argMeta: {},
                    enabled: true,
                },
            ],
        } as any
    })

    it('normalizes GitHub blob, raw, refs/heads, and owner/repo:path shorthand accurately', () => {
        const s1 = resolvePluginSource('https://github.com/ggangye111-commits/asset-maid-mini/blob/main/AssetMaid.js')
        expect(s1).toMatchObject({ kind: 'github', owner: 'ggangye111-commits', repo: 'asset-maid-mini', ref: 'main', path: 'AssetMaid.js' })

        const s2 = resolvePluginSource('https://raw.githubusercontent.com/ggangye111-commits/asset-maid-mini/refs/heads/main/AssetMaid.js')
        expect(s2).toMatchObject({ kind: 'github', owner: 'ggangye111-commits', repo: 'asset-maid-mini', ref: 'main', path: 'AssetMaid.js' })

        const s3 = resolvePluginSource('ggangye111-commits/spark-theme@stable:personal/스파크 개인판.js')
        expect(s3).toMatchObject({ kind: 'github', owner: 'ggangye111-commits', repo: 'spark-theme', ref: 'stable', path: 'personal/스파크 개인판.js' })

        expect(resolvePluginSource('http://insecure.example.com/a.js')).toBeNull()
        expect(getEffectivePluginSourceUrl(DBState.db.plugins[0])).toContain('ggangye111-commits/asset-maid-mini')
    })

    it('fetches via GitHub Contents API with Bearer token & falls back to cache-busted raw on public 403', async () => {
        const calls: Array<{ url: string; init?: RequestInit }> = []
        const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input)
            calls.push({ url, init })
            if (url.startsWith('https://api.github.com/')) {
                return new Response('rate limit', { status: 403 })
            }
            return new Response('//@name AssetMaid\n//@api 3.0\nconsole.log("ok")', { status: 200 })
        }) as unknown as typeof fetch

        const res = await downloadPluginCode('ggangye111-commits/asset-maid-mini:AssetMaid.js', { fetchImpl: mockFetch })
        expect(res.code).toContain('//@name AssetMaid')
        expect(calls[0].url).toContain('api.github.com/repos/ggangye111-commits/asset-maid-mini/contents/AssetMaid.js?ref=main')
        expect(calls[1].url).toContain('raw.githubusercontent.com/ggangye111-commits/asset-maid-mini/main/AssetMaid.js?_t=')

        // With token -> attaches Authorization: Bearer
        const authCalls: Array<{ headers: any }> = []
        const authFetch = vi.fn(async (_u: any, init?: RequestInit) => {
            authCalls.push({ headers: init?.headers })
            return new Response('//@name AssetMaid\n//@api 3.0\n', { status: 200 })
        }) as unknown as typeof fetch
        await downloadPluginCode('ggangye111-commits/asset-maid-mini:AssetMaid.js', {
            token: 'ghp_secret_test',
            fetchImpl: authFetch,
        })
        expect(authCalls[0].headers.Authorization).toBe('Bearer ghp_secret_test')
    })

    it('updates a single plugin safely in-place while preserving realArg, enabled state, and all sibling plugins', async () => {
        const newScript = [
            '//@name AssetMaid',
            '//@display-name Asset Maid 0.9.89.6 (정민판 r94)',
            '//@version 0.9.89.6',
            '//@api 3.0',
            '//@arg every_turns int',
            '//@arg custom_tag string',
            '//@arg brand_new string',
            'console.log("r94");',
        ].join('\n')

        const mockFetch = vi.fn(async () => new Response(newScript, { status: 200 })) as unknown as typeof fetch
        const outcome = await updateExistingPluginFromSource(0, undefined, { fetchImpl: mockFetch })

        expect(outcome.changed).toBe(true)
        expect(outcome.newDisplayName).toBe('Asset Maid 0.9.89.6 (정민판 r94)')
        expect(DBState.db.plugins).toHaveLength(2)
        expect(DBState.db.plugins[0].displayName).toBe('Asset Maid 0.9.89.6 (정민판 r94)')
        expect(DBState.db.plugins[0].enabled).toBe(false) // preserved!
        expect(DBState.db.plugins[0].realArg).toEqual({
            every_turns: 7,
            custom_tag: 'keep-me',
            brand_new: '',
        })
        // Sibling plugin untouched!
        expect(DBState.db.plugins[1].name).toBe('memory_note')
        expect(loadPlugins).toHaveBeenCalledTimes(1)
    })

    it('rejects HTML error pages, missing headers, or mismatched @name without touching existing plugins', async () => {
        expect(parseAndValidatePluginHeaders('<!DOCTYPE html><html>404</html>').ok).toBe(false)
        expect(parseAndValidatePluginHeaders('console.log(1)').ok).toBe(false)

        const wrongPlugin = '//@name TotallyOtherPlugin\n//@api 3.0\nconsole.log(1)'
        const mockFetch = vi.fn(async () => new Response(wrongPlugin, { status: 200 })) as unknown as typeof fetch

        await expect(updateExistingPluginFromSource(0, undefined, { fetchImpl: mockFetch })).rejects.toThrow('이름 불일치')
        // Original r93 script completely intact!
        expect(DBState.db.plugins[0].displayName).toBe('Asset Maid 0.9.89.6 (정민판 r93)')
        expect(DBState.db.plugins[0].script).toContain('r93')
    })

    it('installs a brand-new plugin from URL cleanly', async () => {
        const s2dScript = '//@name RisuS2D.TTS\n//@display-name S2D.TTS 4.3.1\n//@api 3.0\nconsole.log("tts")'
        const mockFetch = vi.fn(async () => new Response(s2dScript, { status: 200 })) as unknown as typeof fetch

        const res = await installPluginFromUrl('https://github.com/ggangye111-commits/tts/blob/main/RisuS2D.TTS.js', {
            fetchImpl: mockFetch,
        })
        expect(res.replaced).toBe(false)
        expect(DBState.db.plugins).toHaveLength(3)
        expect(DBState.db.plugins[2].displayName).toBe('S2D.TTS 4.3.1')
    })

    it('fetches GitHub commit changelog and marks unread commits relative to lastCommitSha', async () => {
        const fakeCommits = [
            {
                sha: 'aaaa1111bbbb2222',
                html_url: 'https://github.com/ggangye111-commits/asset-maid-mini/commit/aaaa1111',
                commit: {
                    message: 'feat(r95): 배치 완료 신호 추가\n상세 설명 줄',
                    author: { name: 'jeongmin', date: '2026-12-07T09:00:00Z' },
                },
            },
            {
                sha: 'cccc3333dddd4444',
                html_url: 'https://github.com/ggangye111-commits/asset-maid-mini/commit/cccc3333',
                commit: {
                    message: 'fix(r94): 캐시 무효화 수정',
                    author: { name: 'jeongmin', date: '2026-12-06T09:00:00Z' },
                },
            },
        ]
        const mockFetch = vi.fn(async () => new Response(JSON.stringify(fakeCommits), { status: 200 })) as unknown as typeof fetch

        const log = await fetchPluginChangelog(
            'AssetMaid',
            'ggangye111-commits/asset-maid-mini:AssetMaid.js',
            { fetchImpl: mockFetch, perPage: 5 }
        )
        expect(log.source).toBe('github')
        expect(log.entries).toHaveLength(2)
        expect(log.entries[0].shortSha).toBe('aaaa111')
        expect(log.entries[0].title).toBe('feat(r95): 배치 완료 신호 추가')
        expect(log.entries[0].body).toBe('상세 설명 줄')

        const headerFallback = extractScriptCommentChangelog([
            '//@name AssetMaid',
            '//@display-name Asset Maid r95',
            '//@api 3.0',
            '/*',
            ' * r95 (2026-12-07): 배치 완료 시 자동 점프 지원',
            ' * - 삽화 묶음 커밋 후 첫머리로 자동 스크롤',
            ' */',
            'console.log(1)',
        ].join('\n'))
        expect(headerFallback).toHaveLength(1)
        expect(headerFallback[0].shortSha).toBe('r95')
        expect(headerFallback[0].title).toContain('배치 완료')
    })

    it('detects upToDate vs updateAvailable accurately and auto-links TTS / SNSGodPostman', async () => {
        expect(getEffectivePluginSourceUrl({ name: 'RisuS2D.TTS' } as any)).toContain('ggangye111-commits/tts')
        expect(getEffectivePluginSourceUrl({ name: 'snsgod_postman' } as any)).toContain('ggangye111-commits/snsgod')

        // Same script as installed DBState.db.plugins[0] -> upToDate
        const sameScript = DBState.db.plugins[0].script
        const sameFetch = vi.fn(async () => new Response(sameScript, { status: 200 })) as unknown as typeof fetch
        const upToDateRes = await checkPluginUpdateAvailable(0, undefined, { fetchImpl: sameFetch })
        expect(upToDateRes.status).toBe('upToDate')

        // Newer script -> updateAvailable
        const newerScript = '//@name AssetMaid\n//@display-name Asset Maid r95\n//@api 3.0\nconsole.log("r95")'
        const newFetch = vi.fn(async () => new Response(newerScript, { status: 200 })) as unknown as typeof fetch
        const availRes = await checkPluginUpdateAvailable(0, undefined, { fetchImpl: newFetch })
        expect(availRes.status).toBe('updateAvailable')
        expect(availRes.remoteDisplayName).toBe('Asset Maid r95')
    })
})
