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

import {
    ASSET_MAID_DEFAULT_NAI_MODEL,
    extractAssetMaidActorsFromCharacter,
    parseAssetMaidExtraGuide,
    readAssetMaidNovelAiConfig,
} from './ipariAssetMaidBridge'
import { pluginStorage } from '../process/coldstorage.svelte'
import {
    buildChibiPositivePrompt,
    removeBackgroundFromRgbaBuffer,
    stripUserTaggingGuideSections,
} from './ipariChibiGenerator'
import { safeParseLlmJson, stripChatNoiseForDigest } from './ipariDialogue'
import { clampPointToRoomWalkable, getIpariRoom, getSubmergeZoneAt } from './ipariRooms'
import {
    createFloorNote,
    createTreasureGift,
    getCurrentTimeOfDay,
    makePairKey,
    pickFallbackFortune,
    rollRpsShowdown,
} from './ipariTownGimmicks'
import {
    ALL_AFTERMATH_MOODS,
    ALL_REACTION_KINDS,
    IPARI_AFTERMATH_META,
    IPARI_REACTION_META,
    pickBasicReactionLine,
    pickReactionDisplay,
    resetRecentReactionHistoryForTest,
} from './ipariTownReactions'
import {
    DEFAULT_CHIBI_BASE_POSITIVE_PROMPT,
    DEFAULT_CHIBI_NEGATIVE_PROMPT,
} from './ipariTownTypes'

describe('Ipari Town 2.5D Rooms & Submerge Zones', () => {
    it('detects hot spring submerge zone inside starry_onsen pool and not on hinoki deck', () => {
        const onsen = getIpariRoom('starry_onsen')
        const inWater = getSubmergeZoneAt(onsen, { x: 63, y: 74 })
        expect(inWater).not.toBeNull()
        expect(inWater?.visibleTopRatio).toBeCloseTo(0.66)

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

    it('extracts multi-character actors from __ASSET_MAID_DATA__ lorebook (both prompts and modern characterForms + description:self)', async () => {
        expect(ASSET_MAID_DEFAULT_NAI_MODEL).toBe('nai-diffusion-5-full')

        // When AssetMaid omits default naiModel in diff storage, readAssetMaidNovelAiConfig must default to nai-diffusion-5-full
        vi.mocked(pluginStorage.getItem).mockResolvedValueOnce(
            JSON.stringify({ novelai: { apiKey: 'pst-test-key' } })
        )
        const naiCfg = await readAssetMaidNovelAiConfig()
        expect(naiCfg?.naiModel).toBe('nai-diffusion-5-full')

        const modernChar: any = {
            name: 'N',
            chaId: 'char-n-1',
            globalLore: [
                {
                    id: 'asset-maid:data',
                    comment: '__ASSET_MAID_DATA__',
                    content:
                        '@@dont_activate ' +
                        JSON.stringify({
                            features: {
                                characterForms: {
                                    entries: [
                                        {
                                            target: 'description:self',
                                            defaultFormId: 'form-1',
                                            forms: [
                                                {
                                                    id: 'form-1',
                                                    gender: 'male',
                                                    basePromptGroups: {
                                                        identity: ['n (pokemon)'],
                                                        hair: ['green hair', 'long ponytail'],
                                                    },
                                                    defaultOutfitId: 'out-1',
                                                    outfits: [
                                                        {
                                                            id: 'out-1',
                                                            parts: {
                                                                head: 'black baseball cap',
                                                                top: 'white collared shirt',
                                                            },
                                                        },
                                                    ],
                                                },
                                            ],
                                        },
                                    ],
                                },
                            },
                        }),
                },
            ],
        }
        const modernActors = extractAssetMaidActorsFromCharacter(modernChar)
        expect(modernActors).toHaveLength(1)
        expect(modernActors[0].actorId).toBe('self')
        expect(modernActors[0].appearanceTags).toContain('1boy')
        expect(modernActors[0].appearanceTags).toContain('n (pokemon)')
        expect(modernActors[0].appearanceTags).toContain('green hair')
        expect(modernActors[0].appearanceTags).toContain('black baseball cap')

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
                                    entries: [
                                        { id: 'character_e45551fc-97a1-4b2c-9abc', title: '하야카와 아키' },
                                        { id: 'character_a39b9060-1111-2222-3333' },
                                    ],
                                },
                                prompts: {
                                    entries: [
                                        {
                                            target: 'custom:character_e45551fc-97a1-4b2c-9abc',
                                            gender: 'male',
                                            positive: {
                                                kind: 'text',
                                                value: 'aki hayakawa, topknot, black suit',
                                            },
                                        },
                                        {
                                            target: 'custom:character_a39b9060-1111-2222-3333',
                                            gender: 'male',
                                            positive: {
                                                kind: 'text',
                                                value: 'anonymous mob',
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

    it('parses lb-xnai.lb.extra Tagging Guide sections and strictly excludes Tagging Guide for {{user}}', () => {
        const extraGuideContent = [
            '## Tagging Guide for {{char}}',
            '```',
            'always: 1boy, n (pokemon)',
            'head: green hair, long hair, ponytail',
            'body: slender, tall',
            '```',
            '- Casual (white collared shirt, black cap, black pants)',
            '',
            '## Tagging Guide for {{user}}',
            '```',
            'always: 1girl, brown hair, red ribbon',
            '```',
        ].join('\n')

        const parsed = parseAssetMaidExtraGuide(extraGuideContent, 'N')
        expect(parsed).toHaveLength(2)
        expect(parsed.find((e) => e.persona)?.name).toBe('{{user}}')
        expect(parsed.find((e) => !e.persona)?.name).toBe('N')

        const charWithExtra: any = {
            name: 'N',
            chaId: 'bot-n-extra',
            globalLore: [
                {
                    comment: 'lb-xnai.lb.extra',
                    content: extraGuideContent,
                },
            ],
        }
        const actors = extractAssetMaidActorsFromCharacter(charWithExtra)
        expect(actors).toHaveLength(1)
        expect(actors[0].actorId).toBe('self')
        expect(actors[0].appearanceTags).toContain('n (pokemon)')
        expect(actors[0].appearanceTags).toContain('white collared shirt')
        expect(actors[0].appearanceTags).not.toContain('brown hair')
        expect(actors[0].appearanceTags).not.toContain('red ribbon')

        const stripped = stripUserTaggingGuideSections(extraGuideContent)
        expect(stripped).toContain('green hair')
        expect(stripped).not.toContain('red ribbon')
    })

    it('strips AssetMaid HTML projection blocks and Thoughts from recent chat digest', () => {
        const noisy =
            '<Thoughts>secret plan</Thoughts><div class="am-illustration-projection"><img src="x"></div>[Scene|1997|19:12|방]\n👨 早川アキ: "…おい、何を…" (…야, 뭘…)'
        const clean = stripChatNoiseForDigest(noisy)
        expect(clean).not.toContain('secret plan')
        expect(clean).not.toContain('am-illustration-projection')
        expect(clean).toContain('早川アキ')
    })

    it('recovers truncated and trailing-comma subModel JSON via safeParseLlmJson', () => {
        const truncated =
            '```json\n{"mumbles":[{"speakerId":"a","text":"귤 까먹는 중","emote":"🍊",}],"huddle":{"topicHint":"수다","lines":[{"speakerId":"a","text":"잘 지냈어?","pose":"normal","listenerId":"b","listenerReaction":"shock"},{"speakerId":"b","text":"어, 방금'
        const parsed = safeParseLlmJson(truncated)
        expect(parsed.mumbles).toHaveLength(1)
        expect(parsed.mumbles[0].text).toBe('귤 까먹는 중')
        expect(parsed.huddle.lines.length).toBeGreaterThanOrEqual(1)
    })

    it('provides 12 reaction kinds, 8 aftermath moods, custom badge overrides, and deduplicated character-voiced basic lines', () => {
        expect(ALL_REACTION_KINDS).toHaveLength(12)
        expect(ALL_AFTERMATH_MOODS).toHaveLength(8)

        for (const kind of ALL_REACTION_KINDS) {
            expect(IPARI_REACTION_META[kind].labels.length).toBeGreaterThanOrEqual(4)
            const picked = pickReactionDisplay(kind, undefined, `seed:${kind}`)
            expect(picked.emote).toBeTruthy()
            expect(picked.label).toBeTruthy()
        }

        const customBadge = pickReactionDisplay('smug', '오호?', 'seed:1')
        expect(customBadge.label).toBe('오호?')
        expect(customBadge.emote).toBe('✨')

        for (const mood of ALL_AFTERMATH_MOODS) {
            expect(IPARI_AFTERMATH_META[mood].emote).toBeTruthy()
            expect(IPARI_AFTERMATH_META[mood].speedMult).toBeGreaterThan(0)
        }

        resetRecentReactionHistoryForTest()
        const seen = new Set<string>()
        for (let i = 0; i < 6; i++) {
            const line = pickBasicReactionLine({
                actorId: 'test-actor',
                situation: 'grab',
                roomId: 'starry_onsen',
                mood: 'sulk',
            })
            expect(line.length).toBeGreaterThan(3)
            seen.add(line)
        }
        // Recent-6 dedupe must return 6 distinct lines without repeating
        expect(seen.size).toBe(6)

        // Character-voiced pool must be used when present
        const voicedSeen = new Set<string>()
        for (let i = 0; i < 20; i++) {
            resetRecentReactionHistoryForTest()
            voicedSeen.add(
                pickBasicReactionLine({
                    actorId: 'voiced-actor',
                    situation: 'grab',
                    roomId: 'kotatsu_lounge',
                    customSet: {
                        grab: ['전용 들기 대사 테스트'],
                        pat: [],
                        drop: [],
                        dizzy: [],
                    },
                })
            )
        }
        expect(voicedSeen.has('전용 들기 대사 테스트')).toBe(true)
    })

    it('supports pair memory keys, empty-room notes, gifts, RPS showdown, fortune fallback, and time-of-day helper', () => {
        expect(makePairKey('b', 'a')).toBe(makePairKey('a', 'b'))

        const note = createFloorNote({
            roomId: 'kotatsu_lounge',
            author: {
                id: 'bot:1',
                kind: 'bot',
                name: '테스터',
                appearanceTags: '',
                pinned: true,
                sprites: {},
                lastUpdated: 0,
            },
            userName: '이파리',
        })
        expect(note.authorName).toBe('테스터')
        expect(note.text.length).toBeGreaterThan(5)
        expect(note.text).not.toContain('ちゃんと')

        const gift = createTreasureGift({
            roomId: 'sakura_garden',
            fromActorId: 'bot:1',
            fromActorName: '테스터',
            x: 50,
            y: 78,
        })
        expect(gift.emoji).toBeTruthy()
        expect(gift.label).toBeTruthy()

        const rps = rollRpsShowdown('midnight_cafe', '🍰', ['a', 'b', 'c'])
        expect(rps).not.toBeNull()
        expect(rps?.loserIds).toHaveLength(2)
        expect(Object.keys(rps?.results ?? {})).toHaveLength(3)

        const fortune = pickFallbackFortune('테스터')
        expect(fortune.luckyItem).toBeTruthy()
        expect(fortune.text).toBeTruthy()

        expect(['dawn', 'morning', 'afternoon', 'sunset', 'night']).toContain(getCurrentTimeOfDay())
    })
})
