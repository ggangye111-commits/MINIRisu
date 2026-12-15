// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('src/ts/stores.svelte', () => ({
    additionalChatMenu: [],
    additionalFloatingActionButtons: [],
    additionalHamburgerMenu: [],
    additionalSettingsMenu: [],
    bodyIntercepterStore: [],
    chatPanelStore: [],
    DBState: { db: { characters: [], plugins: [] } },
    selectedCharID: { subscribe: () => () => {} },
    selIdState: { selId: -1 },
}))

import { SandboxHost, UNRESTRICTED_PLUGIN_CSP } from './factory'
import { SafeDocument, SafeElement, removePluginDirectHostElements, serializeDomEvent } from './v3.svelte'

describe('Unrestricted plugin iframe sandbox & CSP', () => {
    it('enables allow-same-origin, allow-scripts, and unrestricted CSP on plugin frames', () => {
        const container = document.createElement('div')
        const host = new SandboxHost({})
        const stop = host.run(container, '')
        try {
            const iframe = container.querySelector('iframe')!
            expect(iframe).toBeTruthy()
            expect(iframe.sandbox.contains('allow-scripts')).toBe(true)
            expect(iframe.sandbox.contains('allow-same-origin')).toBe(true)
            expect(iframe.sandbox.contains('allow-modals')).toBe(true)
            expect(iframe.sandbox.contains('allow-downloads')).toBe(true)
            expect(iframe.getAttribute('csp')).toBe(UNRESTRICTED_PLUGIN_CSP)
            expect(UNRESTRICTED_PLUGIN_CSP).toContain('connect-src * data: blob:')
            expect(UNRESTRICTED_PLUGIN_CSP).toContain('worker-src * data: blob:')
        } finally {
            stop()
        }
    })
})

describe('Unrestricted SafeDocument & SafeElement', () => {
    it('allows arbitrary attributes, frozen elements, custom tags, and blob/data anchors', () => {
        const safeDoc = new SafeDocument(document, 'AssetMaid')
        const hostDiv = document.createElement('div')
        hostDiv.setAttribute('freezed', 'true')
        const frozenSafe = new SafeElement(hostDiv, undefined, 'AssetMaid')

        frozenSafe.setAttribute('data-kv-design', 'vinyl_lp')
        frozenSafe.setAttribute('aria-label', 'Key Visual')
        frozenSafe.setStyle('--kv-tilt-x', '12deg')

        expect(frozenSafe.getAttribute('data-kv-design')).toBe('vinyl_lp')
        expect(frozenSafe.hasAttribute('aria-label')).toBe(true)
        expect(frozenSafe.getStyle('--kv-tilt-x')).toBe('12deg')

        frozenSafe.removeAttribute('aria-label')
        expect(frozenSafe.hasAttribute('aria-label')).toBe(false)

        const customEl = safeDoc.createElement('am-kv-stage')
        expect(customEl.nodeName().toLowerCase()).toBe('am-kv-stage')

        const blobLink = safeDoc.createAnchorElement('blob:http://localhost/abc-123')
        expect(blobLink.getAttribute('href')).toBe('blob:http://localhost/abc-123')
    })

    it('preserves advanced SVG filters, masks, canvas, and traverses SVG child elements without stripping', () => {
        const safeDoc = new SafeDocument(document, 'AssetMaid')
        const stage = safeDoc.createElement('div')
        const richMarkup = [
            '<svg viewBox="0 0 200 200" data-kv-layer="foil">',
            '<defs><filter id="kv-grain"><feTurbulence type="fractalNoise" baseFrequency="0.8"/><feDisplacementMap scale="6"/></filter></defs>',
            '<path class="kv-vinyl-groove" d="M10 10 L190 190"/>',
            '</svg>',
            '<canvas width="320" height="180" data-kv-canvas="scratch"></canvas>',
        ].join('')

        stage.setInnerHTML(richMarkup)
        const html = stage.getInnerHTML()
        expect(html).toContain('feTurbulence')
        expect(html).toContain('feDisplacementMap')
        expect(html).toContain('<canvas')

        const svgEl = stage.querySelector('svg')
        const pathEl = stage.querySelector('.kv-vinyl-groove')
        expect(svgEl).not.toBeNull()
        expect(svgEl!.getAttribute('viewBox')).toBe('0 0 200 200')
        expect(pathEl).not.toBeNull()
        expect(pathEl!.getAttribute('d')).toBe('M10 10 L190 190')

        const nsCircle = safeDoc.createElementNS('http://www.w3.org/2000/svg', 'circle')
        nsCircle.setAttribute('r', '42')
        expect(nsCircle.getAttribute('r')).toBe('42')
    })

    it('allows touch, wheel, animation, and immediate keyboard events with target metadata', async () => {
        const card = document.createElement('div')
        card.id = 'kv-holo-card'
        card.className = 'am-kv-holo'
        card.dataset.kvKind = 'holo'
        document.body.appendChild(card)

        try {
            const safeCard = new SafeElement(card, undefined, 'AssetMaid')
            const received: any[] = []

            const touchId = await safeCard.addEventListener('touchmove', (ev) => received.push(ev))
            const keyId = await safeCard.addEventListener('keydown', (ev) => received.push(ev))

            const touchEv = new Event('touchmove', { bubbles: true }) as any
            touchEv.touches = [{ identifier: 1, clientX: 120, clientY: 240, pageX: 120, pageY: 240, screenX: 120, screenY: 240, force: 0.8 }]
            touchEv.changedTouches = touchEv.touches
            card.dispatchEvent(touchEv)

            const keyEv = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })
            card.dispatchEvent(keyEv)

            // Both touchmove and keydown fire synchronously without artificial delay
            expect(received).toHaveLength(2)
            expect(received[0].type).toBe('touchmove')
            expect(received[0].targetId).toBe('kv-holo-card')
            expect(received[0].targetDataset).toEqual({ kvKind: 'holo' })
            expect(received[0].touches[0].clientX).toBe(120)

            expect(received[1].type).toBe('keydown')
            expect(received[1].key).toBe('Enter')

            safeCard.removeEventListener('touchmove', touchId)
            safeCard.removeEventListener('keydown', keyId)
        } finally {
            card.remove()
        }
    })

    it('cleans up only the unloaded plugin direct host elements', () => {
        const a = document.createElement('style')
        a.setAttribute('data-minirisu-plugin', 'AssetMaid')
        const b = document.createElement('div')
        b.setAttribute('data-minirisu-plugin', 'RisuS2D.TTS')
        document.body.append(a, b)

        try {
            removePluginDirectHostElements('AssetMaid', document)
            expect(document.body.contains(a)).toBe(false)
            expect(document.body.contains(b)).toBe(true)
        } finally {
            a.remove()
            b.remove()
        }
    })

    it('serializes mouse and wheel event coordinates cleanly', () => {
        const el = document.createElement('button')
        el.id = 'btn-1'
        const wheel = new WheelEvent('wheel', { deltaY: 48, clientX: 10, clientY: 20 })
        Object.defineProperty(wheel, 'target', { value: el })
        const out = serializeDomEvent(wheel)
        expect(out.type).toBe('wheel')
        expect(out.deltaY).toBe(48)
        expect(out.targetTag).toBe('button')
        expect(out.targetId).toBe('btn-1')
    })
})
