// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
    applyStealthImageFolds,
    ebookStealthState,
    handleStealthAttachmentTap,
    setEbookStealthMode,
    toggleEbookStealthMode,
} from './ebookStealthMode.svelte'

describe('ebookStealthMode (Outing / E-Book Reader Disguise & [첨부 N] folding)', () => {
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

    it('folds Spark photo cards, AssetMaid slots, and standalone images into [첨부 N] pills, expands on tap, and restores cleanly', () => {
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

        // Tap `[첨부 2]` -> temporarily opens attachment 2 and updates label
        expect(handleStealthAttachmentTap(buttons[1])).toBe(true)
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
})
