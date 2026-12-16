/**
 * MINIRisu Outing / E-Book Reader Stealth Mode
 *
 * Turning this on disguises the app as a clean e-book / novel reader (Ridi / Millie paper look):
 * - Warm paper background + ink serif typography, suppressing neon Spark frames, particles, cut-ins, and portraits
 * - Collapses all chat illustrations, AssetMaid Key Visuals, Spark photo cards, inline images, and status windows
 *   into discreet `[첨부 1]` / `[상태창]` pills that expand temporarily only when tapped (and fold right back
 *   on a second tap), without touching `msg.data`.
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

const STATUS_WINDOW_SELECTOR = [
    '.imh2',
    '.x-risu-imh2',
    '.lb-platform-area',
    '.x-risu-lb-platform-area',
].join(', ')

const ATTACHMENT_CONTAINER_SELECTOR = [
    '.am-illustration-slot',
    '.x-risu-am-illustration-slot',
    '.am-illustration-block',
    '.x-risu-am-illustration-block',
    '.am-generated-image',
    '.x-risu-am-generated-image',
    '.am-kv-image',
    '.x-risu-am-kv-image',
    '[data-am-kv-frame]',
    '.am-image',
    '.x-risu-am-image',
    '.x-risu-ssp-image-shell',
    '.ssp-image-shell',
    STATUS_WINDOW_SELECTOR,
].join(', ')

const IGNORED_HIDDEN_MEDIA_SELECTOR = [
    '.am-illustration-history-sources',
    '.x-risu-am-illustration-history-sources',
    '.am-illustration-history-bank',
    '.x-risu-am-illustration-history-bank',
    '.am-illustration-history-source',
    '.x-risu-am-illustration-history-source',
    '.am-native-asset-suppression',
    '.x-risu-am-native-asset-suppression',
    '.am-illustration-empty',
    '.x-risu-am-illustration-empty',
    '[hidden]',
    '[aria-hidden="true"]',
].join(', ')

function isHiddenOrHistoryNode(el: HTMLElement, root: HTMLElement): boolean {
    if (el.closest(IGNORED_HIDDEN_MEDIA_SELECTOR)) return true
    let cur: HTMLElement | null = el
    while (cur && cur !== root) {
        if (cur.hasAttribute('hidden') || cur.getAttribute('aria-hidden') === 'true') {
            return true
        }
        const inlineStyle = cur.getAttribute('style') || ''
        if (
            !cur.classList.contains('ebook-att-folded') &&
            /(?:^|;)\s*display\s*:\s*none\b/i.test(inlineStyle)
        ) {
            return true
        }
        cur = cur.parentElement
    }
    return false
}

function isStatusWindowElement(el: HTMLElement): boolean {
    return el.matches(STATUS_WINDOW_SELECTOR)
}

function hasRenderableVisualInSlot(el: HTMLElement, root: HTMLElement): boolean {
    if (isStatusWindowElement(el)) return true
    if (
        el.matches(
            '.am-generated-image, .x-risu-am-generated-image, .am-kv-image, .x-risu-am-kv-image, [data-am-kv-frame], .am-image, .x-risu-am-image, .x-risu-ssp-image-shell, .ssp-image-shell'
        )
    ) {
        return true
    }
    // For `.am-illustration-slot` / `.am-illustration-block`, only fold as `[첨부 N]` if it actually holds an image/KV
    if (
        el.querySelector(
            '.am-generated-image, .x-risu-am-generated-image, .am-kv-image, .x-risu-am-kv-image, [data-am-kv-frame], .am-image, .x-risu-am-image'
        )
    ) {
        return true
    }
    const imgs = el.querySelectorAll<HTMLImageElement>('img')
    for (const img of imgs) {
        if (!isTinyUiImage(img) && !isHiddenOrHistoryNode(img, root)) {
            return true
        }
    }
    return false
}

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
        if (isHiddenOrHistoryNode(el, root)) return
        if (!hasRenderableVisualInSlot(el, root)) return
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
        if (isHiddenOrHistoryNode(img, root)) return
        let p: HTMLElement | null = img
        while (p && p !== root) {
            if (seen.has(p)) return
            p = p.parentElement
        }
        seen.add(img)
        targets.push(img)
    })

    // Keep document order so `[첨부 1]`, `[첨부 2]`, `[상태창]` match reading flow top-to-bottom
    targets.sort((a, b) => {
        if (a === b) return 0
        const pos = a.compareDocumentPosition(b)
        return (pos & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1
    })

    return targets
}

function formatToggleText(kind: 'att' | 'status', index: number, totalOfKind: number, isOpen: boolean): string {
    if (kind === 'status') {
        const base = totalOfKind > 1 ? `상태창 ${index}` : '상태창'
        return isOpen ? `[${base} 닫기]` : `[${base}]`
    }
    return isOpen ? `[첨부 ${index} 닫기]` : `[첨부 ${index}]`
}

function updateToggleLabel(
    btn: HTMLButtonElement,
    kind: 'att' | 'status',
    index: number,
    totalOfKind: number,
    isOpen: boolean,
): void {
    btn.setAttribute('data-ebook-att-kind', kind)
    btn.setAttribute('data-ebook-att-idx', String(index))
    btn.setAttribute('data-ebook-att-total', String(totalOfKind))
    btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false')
    btn.textContent = formatToggleText(kind, index, totalOfKind, isOpen)
}

function toggleButtonTarget(toggleBtn: HTMLButtonElement): boolean {
    const attEl = toggleBtn.nextElementSibling as HTMLElement | null
    if (!attEl || !attEl.classList.contains('ebook-att-target')) return false
    const kind = (toggleBtn.getAttribute('data-ebook-att-kind') || attEl.getAttribute('data-ebook-att-kind') || 'att') as
        | 'att'
        | 'status'
    const idx = Number(toggleBtn.getAttribute('data-ebook-att-idx') || attEl.getAttribute('data-ebook-att-idx') || 1)
    const total = Number(toggleBtn.getAttribute('data-ebook-att-total') || 1)
    const willOpen = !attEl.classList.contains('ebook-att-open')
    attEl.classList.toggle('ebook-att-open', willOpen)
    attEl.classList.toggle('ebook-att-folded', !willOpen)
    updateToggleLabel(toggleBtn, kind, idx, total, willOpen)
    return true
}

const activeApplyRoots = new WeakSet<HTMLElement>()
const activeObservers = new WeakMap<HTMLElement, MutationObserver>()

/**
 * Idempotently folds or restores visual attachments inside a rendered chat bubble DOM.
 * Zero mutation to `msg.data`; removing stealth restores exact original DOM nodes.
 */
export function applyStealthImageFolds(root: HTMLElement | null | undefined, enabled: boolean): void {
    if (!root || activeApplyRoots.has(root)) return
    activeApplyRoots.add(root)

    try {
        if (!enabled) {
            root.querySelectorAll('.ebook-att-toggle').forEach((btn) => btn.remove())
            root.querySelectorAll<HTMLElement>('.ebook-att-target').forEach((el) => {
                el.classList.remove('ebook-att-target', 'ebook-att-folded', 'ebook-att-open', 'ebook-att-status')
                el.removeAttribute('data-ebook-att-idx')
                el.removeAttribute('data-ebook-att-kind')
            })
            return
        }

        const targets = collectStealthImageTargets(root)
        const targetSet = new Set(targets)

        // Clean up stale toggle buttons if AssetMaid or Spark upgraded inner nodes
        root.querySelectorAll<HTMLButtonElement>('.ebook-att-toggle').forEach((btn) => {
            const next = btn.nextElementSibling as HTMLElement | null
            if (!next || !targetSet.has(next)) {
                btn.remove()
            }
        })

        // Clean up previous `.ebook-att-target` markers on inner elements that are now wrapped by an outer KV/slot
        root.querySelectorAll<HTMLElement>('.ebook-att-target').forEach((el) => {
            if (!targetSet.has(el)) {
                el.classList.remove('ebook-att-target', 'ebook-att-folded', 'ebook-att-open', 'ebook-att-status')
                el.removeAttribute('data-ebook-att-idx')
                el.removeAttribute('data-ebook-att-kind')
            }
        })

        const totalStatus = targets.filter((el) => isStatusWindowElement(el)).length
        const totalAtt = targets.length - totalStatus
        let attCounter = 0
        let statusCounter = 0

        targets.forEach((el) => {
            const isStatus = isStatusWindowElement(el)
            const kind: 'att' | 'status' = isStatus ? 'status' : 'att'
            const idx = isStatus ? ++statusCounter : ++attCounter
            const totalOfKind = isStatus ? totalStatus : totalAtt

            el.classList.add('ebook-att-target')
            el.classList.toggle('ebook-att-status', isStatus)
            el.setAttribute('data-ebook-att-kind', kind)
            el.setAttribute('data-ebook-att-idx', String(idx))
            const isOpen = el.classList.contains('ebook-att-open')
            if (!isOpen) {
                el.classList.add('ebook-att-folded')
            } else {
                el.classList.remove('ebook-att-folded')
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
            if (!(btn as any).__minirisuStealthBound) {
                ;(btn as any).__minirisuStealthBound = true
                btn.addEventListener('click', (ev) => {
                    if (!ebookStealthState.enabled) return
                    ev.preventDefault()
                    ev.stopPropagation()
                    toggleButtonTarget(btn)
                })
            }
            updateToggleLabel(btn, kind, idx, totalOfKind, isOpen)
        })
    } finally {
        activeObservers.get(root)?.takeRecords()
        activeApplyRoots.delete(root)
    }
}

/**
 * Watches a chat message container for asynchronous DOM upgrades (e.g. AssetMaid hydrating
 * `.am-image` into `.am-generated-image` Key Visual cards after initial mount) and immediately folds them.
 */
export function observeStealthImageFolds(root: HTMLElement): () => void {
    if (typeof MutationObserver === 'undefined') return () => {}
    let rafId: number | null = null
    let timerId: ReturnType<typeof setTimeout> | null = null

    const scheduleSync = () => {
        if (!ebookStealthState.enabled || activeApplyRoots.has(root)) return
        if (rafId !== null || timerId !== null) return
        const flush = () => {
            rafId = null
            timerId = null
            if (ebookStealthState.enabled) {
                applyStealthImageFolds(root, true)
            }
        }
        if (typeof requestAnimationFrame === 'function') {
            rafId = requestAnimationFrame(flush)
        } else {
            timerId = setTimeout(flush, 16)
        }
    }

    const observer = new MutationObserver((records) => {
        if (!ebookStealthState.enabled || activeApplyRoots.has(root)) return
        for (const rec of records) {
            if (rec.type === 'childList') {
                const changedNodes = [...rec.addedNodes, ...rec.removedNodes]
                const onlyOurButtons =
                    changedNodes.length > 0 &&
                    changedNodes.every(
                        (n) => n instanceof HTMLElement && n.classList.contains('ebook-att-toggle'),
                    )
                if (!onlyOurButtons) {
                    scheduleSync()
                    return
                }
            } else if (rec.type === 'attributes') {
                const attr = rec.attributeName
                if (attr && !attr.startsWith('data-ebook-att') && attr !== 'aria-expanded') {
                    const targetEl = rec.target as HTMLElement
                    if (!targetEl.classList?.contains('ebook-att-toggle')) {
                        scheduleSync()
                        return
                    }
                }
            }
        }
    })

    observer.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'data-am-kv-frame', 'hidden'],
    })
    activeObservers.set(root, observer)

    return () => {
        observer.disconnect()
        if (activeObservers.get(root) === observer) {
            activeObservers.delete(root)
        }
        if (rafId !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
        if (timerId !== null) clearTimeout(timerId)
    }
}

/**
 * Handles clicks inside a chat message while stealth mode is active.
 * Returns `true` if the tap toggled an attachment (so paragraph tap-to-edit should not fire).
 */
export function handleStealthAttachmentTap(target: HTMLElement | null): boolean {
    if (!target || !ebookStealthState.enabled) return false

    const toggleBtn = target.closest<HTMLButtonElement>('.ebook-att-toggle')
    if (toggleBtn) {
        toggleButtonTarget(toggleBtn)
        return true
    }

    const openTarget = target.closest<HTMLElement>('.ebook-att-target.ebook-att-open')
    if (openTarget) {
        // Allow interactive chips / revision arrows / details inside an opened card or status window to work
        if (
            target.closest(
                '.am-kv__chip, .x-risu-am-kv__chip, .am-illustration-revision-action, .x-risu-am-illustration-revision-action, summary, details, a, button, input, select, textarea',
            )
        ) {
            return false
        }
        const prev = openTarget.previousElementSibling
        if (prev && prev.classList.contains('ebook-att-toggle')) {
            toggleButtonTarget(prev as HTMLButtonElement)
        } else {
            openTarget.classList.remove('ebook-att-open')
            openTarget.classList.add('ebook-att-folded')
        }
        return true
    }

    return false
}
