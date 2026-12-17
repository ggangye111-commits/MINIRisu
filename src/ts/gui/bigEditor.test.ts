// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'

vi.mock('../platform', () => ({
    isMobile: true,
    isTauri: false,
}))

vi.mock('../alert', () => ({
    alertConfirm: vi.fn(async () => true),
    alertNormal: vi.fn(),
}))

import { alertConfirm, alertNormal } from '../alert'
import { backLayerCount, handleBackRequest } from './backNavigation'
import {
    applyBigEditor,
    bigEditor,
    bigEditorChanged,
    discardBigEditor,
    findMatchesWithOptions,
    installBigEditorButton,
    openBigEditor,
    replaceAllMatchesWithOptions,
    replaceSingleMatchWithOptions,
    requestCloseBigEditor,
    titleFor,
} from './bigEditor.svelte'
import {
    minirisuPanels,
    openAssetGodFullscreen,
    openOrganizeGodFullscreen,
} from './minirisuPanels.svelte'
import BigTextEditor from 'src/lib/Others/BigTextEditor.svelte'

const mountedComponents: unknown[] = []

function mountBigEditor() {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const comp = mount(BigTextEditor, { target: host })
    mountedComponents.push(comp)
    return host
}

function findButtonByText(root: ParentNode, label: string): HTMLButtonElement {
    const btn = Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.replace(/\s+/g, ' ').trim().includes(label),
    )
    expect(btn, `Expected button containing "${label}"`).toBeDefined()
    return btn!
}

beforeEach(() => {
    localStorage.clear()
    discardBigEditor()
    minirisuPanels.assetGod = false
    minirisuPanels.organizeGod = false
    minirisuPanels.assetGodContext = null
    minirisuPanels.organizeGodContext = null
    while (backLayerCount() > 0) {
        handleBackRequest()
    }
})

afterEach(async () => {
    const list = mountedComponents.splice(0)
    await Promise.all(list.map((c) => unmount(c as never)))
    document.body.replaceChildren()
    discardBigEditor()
    while (backLayerCount() > 0) {
        handleBackRequest()
    }
    vi.clearAllMocks()
})

describe('bigEditor & BigTextEditor (Canvas V2.1+ parity)', () => {
    it('opens any textarea via openBigEditor, resolves title, and fires input/change on applyBigEditor', () => {
        const wrapper = document.createElement('div')
        const label = document.createElement('span')
        label.textContent = '로어북 본문'
        const textarea = document.createElement('textarea')
        textarea.value = '원래 내용'
        wrapper.append(label, textarea)
        document.body.appendChild(wrapper)

        const onInput = vi.fn()
        const onChange = vi.fn()
        textarea.addEventListener('input', onInput)
        textarea.addEventListener('change', onChange)

        expect(titleFor(textarea)).toBe('로어북 본문')

        openBigEditor(textarea)
        expect(bigEditor.open).toBe(true)
        expect(bigEditor.value).toBe('원래 내용')
        expect(bigEditor.title).toBe('로어북 본문')
        expect(bigEditorChanged()).toBe(false)

        bigEditor.value = '수정된 로어북 본문'
        expect(bigEditorChanged()).toBe(true)

        applyBigEditor()
        expect(bigEditor.open).toBe(false)
        expect(textarea.value).toBe('수정된 로어북 본문')
        expect(onInput).toHaveBeenCalledTimes(1)
        expect(onChange).toHaveBeenCalledTimes(1)
    })

    it('installBigEditorButton enforces at least 36x36px touch target and opens focused textarea', () => {
        installBigEditorButton()
        const expandBtn = document.querySelector<HTMLButtonElement>('.minirisu-expand-button')
        expect(expandBtn).not.toBeNull()
        expect(Number.parseInt(expandBtn!.style.width, 10)).toBeGreaterThanOrEqual(36)
        expect(Number.parseInt(expandBtn!.style.height, 10)).toBeGreaterThanOrEqual(36)
        expect(Number.parseInt(expandBtn!.style.minWidth, 10)).toBeGreaterThanOrEqual(36)
        expect(Number.parseInt(expandBtn!.style.minHeight, 10)).toBeGreaterThanOrEqual(36)

        const textarea = document.createElement('textarea')
        textarea.placeholder = '정규식 OUT'
        textarea.value = 'hello {{char}}'
        vi.spyOn(textarea, 'getBoundingClientRect').mockReturnValue({
            top: 40,
            bottom: 140,
            left: 20,
            right: 260,
            width: 240,
            height: 100,
            x: 20,
            y: 40,
            toJSON: () => ({}),
        } as DOMRect)
        document.body.appendChild(textarea)

        textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        expect(expandBtn!.style.display).toBe('flex')

        expandBtn!.click()
        expect(bigEditor.open).toBe(true)
        expect(bigEditor.title).toBe('정규식 OUT')
        expect(bigEditor.value).toBe('hello {{char}}')
    })

    it('supports case-sensitive (Aa), regex (.*), capture-group replacement, and safe invalid regex error reporting', () => {
        const sample = 'Alpha alpha ALPHA\nitem_01 item_02'

        // Case-insensitive literal (default)
        expect(findMatchesWithOptions(sample, 'alpha').matches).toHaveLength(3)

        // Case-sensitive literal (Aa)
        const cs = findMatchesWithOptions(sample, 'Alpha', { caseSensitive: true })
        expect(cs.error).toBeNull()
        expect(cs.matches).toEqual([{ start: 0, end: 5 }])

        // Regex search + capture group replacement
        const rx = findMatchesWithOptions(sample, 'item_(\\d+)', { regex: true })
        expect(rx.error).toBeNull()
        expect(rx.matches).toHaveLength(2)

        const single = replaceSingleMatchWithOptions(sample, rx.matches[0], 'item_(\\d+)', 'slot#$1', { regex: true })
        expect(single.error).toBeNull()
        expect(single.text).toContain('slot#01 item_02')

        const all = replaceAllMatchesWithOptions(sample, 'item_(\\d+)', '[$1]', { regex: true })
        expect(all.error).toBeNull()
        expect(all.count).toBe(2)
        expect(all.text).toBe('Alpha alpha ALPHA\n[01] [02]')

        // Lookahead / lookbehind keep their surrounding context (matched on the full text, not on a slice)
        const look = findMatchesWithOptions('foobar', 'foo(?=bar)', { regex: true })
        expect(look.matches).toEqual([{ start: 0, end: 3 }])
        expect(replaceSingleMatchWithOptions('foobar', look.matches[0], 'foo(?=bar)', 'X', { regex: true }).text).toBe('Xbar')
        expect(replaceAllMatchesWithOptions('foobar', 'foo(?=bar)', 'X', { regex: true })).toEqual({ text: 'Xbar', count: 1, error: null })
        expect(replaceAllMatchesWithOptions('abab', '(?<=a)b', '[$&]', { regex: true }).text).toBe('a[b]a[b]')
        expect(replaceAllMatchesWithOptions('k=v', '(?<key>\\w)=(?<val>\\w)', '$<val>=$<key> $$', { regex: true }).text).toBe('v=k $')

        // Zero-length regex does not hang
        const zeroLen = findMatchesWithOptions('abc', '^', { regex: true })
        expect(zeroLen.error).toBeNull()
        expect(zeroLen.matches).toEqual([])

        // Invalid regex returns error without throwing
        const broken = findMatchesWithOptions(sample, '([unclosed', { regex: true })
        expect(broken.matches).toEqual([])
        expect(broken.error).toContain('정규식 오류')

        const brokenReplace = replaceAllMatchesWithOptions(sample, '([unclosed', 'x', { regex: true })
        expect(brokenReplace.count).toBe(0)
        expect(brokenReplace.text).toBe(sample)
        expect(brokenReplace.error).toContain('정규식 오류')
    })

    it('renders multi-row wrap toolbar (no overflow-x-auto), collapse toggle, Select All, Clear Selection, and regex UI', async () => {
        const source = document.createElement('textarea')
        source.value = '첫째 줄 텍스트\n둘째 줄 Alpha alpha'
        document.body.appendChild(source)
        openBigEditor(source)

        const host = mountBigEditor()
        await tick()

        // 1) Multi-row wrap toolbar without horizontal scroll trap
        const toolbar = host.querySelector<HTMLElement>('.be-toolbar')
        expect(toolbar).not.toBeNull()
        expect(toolbar!.classList.contains('flex-wrap')).toBe(true)
        expect(toolbar!.classList.contains('overflow-x-auto')).toBe(false)

        const editorArea = host.querySelector<HTMLTextAreaElement>('textarea.be-area')!
        expect(editorArea).not.toBeNull()

        // 2) Select All selects 0..length and shows toast
        findButtonByText(host, '전체 선택').click()
        await tick()
        expect(editorArea.selectionStart).toBe(0)
        expect(editorArea.selectionEnd).toBe(bigEditor.value.length)
        expect(host.textContent).toContain('자를 선택했어요')

        // 3) Clear Selection collapses selection to selectionEnd
        const expectedEnd = bigEditor.value.length
        findButtonByText(host, '선택 해제').click()
        await tick()
        expect(editorArea.selectionStart).toBe(expectedEnd)
        expect(editorArea.selectionEnd).toBe(expectedEnd)
        expect(host.textContent).toContain('선택을 해제했어요')

        // 4) Toolbar collapse / expand toggle preserves workspace space
        findButtonByText(host, '도구 접기').click()
        await tick()
        expect(host.querySelector('.be-toolbar')).toBeNull()
        expect(findButtonByText(host, '모든 도구 보기')).toBeDefined()

        findButtonByText(host, '모든 도구 보기').click()
        await tick()
        expect(host.querySelector('.be-toolbar')).not.toBeNull()

        // 5) Find & Replace with Aa + .* toggles and invalid regex banner
        findButtonByText(host, '찾기·바꾸기').click()
        await tick()
        const findInput = host.querySelector<HTMLInputElement>('input[placeholder*="찾을 내용"]')!
        expect(findInput).not.toBeNull()

        const regexBtn = findButtonByText(host, '.*')
        regexBtn.click()
        await tick()

        findInput.value = '([broken'
        findInput.dispatchEvent(new Event('input', { bubbles: true }))
        await tick()
        expect(host.querySelector('[role="alert"]')?.textContent).toContain('정규식 오류')

        // 6) Layered Android Back navigation: first back closes search, second back closes editor
        expect(handleBackRequest()).toBe(true)
        await tick()
        expect(host.querySelector('[role="alert"]')).toBeNull()
        expect(bigEditor.open).toBe(true)

        expect(handleBackRequest()).toBe(true)
        await tick()
        expect(bigEditor.open).toBe(false)
    })

    it('keeps the editor open and warns when the original box is gone on apply', () => {
        const source = document.createElement('textarea')
        source.value = '원본'
        document.body.appendChild(source)
        openBigEditor(source)
        bigEditor.value = '수정'
        source.remove()

        applyBigEditor()
        expect(alertNormal).toHaveBeenCalledTimes(1)
        expect(bigEditor.open).toBe(true)
        expect(bigEditor.value).toBe('수정')
    })

    it('asks for confirmation via requestCloseBigEditor when closing with unsaved edits', async () => {
        const source = document.createElement('textarea')
        source.value = '초기값'
        document.body.appendChild(source)
        openBigEditor(source)
        bigEditor.value = '변경값'

        vi.mocked(alertConfirm).mockResolvedValueOnce(false)
        await requestCloseBigEditor()
        expect(alertConfirm).toHaveBeenCalledTimes(1)
        expect(bigEditor.open).toBe(true)

        vi.mocked(alertConfirm).mockResolvedValueOnce(true)
        await requestCloseBigEditor()
        expect(bigEditor.open).toBe(false)
        expect(source.value).toBe('초기값')
    })

    it('pipes fullscreen context through minirisuPanels helpers', () => {
        openAssetGodFullscreen({ mode: 'emotion', charIndex: 2, activeFolder: 'smile' })
        expect(minirisuPanels.assetGod).toBe(true)
        expect(minirisuPanels.assetGodContext).toEqual({ mode: 'emotion', charIndex: 2, activeFolder: 'smile' })

        openOrganizeGodFullscreen({ mode: 'moduleLore', moduleId: 'mod-1', searchQuery: '테스트' })
        expect(minirisuPanels.organizeGod).toBe(true)
        expect(minirisuPanels.organizeGodContext).toEqual({ mode: 'moduleLore', moduleId: 'mod-1', searchQuery: '테스트' })
    })
})
