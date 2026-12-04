// Big text editor: any text box in the app can be opened full screen.
// On a phone, Risu's text boxes are a few lines tall, which makes long prompts, lorebooks
// and descriptions hard to edit. While a text box has focus, a small "expand" button sits on
// its corner; it opens the same text full screen. "적용" puts the text back into the original
// box through the same input/change events typing would fire, so every screen keeps working
// without changes; "취소" leaves the box as it was.
import { isMobile } from "../platform"
import { alertConfirm } from "../alert"

type EditableBox = HTMLTextAreaElement | HTMLElement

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

function isEditableBox(el: Element | null): el is EditableBox {
    if (!el) return false
    // MINIRisu: never cover the chat input box (or auto-translate input) with the expand button
    if (el.classList.contains('text-input-area') || el.id === 'messageInputTranslate' || el.hasAttribute('data-minirisu-no-big-editor')) {
        return false
    }
    if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled
    return el instanceof HTMLElement && el.isContentEditable && el.getAttribute('role') === 'textbox'
}

function readBox(box: EditableBox) {
    return box instanceof HTMLTextAreaElement ? box.value : (box.textContent ?? '')
}

/** A name for the header: the box's placeholder, or the text of the label just above it. */
function titleFor(box: EditableBox) {
    const placeholder = box.getAttribute('placeholder')
    if (placeholder) return placeholder
    let el: Element | null = box
    for (let depth = 0; el && depth < 4; depth++, el = el.parentElement) {
        const label = el.previousElementSibling
        const text = label?.textContent?.trim()
        if (text && text.length <= 60) return text
    }
    return ''
}

export function openBigEditor(box: EditableBox) {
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
    if (box?.isConnected && bigEditor.value !== bigEditor.original) {
        if (box instanceof HTMLTextAreaElement) box.value = bigEditor.value
        else box.textContent = bigEditor.value
        box.dispatchEvent(new Event('input', { bubbles: true }))
        box.dispatchEvent(new Event('change', { bubbles: true }))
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

/** Shows the expand button on whichever text box has focus. Phones only. */
export function installBigEditorButton() {
    if (!isMobile) return
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'minirisu-expand-button'
    button.setAttribute('aria-label', '크게 열기')
    button.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg>'
    button.style.display = 'none'
    document.body.appendChild(button)

    let focused: EditableBox | null = null
    const place = () => {
        if (!bigEditorSettings.button || !focused || !focused.isConnected || bigEditor.open) { button.style.display = 'none'; return }
        const rect = focused.getBoundingClientRect()
        if (rect.bottom < 0 || rect.top > window.innerHeight || rect.width < 60) { button.style.display = 'none'; return }
        button.style.display = 'flex'
        button.style.top = `${Math.max(4, rect.top + 4)}px`
        button.style.left = `${Math.min(window.innerWidth - 36, rect.right - 36)}px`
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
