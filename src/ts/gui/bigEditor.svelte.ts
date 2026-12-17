// Big text editor: any text box in the app can be opened full screen.
// On a phone, Risu's text boxes are a few lines tall, which makes long prompts, lorebooks
// and descriptions hard to edit. While a text box has focus, a small "expand" button sits on
// its corner; it opens the same text full screen. "적용" puts the text back into the original
// box through the same input/change events typing would fire, so every screen keeps working
// without changes; "취소" leaves the box as it was.
import { isMobile } from "../platform"
import { alertConfirm, alertNormal } from "../alert"
import type { TextRange } from "./bigEditorTools"

type EditableBox = HTMLTextAreaElement | HTMLElement

export interface BigEditorFindOptions {
    caseSensitive?: boolean
    regex?: boolean
}

export interface BigEditorFindResult {
    matches: TextRange[]
    error: string | null
}

export interface BigEditorReplaceResult {
    text: string
    count: number
    error: string | null
}

export const bigEditor = $state({
    open: false,
    value: '',
    /** The text when the editor opened, to tell whether anything changed. */
    original: '',
    title: '',
    /** Where this box's highlights are kept (see BigTextEditor.svelte). */
    highlightKey: '',
})

let target: EditableBox | null = null

const SETTINGS_KEY = 'minirisu_big_editor_button'
/** Settings → MINIRisu: show the expand button on focused text boxes (phones). */
export const bigEditorSettings = $state({ button: localStorage.getItem(SETTINGS_KEY) !== '0' })
export function saveBigEditorSettings() {
    try { localStorage.setItem(SETTINGS_KEY, bigEditorSettings.button ? '1' : '0') } catch {}
}

export function isEditableBox(el: Element | null): el is EditableBox {
    if (!el) return false
    // MINIRisu: never cover the chat input box (or auto-translate input) with the expand button
    if (el.classList.contains('text-input-area') || el.id === 'messageInputTranslate' || el.hasAttribute('data-minirisu-no-big-editor')) {
        return false
    }
    if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled
    return el instanceof HTMLElement && (el.isContentEditable || el.getAttribute('contenteditable') === 'true') && el.getAttribute('role') === 'textbox'
}

function readBox(box: EditableBox) {
    return box instanceof HTMLTextAreaElement ? box.value : (box.textContent ?? '')
}

/** Sets a form control value in a way that frameworks/native descriptors observe, then fires input+change. */
function writeBoxValue(box: EditableBox, nextValue: string) {
    if (box instanceof HTMLTextAreaElement) {
        const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
        if (nativeSetter) nativeSetter.call(box, nextValue)
        else box.value = nextValue
    } else {
        box.textContent = nextValue
    }
    box.dispatchEvent(new Event('input', { bubbles: true }))
    box.dispatchEvent(new Event('change', { bubbles: true }))
}

/** A name for the header: explicit data attribute, aria-label, placeholder, or the text of the label just above it. */
export function titleFor(box: EditableBox) {
    const explicit = box.getAttribute('data-big-editor-title') || box.getAttribute('aria-label')
    if (explicit?.trim()) return explicit.trim()
    const placeholder = box.getAttribute('placeholder')
    if (placeholder?.trim()) return placeholder.trim()
    let el: Element | null = box
    for (let depth = 0; el && depth < 4; depth++, el = el.parentElement) {
        const label = el.previousElementSibling
        const text = label?.textContent?.trim()
        if (text && text.length <= 60) return text
    }
    return ''
}

export function openBigEditor(box: EditableBox) {
    if (!box) return
    target = box
    bigEditor.value = readBox(box)
    bigEditor.original = bigEditor.value
    bigEditor.title = titleFor(box)
    bigEditor.highlightKey = bigEditor.title || box.id || ''
    bigEditor.open = true
}

/** Puts the editor's text into the original box and lets its screen know, like typing would. */
export function applyBigEditor() {
    const box = target
    if (box && bigEditor.value !== bigEditor.original) {
        if (!box.isConnected) {
            // The original box was removed (drawer closed / re-rendered): keep the editor open so nothing is lost.
            alertNormal('원래 입력칸이 화면에서 사라져서 적용할 수 없어요. 전체 복사로 내용을 보관한 뒤 닫아 주세요.')
            return
        }
        writeBoxValue(box, bigEditor.value)
    }
    bigEditor.open = false
    target = null
}

/** Closes without touching the original box. */
export function discardBigEditor() {
    bigEditor.open = false
    target = null
}

/** Back button / close: asks first when there are changes that were not applied. */
export async function requestCloseBigEditor() {
    if (bigEditorChanged() && !(await alertConfirm('바꾼 내용을 적용하지 않고 닫을까요?'))) return
    discardBigEditor()
}

export function bigEditorChanged() {
    return bigEditor.value !== bigEditor.original
}

function advanceCodePointIndex(text: string, index: number): number {
    if (index >= text.length) return text.length + 1
    const code = text.codePointAt(index) ?? 0
    return index + (code > 0xffff ? 2 : 1)
}

function compileQueryRegex(query: string, options: BigEditorFindOptions, globalFlag: boolean): { re: RegExp | null, error: string | null } {
    try {
        const flags = `${globalFlag ? 'g' : ''}${options.caseSensitive ? '' : 'i'}m`
        return { re: new RegExp(query, flags), error: null }
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        return { re: null, error: `정규식 오류: ${msg}` }
    }
}

/**
 * Finds all non-overlapping matches in `text` supporting case-sensitivity (`Aa`) and regex (`.*`).
 * Never throws on malformed regular expressions; returns `error` instead.
 * Zero-length regex matches are skipped safely without infinite loops.
 */
export function findMatchesWithOptions(text: string, query: string, options: BigEditorFindOptions = {}): BigEditorFindResult {
    if (!query) return { matches: [], error: null }

    if (options.regex) {
        const { re, error } = compileQueryRegex(query, options, true)
        if (!re || error) return { matches: [], error }
        const matches: TextRange[] = []
        let m: RegExpExecArray | null
        while ((m = re.exec(text)) !== null) {
            if (m[0].length === 0) {
                const nextIdx = advanceCodePointIndex(text, re.lastIndex)
                if (nextIdx > text.length) break
                re.lastIndex = nextIdx
                continue
            }
            matches.push({ start: m.index, end: m.index + m[0].length })
        }
        return { matches, error: null }
    }

    const matches: TextRange[] = []
    const haystack = options.caseSensitive ? text : text.toLowerCase()
    const needle = options.caseSensitive ? query : query.toLowerCase()
    let index = haystack.indexOf(needle)
    while (index !== -1) {
        matches.push({ start: index, end: index + needle.length })
        index = haystack.indexOf(needle, index + needle.length)
    }
    return { matches, error: null }
}

/**
 * Expands a JS replacement template (`$$`, `$&`, `` $` ``, `$'`, `$1`..`$99`, `$<name>`) for one match,
 * using the match found in the FULL text so lookbehind/lookahead patterns keep their context.
 */
function expandReplacementTemplate(template: string, m: RegExpExecArray, input: string): string {
    const groupCount = m.length - 1
    return template.replace(/\$(\$|&|`|'|\d{1,2}|<[^>]*>)/g, (token, key: string) => {
        if (key === '$') return '$'
        if (key === '&') return m[0]
        if (key === '`') return input.slice(0, m.index)
        if (key === "'") return input.slice(m.index + m[0].length)
        if (key[0] === '<') {
            if (!m.groups) return token
            return m.groups[key.slice(1, -1)] ?? ''
        }
        let n = Number(key)
        if (key.length === 2 && (n > groupCount || n === 0)) {
            const single = Number(key[0])
            if (single >= 1 && single <= groupCount) return (m[single] ?? '') + key[1]
            return token
        }
        if (n < 1 || n > groupCount) return token
        return m[n] ?? ''
    })
}

/** Matches the regex against the whole text starting exactly at `index` (sticky), so context-dependent patterns work. */
function execRegexAt(re: RegExp, text: string, index: number): RegExpExecArray | null {
    const sticky = new RegExp(re.source, re.flags.replace('g', '') + 'y')
    sticky.lastIndex = index
    return sticky.exec(text)
}

/** Replaces a single match range; in regex mode supports capture group references (`$1`, `$&`, etc.). */
export function replaceSingleMatchWithOptions(
    text: string,
    range: TextRange,
    query: string,
    replacement: string,
    options: BigEditorFindOptions = {},
): { text: string, nextCursor: number, error: string | null } {
    let inserted = replacement
    if (options.regex) {
        const { re, error } = compileQueryRegex(query, options, false)
        if (!re || error) return { text, nextCursor: range.end, error }
        const m = execRegexAt(re, text, range.start)
        if (!m || m[0].length !== range.end - range.start) {
            return { text, nextCursor: range.end, error: '일치 위치가 바뀌었어요. 다시 찾아 주세요' }
        }
        inserted = expandReplacementTemplate(replacement, m, text)
    }
    const nextText = text.slice(0, range.start) + inserted + text.slice(range.end)
    return {
        text: nextText,
        nextCursor: range.start + inserted.length,
        error: null,
    }
}

/** Replaces all matches in `text` supporting case-sensitivity (`Aa`) and regex (`.*` with `$1` capture groups). */
export function replaceAllMatchesWithOptions(
    text: string,
    query: string,
    replacement: string,
    options: BigEditorFindOptions = {},
): BigEditorReplaceResult {
    if (!query) return { text, count: 0, error: null }
    const found = findMatchesWithOptions(text, query, options)
    if (found.error) return { text, count: 0, error: found.error }
    if (found.matches.length === 0) return { text, count: 0, error: null }

    let singleRe: RegExp | null = null
    if (options.regex) {
        const compiled = compileQueryRegex(query, options, false)
        if (!compiled.re || compiled.error) return { text, count: 0, error: compiled.error }
        singleRe = compiled.re
    }

    let out = ''
    let last = 0
    for (const range of found.matches) {
        let rep = replacement
        if (singleRe) {
            const m = execRegexAt(singleRe, text, range.start)
            if (m) rep = expandReplacementTemplate(replacement, m, text)
        }
        out += text.slice(last, range.start) + rep
        last = range.end
    }
    return { text: out + text.slice(last), count: found.matches.length, error: null }
}

const EXPAND_BTN_SIZE = 36

/** Shows the expand button on whichever text box has focus. Phones only. */
export function installBigEditorButton() {
    if (!isMobile) return
    const existing = document.querySelector<HTMLButtonElement>('.minirisu-expand-button')
    if (existing) existing.remove()

    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'minirisu-expand-button'
    button.setAttribute('aria-label', '크게 열기')
    button.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg>'
    button.style.display = 'none'
    button.style.width = `${EXPAND_BTN_SIZE}px`
    button.style.height = `${EXPAND_BTN_SIZE}px`
    button.style.minWidth = `${EXPAND_BTN_SIZE}px`
    button.style.minHeight = `${EXPAND_BTN_SIZE}px`
    document.body.appendChild(button)

    let focused: EditableBox | null = null
    const place = () => {
        if (!bigEditorSettings.button || !focused || !focused.isConnected || bigEditor.open) { button.style.display = 'none'; return }
        const rect = focused.getBoundingClientRect()
        if (rect.bottom < 0 || rect.top > window.innerHeight || rect.width < 60) { button.style.display = 'none'; return }
        button.style.display = 'flex'
        button.style.top = `${Math.max(4, rect.top + 4)}px`
        button.style.left = `${Math.min(window.innerWidth - (EXPAND_BTN_SIZE + 4), Math.max(4, rect.right - (EXPAND_BTN_SIZE + 4)))}px`
    }

    // Keep the box focused while the button is pressed, so the keyboard and button stay put.
    button.addEventListener('pointerdown', e => e.preventDefault())
    button.addEventListener('click', () => {
        if (focused) openBigEditor(focused)
        button.style.display = 'none'
    })
    document.addEventListener('focusin', e => {
        const el = e.target as Element
        if (el.closest?.('.minirisu-big-editor')) return
        focused = isEditableBox(el) ? el : null
        place()
    })
    document.addEventListener('focusout', () => {
        // Focus may move straight to another box; check after it settles.
        setTimeout(() => {
            if (!isEditableBox(document.activeElement)) { focused = null; place() }
        }, 0)
    })
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
}
