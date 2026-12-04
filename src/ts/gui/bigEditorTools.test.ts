import { describe, expect, it } from 'vitest'
import { cleanMarkdown, EditHistory, findAll, highlightSyntax, markRanges, mergeRanges, relocateHighlights, replaceAllMatches } from './bigEditorTools'

describe('bigEditorTools', () => {
    it('finds matches without caring about case', () => {
        expect(findAll('Aa aA', 'aa')).toEqual([{ start: 0, end: 2 }, { start: 3, end: 5 }])
        expect(findAll('abc', '')).toEqual([])
    })

    it('replaces every match', () => {
        expect(replaceAllMatches('cat Cat dog', 'cat', 'fox')).toEqual({ text: 'fox fox dog', count: 2 })
    })

    it('removes bold markers only', () => {
        expect(cleanMarkdown('**a** *b* **c**')).toBe('a *b* c')
    })

    it('merges overlapping marks', () => {
        expect(mergeRanges([{ start: 4, end: 8 }, { start: 0, end: 5 }], 'abcdefghij')).toEqual([{ start: 0, end: 8, text: 'abcdefgh' }])
    })

    it('keeps marks on their words after edits elsewhere', () => {
        const before = 'hello world, bye world'
        const marks = mergeRanges([{ start: 6, end: 11 }], before)
        const after = 'NEW ' + before
        expect(relocateHighlights(marks, after)).toEqual([{ start: 10, end: 15, text: 'world' }])
        expect(relocateHighlights(marks, 'nothing here')).toEqual([])
    })

    it('escapes html inside marks', () => {
        expect(markRanges('<a>', [{ start: 0, end: 3 }])).toBe('<mark>&lt;a&gt;</mark>')
        expect(markRanges('ab', [{ start: 0, end: 1 }, { start: 1, end: 2 }], 1)).toBe('<mark>a</mark><mark class="current">b</mark>')
    })

    it('colors code pieces and keeps all text', () => {
        const text = 'say {{char}} "hi {{user}}" <b>x</b>'
        const html = highlightSyntax(text)
        expect(html).toContain('<span class="tok-macro">{{char}}</span>')
        expect(html).toContain('<span class="tok-string">&quot;hi {{user}}&quot;</span>')
        const plain = html.replace(/<span class="tok-[\w-]+">|<\/span>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
        expect(plain).toBe(text)
    })

    it('undoes and redoes', () => {
        const h = new EditHistory('a')
        h.push('ab'); h.push('abc')
        expect(h.undo()).toBe('ab')
        expect(h.undo()).toBe('a')
        expect(h.undo()).toBe(null)
        expect(h.redo()).toBe('ab')
        h.push('x')
        expect(h.canRedo).toBe(false)
    })
})
