import { describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/plugin-fs', () => ({ BaseDirectory: { AppData: 14 }, exists: vi.fn(), mkdir: vi.fn(), readDir: vi.fn() }))
vi.mock('@tauri-apps/api/path', () => ({ appDataDir: vi.fn() }))
vi.mock('../characterCards', () => ({ hubURL: 'https://sv.risuai.xyz' }))
vi.mock('../globalApi.svelte', () => ({ fetchNative: vi.fn(), getUncleanables: vi.fn() }))
vi.mock('../platform', () => ({ isTauri: true }))
vi.mock('../storage/appDataFs', () => ({ writeAppData: vi.fn() }))
vi.mock('../stores.svelte', () => ({ DBState: { db: {} } }))

import { filterMissingAssetKeys } from './accountAssetSync.svelte'

describe('filterMissingAssetKeys', () => {
    it('keeps only missing local assets/ paths and filters duplicates, URLs, and invalid paths', () => {
        const referenced = [
            'assets/a.png',
            'assets/b.webp',
            'assets/a.png',
            'assets/already.png',
            'https://example.com/x.png',
            'data:image/png;base64,AAA',
            'assets/../secret.bin',
            'assets/nested/file.png',
            'ccdefault:',
            '',
            '/assets/c.jpg',
        ]
        const existing = new Set(['already.png'])
        expect(filterMissingAssetKeys(referenced, existing)).toEqual([
            'assets/a.png',
            'assets/b.webp',
            'assets/c.jpg',
        ])
    })
})
