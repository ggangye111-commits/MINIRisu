import { describe, expect, it, beforeEach, vi } from 'vitest'

vi.mock('../stores.svelte', () => ({
    DBState: { db: {} as any },
    ReloadGUIPointer: { update: vi.fn() },
}))

vi.mock('../process/scripts', () => ({
    resetScriptCache: vi.fn(),
}))

vi.mock('../process/coldstorage.svelte', () => ({
    pluginStorage: {
        getItem: async (key: string) => (DBState.db?.pluginCustomStorage?.[key] ?? null),
        setItem: async (key: string, val: unknown) => {
            if (!DBState.db.pluginCustomStorage) DBState.db.pluginCustomStorage = {}
            DBState.db.pluginCustomStorage[key] = val
        },
    },
}))

import { DBState } from '../stores.svelte'
import {
    applyVerifiedRawPatch,
    buildAvatarTokenForRoom,
    decorateSparkDisplay,
    renderBilingualDialogueBody,
    resolveRawTapEditBlock,
    SKIN_TOKEN_OPEN,
    AVATAR_TOKEN_OPEN,
} from './sparkEngine'
import {
    colorDifference,
    detectLegacySparkConflicts,
    isUserSpeakerName,
    reloadSparkFromPluginStorage,
    resolveSparkConfigForBot,
    resolveSpeakerColor,
    setGlobalPartMode,
    sparkStore,
} from './sparkSettings.svelte'
import type { customscript } from '../storage/database.svelte'

describe('sparkEngine & sparkSettings (S1~S7 lossless)', () => {
    beforeEach(async () => {
        DBState.db = {
            pluginCustomStorage: {
                minirisu_spark_runtime_v1: JSON.stringify({
                    enabled: true,
                    defaultSkinId: 'star',
                    lastCutinDateByBot: {},
                }),
                public_soft_spark_skins_v1: JSON.stringify({
                    characters: { 카즈키: 'kazuki-collection' },
                    charAliases: { 카즈키: ['쿠로사와 카즈키'] },
                    userAliases: ['정민'],
                    parts: {
                        global: { bg: false, ncolor: false, dcolor: true },
                        characters: {},
                    },
                }),
                public_soft_spark_palette_settings_v1: JSON.stringify({
                    entries: [{ names: ['고죠', '사토루'], color: '#6FD4FF' }],
                    bilingualMode: 'keep',
                    ttsDots: true,
                    splitInlineDialogue: true,
                }),
                public_soft_spark_avatar_cards_v1: JSON.stringify({
                    characters: {
                        카즈키: { mode: 'fixed', pool: ['modasset:hokhok:kazuki_card'], fixed: 'modasset:hokhok:kazuki_card' },
                    },
                    personas: {},
                    pairs: {},
                }),
            },
            personas: [{ id: 'p1', name: '시노자키', icon: '' }],
            plugins: [
                { name: 'SparkPersonal', displayName: '스파크 개인판', enabled: true, script: '// public_soft_spark_palette_settings_v1' },
                { name: 'OtherSparkTool', displayName: 'sparkle helper', enabled: true, script: '// unrelated plugin' },
            ],
            modules: [
                { id: 'm-layout', name: '스파크 테마 모듈 개인판', namespace: 'hokhok', regex: [{ comment: '소프트 스파크 메시지 레이아웃', in: 'a', out: '<section class="ssp-message">', type: 'editdisplay', ableFlag: false }] },
                { id: 'm-photo', name: '스파크 사진 카드', namespace: 'hokhok', assets: [['kazuki_card', 'p', 'png']], regex: [] },
            ],
            enabledModules: ['m-layout', 'm-photo'],
        } as any
        await reloadSparkFromPluginStorage()
    })

    it('S3/X1: reads original pluginCustomStorage keys directly and emits 3-way color off classes', () => {
        const cfg = resolveSparkConfigForBot('cha-kazuki', '카즈키')
        expect(cfg.skinId).toBe('kazuki-collection')
        expect(cfg.parts.bg).toBe(false)
        expect(cfg.parts.ncolor).toBe(false)
        expect(cfg.parts.dcolor).toBe(true)
        expect(cfg.offClasses).toContain('ssp-off-bg')
        expect(cfg.offClasses).toContain('ssp-off-ncolor')
        expect(cfg.offClasses).not.toContain('ssp-off-dcolor')

        const avatarToken = buildAvatarTokenForRoom('카즈키', '정민')
        expect(avatarToken).toContain(AVATAR_TOKEN_OPEN)
        expect(avatarToken).toContain('{{raw::kazuki_card}}')
    })

    it('supports 3-way per-part Global+Bot theme mixing and bilingual dialogue splitting', () => {
        setGlobalPartMode('bg', 'global')
        setGlobalPartMode('char', 'bot')
        const cfg = resolveSparkConfigForBot('cha-kazuki', '카즈키')
        expect(cfg.globalSkinId).toBe('star')
        expect(cfg.botSkinId).toBe('kazuki-collection')
        expect(cfg.usesMixedSkins).toBe(true)
        expect(cfg.partSkinMap.bg).toBe('star')
        expect(cfg.partSkinMap.char).toBe('kazuki-collection')
        expect(cfg.parts.dailyCutin).toBe(false)

        const bi = renderBilingualDialogueBody('“そっか。ならちょうどよかった。” (그렇구나. 그럼 마침 잘됐네.)', 'parallel', false)
        expect(bi).toContain('spark-bilingual-original')
        expect(bi).toContain('そっか。ならちょうどよかった。')
        expect(bi).toContain('spark-bilingual-translation')
        expect(bi).toContain('그렇구나. 그럼 마침 잘됐네.')
    })

    it('S5: never matches substring "민"/"min" as user pink, honors exact aliases & CIELAB distance', () => {
        expect(isUserSpeakerName('정민')).toBe(true)
        expect(isUserSpeakerName('시노자키')).toBe(true)
        expect(isUserSpeakerName('지민')).toBe(false)
        expect(isUserSpeakerName('Admin')).toBe(false)
        expect(isUserSpeakerName('Benjamin')).toBe(false)

        expect(resolveSpeakerColor('사토루')).toBe('#6FD4FF')
        expect(colorDifference('#000000', '#FFFFFF')).toBeGreaterThan(50)
    })

    it('S2/S4: preserves multi-line HTML blocks, foreignDisplayClaims, and emits Spark skin/avatar/TTS markup', () => {
        const foreignScripts: customscript[] = [
            { comment: '간단 메시지', in: '\\[SMS\\].*', out: '<div class="sms">$&</div>', type: 'editdisplay', ableFlag: false },
        ]
        const input = [
            '<div class="ipari-status">',
            '체력: 100',
            '</div>',
            '[SMS] 카즈키: 지금 어디야?',
            '카즈키: "기다리고 있었어."',
            '조용한 방 안이었다.',
        ].join('\n')

        const out = decorateSparkDisplay(input, {
            chaId: 'cha-kazuki',
            charName: '카즈키',
            userName: '정민',
            foreignEditDisplayScripts: foreignScripts,
        })

        expect(out).toContain(SKIN_TOKEN_OPEN + 'kazuki-collection ssp-off-bg ssp-off-ncolor')
        expect(out).toContain('체력: 100')
        expect(out).not.toContain('spark-edit-narration">체력: 100')
        expect(out).toContain('[SMS] 카즈키: 지금 어디야?')
        expect(out).not.toContain('spark-edit-cue-label">[SMS]')
        expect(out).toContain('spark-speaker-char')
        expect(out).toContain('spark-tts-who-카즈키')
    })

    it('S1: resolves tap-to-edit strictly against raw msg.data even when CBS precedes the clicked block', () => {
        const raw = '{{user}}가 {{getvar::place}}에 도착했다.\n카즈키: "어서 와, 기다렸어."'
        const block = resolveRawTapEditBlock(raw, '"어서 와, 기다렸어."')
        expect(block).not.toBeNull()
        expect(block!.rawText).toBe('카즈키: "어서 와, 기다렸어."')

        const patched = applyVerifiedRawPatch(raw, block!, '카즈키: "드디어 왔네."')
        expect(patched).toBe('{{user}}가 {{getvar::place}}에 도착했다.\n카즈키: "드디어 왔네."')

        // Verification rejects stale patch if msg.data changed in the meantime
        expect(applyVerifiedRawPatch(raw + '!', { ...block!, rawText: 'wrong' }, 'x')).toBeNull()
    })

    it('S7: detects only real legacy Spark plugin/layout module and protects 스파크 사진 카드 module', () => {
        const conflict = detectLegacySparkConflicts()
        expect(conflict.plugins.map((p) => p.name)).toEqual(['SparkPersonal'])
        expect(conflict.modules.map((m) => m.id)).toEqual(['m-layout'])
        expect(conflict.preservedPhotoCardModules.map((m) => m.id)).toEqual(['m-photo'])
    })
})
