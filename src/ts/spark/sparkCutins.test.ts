import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { splitCssImports } from './sparkCutins.svelte'

describe('spark cut-in CSS', () => {
    it('takes the font imports out of every generated cut-in', () => {
        const dir = path.join(__dirname, 'cutins')
        for (const name of fs.readdirSync(dir)) {
            const file = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
            const { imports, css } = splitCssImports(file.css)
            expect(css, name).not.toContain('@import')
            for (const url of imports) expect(url, name).toMatch(/^https:\/\/fonts\.googleapis\.com\//)
            expect(css.length, name).toBeGreaterThan(0)
        }
    })

    it('keeps everything else untouched', () => {
        const out = splitCssImports('@import "https://fonts.googleapis.com/css2?family=A&display=swap";\n.a{color:red}')
        expect(out.imports).toEqual(['https://fonts.googleapis.com/css2?family=A&display=swap'])
        expect(out.css).toBe('.a{color:red}')
    })
})
