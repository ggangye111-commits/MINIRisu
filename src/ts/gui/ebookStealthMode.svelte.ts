/**
 * MINIRisu Outing / E-Book Reader Stealth Mode
 *
 * Turning this on disguises the app as a clean e-book / novel reader (Ridi / Millie paper look):
 * - Warm paper background + ink serif typography, suppressing neon Spark frames, particles, cut-ins, and portraits
 * - Collapses all chat illustrations, Spark photo cards, and inline images into discreet `[첨부 1]` lines
 *   that expand temporarily only when tapped (and fold right back on a second tap), without touching `msg.data`.
 */

const STEALTH_STORAGE_KEY = 'minirisu_ebook_stealth_v1'

function loadInitialStealth(): boolean {
    try {
        if (typeof localStorage === 'undefined') return false
        const raw = localStorage.getItem(STEALTH_STORAGE_KEY)
        if (!raw) return false
        const parsed = JSON.parse(raw)
        return Boolean(parsed?.enabled)
    } catch {
        return false
    }
}

function persistStealth(enabled: boolean): void {
    try {
        if (typeof localStorage === 'undefined') return
        localStorage.setItem(STEALTH_STORAGE_KEY, JSON.stringify({ enabled }))
    } catch {
        // Ignore storage errors
    }
}

export const ebookStealthState = $state({
    enabled: loadInitialStealth(),
})

export function syncEbookStealthRootClass(enabled = ebookStealthState.enabled): void {
    if (typeof document === 'undefined') return
    document.documentElement.classList.toggle('minirisu-ebook-mode', enabled)
}

export function setEbookStealthMode(enabled: boolean): void {
    ebookStealthState.enabled = Boolean(enabled)
    persistStealth(ebookStealthState.enabled)
    syncEbookStealthRootClass(ebookStealthState.enabled)
}

export function toggleEbookStealthMode(): boolean {
    const next = !ebookStealthState.enabled
    setEbookStealthMode(next)
    return next
}

const ATTACHMENT_CONTAINER_SELECTOR = [
    '.x-risu-ssp-image-shell',
    '.ssp-image-shell',
    '.am-image',
    '.x-risu-am-image',
].join(', ')

function isTinyUiImage(img: HTMLImageElement): boolean {
    if (img.hasAttribute('noimage')) return true
    const attrW = Number(img.getAttribute('width') || 0)
    const attrH = Number(img.getAttribute('height') || 0)
    if ((attrW > 0 && attrW <= 24) || (attrH > 0 && attrH <= 24)) return true
    return false
}

export function collectStealthImageTargets(root: HTMLElement): HTMLElement[] {
    const targets: HTMLElement[] = []
    const seen = new Set<HTMLElement>()

    root.querySelectorAll<HTMLElement>(ATTACHMENT_CONTAINER_SELECTOR).forEach((el) => {
        // Skip nested containers if an outer attachment container already wraps it
        let p = el.parentElement
        while (p && p !== root) {
            if (seen.has(p)) return
            p = p.parentElement
        }
        seen.add(el)
        targets.push(el)
    })

    root.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
        if (isTinyUiImage(img)) return
        let p: HTMLElement | null = img
        while (p && p !== root) {
            if (seen.has(p)) return
            p = p.parentElement
        }
        seen.add(img)
        targets.push(img)
    })

    // Keep document order so `[첨부 1]`, `[첨부 2]` match reading flow top-to-bottom
    targets.sort((a, b) => {
        if (a === b) return 0
        const pos = a.compareDocumentPosition(b)
        return (pos & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1
    })

    return targets
}

function updateToggleLabel(btn: HTMLButtonElement, index: number, isOpen: boolean): void {
    btn.setAttribute('data-ebook-att-idx', String(index))
    btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false')
    btn.textContent = isOpen ? `[첨부 ${index} 닫기]` : `[첨부 ${index}]`
}

/**
 * Idempotently folds or restores visual attachments inside a rendered chat bubble DOM.
 * Zero mutation to `msg.data`; removing stealth restores exact original DOM nodes.
 */
export function applyStealthImageFolds(root: HTMLElement | null | undefined, enabled: boolean): void {
    if (!root) return

    if (!enabled) {
        root.querySelectorAll('.ebook-att-toggle').forEach((btn) => btn.remove())
        root.querySelectorAll<HTMLElement>('.ebook-att-target').forEach((el) => {
            el.classList.remove('ebook-att-target', 'ebook-att-folded', 'ebook-att-open')
            el.removeAttribute('data-ebook-att-idx')
        })
        return
    }

    const targets = collectStealthImageTargets(root)
    const targetSet = new Set(targets)

    // Clean up stale toggle buttons if content re-rendered partially
    root.querySelectorAll<HTMLButtonElement>('.ebook-att-toggle').forEach((btn) => {
        const next = btn.nextElementSibling as HTMLElement | null
        if (!next || !targetSet.has(next)) {
            btn.remove()
        }
    })

    targets.forEach((el, i) => {
        const idx = i + 1
        el.classList.add('ebook-att-target')
        el.setAttribute('data-ebook-att-idx', String(idx))
        const isOpen = el.classList.contains('ebook-att-open')
        if (!isOpen) {
            el.classList.add('ebook-att-folded')
        }

        const prev = el.previousElementSibling
        let btn: HTMLButtonElement
        if (prev && prev.classList.contains('ebook-att-toggle')) {
            btn = prev as HTMLButtonElement
        } else {
            btn = root.ownerDocument.createElement('button')
            btn.type = 'button'
            btn.className = 'ebook-att-toggle'
            el.parentNode?.insertBefore(btn, el)
        }
        updateToggleLabel(btn, idx, isOpen)
    })
}

/**
 * Handles clicks inside a chat message while stealth mode is active.
 * Returns `true` if the tap toggled an attachment (so paragraph tap-to-edit should not fire).
 */
export function handleStealthAttachmentTap(target: HTMLElement | null): boolean {
    if (!target || !ebookStealthState.enabled) return false

    const toggleBtn = target.closest<HTMLButtonElement>('.ebook-att-toggle')
    if (toggleBtn) {
        const attEl = toggleBtn.nextElementSibling as HTMLElement | null
        if (attEl && attEl.classList.contains('ebook-att-target')) {
            const idx = Number(toggleBtn.getAttribute('data-ebook-att-idx') || attEl.getAttribute('data-ebook-att-idx') || 1)
            const willOpen = !attEl.classList.contains('ebook-att-open')
            attEl.classList.toggle('ebook-att-open', willOpen)
            attEl.classList.toggle('ebook-att-folded', !willOpen)
            updateToggleLabel(toggleBtn, idx, willOpen)
        }
        return true
    }

    const openTarget = target.closest<HTMLElement>('.ebook-att-target.ebook-att-open')
    if (openTarget) {
        const idx = Number(openTarget.getAttribute('data-ebook-att-idx') || 1)
        openTarget.classList.remove('ebook-att-open')
        openTarget.classList.add('ebook-att-folded')
        const prev = openTarget.previousElementSibling
        if (prev && prev.classList.contains('ebook-att-toggle')) {
            updateToggleLabel(prev as HTMLButtonElement, idx, false)
        }
        return true
    }

    return false
}
