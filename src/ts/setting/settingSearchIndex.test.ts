import { describe, expect, it, vi } from 'vitest'

vi.mock('../stores.svelte', () => ({
    DBState: { db: {} as any },
    selIdState: { selId: -1 },
    selectedCharID: { subscribe: () => () => {} },
}))

import { searchAllSettings } from './settingSearchIndex'

describe('settingSearchIndex (global setting & feature search)', () => {
    it('searches Korean keywords like 테마, 글꼴, 백업 without throwing', () => {
        const themeHits = searchAllSettings('테마')
        expect(themeHits.length).toBeGreaterThan(0)
        expect(themeHits.some((h) => h.id === 'mr.spark' || h.id === 'tab.display')).toBe(true)

        const fontHits = searchAllSettings('글꼴')
        expect(fontHits.length).toBeGreaterThan(0)

        const seedHits = searchAllSettings('seed')
        expect(seedHits.some((h) => h.id.includes('params.seed'))).toBe(true)
    })

    it('returns empty array for blank query', () => {
        expect(searchAllSettings('   ')).toEqual([])
    })
})
