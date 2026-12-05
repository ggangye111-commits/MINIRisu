import { describe, expect, it } from 'vitest'
import { deleteSourceRange, renderSparkMessageHtml, replaceSourceRange } from './sparkRenderer'

describe('sparkRenderer', () => {
    it('renders named dialogue, thought, scene stamp, TIP, and unfinished tag fragments with exact source offsets', () => {
        const sample = [
            '[Scene|2026년 12월 6일|오전 9시|신주쿠]',
            '고죠: "안녕, 정민."',
            '‘진짜 여기까지 왔네.’',
            '[TIP|화면을 탭하면 바로 수정할 수 있어요.]',
            '<img src="gojo',
        ].join('\n')

        const html = renderSparkMessageHtml(sample, { charName: '고죠', userName: '정민' })
        expect(html).toContain('ip-scene-place')
        expect(html).toContain('spark-speaker-char')
        expect(html).toContain('x-risu-spark-tts')
        expect(html).toContain('spark-edit-thought')
        expect(html).toContain('spark-tip-box')
        // Unfinished tag fragment (r068) stays tappable with data-src-start!
        expect(html).toContain('&lt;img src=&quot;gojo')
        expect(html).toContain('data-src-start=')
    })

    it('splits inline dialogue from narration when enabled (r069) and preserves source range editing', () => {
        const raw = '그가 천천히 고개를 들었다. "정말 괜찮아?" 조용히 물었다.'
        const html = renderSparkMessageHtml(raw, { splitInlineDialogue: true })
        expect(html).toContain('spark-edit-orphan')
        expect(html).toContain('spark-narration-block')

        const edited = replaceSourceRange(raw, 0, raw.length, '수정된 문장')
        expect(edited).toBe('수정된 문장')
    })

    it('deletes a single line cleanly without leaving extra blank lines', () => {
        const raw = '첫 줄\n둘째 줄\n셋째 줄'
        const start = raw.indexOf('둘째 줄')
        const end = start + '둘째 줄'.length
        expect(deleteSourceRange(raw, start, end)).toBe('첫 줄\n셋째 줄')
    })
})
