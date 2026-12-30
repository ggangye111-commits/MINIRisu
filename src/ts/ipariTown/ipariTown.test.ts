import { describe, expect, it, vi } from 'vitest'

vi.mock('../process/coldstorage.svelte', () => ({
    pluginStorage: {
        getItem: vi.fn(async () => null),
        setItem: vi.fn(async () => {}),
    },
}))

vi.mock('../globalApi.svelte', () => ({
    fetchNative: vi.fn(),
    saveAsset: vi.fn(async () => 'assets/mock.png'),
    getFileSrc: vi.fn(async (p: string) => p),
}))

vi.mock('../process/request/request', () => ({
    requestChatData: vi.fn(),
}))

vi.mock('../stores.svelte', () => ({
    DBState: { db: { characters: [], personas: [], selectedPersona: 0, username: '유저' } },
}))

import { extractAssetMaidActorsFromCharacter } from './ipariAssetMaidBridge'
import { buildChibiPositivePrompt, removeBackgroundFromRgbaBuffer } from './ipariChibiGenerator'
import { stripChatNoiseForDigest } from './ipariDialogue'
import { clampPointToRoomWalkable, getIpariRoom, getSubmergeZoneAt } from './ipariRooms'
import {
    DEFAULT_CHIBI_BASE_POSITIVE_PROMPT,
    DEFAULT_CHIBI_NEGATIVE_PROMPT,
} from './ipariTownTypes'

describe('Ipari Town 2.5D Rooms & Submerge Zones', () => {
    it('detects hot spring submerge zone inside starry_onsen pool and not on hinoki deck', () => {
        const onsen = getIpariRoom('starry_onsen')
        const inWater = getSubmergeZoneAt(onsen, { x: 63, y: 74 })
        expect(inWater).not.toBeNull()
        expect(inWater?.visibleTopRatio).toBeCloseTo(0.58)

        const onDeck = getSubmergeZoneAt(onsen, { x: 20, y: 78 })
        expect(onDeck).toBeNull()
    })

    it('properly sets foreground occlusion Y thresholds for bar counter, kotatsu, and bridge rail', () => {
        const cafe = getIpariRoom('midnight_cafe')
        const barFg = cafe.foregroundLayers.find((f) => f.id === 'bar_counter')!
        // Bartender standing behind counter at y=56.5 is occluded (56.5 < 60.0), guest at y=82 is in front
        expect(56.5).toBeLessThan(barFg.occlusionY)
        expect(82.0).toBeGreaterThan(barFg.occlusionY)

        const kotatsu = getIpariRoom('kotatsu_lounge')
        const kotatsuFg = kotatsu.foregroundLayers.find((f) => f.id === 'kotatsu')!
        expect(63.5).toBeLessThan(kotatsuFg.occlusionY)
        expect(85.0).toBeGreaterThan(kotatsuFg.occlusionY)

        const clamped = clampPointToRoomWalkable(cafe, { x: 2, y: 5 })
        expect(clamped.y).toBeGreaterThanOrEqual(52.5)
    })
})

describe('Silhouette-Sealing Chibi Background Remover', () => {
    it('removes outer white background & sticker halo while preserving white hair inside dark outline with 1px diagonal corners', () => {
        const w = 40
        const h = 40
        const buf = new Uint8ClampedArray(w * h * 4)
        // Fill entire canvas with pure white background
        for (let i = 0; i < w * h; i++) {
            buf[i * 4] = 255
            buf[i * 4 + 1] = 255
            buf[i * 4 + 2] = 255
            buf[i * 4 + 3] = 255
        }

        const setPixel = (x: number, y: number, r: number, g: number, b: number) => {
            const o = (y * w + x) * 4
            buf[o] = r
            buf[o + 1] = g
            buf[o + 2] = b
            buf[o + 3] = 255
        }

        // Draw a diamond/circle pixel outline centered at (20, 20) where diagonal edges only touch diagonally!
        for (let y = 10; y <= 30; y++) {
            for (let x = 10; x <= 30; x++) {
                const dist = Math.abs(x - 20) + Math.abs(y - 20)
                if (dist === 8) {
                    // Pure diagonal 1px dark outline (4-connected flood-fill would leak right through this!)
                    setPixel(x, y, 22, 24, 34)
                } else if (dist < 8) {
                    // Pure white hair interior (like Gojo Satoru!)
                    setPixel(x, y, 252, 253, 255)
                }
            }
        }

        const cleaned = removeBackgroundFromRgbaBuffer(buf, w, h)
        // Corner of cropped result must be transparent
        expect(cleaned.data[3]).toBe(0)

        // Center pixel of cropped result corresponds to the white hair interior and MUST remain opaque!
        const cx = Math.floor(cleaned.width / 2)
        const cy = Math.floor(cleaned.height / 2)
        const centerOffset = (cy * cleaned.width + cx) * 4
        expect(cleaned.data[centerOffset]).toBeGreaterThan(245)
        expect(cleaned.data[centerOffset + 3]).toBe(255)
    })
})

describe('Prompt Builder, AssetMaid Bridge & Chat Digest Sanitizer', () => {
    it('preserves exact default chibi artist tags and negative prompt', () => {
        expect(DEFAULT_CHIBI_BASE_POSITIVE_PROMPT).toContain('1.2::stemiomio::')
        expect(DEFAULT_CHIBI_BASE_POSITIVE_PROMPT).toContain('2.0::chibi only, chibi::')
        expect(DEFAULT_CHIBI_NEGATIVE_PROMPT).toContain('artist:xinzoruo')

        const prompt = buildChibiPositivePrompt(
            DEFAULT_CHIBI_BASE_POSITIVE_PROMPT,
            'solo, 1boy, yoshida hirofumi (chainsaw man)',
            'dangling'
        )
        expect(prompt).toContain('yoshida hirofumi (chainsaw man)')
        expect(prompt).toContain('dangling legs')

        const rerollCustomPose = buildChibiPositivePrompt(
            DEFAULT_CHIBI_BASE_POSITIVE_PROMPT,
            'solo, 1boy, gojo satoru',
            'happy',
            'full body, jumping, peace sign, smug grin'
        )
        expect(rerollCustomPose).toContain('peace sign, smug grin')
        expect(rerollCustomPose).not.toContain('arms up')
    })

    it('extracts multi-character actors from __ASSET_MAID_DATA__ lorebook', () => {
        const fakeChar: any = {
            name: '체인소맨 시뮬',
            globalLore: [
                {
                    id: 'asset-maid:data',
                    comment: '__ASSET_MAID_DATA__',
                    content:
                        '@@dont_activate ' +
                        JSON.stringify({
                            features: {
                                characters: {
                                    entries: [{ id: 'aki', name: '하야카와 아키' }],
                                },
                                prompts: {
                                    entries: [
                                        {
                                            target: 'custom:aki',
                                            gender: 'male',
                                            positive: {
                                                kind: 'text',
                                                value: 'aki hayakawa, topknot, black suit',
                                            },
                                        },
                                    ],
                                },
                                outfits: { entries: [] },
                            },
                        }),
                },
            ],
        }
        const actors = extractAssetMaidActorsFromCharacter(fakeChar)
        expect(actors).toHaveLength(1)
        expect(actors[0].name).toBe('하야카와 아키')
        expect(actors[0].appearanceTags).toContain('1boy')
        expect(actors[0].appearanceTags).toContain('aki hayakawa')
    })

    it('strips AssetMaid HTML projection blocks and Thoughts from recent chat digest', () => {
        const noisy =
            '<Thoughts>secret plan</Thoughts><div class="am-illustration-projection"><img src="x"></div>[Scene|1997|19:12|방]\n👨 早川アキ: "…おい、何を…" (…야, 뭘…)'
        const clean = stripChatNoiseForDigest(noisy)
        expect(clean).not.toContain('secret plan')
        expect(clean).not.toContain('am-illustration-projection')
        expect(clean).toContain('早川アキ')
    })
})
