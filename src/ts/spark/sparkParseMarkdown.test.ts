// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { writable } from 'svelte/store'

const { mockDb } = vi.hoisted(() => {
    window.matchMedia ??= ((query: string) => ({ matches: false, media: query })) as any
    return {
        mockDb: {
            username: '시노자키',
            personas: [{ id: 'p1', name: '시노자키', icon: '' }],
            selectedPersona: 0,
            presetRegex: [] as any[],
            globalscript: [] as any[],
            modules: [] as any[],
            enabledModules: [] as string[],
            moduleIntergration: '',
            globalChatVariables: {},
            templateDefaultVariables: '',
            pluginCustomStorage: {} as Record<string, any>,
            characters: [
                {
                    type: 'character',
                    chaId: 'cha-doppo',
                    name: '独歩',
                    nickname: '',
                    image: '',
                    chatPage: 0,
                    customscript: [],
                    triggerscript: [],
                    additionalAssets: [],
                    emotionImages: [],
                    defaultVariables: '',
                    modules: [],
                    chats: [
                        {
                            id: 'chat-doppo-1',
                            modules: [],
                            message: [],
                        },
                    ],
                },
            ],
        },
    }
})

vi.mock(import('../storage/database.svelte'), () => ({
    appVer: '2026.10.295',
    getDatabase: () => mockDb,
    getCurrentCharacter: () => mockDb.characters[0],
    getCurrentChat: () => mockDb.characters[0].chats[0],
} as any))

vi.mock(import('../globalApi.svelte'), () => ({
    aiWatermarkingLawApplies: () => false,
    getFileSrc: () => Promise.resolve(''),
    downloadFile: () => Promise.resolve(),
} as any))

vi.mock(import('../stores.svelte'), () => ({
    DBState: { db: mockDb },
    selIdState: { selId: 0 },
    selectedCharID: writable(0),
    CharEmotion: writable({}),
    ReloadGUIPointer: writable(0),
    CurrentTriggerIdStore: writable(null),
} as any))

vi.mock(import('../process/coldstorage.svelte'), () => ({
    pluginStorage: {
        getItem: async (key: string) => mockDb.pluginCustomStorage?.[key] ?? null,
        setItem: async (key: string, val: unknown) => {
            mockDb.pluginCustomStorage ??= {}
            mockDb.pluginCustomStorage[key] = val
        },
    },
} as any))

import { ParseMarkdown } from '../parser/parser.svelte'
import { reloadSparkFromPluginStorage } from './sparkSettings.svelte'
import { resolveRawTapEditBlock } from './sparkEngine'
import { syncSparkStylesToDom } from './sparkSkins'

describe('Full ParseMarkdown + Spark end-to-end pipeline (jsdom + DOMPurify)', () => {
    beforeEach(async () => {
        mockDb.pluginCustomStorage = {
            minirisu_spark_runtime_v1: JSON.stringify({
                enabled: true,
                defaultSkinId: 'star',
                lastCutinDateByBot: {},
            }),
            public_soft_spark_skins_v1: JSON.stringify({
                characters: {},
                charAliases: {},
                userAliases: ['민', '시노자키'],
                parts: { global: [], characters: {} },
            }),
            public_soft_spark_palette_settings_v1: JSON.stringify({
                entries: [],
                bilingualMode: 'parallel',
                ttsDots: true,
                splitInlineDialogue: true,
            }),
        }
        // Simulate aggressive preset & module quote/prose editdisplay regexes (like 마나젬/소악마/뷰익) + SMS widget regex
        mockDb.presetRegex = [
            {
                comment: '프리셋 작은따옴표 강조',
                type: 'editdisplay',
                in: '‘([^’\\n]+)’',
                out: '<span class="preset-single">‘$1’</span>',
                ableFlag: true,
                flag: 'gm',
            },
            {
                comment: '프리셋 큰따옴표 강조',
                type: 'editdisplay',
                in: '“([^”\\n]+)”',
                out: '<span class="preset-double">“$1”</span>',
                ableFlag: true,
                flag: 'gm',
            },
        ]
        mockDb.modules = [
            {
                id: 'mod-quote-prose',
                name: '뷰익/소악마류 문장·따옴표 모듈',
                regex: [
                    {
                        comment: '일반 문장 검출',
                        type: 'editdisplay',
                        in: '^(?!\\d+\\.)([\\wㄱ-ㅎㅏ-ㅣ가-힣"\'([*].*)(?<![{};>/])$',
                        out: '$&',
                        ableFlag: true,
                        flag: 'gm',
                    },
                    {
                        comment: '간단 메세지 SMS',
                        type: 'editdisplay',
                        in: '^\\[SMS\\]\\s*([^:\\r\\n]+):\\s*([^\\r\\n<>]+)$',
                        out: '<div class="sms-bubble" data-sender="$1">$2</div>',
                        ableFlag: true,
                        flag: 'gm',
                    },
                ],
            },
        ]
        mockDb.enabledModules = ['mod-quote-prose']
        await reloadSparkFromPluginStorage()
    })

    it('renders Spark speaker dialogue boxes, multiline nested quotes, and narration single-quotes cleanly through full ParseMarkdown even with CRLF and preset/module quote regexes', async () => {
        const rawMessage = [
            '그는 시노자키의 입안에 넣었던 엄지손가락을 빼내어 젖은 그녀의 아래고개를 살짝 치켜들더니, 여전히 한 몸으로 연결된 하체를 아주 느리고 깊게 한 번 꿈틀거려 안쪽에 고인 정액이 *찌걱* 하고 소리를 내게 만들었다.',
            '',
            '---',
            '',
            '오른쪽 무릎 밑 다다미 바닥은 이미 두 사람이 뿜어낸 액체로 차갑게 식어 가기 시작하고 있었지만, 맞닿은 두 몸뚱이 사이만큼은 열병 환자들처럼 펄펄 끓었다.',
            '',
            '🙍‍♂️ 独歩: “さっきは、声出なかったみたいだけど…今なら息できるだろ。…なあ、みん。もう一回『独歩さんには無理』なんて、',
            '口が裂けても言えねえよな…？” (아까는, 목소리 안 나왔던 것 같은데… 지금이라면 숨 쉴 수 있잖아. …저기,',
            '민. 다시는 ‘돗포 씨한테는 무리’ 따위, 입이 찢어져도 말 못 하겠지…?)',
            '',
            '👨 独歩: "味わえよ、自分のいやらしい汁…っ！ 殴られて『ごめんなしゃい』なんて舌足らずな声出しながら…！" (맛 좀 봐, 네 음란한 물…! 맞으면서 \'죄송해여’ 따위 혀 짧은 소리나 내면서…!)',
            '',
            '근데 이 팬티를 입혀 놓고도 내가 그 자식들보다 약하게 굴면, 민은 내일 아침에 일어났을 때 아픔이 금방 가셔서 또 ‘아하, 돗포 씨 귀엽네’ 하고 속으로 웃을 거 아냐!',
            '',
            '[SMS] 独歩: 지금 어디야?',
        ].join('\r\n') // explicitly test CRLF line endings!

        const html = await ParseMarkdown(
            rawMessage,
            mockDb.characters[0],
            'normal',
            0,
            { chatRole: 'char' },
        )

        const doc = new DOMParser().parseFromString(`<body><div class="chattext">${html}</div></body>`, 'text/html')

        // 1) Outer Spark section + scene break + *찌걱* emphasis all present
        expect(doc.querySelector('section.x-risu-ssp-message')).not.toBeNull()
        expect(doc.querySelector('.x-risu-spark-scene-break')).not.toBeNull()
        expect(doc.querySelector('em')?.textContent).toBe('찌걱')

        // 2) Both speaker dialogues (3-line mid-quote/mid-paren newline with 🙍‍♂️ AND single-line with 👨) transformed into Spark labels & dialogue boxes!
        const labels = Array.from(doc.querySelectorAll('.x-risu-spark-edit-cue-label'))
        const dialogues = Array.from(doc.querySelectorAll('.x-risu-spark-edit-cue-dialogue'))
        expect(labels.length).toBe(2)
        expect(dialogues.length).toBe(2)
        expect(html).not.toContain('🙍‍♂️ 独歩:')
        expect(html).not.toContain('👨 独歩:')

        // 3) Bilingual split worked on BOTH dialogues (including the 3-line quote + multiline Korean translation!)
        const originals = Array.from(doc.querySelectorAll('.x-risu-spark-bilingual-original'))
        const translations = Array.from(doc.querySelectorAll('.x-risu-spark-bilingual-translation'))
        expect(originals.length).toBe(2)
        expect(translations.length).toBe(2)

        // 4) Nested quotes inside dialogue (`『独歩さんには無理』`, `‘돗포 씨한테는 무리’`, `『ごめんなしゃい』`, `'죄송해여’`)
        //    keep literal visible symbols AND get `.x-risu-spark-quote-nested` WITHOUT RisuAI's default blue/pink `<mark risu-mark="quote1/2">`!
        const nested = Array.from(doc.querySelectorAll('.x-risu-spark-quote-nested')).map((el) => el.textContent)
        expect(nested).toContain('『独歩さんには無理』')
        expect(nested).toContain('‘돗포 씨한테는 무리’')
        expect(nested).toContain('『ごめんなしゃい』')
        expect(nested).toContain("'죄송해여’")
        expect(doc.querySelector('mark[risu-mark="quote1"]')).toBeNull()
        expect(doc.querySelector('mark[risu-mark="quote2"]')).toBeNull()

        // 5) Narration single-quote (`‘아하, 돗포 씨 귀엽네’`) gets Spark's `.x-risu-spark-inline-quote-single` + pair class (NOT pink `<mark>`)!
        const inlineSingle = doc.querySelector('.x-risu-spark-inline-quote.x-risu-spark-inline-quote-single')
        expect(inlineSingle).not.toBeNull()
        expect(inlineSingle?.textContent).toBe('아하, 돗포 씨 귀엽네')
        expect(inlineSingle?.className).toContain('x-risu-spark-quote-pair-u2018-u2019')

        // 6) Structured widget regex (`[SMS] 独歩: 지금 어디야?`) still yielded cleanly and rendered its SMS bubble!
        const smsBubble = doc.querySelector('.x-risu-sms-bubble')
        expect(smsBubble).not.toBeNull()
        expect(smsBubble?.textContent).toBe('지금 어디야?')

        // 7) Verify base Spark stylesheet injects matching `.x-risu-spark-inline-quote` ::before/::after & `.x-risu-spark-quote-nested` CSS!
        await syncSparkStylesToDom({
            enabled: true,
            skinId: 'star',
            parts: {
                bg: true, ncolor: true, dcolor: true, card: true, font: true, size: true,
                char: true, user: true, mob: true, text: true, divider: true,
                topBar: false, inputBar: false, inlayFrame: false, tipBox: false,
                botSettings: false, dailyCutin: false, touchEffects: false,
            },
        })
        const baseCss = document.getElementById('minirisu-spark-base-style')?.textContent ?? ''
        expect(baseCss).toContain('.x-risu-spark-inline-quote.x-risu-spark-quote-pair-u2018-u2019::before')
        expect(baseCss).toContain('.x-risu-spark-inline-quote-single')
        expect(baseCss).toContain('.x-risu-spark-quote-nested')

        // 8) Tap-to-edit on the 3-line dialogue isolates just those 3 lines from rawMessage
        const tappedText = dialogues[0].textContent ?? ''
        const resolved = resolveRawTapEditBlock(rawMessage.replace(/\r\n/g, '\n'), tappedText)
        expect(resolved).not.toBeNull()
        expect(resolved?.rawText).toContain('🙍‍♂️ 独歩:')
        expect(resolved?.rawText).toContain('하겠지…?)')
    })
})
