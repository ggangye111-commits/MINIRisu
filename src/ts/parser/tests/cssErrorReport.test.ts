import { describe, expect, it } from 'vitest'
import { CssSelectorError, describeCssError, formatCssErrorReport } from '../cssErrorReport'

describe('cssErrorReport', () => {
    it('points at a slash in a class name', () => {
        const css = '.a{color:red}\n.w-1/2{width:50%}'
        const text = formatCssErrorReport(describeCssError(new CssSelectorError('.w-1/2', new Error("Unexpected '/'")), css))
        expect(text).toContain('2번째 줄: .w-1/2{width:50%}')
        expect(text).toContain('\\/')
    })

    it('uses the line of a parse error', () => {
        const err = Object.assign(new Error('x'), { reason: "missing '}'", line: 3 })
        const text = formatCssErrorReport(describeCssError(err, 'a{\n b:c;\n d{e:f}'))
        expect(text).toContain('3번째 줄: d{e:f}')
        expect(text).toContain('{ 와 닫는 }')
    })
})
