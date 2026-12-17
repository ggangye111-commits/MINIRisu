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
    AVATAR_TOKEN_OPEN,
    buildAvatarTokenForRoom,
    decorateSparkDisplay,
    findAssetImageSlotSpans,
    renderBilingualDialogueBody,
    resolveRawTapEditBlock,
    dropStrayClosingTags,
    SKIN_TOKEN_CLOSE,
    SKIN_TOKEN_OPEN,
    ttsLineFingerprint,
    ttsSpeakerKey,
} from './sparkEngine'
import {
    bindSpeakerAliasToGroup,
    colorDifference,
    detectLegacySparkConflicts,
    disableConfirmedLegacySpark,
    exportSparkBackupJson,
    importSparkBackupJson,
    isCharSpeakerName,
    isUserSpeakerName,
    reloadSparkFromPluginStorage,
    resolveSparkConfigForBot,
    resolveSpeakerColor,
    setBotDefaultSpeaker,
    setGlobalPartMode,
    setSpeakerDisplayName,
    SIMILAR_COLOR_LIMIT,
    sparkStore,
    toggleSparkPartForScope,
    updateBotLayoutOptions,
} from './sparkSettings.svelte'
import fs from 'node:fs'
import path from 'node:path'
import {
    filterSkinCssForParts,
    risuClassSelectors,
    SPARK_SKINS,
} from './sparkSkins'
import { getSparkWorldPack } from './sparkWorldPacks'
import { hasAftertoneCutin, loadAftertoneCutin } from './sparkCutins.svelte'
import type { customscript } from '../storage/database.svelte'

describe('sparkEngine & sparkSettings (root-cause fixes & r070 fidelity)', () => {
    beforeEach(async () => {
        DBState.db = {
            pluginCustomStorage: {
                minirisu_spark_runtime_v1: JSON.stringify({
                    enabled: true,
                    defaultSkinId: 'star',
                    lastCutinDateByBot: {},
                }),
                // Exact original 스파크 개인판.js format: `parts.global` and `parts.characters[name]` are string[] of OFF parts!
                public_soft_spark_skins_v1: JSON.stringify({
                    characters: { 카즈키: 'kazuki-collection' },
                    charAliases: { 카즈키: ['쿠로사와 카즈키'] },
                    userAliases: ['정민'],
                    parts: {
                        global: ['bg'],
                        characters: {
                            돗포: [], // explicit empty array in original Spark means "override global off -> keep all ON for this bot"
                        },
                    },
                }),
                public_soft_spark_palette_settings_v1: JSON.stringify({
                    entries: [{ names: ['고죠', '사토루'], color: '#6FD4FF' }],
                    bilingualMode: 'parallel',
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
            characters: [
                { chaId: 'cha-doppo', name: '独歩', modules: ['m-char-layout'], chats: [{ modules: [] }] },
            ],
            plugins: [
                { name: 'SparkPersonal', displayName: '스파크 개인판', enabled: true, script: '// public_soft_spark_palette_settings_v1' },
                { name: 'OtherSparkTool', displayName: 'sparkle helper', enabled: true, script: '// unrelated plugin' },
            ],
            modules: [
                { id: 'm-layout', name: '스파크 테마 모듈 개인판', namespace: 'hokhok', regex: [{ comment: '소프트 스파크 메시지 레이아웃', in: 'a', out: '<section class="ssp-message">', type: 'editdisplay', ableFlag: false }] },
                { id: 'm-char-layout', name: '봇에 켜진 옛 스파크 모듈', namespace: 'hokhok', backgroundEmbedding: '.ssp-message{color:#fff}' },
                { id: 'm-photo', name: '스파크 사진 카드', namespace: 'hokhok', assets: [['kazuki_card', 'p', 'png']], regex: [] },
            ],
            enabledModules: ['m-layout', 'm-photo'],
        } as any
        await reloadSparkFromPluginStorage()
    })

    it('losslessly parses original Spark string[] parts (global off array & per-bot override array) and toggles cleanly', () => {
        const kazukiCfg = resolveSparkConfigForBot('cha-kazuki', '카즈키')
        expect(kazukiCfg.skinId).toBe('kazuki-collection')
        expect(kazukiCfg.parts.bg).toBe(false)
        expect(kazukiCfg.offClasses).toContain('ssp-off-bg')

        // 돗포 had `characters.돗포 = []` in original Spark -> overrides global ['bg'] so bg stays ON!
        const doppoCfg = resolveSparkConfigForBot('cha-doppo', '돗포')
        expect(doppoCfg.parts.bg).toBe(true)
        expect(doppoCfg.offClasses).not.toContain('ssp-off-bg')

        // One-tap part toggle for a bot
        toggleSparkPartForScope('bot', 'card', 'cha-kazuki', '카즈키')
        const kazukiAfter = resolveSparkConfigForBot('cha-kazuki', '카즈키')
        expect(kazukiAfter.parts.card).toBe(false)
        expect(kazukiAfter.offClasses).toContain('ssp-off-card')

        const avatarToken = buildAvatarTokenForRoom('카즈키', '정민')
        expect(avatarToken).toContain(AVATAR_TOKEN_OPEN)
        expect(avatarToken).toContain('{{raw::kazuki_card}}')
    })

    it('overwrites stale leading ssp-skin token if a zombie legacy Spark plugin ran before built-in Spark', () => {
        const legacyDecorated = `${SKIN_TOKEN_OPEN}star${SKIN_TOKEN_CLOSE}\n본문 텍스트`
        const out = decorateSparkDisplay(legacyDecorated, {
            chaId: 'cha-kazuki',
            charName: '카즈키',
            userName: '정민',
        })
        expect(out.startsWith(`${SKIN_TOKEN_OPEN}kazuki-collection ssp-off-bg${SKIN_TOKEN_CLOSE}\n`)).toBe(true)
        expect(out).not.toContain(`${SKIN_TOKEN_OPEN}star${SKIN_TOKEN_CLOSE}`)
    })

    it('splits bilingual dialogue across double quotes, single-quote thoughts, next-line parentheticals, and inline narration splits', () => {
        // 1) Spoken bilingual
        const spokenBi = renderBilingualDialogueBody('“そっか。ならちょうどよかった。” (그렇구나. 그럼 마침 잘됐네.)', 'parallel', false)
        expect(spokenBi).toContain('spark-bilingual-original')
        expect(spokenBi).toContain('そっか。ならちょうどよかった。')
        expect(spokenBi).toContain('spark-bilingual-translation')
        expect(spokenBi).toContain('그렇구나. 그럼 마침 잘됐네.')

        // 2) Single-quote thought bilingual (`'...' (번역)` ends with `)` — previously failed!)
        const input = [
            `돗포: '会社のエレベーターでこんなこと…！' (회사 엘리베이터 안에서 이런 짓을…!)`,
            `"ちょっと待て。"`,
            `(잠깐만 기다려.)`,
            `그가 낮게 중얼거렸다. "気をつけろ。" (조심해.) 그러고는 『수집함』 문을 닫았다.`,
        ].join('\n')

        const out = decorateSparkDisplay(input, {
            chaId: 'cha-doppo',
            charName: '돗포',
            userName: '정민',
        })

        // Thought bilingual preserved as thought AND split into original + translation
        expect(out).toContain('spark-edit-thought')
        expect(out).toContain('会社のエレベーターでこんなこと…！')
        expect(out).toContain('회사 엘리베이터 안에서 이런 짓을…!')

        // Multiline `"ちょっと待て。"\n(잠깐만 기다려.)` merged into bilingual box
        expect(out).toContain('ちょっと待て。')
        expect(out).toContain('잠깐만 기다려.')

        // Inline split narration keeps `(조심해.)` attached to `"気をつけろ。"` as bilingual, and keeps 『수집함』 inline quote!
        expect(out).toContain('spark-split-quote')
        expect(out).toContain('気をつけろ。')
        expect(out).toContain('조심해.')
        expect(out).toContain('spark-inline-quote')
    })

    it('supports 3-way per-part Global+Bot theme mixing compatibility', () => {
        setGlobalPartMode('bg', 'global')
        setGlobalPartMode('char', 'bot')
        const cfg = resolveSparkConfigForBot('cha-kazuki', '카즈키')
        expect(cfg.globalSkinId).toBe('star')
        expect(cfg.botSkinId).toBe('kazuki-collection')
        expect(cfg.usesMixedSkins).toBe(true)
    })

    it('never matches substring "민"/"min" as user pink, honors exact aliases & CIELAB distance', () => {
        expect(isUserSpeakerName('정민')).toBe(true)
        expect(isUserSpeakerName('시노자키')).toBe(true)
        expect(isUserSpeakerName('지민')).toBe(false)
        expect(isUserSpeakerName('Admin')).toBe(false)

        expect(resolveSpeakerColor('사토루')).toBe('#6FD4FF')
        expect(colorDifference('#000000', '#FFFFFF')).toBeGreaterThan(50)
    })

    it('preserves multi-line HTML blocks, foreignDisplayClaims, and emits exact S2D.TTS FNV-1a fingerprints', () => {
        const foreignScripts: customscript[] = [
            { comment: '간단 메시지', in: '\\[SMS\\].*', out: '<div class="sms">$&</div>', type: 'editdisplay', ableFlag: false },
        ]
        const cueLine = '카즈키: "기다리고 있었어."'
        const input = [
            '<div class="ipari-status">',
            '체력: 100',
            '</div>',
            '[SMS] 카즈키: 지금 어디야?',
            cueLine,
            '조용한 방 안이었다.',
        ].join('\n')

        const out = decorateSparkDisplay(input, {
            chaId: 'cha-kazuki',
            charName: '카즈키',
            userName: '정민',
            foreignEditDisplayScripts: foreignScripts,
        })

        expect(out).toContain(SKIN_TOKEN_OPEN + 'kazuki-collection ssp-off-bg')
        expect(out).toContain('체력: 100')
        expect(out).not.toContain('spark-edit-narration">체력: 100')
        expect(out).toContain('[SMS] 카즈키: 지금 어디야?')
        expect(out).not.toContain('spark-edit-cue-label">[SMS]')
        expect(out).toContain('spark-speaker-char')

        const expectedWhoHash = ttsLineFingerprint(ttsSpeakerKey('카즈키'))
        const expectedLineHash = ttsLineFingerprint(cueLine)
        expect(out).toContain(`spark-tts-who-${expectedWhoHash}`)
        expect(out).toContain(`spark-tts-line-${expectedLineHash}`)
        expect(out).toContain('spark-tts-rows-1')
    })


    // 2026-12-12 (정민): broken fragments could not be tapped, edited or deleted.
    it('keeps a line with a stray closing tag inside one tappable block and lets it be edited', () => {
        const raw = '그녀는 고개를 끄덕였다.</span> 그리고 말을 이었다.'
        const out = decorateSparkDisplay(raw, { chaId: 'cha-kazuki', charName: '카즈키', userName: '정민' })
        expect(out).toContain('data-spark-block="0">그녀는 고개를 끄덕였다. 그리고 말을 이었다.</span>')
        const block = resolveRawTapEditBlock(raw, '그녀는 고개를 끄덕였다. 그리고 말을 이었다.')
        expect(block?.rawText).toBe(raw)
        expect(applyVerifiedRawPatch(raw, block!, null)).toBe('')
    })

    it('lets a line with a tag that never closes be edited', () => {
        const raw = '앞 문장.\n<b>굵게 시작하는 나레이션이 이어진다\n뒤 문장.'
        const block = resolveRawTapEditBlock(raw, '굵게 시작하는 나레이션이 이어진다')
        expect(block?.rawText).toBe('<b>굵게 시작하는 나레이션이 이어진다')
    })

    it('still refuses a line whose tag pairs with another line', () => {
        const raw = '<span style="color:red">빨간 첫 줄\n빨간 둘째 줄</span>\n보통 줄'
        expect(resolveRawTapEditBlock(raw, '빨간 첫 줄')).toBeNull()
        expect(dropStrayClosingTags('빨간 둘째 줄</span>')).toBe('빨간 둘째 줄')
        expect(dropStrayClosingTags('<b>굵게</b> 그리고</i>')).toBe('<b>굵게</b> 그리고')
    })

    it('resolves tap-to-edit strictly against raw msg.data even when CBS precedes the clicked block', () => {
        const raw = '{{user}}가 {{getvar::place}}에 도착했다.\n카즈키: "어서 와, 기다렸어."'
        const block = resolveRawTapEditBlock(raw, '어서 와, 기다렸어.')
        expect(block).not.toBeNull()
        expect(block!.rawText).toBe('카즈키: "어서 와, 기다렸어."')

        const patched = applyVerifiedRawPatch(raw, block!, '카즈키: "드디어 왔네."')
        expect(patched).toBe('{{user}}가 {{getvar::place}}에 도착했다.\n카즈키: "드디어 왔네."')

        expect(applyVerifiedRawPatch(raw + '!', { ...block!, rawText: 'wrong' }, 'x')).toBeNull()

        // Huge 26k-char outer HTML wrapper + inline AssetMaid `<span class="am-image"...>` slot + Markdown `*emphasis*` + CSS spans:
        // tapping a paragraph or dialogue inside MUST extract only that clean paragraph (never the 26k raw blob or AssetMaid tag!)
        const giantAmSlot =
            `<span class="am-image" data-am-slot-id="illustration:75f712c0:slot:37" style="${'display:flex;width:100%;'.repeat(120)}">` +
            `<img class="am-image__media" src="data:image/webp;base64,${'A'.repeat(4000)}" /></span>`
        const filler = `<p>${'긴 배경 서술 문장이 이어진다. '.repeat(350)}</p>`
        const targetNarration = `정자 지붕 위 *단풍나무*가 붉은 <span class="hl">가면</span> 위로 조용히 흔들렸다.`
        const targetDialogue = `👦 아사기리: "그 가면… 벗지 마라." (그 가면은 아직 벗지 마.)`
        const hugeRaw = `<div class="story-shell">\n${giantAmSlot}${targetNarration}\n${filler}\n${targetDialogue}\n${filler}\n</div>`

        expect(hugeRaw.length).toBeGreaterThan(15000)
        const slots = findAssetImageSlotSpans(hugeRaw)
        expect(slots.length).toBe(1)
        expect(slots[0].slotLabel).toBe('#37')

        // 1) Tapping narration that sits on the EXACT SAME LINE right after `<span class="am-image">...</span>`
        //    and contains `*단풍나무*` + `<span class="hl">가면</span>` (which disappear in DOM textContent!)
        const narBlock = resolveRawTapEditBlock(hugeRaw, '정자 지붕 위 단풍나무가 붉은 가면 위로 조용히 흔들렸다.')
        expect(narBlock).not.toBeNull()
        expect(narBlock!.rawText).toBe(targetNarration)
        expect(narBlock!.rawText).not.toContain('am-image')

        // 2) Tapping only the Korean translation half or quote inside a bilingual speaker line inside a 26k wrapper
        const dlgBlock = resolveRawTapEditBlock(hugeRaw, '그 가면은 아직 벗지 마.')
        expect(dlgBlock).not.toBeNull()
        expect(dlgBlock!.rawText).toBe(targetDialogue)
    })

    it('detects and disables legacy Spark modules both globally and per-bot while protecting 스파크 사진 카드', () => {
        const conflict = detectLegacySparkConflicts()
        expect(conflict.plugins.map((p) => p.name)).toEqual(['SparkPersonal'])
        expect(conflict.modules.map((m) => m.id).sort()).toEqual(['m-char-layout', 'm-layout'])
        expect(conflict.preservedPhotoCardModules.map((m) => m.id)).toEqual(['m-photo'])

        const res = disableConfirmedLegacySpark(conflict)
        expect(res.pluginsOff).toBe(1)
        expect(res.modulesOff).toBe(2)
        expect(DBState.db.enabledModules).toEqual(['m-photo'])
        expect((DBState.db.characters[0] as any).modules).toEqual([])
    })

    it('renders nested quotes/brackets (『好き』, \'좋아해’) with literal symbols & tinted color without CSS shell breakage', () => {
        const line = `👨 独歩: “俺の…その、吐いてるところとか、お腹壊して情けないところ見て『好き』って言ってくれたのは…嘘じゃなかったんだな…っ。俺だけ、特別に…その、フェチになってくれたってことで、いいんだよな…？” (내가… 그, 토하는 모습이라든가, 배탈 나서 한심한 꼴 보고 '좋아해’라고 해 줬던 건… 거짓말이 아니었던 거구나…. 나만, 특별히… 그, 페티시가 되어 줬다는 걸로, 생각해도 되는 거지…?)`
        const out = decorateSparkDisplay(line, {
            chaId: 'cha-doppo',
            charName: '独歩',
            userName: '시노자키',
        })

        expect(out).toContain('spark-quote-nested')
        // Literal escaped symbols preserved directly inside .spark-quote-nested (no ::before/::after pair class!)
        expect(out).toContain('&#12302;好き&#12303;')
        expect(out).toContain('&#39;좋아해&#8217;')
        expect(out).not.toContain('spark-quote-pair-u27-u2019')
        expect(out).not.toContain('spark-quote-pair-u300e-u300f')
    })

    it('resolves bilingual dialogue and balanced HTML/CSS blocks inside 30,000+ char messages without falling back to full text', () => {
        const padding = '평범한 서술 문단입니다. '.repeat(1500) // > 20,000 chars
        const biLine = `👨 独歩: “俺の…『好き』って言ってくれたのは…？” (내가… '좋아해’라고 해 줬던 건…?)`
        const htmlCard = `<div class="status-card">\n  <span class="title">현재 상태</span>\n  <p class="memo">신주쿠 본사 별관 3층 자료보관실</p>\n</div>`
        const hugeMsg = `${padding}\n\n${biLine}\n\n${htmlCard}\n\n${padding}`
        expect(hugeMsg.length).toBeGreaterThan(30000)

        // 1) Tapping bilingual dialogue with stripped outer quotes/parens still resolves to exact raw line!
        const biBlock = resolveRawTapEditBlock(hugeMsg, `俺の…『好き』って言ってくれたのは…？내가… '좋아해’라고 해 줬던 건…?`)
        expect(biBlock).not.toBeNull()
        expect(biBlock!.rawText).toBe(biLine)
        expect(biBlock!.kind).toBe('line')

        // 2) Tapping text inside an HTML/CSS card isolates ONLY that balanced <div>...</div> block!
        const htmlBlock = resolveRawTapEditBlock(hugeMsg, '신주쿠 본사 별관 3층 자료보관실')
        expect(htmlBlock).not.toBeNull()
        expect(htmlBlock!.kind).toBe('html-block')
        expect(htmlBlock!.rawText).toBe(htmlCard)

        const patched = applyVerifiedRawPatch(hugeMsg, htmlBlock!, '<div class="status-card"><p>수정됨</p></div>')
        expect(patched).not.toBeNull()
        expect(patched!).toContain('<div class="status-card"><p>수정됨</p></div>')
        expect(patched!).not.toContain('자료보관실')
    })

    it('keeps Spark dialogue, nested quotes, and narration single-quotes active when Ipari_status full-body regex & <imh-now> are present', () => {
        const ipariScripts: customscript[] = [
            {
                comment: '🌿 이파리 상태창 · 장면 줄 숨김',
                type: 'editdisplay',
                in: '<imh-now\\b(?:[^>"]|"[^"]*(?:"|$))*(?:>|$)',
                out: '',
                ableFlag: true,
                flag: 'g',
            },
            {
                comment: '🌿 이파리 상태창 · 잡지 표지 상태창',
                type: 'editdisplay',
                in: '^([\\s\\S]*?)((?:\\n*-{3,}[ \\t]*\\n+)?\\[LBDATA START\\][\\s\\S]*|<div class="lb-platform-area">[\\s\\S]*)?$',
                out: '$1',
                ableFlag: true,
                flag: '<cbs>',
            },
        ]

        const msg = [
            '<imh-now date="2026-11-04" time="12:28" place="신주쿠 본사">',
            `👨 独歩:`,
            `“謝るくらいなら最初からナメた口利くんじゃねえよ…っ。『ごめんなしゃい』だあ？” (사과할 거면 처음부터 건방진 입 놀리지 말았어야지…. '죄송해여’라고?)`,
            `👨 独歩: "味わえよ、自分のいやらしい汁…っ！ 殴られて『ごめんなしゃい』なんて舌足らずな声出しながら…！" (맛 좀 봐, 네 음란한 물…! 맞으면서 '죄송해여’ 따위 혀 짧은 소리나 내면서…!)`,
            `근데 이 팬티를 입혀 놓고도 내가 그 자식들보다 약하게 굴면, 민은 내일 아침에 일어났을 때 아픔이 금방 가셔서 또 ‘아하, 돗포 씨 귀엽네’ 하고 속으로 웃을 거 아냐!`,
        ].join('\n')

        const out = decorateSparkDisplay(msg, {
            chaId: 'cha-doppo',
            charName: '独歩',
            userName: '시노자키',
            foreignEditDisplayScripts: ipariScripts,
        })

        // Both the newline-after-colon cue AND single-line cue MUST render as Spark dialogue boxes!
        expect((out.match(/spark-edit-cue-label/g) ?? []).length).toBe(2)
        expect((out.match(/spark-bilingual-original/g) ?? []).length).toBe(2)
        expect((out.match(/spark-bilingual-translation/g) ?? []).length).toBe(2)

        // Nested quotes inside both Japanese and Korean translation have spark-quote-nested CSS!
        expect(out).toContain('spark-quote-nested')
        expect(out).toContain('&#12302;ごめんなしゃい&#12303;')
        expect(out).toContain('&#39;죄송해여&#8217;')

        // Narration single-quote `'아하, 돗포 씨 귀엽네'` MUST have Spark's inline quote CSS (`.spark-inline-quote-single`)!
        expect(out).toContain('spark-inline-quote spark-inline-quote-single')
        expect(out).toContain('아하, 돗포 씨 귀엽네')
    })

    it('renders unpunctuated bilingual narration quotes, drops stray commas between split quotes, and supports inline bilingual when split is off', async () => {
        const line = `복도를 걸어갈 때도 내 반 보 뒤에서 "おい、鏡ちょっと貸してみろ" (야, 거울 좀 줘 봐), "暗闇じゃ使えないんじゃね？" (어둠 속에서는 못 쓰는 거 아니냐?), 'それ割れたらお前にも反動くるの？' (그거 깨지면 너도 반동 오냐?) 하고 쉴 새 없이 말을 걸어 대는데`

        // 1) splitInlineDialogue ON: all 3 quotes split as bilingual boxes even without trailing punctuation, and no orphan "," narration block
        const outSplit = decorateSparkDisplay(line, {
            chaId: 'cha-doppo',
            charName: '돗포',
            userName: '정민',
        })
        expect((outSplit.match(/spark-split-quote/g) ?? []).length).toBe(3)
        expect((outSplit.match(/spark-bilingual-original/g) ?? []).length).toBe(3)
        expect((outSplit.match(/spark-bilingual-translation/g) ?? []).length).toBe(3)
        expect(outSplit).toContain('おい、鏡ちょっと貸してみろ')
        expect(outSplit).toContain('야, 거울 좀 줘 봐')
        expect(outSplit).not.toMatch(/spark-split-part"[^>]*>,<\/span>/)

        // 2) splitInlineDialogue OFF: inline bilingual CSS & bilingualMode switching still work inside narration
        DBState.db.pluginCustomStorage.public_soft_spark_palette_settings_v1 = JSON.stringify({
            entries: [],
            bilingualMode: 'parallel',
            ttsDots: true,
            splitInlineDialogue: false,
        })
        await reloadSparkFromPluginStorage()
        const outInlineParallel = decorateSparkDisplay(line, {
            chaId: 'cha-doppo',
            charName: '돗포',
            userName: '정민',
        })
        expect(outInlineParallel).not.toContain('spark-split-quote')
        expect((outInlineParallel.match(/spark-inline-bilingual /g) ?? []).length).toBe(3)
        expect((outInlineParallel.match(/spark-inline-bilingual-translation/g) ?? []).length).toBe(3)

        // Original-only mode hides Korean translation inside inline quotes
        DBState.db.pluginCustomStorage.public_soft_spark_palette_settings_v1 = JSON.stringify({
            entries: [],
            bilingualMode: 'original',
            ttsDots: true,
            splitInlineDialogue: false,
        })
        await reloadSparkFromPluginStorage()
        const outInlineOrig = decorateSparkDisplay(line, {
            chaId: 'cha-doppo',
            charName: '돗포',
            userName: '정민',
        })
        expect(outInlineOrig).toContain('おい、鏡ちょっと貸してみろ')
        expect(outInlineOrig).not.toContain('야, 거울 좀 줘 봐')
    })

    it('separates bg (background) and decor (borders/ambient decorations) independently and loads chainsaw-devil full pack', async () => {
        // 1) chainsaw-devil registered in skins, CSS, world pack, and entry cut-in
        expect(SPARK_SKINS.some((s) => s.id === 'chainsaw-devil')).toBe(true)
        const csmPack = getSparkWorldPack('chainsaw-devil')
        expect(csmPack.particleKind).toBe('chainsaw')
        expect(csmPack.cutinKind).toBe('chainsaw')
        expect(hasAftertoneCutin('chainsaw-devil')).toBe(true)
        const cutin = await loadAftertoneCutin('chainsaw-devil')
        expect(cutin?.skinId).toBe('chainsaw-devil')
        expect(cutin?.html).toContain('csm-cut-a')

        const rawCsmCss = fs.readFileSync(path.join(__dirname, 'skins', 'chainsaw-devil.css'), 'utf8')
        const csmCss = risuClassSelectors(rawCsmCss)
        expect(csmCss).toContain(':not(.x-risu-ssp-off-bg)')
        expect(csmCss).toContain(':not(.x-risu-ssp-off-decor)')

        // 2) Toggling `decor` OFF keeps `bg` as-is and emits `ssp-off-decor` independently of `ssp-off-bg`
        setGlobalPartMode('bg', 'bot')
        setGlobalPartMode('decor', 'off')
        const cfgDecorOff = resolveSparkConfigForBot('cha-kazuki', '카즈키')
        expect(cfgDecorOff.parts.bg).toBe(true)
        expect(cfgDecorOff.parts.decor).toBe(false)
        expect(cfgDecorOff.offClasses).toContain('ssp-off-decor')
        expect(cfgDecorOff.offClasses).not.toContain('ssp-off-bg')

        // 3) Per-part CSS filtering cleanly separates bg rules from decor rules
        const stripMedia = (s: string) => s.split('\n').filter((l) => !l.startsWith('@media')).join('\n')
        const bgOnlyCss = stripMedia(filterSkinCssForParts(csmCss, 'chainsaw-devil', 'chainsaw-devil', new Set(['bg'])))
        const decorOnlyCss = stripMedia(filterSkinCssForParts(csmCss, 'chainsaw-devil', 'chainsaw-devil', new Set(['decor'])))
        expect(bgOnlyCss).toContain(':not(.x-risu-ssp-off-bg)')
        expect(bgOnlyCss).not.toContain(':not(.x-risu-ssp-off-decor)')
        expect(decorOnlyCss).toContain(':not(.x-risu-ssp-off-decor)')
        expect(decorOnlyCss).not.toContain(':not(.x-risu-ssp-off-bg)')
    })

    it('preserves Ipari status inner-thought lines containing quotes even when module regex starts with \\n*', () => {
        const thoughtText = `[💗 | Speaker: 早川アキ | ...くそっ、さっきの顔が頭から離れん…！本当に唇が触れるかと思って心臓が止まるかと思ったのに『なにが？』だと…！？ だが今、外の下水の方から嫌な音がした…岸辺さんの言ってた『親』がもう近くまで来てるのか…！？ (...젠장, 아까 그 얼굴이 머릿속에서 안 떠나...! 진짜로 입술이 닿는 줄 알고 심장이 멎는 줄 알았는데 '뭐가?'라고...!? 방금 밖 하수도 쪽에서 기분 나쁜 소리가 났다... 키시베 씨가 말했던 '어미'가 벌써 근처까지 온 건가...!?)]`
        const msg = `빗소리가 창문을 두드렸다.\n\n<imh-now cal="1997년" date="10월 18일" wd="토" time="01:51" place="네리마구 하야카와 아파트 아키의 방" />\n${thoughtText}`

        for (const prefix of ['\\n*', '']) {
            const thoughtPattern = `${prefix}\\[\\s*\\(?\\s*([^|\\[\\]\\n()]{1,16}?)\\s*\\)?\\s*\\|(?:\\s*Date:[^|\\n]*\\|\\s*Time:[^|\\n]*\\|\\s*Location:[^|\\n]*\\|)?\\s*Speaker:\\s*([^|\\n]*?)\\s*\\|\\s*([^\\n]*?)\\s*\\]`
            const scripts: customscript[] = [
                {
                    comment: '🌿 이파리 상태창 · 속마음 줄',
                    type: 'editdisplay',
                    in: thoughtPattern,
                    out: '',
                    ableFlag: true,
                    flag: 'g',
                },
            ]
            const out = decorateSparkDisplay(msg, {
                chaId: 'cha-csm',
                charName: '早川アキ',
                userName: '정민',
                foreignEditDisplayScripts: scripts,
            })
            // Spark must not split `'뭐가?'` or wrap `『なにが？』` inside the claimed thought line
            expect(out).toContain(thoughtText)
            const afterModuleHide = out.replace(new RegExp(thoughtPattern, 'g'), '')
            expect(afterModuleHide).not.toContain('Speaker: 早川アキ')
            expect(afterModuleHide).not.toContain('뭐가?')
        }
    })

    it('promotes unlabelled orphan dialogue & thoughts when defaultSpeaker is configured and remaps speakerDisplayNames losslessly', () => {
        setBotDefaultSpeaker('cha-kazuki', '카즈키', '카즈키')
        setSpeakerDisplayName('Kazuki', '쿠로사와 카즈키')

        const raw = [
            `"기다렸어. 많이 추웠지?"`,
            `'손이 아직 차갑네.'`,
            `Kazuki: "따뜻한 홍차부터 마셔."`,
        ].join('\n')

        const out = decorateSparkDisplay(raw, {
            chaId: 'cha-kazuki',
            charName: '카즈키',
            userName: '정민',
        })

        // All 3 lines render with named speaker cue labels (2 promoted via defaultSpeaker + 1 remapped display name)
        expect((out.match(/spark-edit-cue-label/g) ?? []).length).toBe(3)
        expect(out).toContain('spark-speaker-char')
        expect(out).toContain('spark-edit-thought')
        expect(out).toContain('쿠로사와 카즈키')

        // Tap-to-edit still resolves back to the untouched raw lines!
        const orphanBlock = resolveRawTapEditBlock(raw, '기다렸어. 많이 추웠지?')
        expect(orphanBlock?.rawText).toBe(`"기다렸어. 많이 추웠지?"`)
        const remappedBlock = resolveRawTapEditBlock(raw, '따뜻한 홍차부터 마셔.')
        expect(remappedBlock?.rawText).toBe(`Kazuki: "따뜻한 홍차부터 마셔."`)
    })

    it('matches r055 multi-char overlapping aliases (蜜杏 -> 篠崎蜜杏, 寿騎 -> 黒澤寿騎) while blocking 1-char false positives', () => {
        sparkStore.skins.userAliases = ['정민', '蜜杏', '민', 'al']
        sparkStore.skins.charAliases = { 카즈키: ['쿠로사와 카즈키', '寿騎'] }

        expect(isUserSpeakerName('篠崎蜜杏')).toBe(true)
        expect(isUserSpeakerName('蜜杏')).toBe(true)
        expect(isUserSpeakerName('민')).toBe(true)
        expect(isUserSpeakerName('지민')).toBe(false)
        expect(isUserSpeakerName('Alice')).toBe(false)

        expect(isCharSpeakerName('黒澤寿騎', '카즈키')).toBe(true)
        expect(isCharSpeakerName('쿠로사와', '카즈키')).toBe(true)
        expect(isCharSpeakerName('사토루', '카즈키')).toBe(false)
    })

    it('enforces 25-color CIEDE2000 room collision avoidance and migrates legacy v1 numeric auto-color indices', async () => {
        DBState.db.pluginCustomStorage.public_soft_spark_auto_assignments_v1 = JSON.stringify({
            legacy_mob_a: 0,
            legacy_mob_b: 3,
        })
        delete DBState.db.pluginCustomStorage.public_soft_spark_auto_colors_v2
        await reloadSparkFromPluginStorage()

        const cA = resolveSpeakerColor('legacy_mob_a')
        const cB = resolveSpeakerColor('legacy_mob_b')
        expect(cA).toMatch(/^#[0-9A-F]{6}$/)
        expect(cB).toMatch(/^#[0-9A-F]{6}$/)
        expect(cA).not.toBe(cB)

        const roomSpeakers = Array.from({ length: 12 }, (_, idx) => `모브학생_${idx + 1}`)
        const assigned = roomSpeakers.map((sp) => resolveSpeakerColor(sp, 'room-shinjuku', '정민'))
        for (let i = 0; i < assigned.length; i++) {
            for (let j = i + 1; j < assigned.length; j++) {
                expect(colorDifference(assigned[i], assigned[j])).toBeGreaterThanOrEqual(SIMILAR_COLOR_LIMIT)
            }
        }
    })

    it('renders GigaTrans <!--GTN:...--> star toggle without splitting inline quotes, preserves annotated quotes, and protects Lightboard --- lines', () => {
        const origJp = '彼は「待っていたよ」と静かに微笑んだ。'
        const origBytes = new TextEncoder().encode(origJp)
        let djb = 5381
        for (const b of origBytes) djb = (djb * 33 + b) % 2147483647

        const msg = [
            `<!--GTN:1:${origBytes.length}:${djb}-->그는 "기다리고 있었어."라고 조용히 미소 지었다.<!--/GTN-->`,
            `<!--GTN:1:3:999-->---<!--/GTN-->`,
            `"해독된 문장" <!--호미사이퍼 원문 툴팁-->`,
            `---`,
            `[LBDATA START]`,
            `{"board":"ok"}`,
            `[LBDATA END]`,
            `---`,
            `<GigaTrans>`,
            origJp,
            `</GigaTrans>`,
        ].join('\n')

        const out = decorateSparkDisplay(msg, {
            chaId: 'cha-kazuki',
            charName: '카즈키',
            userName: '정민',
        })

        // 1) GigaTrans star toggle attached with decoded original Japanese & NO inline split inside GTN!
        expect(out).toContain('spark-gt-original')
        expect(out).toContain('彼は&#12300;待っていたよ&#12301;と静かに微笑んだ。')
        expect(out).not.toContain('spark-split-quote')

        // 2) Scene break inside GTN converted, while Lightboard's surrounding `---` lines stay literal `---`!
        expect((out.match(/spark-scene-break"/g) ?? []).length).toBe(1)
        expect(out).toContain('---\n[LBDATA START]\n{"board":"ok"}\n[LBDATA END]\n---')

        // 3) Annotated quote kept its HTML comment tooltip intact
        expect(out).toContain('<!--호미사이퍼 원문 툴팁-->')
    })

    it('emits per-bot layout tokens (avatar hide/focus/rail) and round-trips full Spark backup JSON losslessly', () => {
        updateBotLayoutOptions('cha-kazuki', '카즈키', {
            showCharAvatar: false,
            showUserAvatar: true,
            avatarFocus: 'center',
            pcViewRail: true,
        })
        bindSpeakerAliasToGroup(0, '고죠 사토루')

        const decorated = decorateSparkDisplay('조용한 밤이었다.', {
            chaId: 'cha-kazuki',
            charName: '카즈키',
            userName: '정민',
        })
        expect(decorated).toContain('ssp-hide-char-avatar')
        expect(decorated).toContain('ssp-focus-center')
        expect(decorated).toContain('ssp-rail-on')

        const backupJson = exportSparkBackupJson()
        updateBotLayoutOptions('cha-kazuki', '카즈키', null)
        expect(decorateSparkDisplay('조용한 밤이었다.', { chaId: 'cha-kazuki', charName: '카즈키' })).not.toContain('ssp-rail-on')

        const stats = importSparkBackupJson(backupJson)
        expect(stats.botSkinsCount).toBeGreaterThanOrEqual(1)
        expect(stats.paletteGroupsCount).toBe(1)
        expect(sparkStore.palette.entries[0].names).toContain('고죠 사토루')
        expect(resolveSparkConfigForBot('cha-kazuki', '카즈키').layout.pcViewRail).toBe(true)
    })
})
