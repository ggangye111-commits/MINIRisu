// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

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

import {
    buildReadingMsgKey,
    ensureRoomReadingBaseline,
    getRevealedBlockSet,
    isMessageUnreadForReadingMode,
    markMessageCompleted,
    readingModeState,
    reLockMessageForReading,
    revealBlurBlock,
    setBreathSplitEnabled,
    setSparkReadingMode,
    splitNarrationIntoBreaths,
} from './sparkReadingMode.svelte'
import { extractVnStepsFromRenderedHtml } from './sparkVnParser'

describe('sparkReadingMode, breathSplit & Visual Novel parser', () => {
    beforeEach(() => {
        localStorage.clear()
        readingModeState.progressByRoom = {}
        setSparkReadingMode('normal')
        setBreathSplitEnabled(false)
    })

    it('splits dense wall-of-text narration into 1~2 sentence breaths without breaking quotes, ellipses, or decimals', () => {
        // Short narration stays untouched
        expect(splitNarrationIntoBreaths('드디어 잤다. 나는 눈을 다시 떴다.')).toEqual([
            '드디어 잤다. 나는 눈을 다시 떴다.',
        ])

        // Dense wall-of-text from Jeongmin's screenshot (with ellipses, quotes, numbers)
        const wall =
            '옆에서 세상모르고 곯아떨어진 계집애와는 달리, 내 몸뚱이는 잠들 기미가 전혀 없었다. ' +
            '아랫도리의 뻐근함은 이제 날카로운 흥분이라기보단 둔탁한 두통처럼 골반 전체에 무겁게 가라앉아 있었고, 담배 생각이 간절해서 입안이 바짝 말랐다. ' +
            '지금 슬쩍 팔을 빼내서 "창가로... 1.5분만 피우고 올까?" 생각도 해봤지만, 내가 몸을 일으키는 순간 귀신같이 눈을 뜨고 매달릴 게 뻔해서 관두기로 했다.'

        const breaths = splitNarrationIntoBreaths(wall)
        expect(breaths.length).toBeGreaterThanOrEqual(2)
        // Quotes and `1.5` and `...` inside quotes are never severed mid-sentence
        expect(breaths.some((b) => b.includes('"창가로... 1.5분만 피우고 올까?"'))).toBe(true)
        // Combined text matches original content losslessly
        expect(breaths.join(' ')).toBe(wall)
    })

    it('tracks unread responses from baseline, unlocks blur blocks one by one, and permanently completes when all blocks are revealed', () => {
        const msgs = [
            { chatId: 'old-1', role: 'char', data: '옛날 응답 1' },
            { chatId: 'old-2', role: 'user', data: '내 옛날 답장' },
            { chatId: 'latest-bot', role: 'char', data: '지금 막 읽으려는 최신 응답' },
        ]
        const roomKey = 'chat:test-room'

        // Pure read-only check before baseline exists MUST NOT mutate progressByRoom (prevents Svelte 5 state_unsafe_mutation!)
        expect(isMessageUnreadForReadingMode(roomKey, 0, buildReadingMsgKey(msgs[0], 0), 'char', msgs)).toBe(false)
        expect(isMessageUnreadForReadingMode(roomKey, 2, buildReadingMsgKey(msgs[2], 2), 'char', msgs)).toBe(true)
        expect(readingModeState.progressByRoom[roomKey]).toBeUndefined()

        ensureRoomReadingBaseline(roomKey, msgs)

        // Old messages before baseline are NOT locked
        expect(isMessageUnreadForReadingMode(roomKey, 0, buildReadingMsgKey(msgs[0], 0), 'char', msgs)).toBe(false)
        // Latest bot message & any new subsequent bot messages ARE tracked as unread
        const latestKey = buildReadingMsgKey(msgs[2], 2)
        expect(isMessageUnreadForReadingMode(roomKey, 2, latestKey, 'char', msgs)).toBe(true)

        // Reveal blocks 0 and 1 out of 3 -> stays unread, remembers revealed blocks
        revealBlurBlock(roomKey, latestKey, 0, 3, msgs)
        revealBlurBlock(roomKey, latestKey, 1, 3, msgs)
        expect(Array.from(getRevealedBlockSet(roomKey, latestKey))).toEqual([0, 1])
        expect(isMessageUnreadForReadingMode(roomKey, 2, latestKey, 'char', msgs)).toBe(true)

        // Revealing the final 3rd block permanently completes the message!
        revealBlurBlock(roomKey, latestKey, 2, 3, msgs)
        expect(isMessageUnreadForReadingMode(roomKey, 2, latestKey, 'char', msgs)).toBe(false)

        // New bot response arriving later is automatically tracked as unread
        const nextMsgs = [...msgs, { chatId: 'new-bot-4', role: 'char', data: '새로 도착한 다음 응답' }]
        const nextKey = buildReadingMsgKey(nextMsgs[3], 3)
        expect(isMessageUnreadForReadingMode(roomKey, 3, nextKey, 'char', nextMsgs)).toBe(true)

        markMessageCompleted(roomKey, nextKey, nextMsgs)
        expect(isMessageUnreadForReadingMode(roomKey, 3, nextKey, 'char', nextMsgs)).toBe(false)

        // Manual replay button re-locks cleanly
        reLockMessageForReading(roomKey, 3, nextKey, nextMsgs)
        expect(isMessageUnreadForReadingMode(roomKey, 3, nextKey, 'char', nextMsgs)).toBe(true)
    })

    it('extracts Visual Novel steps with portrait card, inline CG illustration switch, bilingual dialogue, and widgets', () => {
        const html = `
            <section class="x-risu-ssp-message x-risu-ssp-skin-star">
                <div class="x-risu-ssp-message-head"><span>独歩</span></div>
                <div class="x-risu-ssp-layout">
                    <div class="x-risu-ssp-image-shell">
                        <img class="x-risu-ssp-avatar" src="blob:portrait-1" alt="">
                    </div>
                    <div class="x-risu-ssp-copy">
                        <div class="x-risu-spark-pov">Andrew</div>
                        <p><span class="x-risu-spark-edit-narration" data-spark-block="0">드디어 잤다.</span></p>
                        <p><span class="x-risu-am-image"><img class="x-risu-am-image__media" src="blob:cg-scene-2"></span></p>
                        <p>
                            <span class="x-risu-spark-edit-cue-label" style="--spark-accent:#7EB6FF"><span x-risu-cue-name="1">独歩</span></span>
                            <span class="x-risu-spark-edit-cue-dialogue" x-risu-cue-kind="dialogue" style="--spark-accent:#7EB6FF">
                                <span class="x-risu-spark-bilingual">
                                    <span class="x-risu-spark-bilingual-original">“今なら息できるだろ。”</span>
                                    <span class="x-risu-spark-bilingual-translation">지금이라면 숨 쉴 수 있잖아.</span>
                                </span>
                            </span>
                        </p>
                        <div class="x-risu-jmr"><div class="x-risu-jmr-title">새벽의 기록</div></div>
                    </div>
                </div>
            </section>
        `

        const script = extractVnStepsFromRenderedHtml(html, { userName: '정민' })
        expect(script.steps.length).toBe(3)

        // Step 1: Narration with initial portrait & POV caption
        expect(script.steps[0].kind).toBe('narration')
        expect(script.steps[0].mainText).toBe('드디어 잤다.')
        expect(script.steps[0].imageUrl).toBe('blob:portrait-1')
        expect(script.steps[0].sceneCaption).toBe('Andrew')

        // Step 2: Bilingual dialogue after inline CG illustration switch!
        expect(script.steps[1].kind).toBe('dialogue')
        expect(script.steps[1].speaker).toBe('独歩')
        expect(script.steps[1].speakerColor).toBe('#7EB6FF')
        expect(script.steps[1].mainText).toBe('“今なら息できるだろ。”')
        expect(script.steps[1].subText).toBe('지금이라면 숨 쉴 수 있잖아.')
        expect(script.steps[1].imageUrl).toBe('blob:cg-scene-2')
        expect(script.steps[1].isNewIllustration).toBe(true)

        // Step 3: Custom HTML widget card preserved intact
        expect(script.steps[2].kind).toBe('widget')
        expect(script.steps[2].widgetHtml).toContain('새벽의 기록')
    })

    it('strips AssetMaid illustration captions, supports bot background-image asset regex cards, and routes Volume/Chapter into scene ribbon', () => {
        const html = `
            <section class="x-risu-ssp-message x-risu-ssp-skin-gojo-eclipse">
                <div class="x-risu-ssp-copy">
                    <h3>Volume 1 · Chapter 3: 아침 햇살</h3>
                    <p>
                        <span class="x-risu-am-image" data-am-slot-id="illustration:1:slot:1">
                            <img class="x-risu-am-image__media" src="blob:am-gojo-tea">
                            <span class="x-risu-am-quote">고죠 사토루아침 햇살 받으면서 마시는 차가 제일 맛있단 말이지.</span>
                        </span>
                    </p>
                    <div class="x-risu-container">
                        <div class="x-risu-image-container" style="background-image: url('blob:bot-asset-gojo-cozy');">
                            <div class="x-risu-asset-tag"><span class="x-risu-tag-text">gojo.cozy</span></div>
                        </div>
                    </div>
                    <p>
                        <span class="x-risu-spark-edit-cue-label" style="--spark-accent:#F4A6C1"><span x-risu-cue-name="1">弥穏</span></span>
                        <span class="x-risu-spark-edit-cue-dialogue" x-risu-cue-kind="dialogue" style="--spark-accent:#F4A6C1">
                            <span class="x-risu-spark-bilingual">
                                <span class="x-risu-spark-bilingual-original">ふーん、寝癖つけて朝ごはん食べてたのは。</span>
                                <span class="x-risu-spark-bilingual-translation">흐음, 까치집 짓고 아침밥 먹은 건.</span>
                            </span>
                        </span>
                    </p>
                </div>
            </section>
        `

        const script = extractVnStepsFromRenderedHtml(html, { userName: '정민' })
        // Only the actual dialogue step remains — no illustration caption, no `gojo.cozy` text, no Volume/Chapter narration!
        expect(script.steps.length).toBe(1)
        expect(script.steps[0].kind).toBe('dialogue')
        expect(script.steps[0].speaker).toBe('弥穏')
        expect(script.steps[0].imageUrl).toBe('blob:bot-asset-gojo-cozy')
        expect(script.steps[0].sceneCaption).toBe('Volume 1 · Chapter 3: 아침 햇살')
    })

    it('creates a single CG viewing step when a message contains only an illustration without dialogue', () => {
        const html = `
            <section class="x-risu-ssp-message">
                <div class="x-risu-ssp-copy">
                    <span class="x-risu-am-image"><img class="x-risu-am-image__media" src="blob:only-cg"></span>
                </div>
            </section>
        `
        const script = extractVnStepsFromRenderedHtml(html, { defaultCharName: '사토루' })
        expect(script.steps.length).toBe(1)
        expect(script.steps[0].imageUrl).toBe('blob:only-cg')
        expect(script.steps[0].isNewIllustration).toBe(true)
        expect(script.steps[0].mainText).toBe('사토루')
    })
})
