// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { writable } from 'svelte/store'

const { mockDb, mockSelectedCharID, mockSettingsOpen, mockSettingsMenuIndex, mockReloadGUI } = vi.hoisted(() => {
    window.matchMedia ??= ((query: string) => ({ matches: false, media: query })) as any
    return {
        mockDb: {
            username: '정민',
            aiModel: 'pluginmodel:::provider_manager_vertex',
            subModel: 'google/gemini-2.5-flash',
            seperateModelsForAxModels: false,
            seperateModels: { memory: '', emotion: '', translate: '', otherAx: '' },
            autoTranslate: false,
            unformatQuotes: false,
            hideAllImages: false,
            useStreaming: true,
            maxContext: 32000,
            maxResponse: 2000,
            temperature: 80,
            botPresetsId: 0,
            botPresets: [{ name: '🥤마나젬 🌿이파리' }],
            personas: [{ id: 'p1', name: '시노자키', icon: '' }],
            selectedPersona: 0,
            plugins: [] as any[],
            modules: [] as any[],
            enabledModules: [] as string[],
            moduleIntergration: '',
            presetRegex: [] as any[],
            pluginCustomStorage: {} as Record<string, any>,
            characters: [] as any[],
        },
        mockSelectedCharID: { subscribe: (fn: any) => { fn(0); return () => {} }, set: vi.fn() },
        mockSettingsOpen: { subscribe: (fn: any) => { fn(true); return () => {} }, set: vi.fn() },
        mockSettingsMenuIndex: { subscribe: (fn: any) => { fn(-1); return () => {} }, set: vi.fn() },
        mockReloadGUI: { update: vi.fn(), subscribe: (fn: any) => { fn(0); return () => {} } },
    }
})

vi.mock('../stores.svelte', () => ({
    DBState: { db: mockDb },
    selIdState: { selId: 0 },
    selectedCharID: writable(0),
    settingsOpen: mockSettingsOpen,
    SettingsMenuIndex: mockSettingsMenuIndex,
    ReloadGUIPointer: mockReloadGUI,
}))

vi.mock('../plugins/plugins.svelte', () => ({
    loadPlugins: vi.fn(async () => {}),
    pluginV2: { providers: new Map(), providerOptions: new Map() },
    customProviderStore: writable([]),
}))

vi.mock('../process/modules', () => ({
    moduleUpdate: vi.fn(),
}))

vi.mock('../process/scripts', () => ({
    resetScriptCache: vi.fn(),
}))

vi.mock('../storage/saveTracker', () => ({
    markCharacterDirtyByIndex: vi.fn(),
}))

vi.mock('../process/request/request', () => ({
    requestChatDataMain: vi.fn(async () => ({
        type: 'fail',
        result: 'Mock network offline',
    })),
}))

vi.mock('../process/coldstorage.svelte', () => ({
    pluginStorage: {
        getItem: async (key: string) => mockDb.pluginCustomStorage?.[key] ?? null,
        setItem: async (key: string, val: unknown) => {
            mockDb.pluginCustomStorage[key] = val
        },
    },
}))

import { clearDevLog, devLog } from '../devlog.svelte'
import { reloadSparkFromPluginStorage, resolveSparkConfigForBot } from '../spark/sparkSettings.svelte'
import { minirisuPanels } from '../gui/minirisuPanels.svelte'
import { requestChatDataMain } from '../process/request/request'
import {
    alphaChatState,
    resetAlphaConversation,
    sendAlphaMessage,
} from './alphaChatStore.svelte'
import {
    ALPHA_MAIN_MODEL_SENTINEL,
    askAlphaAssistant,
    buildAlphaLiveContext,
    executeAlphaAction,
    extractQueryKeywords,
    parseAlphaResponse,
    resolveEffectiveAlphaModel,
    setAlphaModelOverride,
    undoAlphaAction,
} from './alphaAssistant'

describe('alphaAssistant (Developer Persona A)', () => {
    beforeEach(async () => {
        localStorage.clear()
        clearDevLog()
        mockDb.pluginCustomStorage = {
            minirisu_spark_runtime_v1: JSON.stringify({
                enabled: true,
                defaultSkinId: 'star',
                lastCutinDateByBot: {},
            }),
            public_soft_spark_skins_v1: JSON.stringify({
                characters: { 独歩: 'kazuki-collection' },
                parts: { global: ['bg'], characters: {} },
            }),
            public_soft_spark_palette_settings_v1: JSON.stringify({
                entries: [],
                bilingualMode: 'parallel',
                ttsDots: true,
                splitInlineDialogue: true,
            }),
        }
        mockDb.plugins = [
            {
                name: 'memory_note',
                displayName: '기억 노트',
                enabled: true,
                versionOfPlugin: '1.4',
                realArg: { auto_turn: 4, github_token: 'ghp_SUPER_SECRET_12345' },
            },
        ]
        mockDb.modules = [
            {
                id: 'mod-mini',
                name: '- 미니 개인 모듈집 🌿',
                lorebook: [
                    {
                        key: '야스스킵규칙',
                        secondkey: '',
                        comment: '모듈 스킵 가이드',
                        content: '정사 스킵 시 SKIP_RECORD 블록을 출력한다.',
                        mode: 'normal',
                        alwaysActive: false,
                        insertorder: 100,
                        selective: false,
                    },
                ],
                regex: [
                    {
                        comment: '야스스킵 css',
                        type: 'editdisplay',
                        in: '\\[SKIP_RECORD\\]',
                        out: '<div class="jmr">...</div>',
                        ableFlag: true,
                        flag: 'g',
                    },
                ],
                trigger: [],
            },
        ]
        mockDb.enabledModules = ['mod-mini']
        mockDb.presetRegex = [
            {
                comment: '콜라맛 장면 표시',
                type: 'editdisplay',
                in: '\\[Scene\\|([^\\]]+)\\]',
                out: '<div class="ip-scene">$1</div>',
            },
        ]
        mockDb.characters = [
            {
                type: 'character',
                chaId: 'cha-doppo',
                name: '独歩',
                desc: '신주쿠 디비전의 의료기기 영업사원.\n\n극심한 스트레스 때문에 늘 양복 안주머니에 위장약을 챙겨 다닌다.',
                personality: '소심하고 비관적이지만 다정함',
                scenario: '야근 후 비상계단에서 마주침',
                firstMessage: '…아, 시노자키 씨.',
                creatorNotes: '',
                chatPage: 0,
                customscript: [
                    {
                        comment: '돗포 상태창 정규식',
                        type: 'editdisplay',
                        in: '<doppo-stat>',
                        out: '<div class="stat"></div>',
                    },
                ],
                globalLore: [
                    {
                        key: '히후미, 이자나미',
                        secondkey: '',
                        comment: '인물: 히후미',
                        content: '돗포의 동거인이자 호스트 친구.',
                        mode: 'normal',
                        alwaysActive: false,
                        insertorder: 100,
                        selective: false,
                    },
                ],
                chats: [
                    {
                        id: 'chat-1',
                        name: '1번 방',
                        localLore: [
                            {
                                key: '비상계단, 위장약',
                                secondkey: '',
                                comment: '사건: 비상계단의 위로와 위장약',
                                content: '비상계단에서 속이 쓰려 주저앉은 돗포에게 시노자키가 따뜻한 물과 위장약을 건네주었다.',
                                mode: 'normal',
                                alwaysActive: false,
                                insertorder: 100,
                                selective: false,
                            },
                        ],
                        message: [],
                    },
                ],
            },
        ]
        await reloadSparkFromPluginStorage()
    })

    it('stems Korean particles and surfaces matching bot description, chat lorebooks, regexes, and errors while redacting secrets', () => {
        devLog('error', 'plugin', 'TypeError: sample failure in test plugin')
        const kws = extractQueryKeywords('얘가 자꾸 위장약이랑 비상계단에서 있었던 말을 하는데 로어북이나 디스크립션에 있어?')
        expect(kws).toContain('위장약')
        expect(kws).toContain('비상계단')

        const ctx = buildAlphaLiveContext('얘가 자꾸 위장약이랑 비상계단에서 있었던 말을 하는데 로어북이나 디스크립션에 있어?')
        // Finds both bot description AND chat localLore match
        expect(ctx).toContain('양복 안주머니에 위장약을 챙겨 다닌다')
        expect(ctx).toContain('사건: 비상계단의 위로와 위장약')
        expect(ctx).toContain('시노자키가 따뜻한 물과 위장약을 건네주었다')
        // Includes recent devLog error
        expect(ctx).toContain('TypeError: sample failure in test plugin')
        // Includes plugins and modules; regex details are omitted for a lore question (count summary only)
        expect(ctx).toContain('기억 노트')
        expect(ctx).toContain('개수 요약: 봇 정규식 1개')
        expect(ctx).not.toContain('돗포 상태창 정규식')
        // A regex/display question expands every regex layer
        const rxCtx = buildAlphaLiveContext('야스스킵 css가 안 먹는데 정규식 봐 줘')
        expect(rxCtx).toContain('돗포 상태창 정규식')
        expect(rxCtx).toContain('야스스킵 css')
        expect(rxCtx).toContain('콜라맛 장면 표시')
        // NEVER leaks secret token values!
        expect(ctx).not.toContain('ghp_SUPER_SECRET_12345')
        expect(ctx).toContain('github_token=[보안 숨김]')
    })

    it('supports subModel default, main model follow, and dedicated custom model override', () => {
        expect(resolveEffectiveAlphaModel().source).toBe('sub')
        expect(resolveEffectiveAlphaModel().modelId).toBe('google/gemini-2.5-flash')

        setAlphaModelOverride(ALPHA_MAIN_MODEL_SENTINEL)
        expect(resolveEffectiveAlphaModel().source).toBe('main')
        expect(resolveEffectiveAlphaModel().modelId).toBe('pluginmodel:::provider_manager_vertex')

        setAlphaModelOverride('anthropic/claude-3-5-haiku')
        expect(resolveEffectiveAlphaModel().source).toBe('custom')
        expect(resolveEffectiveAlphaModel().modelId).toBe('anthropic/claude-3-5-haiku')
    })

    it('parses [[JUMP]] and [[ACTION]] directives and executes + losslessly undoes every action kind', async () => {
        const parsed = parseAlphaResponse([
            '<Thoughts>내부 생각은 숨김</Thoughts>',
            '스파크 뒷배경 파트가 꺼져 있어서 배경이 안 보였어. 바로 켤 수 있게 버튼 달아 둘게.',
            '[[JUMP:panel:sparkTheme]]',
            '[[ACTION:{"kind":"spark.part","scope":"bot","part":"bg","enabled":true}]]',
            '[[ACTION:{"kind":"botRegex.toggle","index":0,"enabled":false}]]',
            '[[ACTION:{"kind":"lore.alwaysActive","source":"chat","index":0,"alwaysActive":true}]]',
            '[[ACTION:{"kind":"setting.boolean","key":"unformatQuotes","value":true}]]',
        ].join('\n'))

        expect(parsed.cleanText).not.toContain('내부 생각')
        expect(parsed.cleanText).not.toContain('[[JUMP')
        expect(parsed.cleanText).not.toContain('[[ACTION')
        expect(parsed.jumps.map((j) => j.id)).toEqual(['panel:sparkTheme'])
        expect(parsed.actions.length).toBe(4)

        // 1) Spark bot part toggle + undo
        expect(resolveSparkConfigForBot('cha-doppo', '独歩').parts.bg).toBe(false)
        await executeAlphaAction(parsed.actions[0])
        expect(parsed.actions[0].status).toBe('applied')
        expect(resolveSparkConfigForBot('cha-doppo', '独歩').parts.bg).toBe(true)
        await undoAlphaAction(parsed.actions[0])
        expect(parsed.actions[0].status).toBe('undone')
        expect(resolveSparkConfigForBot('cha-doppo', '独歩').parts.bg).toBe(false)

        // 2) Bot regex disable + lossless undo back to 'editdisplay'
        expect(mockDb.characters[0].customscript[0].type).toBe('editdisplay')
        await executeAlphaAction(parsed.actions[1])
        expect(mockDb.characters[0].customscript[0].type).toBe('disabled')
        await undoAlphaAction(parsed.actions[1])
        expect(mockDb.characters[0].customscript[0].type).toBe('editdisplay')

        // 3) Chat lore alwaysActive toggle + undo
        expect(mockDb.characters[0].chats[0].localLore[0].alwaysActive).toBe(false)
        await executeAlphaAction(parsed.actions[2])
        expect(mockDb.characters[0].chats[0].localLore[0].alwaysActive).toBe(true)
        await undoAlphaAction(parsed.actions[2])
        expect(mockDb.characters[0].chats[0].localLore[0].alwaysActive).toBe(false)

        // 4) Boolean setting toggle + undo
        expect(mockDb.unformatQuotes).toBe(false)
        await executeAlphaAction(parsed.actions[3])
        expect(mockDb.unformatQuotes).toBe(true)
        await undoAlphaAction(parsed.actions[3])
        expect(mockDb.unformatQuotes).toBe(false)
    })

    it('keeps simple questions light: no description, lore bodies, or regex details', () => {
        const ctx = buildAlphaLiveContext('백업 어디서 해?')
        expect(ctx).not.toContain('양복 안주머니에 위장약')
        expect(ctx).not.toContain('따뜻한 물과 위장약')
        expect(ctx).not.toContain('돗포 상태창 정규식')
        expect(ctx).toContain('로어북 개수: 봇 1개')
    })

    it('restores the original regex type after an app restart (persisted disabledFrom)', async () => {
        mockDb.characters[0].customscript[0].type = 'editoutput'
        const off = parseAlphaResponse('[[ACTION:{"kind":"botRegex.toggle","index":0,"enabled":false}]]').actions[0]
        await executeAlphaAction(off)
        expect(mockDb.characters[0].customscript[0].type).toBe('disabled')
        expect(mockDb.characters[0].customscript[0].disabledFrom).toBe('editoutput')
        // Simulate restart: the saved object round-trips through JSON, no in-memory state survives
        mockDb.characters[0].customscript = JSON.parse(JSON.stringify(mockDb.characters[0].customscript))
        const on = parseAlphaResponse('[[ACTION:{"kind":"botRegex.toggle","index":0,"enabled":true}]]').actions[0]
        await executeAlphaAction(on)
        expect(mockDb.characters[0].customscript[0].type).toBe('editoutput')
        expect(mockDb.characters[0].customscript[0].disabledFrom).toBeUndefined()
        await undoAlphaAction(on)
        expect(mockDb.characters[0].customscript[0].type).toBe('disabled')
        expect(mockDb.characters[0].customscript[0].disabledFrom).toBe('editoutput')
    })

    it('parses ACTION JSON containing braces/brackets in strings and strips wrapping backticks', () => {
        const parsed = parseAlphaResponse([
            '<think>숨김</think>플러그인 꺼 둘게.',
            '`[[ACTION:{"kind":"plugin.toggle","name":"weird}]]name","enabled":false}]]`',
            '[[ACTION:{"kind":"spark.toggle","enabled":true}]] 끝.',
        ].join('\n'))
        expect(parsed.actions.map((a) => a.payload.kind)).toEqual(['plugin.toggle', 'spark.toggle'])
        expect((parsed.actions[0].payload as any).name).toBe('weird}]]name')
        expect(parsed.cleanText).not.toContain('`')
        expect(parsed.cleanText).not.toContain('숨김')
        expect(parsed.cleanText).toContain('끝.')
    })

    it('falls back cleanly to local diagnostic & setting search when the LLM request fails', async () => {
        devLog('error', 'network', '401 Unauthorized API key')
        const reply = await askAlphaAssistant([], '정리의 신 어디서 열어?')
        expect(reply.usedFallback).toBe(true)
        expect(reply.text).toContain('401 Unauthorized API key')
        expect(reply.text).toContain('정리의 신')
        expect(reply.jumps?.some((j) => j.id === 'panel:organizeGod')).toBe(true)
    })

    it('keeps conversation alive in background and persists to localStorage when the modal closes mid-request', async () => {
        resetAlphaConversation()
        minirisuPanels.alphaChat = true

        let finishReply!: (val: any) => void
        vi.mocked(requestChatDataMain).mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finishReply = resolve
                }),
        )

        const pending = sendAlphaMessage('기억 노트에 복통 내용 있어?')
        // Wait a microtask so ensureActiveChatHydrated() advances into requestChatDataMain
        await new Promise((r) => setTimeout(r, 10))
        expect(alphaChatState.sending).toBe(true)
        expect(alphaChatState.messages.some((m) => m.role === 'user' && m.text.includes('복통'))).toBe(true)

        // User closes the modal BEFORE the model finishes responding
        minirisuPanels.alphaChat = false
        expect(alphaChatState.sending).toBe(true) // NOT aborted!

        finishReply({
            type: 'success',
            result: '채팅 로어를 확인했는데 위장약과 속쓰림 기록이 있어. [[JUMP:panel:organizeGod]]',
        })
        await pending

        expect(alphaChatState.sending).toBe(false)
        expect(alphaChatState.unreadReply).toBe(true)
        expect(alphaChatState.messages[alphaChatState.messages.length - 1].text).toContain('위장약과 속쓰림 기록이 있어')

        // Persisted in localStorage across full reloads
        const savedJson = localStorage.getItem('minirisu_alpha_chat_history_v2')
        expect(savedJson).toBeTruthy()
        expect(savedJson).toContain('복통')
        expect(savedJson).toContain('위장약과 속쓰림')
    })

    it('reconstructs raw Vertex/OpenRouter SSE fetchLog, pinpoints the exact culprit among 356 module regexes, and supports moduleRegex.toggle + Undo', async () => {
        // Build 356 active module regexes where #214 is a blank-erasing Hanja stripper (`\s*[\u4e00-\u9fff]+` -> "")
        const manyRegexes = Array.from({ length: 356 }, (_, idx) => ({
            comment: idx === 214 ? '한자 찐빠 자동 제거' : `일반 꾸밈 정규식 #${idx}`,
            type: idx === 214 ? 'editoutput' : 'editdisplay',
            in: idx === 214 ? '[ \\t]*[\\u4e00-\\u9fff]+' : `__dummy_never_matches_${idx}__`,
            out: idx === 214 ? '' : '$&',
            ableFlag: true,
            flag: 'g',
        }))
        mockDb.modules = [
            { id: 'mod-conv', name: '🏪 편의성 종합 모듈', regex: manyRegexes, lorebook: [], trigger: [] },
        ]
        mockDb.enabledModules = ['mod-conv']
        mockDb.characters = [
            {
                chaId: 'cha-csm',
                name: '체인소맨 : 비 오는 도쿄',
                type: 'character',
                chatPage: 0,
                chats: [
                    {
                        id: 'chat-csm-1',
                        name: '기본 채팅',
                        message: [
                            {
                                role: 'char',
                                chatId: 'msg-aki-1',
                                data: '반 공기 남짓 담았던 죽조차 삼분의 일쯤 남긴 채 숟가락을 내려놓은 아키는, 식탁 귀퉁이에 놓아두었던 키시베의 가루 위장약 한 포를 뜯어 미지근한 보리차와 함께 털어 넣었다.의 씁쓸한 계피와 생약 냄새가 코타츠 위로 번졌다.',
                            },
                        ],
                    },
                ],
            },
        ]

        // Simulate Vertex AI / Gemini SSE streaming response in fetchLog (including thought part that must be ignored)
        const sseChunks = [
            `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ thought: true, text: '내부 추론...' }] } }] })}`,
            `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '반 공기 남짓 담았던 죽조차 삼분의 일쯤 남긴 채 숟가락을 내려놓은 아키는, 식탁 귀퉁이에 놓아두었던 키시베의 가루 위장약 한 포를 뜯어 미지근한 보리차와 함께 털어 넣었다.' }] } }] })}`,
            `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: ' 太田胃散의 씁쓸한 계피와 생약 냄새가 코타츠 위로 번졌다.' }] } }] })}`,
            `data: [DONE]`,
        ].join('\n')

        const userQuestion = '반 공기 남짓 담았던 죽조차 삼분의 일쯤 남긴 채 숟가락을 내려놓은 아키는, 식탁 귀퉁이에 놓아두었던 키시베의 가루 위장약 한 포를 뜯어 미지근한 보리차와 함께 털어 넣었다.의 씁쓸한 계피와 생약 냄새가 코타츠 위로 번졌다 // 여기서 .의 씁쓸한... 앞에 사라진 단어가 뭘까?'

        const ctx = buildAlphaLiveContext(userQuestion, userQuestion, [
            {
                chatId: 'msg-aki-1',
                url: 'https://aiplatform.googleapis.com/v1/streamGenerateContent?alt=sse',
                date: '17:08:12',
                response: sseChunks,
            },
        ])

        // 1) A's live context now directly exposes the missing word " 太田胃散" and the exact culprit regex #214!
        expect(ctx).toContain('API 날것 원문 vs 저장된 msg.data 직접 차이 발견')
        expect(ctx).toContain('太田胃散')
        expect(ctx).not.toContain('내부 추론')
        expect(ctx).toContain('한자 찐빠 자동 제거')
        expect(ctx).toContain('정규식 #214')
        expect(ctx).toContain('"kind":"moduleRegex.toggle","moduleId":"mod-conv","index":214,"enabled":false')

        // 2) Validate & execute 1-tap `moduleRegex.toggle` action + lossless Undo
        const parsed = parseAlphaResponse(
            '원문 로그 대조해 봤어. 사라진 단어는 `太田胃散`(오타이산)이고 편의성 모듈 #214가 지웠어. [[ACTION:{"kind":"moduleRegex.toggle","moduleId":"mod-conv","index":214,"enabled":false}]]',
        )
        expect(parsed.actions.length).toBe(1)
        expect(parsed.actions[0].payload.kind).toBe('moduleRegex.toggle')

        await executeAlphaAction(parsed.actions[0])
        expect(mockDb.modules[0].regex[214].type).toBe('disabled')
        expect(mockDb.modules[0].regex[214].disabledFrom).toBe('editoutput')

        await undoAlphaAction(parsed.actions[0])
        expect(mockDb.modules[0].regex[214].type).toBe('editoutput')
        expect(mockDb.modules[0].regex[214].disabledFrom).toBeUndefined()
    })
})
