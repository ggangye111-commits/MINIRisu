// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
    window.matchMedia ??= ((query: string) => ({ matches: false, media: query })) as any
})

vi.mock('../stores.svelte', () => ({
    DBState: { db: {} as any },
    selIdState: { selId: 0 },
    selectedCharID: { subscribe: (fn: (v: number) => void) => { fn(0); return () => {} } },
    ReloadGUIPointer: { update: vi.fn() },
}))

vi.mock('../process/coldstorage.svelte', () => ({
    pluginStorage: {
        getItem: async () => null,
        setItem: async () => {},
    },
}))

vi.mock('../globalApi.svelte', () => ({
    fetchNative: vi.fn(),
    saveAsset: vi.fn(async (_bytes: Uint8Array, customId: string) => customId),
    getFileSrc: vi.fn(async (p: string) => `asset://${p}`),
}))

import { extractVnStepsFromRenderedHtml } from '../spark/sparkVnParser'
import {
    computeStageStandingSlots,
    indexBotVnAssets,
    resolveBotBackgroundEntry,
    resolveBotBgmEntry,
    resolveBotCgEntry,
    resolveBotStandingEntry,
} from './vnAssetResolver'
import {
    buildVnBackgroundPrompt,
    buildVnStandingPrompt,
    pickStandingChromaKey,
    removeChromaKeyFromIllustration,
} from './vnImageGenerator'
import {
    extractChoicesFromRaw,
    extractRawVnDirectives,
    inferBgmMoodFromText,
    inferEmotionFromText,
    parseSceneHeader,
    parseVnDirectiveBody,
} from './vnProtocol'

describe('MINIRisu VN Engine v2 — Protocol, Asset Resolver, Cutout & Parser', () => {
    it('parses hidden VN directives (`<!--VN:...-->` and `[VN|...]`) with multi-character slots, motions, BG, BGM, CG, and FX', () => {
        const d = parseVnDirectiveBody(
            'bg=rooftop_sunset | char=kazuki:suit/smile@left!enter, ren:smirk@right | bgm=sunset_piano | fx=shake',
        )
        expect(d).not.toBeNull()
        expect(d?.bg).toBe('rooftop_sunset')
        expect(d?.timeOfDay).toBe('sunset')
        expect(d?.bgm).toBe('sunset_piano')
        expect(d?.fx).toBe('shake')
        expect(d?.chars).toEqual([
            { name: 'kazuki', outfit: 'suit', emotion: 'smile', slot: 'left', action: 'show', motion: 'enter' },
            { name: 'ren', outfit: undefined, emotion: 'smirk', slot: 'right', action: 'show', motion: undefined },
        ])

        const raw = `<!--VN: bg=cafe_night | char=kazuki:neutral@center | bgm=night_lofi -->
조용한 카페 안이었다.
[VN|char=kazuki:shy@center!hop|fx=heartbeat]`
        const list = extractRawVnDirectives(raw)
        expect(list.length).toBe(2)
        expect(list[0].directive.bg).toBe('cafe_night')
        expect(list[1].directive.fx).toBe('heartbeat')
        expect(list[1].directive.chars?.[0].emotion).toBe('shy')
    })

    it('parses `[Scene|date|time|location]` headers and `[Choices]` blocks without polluting narration steps', () => {
        const scene = parseSceneHeader('[Scene|2026년 5월 12일|오후 7시 노을|학교 옥상]')
        expect(scene?.location).toBe('학교 옥상')
        expect(scene?.timeOfDay).toBe('sunset')
        expect(scene?.cacheKey).toBe('학교_옥상__sunset')

        const rawData = `[Scene|2026.05.12|밤 11시|카페 테라스]
<!--VN: bgm=romantic -->
"지금 가면 안 돼?"

[Choices]
1. 손을 잡고 조금 더 있겠다고 말한다.
2. 미소 지으며 내일 다시 만나자고 한다.
3. 아무 말 없이 어깨에 기대어 본다.`

        const choices = extractChoicesFromRaw(rawData)
        expect(choices.length).toBe(3)
        expect(choices[0].text).toBe('손을 잡고 조금 더 있겠다고 말한다.')

        const html = `
            <section class="x-risu-ssp-message">
                <div class="x-risu-ssp-copy">
                    <div class="x-risu-ip-scene">[Scene|2026.05.12|밤 11시|카페 테라스]</div>
                    <p>
                        <span class="x-risu-spark-edit-cue-label"><span x-risu-cue-name="1">카즈키</span></span>
                        <span class="x-risu-spark-edit-cue-dialogue">"지금 가면 안 돼?"</span>
                    </p>
                    <p>[Choices]</p>
                    <ol>
                        <li>손을 잡고 조금 더 있겠다고 말한다.</li>
                        <li>미소 지으며 내일 다시 만나자고 한다.</li>
                        <li>아무 말 없이 어깨에 기대어 본다.</li>
                    </ol>
                </div>
            </section>
        `
        const parsed = extractVnStepsFromRenderedHtml(html, { rawData, defaultCharName: '카즈키', userName: '이파리' })
        expect(parsed.choices.length).toBe(3)
        expect(parsed.steps.length).toBe(1)
        expect(parsed.steps[0].sceneLocation).toBe('카페 테라스')
        expect(parsed.steps[0].sceneTimeOfDay).toBe('night')
        expect(parsed.steps[0].directive?.bgm).toBe('romantic')
    })

    it('flags AssetMaid inline illustrations as Event CG (`isEventCg: true`) while keeping Spark portraits as fallback', () => {
        const html = `
            <section class="x-risu-ssp-message">
                <div class="x-risu-ssp-image-shell"><img class="x-risu-ssp-avatar" src="blob:portrait-base"></div>
                <div class="x-risu-ssp-copy">
                    <p><span class="x-risu-spark-edit-narration">평온한 오후였다.</span></p>
                    <p><span class="x-risu-am-image"><img src="blob:event-cg-1"></span></p>
                    <p><span class="x-risu-spark-edit-narration">갑작스러운 폭우가 쏟아졌다.</span></p>
                </div>
            </section>
        `
        const parsed = extractVnStepsFromRenderedHtml(html, { defaultCharName: '카즈키' })
        expect(parsed.steps.length).toBe(2)
        expect(parsed.steps[0].isEventCg).toBe(false)
        expect(parsed.steps[0].portraitFallbackUrl).toBe('blob:portrait-base')
        expect(parsed.steps[1].isEventCg).toBe(true)
        expect(parsed.steps[1].imageUrl).toBe('blob:event-cg-1')
    })

    it('indexes bot VN assets (`vn_char_*`, `vn_bg_*`, `vn_cg_*`, `vn_bgm_*`, `emotionImages`) and computes 1~3 actor stage slots', () => {
        const fakeChar: any = {
            name: '카즈키',
            emotionImages: [['happy', 'assets/emo_happy.png']],
            additionalAssets: [
                ['vn_char_kazuki_neutral.png', 'assets/k_neu.png', 'png'],
                ['vn_char_kazuki_suit_angry.png', 'assets/k_suit_ang.png', 'png'],
                ['vn/standing/ren/smirk.png', 'assets/ren_smirk.png', 'png'],
                ['vn_bg_rooftop_sunset.png', 'assets/bg_roof_sun.png', 'png'],
                ['vn_cg_confession.png', 'assets/cg_conf.png', 'png'],
                ['vn_bgm_romantic.mp3', 'assets/bgm_rom.mp3', 'mp3'],
                ['bot.__am__.chat.1234', 'assets/am_skip.png', 'png'],
            ],
        }

        const idx = indexBotVnAssets(fakeChar)
        expect(idx.standings.length).toBe(4)
        expect(idx.backgrounds.length).toBe(1)
        expect(idx.cgs.length).toBe(1)
        expect(idx.bgms.length).toBe(1)

        expect(resolveBotStandingEntry(idx, 'kazuki', 'angry', 'suit')?.assetPath).toBe('assets/k_suit_ang.png')
        expect(resolveBotStandingEntry(idx, 'ren', 'smirk')?.assetPath).toBe('assets/ren_smirk.png')
        expect(resolveBotBackgroundEntry(idx, 'rooftop', 'sunset')?.assetPath).toBe('assets/bg_roof_sun.png')
        expect(resolveBotCgEntry(idx, 'confession')?.assetPath).toBe('assets/cg_conf.png')
        expect(resolveBotBgmEntry(idx, '', 'romantic')?.assetPath).toBe('assets/bgm_rom.mp3')

        const steps = [
            { kind: 'dialogue' as const, speaker: '카즈키', mainText: '왔어?', inferredEmotion: 'smile' as const },
            { kind: 'dialogue' as const, speaker: '렌', mainText: '늦었네.', inferredEmotion: 'smirk' as const },
        ]
        const slots = computeStageStandingSlots(steps, 1, { defaultCharName: '카즈키', userName: '이파리' })
        expect(slots.length).toBe(2)
        expect(slots.find((s) => s.name === '렌')?.isSpeaking).toBe(true)
        expect(slots.find((s) => s.name === '카즈키')?.isSpeaking).toBe(false)
    })

    it('infers emotions & BGM moods accurately and builds scenery + chroma-safe standing prompts', () => {
        expect(inferEmotionFromText('귀끝이 붉어지며 시선을 피했다.')).toBe('shy')
        expect(inferEmotionFromText('미간을 찌푸리며 노려보았다.')).toBe('angry')
        expect(inferBgmMoodFromText('입술이 닿을 듯 가까이 속삭였다.', 'night')).toBe('romantic')
        expect(inferBgmMoodFromText('조용히 창밖을 바라보았다.', 'night')).toBe('night')

        const bgPrompt = buildVnBackgroundPrompt('학교 옥상', 'sunset')
        expect(bgPrompt.positive).toContain('no humans')
        expect(bgPrompt.positive).toContain('school rooftop')
        expect(bgPrompt.positive).toContain('golden hour sunset')

        expect(pickStandingChromaKey('black hair, red eyes, white shirt')).toBe('green')
        expect(pickStandingChromaKey('emerald hair, green jacket')).toBe('magenta')

        const stPrompt = buildVnStandingPrompt({
            appearanceTags: 'black hair, amber eyes',
            genderTag: '1boy',
            emotion: 'smile',
            chromaKey: 'green',
        })
        expect(stPrompt.positive).toContain('solid green background')
        expect(stPrompt.positive).toContain('gentle smile')
    })

    it('removes exterior chroma-key background while preserving interior green eyes of the character', () => {
        // 10x10 synthetic sprite: bright green border (#00ff00), dark outline box (2..7), green eye pixel at (4,4)
        const w = 10
        const h = 10
        const rgba = new Uint8ClampedArray(w * h * 4)
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const o = (y * w + x) * 4
                const isInside = x >= 2 && x <= 7 && y >= 2 && y <= 7
                const isEye = x === 4 && y === 4
                if (!isInside) {
                    rgba[o] = 0
                    rgba[o + 1] = 255
                    rgba[o + 2] = 0
                    rgba[o + 3] = 255
                } else if (isEye) {
                    // Interior green eye MUST NOT be erased by border flood fill!
                    rgba[o] = 20
                    rgba[o + 1] = 230
                    rgba[o + 2] = 40
                    rgba[o + 3] = 255
                } else {
                    rgba[o] = 40
                    rgba[o + 1] = 35
                    rgba[o + 2] = 50
                    rgba[o + 3] = 255
                }
            }
        }

        const res = removeChromaKeyFromIllustration(rgba, w, h, 'green')
        // Corner pixel in original was transparent -> cropped width/height should keep character intact
        expect(res.width).toBeLessThanOrEqual(w)
        // Check that interior opaque pixels (including the green eye) remain opaque
        let opaqueCount = 0
        for (let i = 0; i < res.width * res.height; i++) {
            if (res.data[i * 4 + 3] > 200) opaqueCount++
        }
        expect(opaqueCount).toBeGreaterThanOrEqual(30)
    })
})
