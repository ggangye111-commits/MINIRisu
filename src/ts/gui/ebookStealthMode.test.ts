// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
    applyStealthImageFolds,
    ebookStealthState,
    handleStealthAttachmentTap,
    observeStealthImageFolds,
    setEbookStealthMode,
    toggleEbookStealthMode,
} from './ebookStealthMode.svelte'

describe('ebookStealthMode (Outing / E-Book Reader Disguise & [첨부 N] / [상태창] folding)', () => {
    beforeEach(() => {
        localStorage.clear()
        setEbookStealthMode(false)
    })

    it('toggles stealth state, persists to localStorage, and syncs root html class', () => {
        expect(ebookStealthState.enabled).toBe(false)
        expect(document.documentElement.classList.contains('minirisu-ebook-mode')).toBe(false)

        toggleEbookStealthMode()
        expect(ebookStealthState.enabled).toBe(true)
        expect(document.documentElement.classList.contains('minirisu-ebook-mode')).toBe(true)
        expect(JSON.parse(localStorage.getItem('minirisu_ebook_stealth_v1') || '{}').enabled).toBe(true)

        toggleEbookStealthMode()
        expect(ebookStealthState.enabled).toBe(false)
        expect(document.documentElement.classList.contains('minirisu-ebook-mode')).toBe(false)
    })

    it('folds Spark photo cards, AssetMaid slots, and standalone images into [첨부 N] pills, expands on direct click, and restores cleanly', () => {
        const host = document.createElement('div')
        host.innerHTML = [
            `<div class="x-risu-ssp-image-shell"><div class="x-risu-ssp-avatar-frame"><img src="data:image/png;base64,AAA" /></div></div>`,
            `<p class="narration">첫 번째 문단입니다.</p>`,
            `<span class="am-image" data-am-slot-id="slot:1"><img class="am-image__media" src="data:image/webp;base64,BBB" /></span>`,
            `<p class="narration">두 번째 문단입니다. <img src="icon.png" width="16" height="16" /> <img class="inline-illust" src="scene.png" /></p>`,
        ].join('')
        const originalHtml = host.innerHTML

        setEbookStealthMode(true)
        applyStealthImageFolds(host, true)

        // 3 real attachments folded (16x16 tiny UI icon skipped, inner imgs inside shells not double-counted)
        const buttons = host.querySelectorAll<HTMLButtonElement>('.ebook-att-toggle')
        expect(buttons.length).toBe(3)
        expect(buttons[0].textContent).toBe('[첨부 1]')
        expect(buttons[1].textContent).toBe('[첨부 2]')
        expect(buttons[2].textContent).toBe('[첨부 3]')

        const targets = host.querySelectorAll<HTMLElement>('.ebook-att-target')
        expect(targets.length).toBe(3)
        expect(targets[0].classList.contains('ebook-att-folded')).toBe(true)
        expect(targets[1].classList.contains('ebook-att-folded')).toBe(true)
        expect(targets[2].classList.contains('ebook-att-folded')).toBe(true)

        // Idempotent re-run does not duplicate buttons
        applyStealthImageFolds(host, true)
        expect(host.querySelectorAll('.ebook-att-toggle').length).toBe(3)

        // Direct DOM click on `<button class="ebook-att-toggle">` opens attachment 2 and updates label
        buttons[1].click()
        expect(targets[1].classList.contains('ebook-att-open')).toBe(true)
        expect(targets[1].classList.contains('ebook-att-folded')).toBe(false)
        expect(buttons[1].textContent).toBe('[첨부 2 닫기]')

        // Tap inside opened attachment 2 -> folds right back
        const innerAmImg = targets[1].querySelector('img') as HTMLElement
        expect(handleStealthAttachmentTap(innerAmImg)).toBe(true)
        expect(targets[1].classList.contains('ebook-att-folded')).toBe(true)
        expect(targets[1].classList.contains('ebook-att-open')).toBe(false)
        expect(buttons[1].textContent).toBe('[첨부 2]')

        // Tapping normal narration returns false so paragraph tap-to-edit keeps working
        const narrationP = host.querySelector('p.narration') as HTMLElement
        expect(handleStealthAttachmentTap(narrationP)).toBe(false)

        // Turning stealth OFF removes all injected buttons/classes and restores exact original HTML
        setEbookStealthMode(false)
        applyStealthImageFolds(host, false)
        expect(host.querySelectorAll('.ebook-att-toggle').length).toBe(0)
        expect(host.innerHTML).toBe(originalHtml)
    })

    it('folds AssetMaid Key Visual outer frame as a single [첨부 1] (ignoring 16 hidden history images) and folds Ipari status window as [상태창]', async () => {
        const host = document.createElement('div')
        const hiddenHistoryImgs = Array.from(
            { length: 16 },
            (_, i) =>
                `<img class="am-illustration-history-source" src="hist_${i}.webp" style="display:none!important" />`,
        ).join('')

        host.innerHTML = [
            `<div class="x-risu-am-generated-image am-generated-image x-risu-am-kv-image am-kv-image" data-am-slot-id="kv:1">` +
                `<span class="am-generated-image-frame x-risu-am-generated-image-frame" data-am-kv-frame="stained_glass">` +
                    `<img class="am-generated-image__img" src="kv_main.webp" width="832" height="1216" />` +
                    `<span class="am-illustration-history-sources" aria-hidden="true" style="display:none!important">${hiddenHistoryImgs}</span>` +
                    `<span class="am-kv x-risu-am-kv am-kv--stained_glass"><button type="button" class="am-kv__chip">FX</button></span>` +
                `</span>` +
            `</div>`,
            `<p class="narration">본문 문장입니다.</p>`,
            `<div class="x-risu-imh2"><div class="x-risu-imh2-band" style="background-image:url('booth.png')">🙄😤</div></div>`,
        ].join('')

        setEbookStealthMode(true)
        const stopObserve = observeStealthImageFolds(host)
        applyStealthImageFolds(host, true)

        const buttons = host.querySelectorAll<HTMLButtonElement>('.ebook-att-toggle')
        expect(buttons.length).toBe(2)
        expect(buttons[0].textContent).toBe('[첨부 1]')
        expect(buttons[1].textContent).toBe('[상태창]')

        // Outer KV wrapper itself is folded so no empty gold arch remains
        const kvOuter = host.querySelector('.am-generated-image') as HTMLElement
        expect(kvOuter.classList.contains('ebook-att-folded')).toBe(true)

        // Status window is folded and opens cleanly on tap
        const statusWin = host.querySelector('.x-risu-imh2') as HTMLElement
        expect(statusWin.classList.contains('ebook-att-folded')).toBe(true)
        buttons[1].click()
        expect(statusWin.classList.contains('ebook-att-open')).toBe(true)
        expect(buttons[1].textContent).toBe('[상태창 닫기]')

        // Simulate AssetMaid asynchronously injecting a new Key Visual slot after mount
        const asyncKv = document.createElement('div')
        asyncKv.className = 'x-risu-am-generated-image am-generated-image'
        asyncKv.innerHTML = `<span class="am-generated-image-frame"><img src="new_async.webp" width="832" height="1216" /></span>`
        host.insertBefore(asyncKv, statusWin.previousElementSibling)

        await new Promise((r) => setTimeout(r, 35))

        const updatedButtons = host.querySelectorAll<HTMLButtonElement>('.ebook-att-toggle')
        expect(updatedButtons.length).toBe(3)
        expect(updatedButtons[0].textContent).toBe('[첨부 1]')
        expect(updatedButtons[1].textContent).toBe('[첨부 2]')
        expect(updatedButtons[2].textContent).toBe('[상태창 닫기]')
        expect(asyncKv.classList.contains('ebook-att-folded')).toBe(true)

        stopObserve()
    })
})
