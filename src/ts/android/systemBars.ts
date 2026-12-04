// MINIRisu Android: paint the phone's status bar (top) and navigation bar (bottom) with the
// color the page actually shows at that edge. Android's own default (purple top, white bottom)
// knows nothing about Risu's theme, custom CSS or theme plugins, so it looked out of place.

interface SystemBarsBridge {
    setColors(top: string, bottom: string): void
}

declare global {
    interface Window {
        MINIRisuSystemBars?: SystemBarsBridge
    }
}

type RGBA = [number, number, number, number]

// Any CSS color (rgb, hex, oklch from Tailwind 4, color-mix...) -> rgba, by letting a canvas paint it.
let probe: CanvasRenderingContext2D | null = null
function toRGBA(cssColor: string): RGBA | null {
    if (!cssColor) return null
    probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    if (!probe) return null
    probe.clearRect(0, 0, 1, 1)
    probe.fillStyle = '#00000000'
    probe.fillStyle = cssColor
    probe.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data
    return [r, g, b, a / 255]
}

function themeBackground(): RGBA {
    const theme = getComputedStyle(document.documentElement).getPropertyValue('--risu-theme-bgcolor').trim()
    const color = toRGBA(theme)
    return color && color[3] > 0 ? [color[0], color[1], color[2], 1] : [0, 0, 0, 1]
}

/** The color a person sees at point (x, y): see-through backgrounds blended over what is behind them. */
function colorAt(x: number, y: number): RGBA {
    const layers: RGBA[] = []
    let el: Element | null = document.elementFromPoint(x, y)
    while (el) {
        const color = toRGBA(getComputedStyle(el).backgroundColor)
        if (color && color[3] > 0) {
            layers.push(color)
            if (color[3] >= 1) break
        }
        el = el.parentElement
    }
    let result = layers.length && layers[layers.length - 1][3] >= 1 ? layers.pop()! : themeBackground()
    for (let i = layers.length - 1; i >= 0; i--) {
        const [r, g, b, a] = layers[i]
        result = [r * a + result[0] * (1 - a), g * a + result[1] * (1 - a), b * a + result[2] * (1 - a), 1]
    }
    return result
}

function toHex([r, g, b]: RGBA) {
    return '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('')
}

export function installSystemBarSync() {
    const bridge = window.MINIRisuSystemBars
    if (!bridge) return
    let last = ''
    let timer: ReturnType<typeof setTimeout> | null = null
    const update = () => {
        timer = null
        const x = Math.floor(window.innerWidth / 2)
        const top = toHex(colorAt(x, 1))
        const bottom = toHex(colorAt(x, window.innerHeight - 2))
        const key = top + bottom
        if (key === last) return
        last = key
        bridge.setColors(top, bottom)
    }
    // Screens, themes and plugin overlays all change the page, so look again shortly after any change.
    const schedule = () => { timer ??= setTimeout(update, 250) }
    new MutationObserver(schedule).observe(document.documentElement, { attributes: true, childList: true, subtree: true })
    window.addEventListener('resize', schedule)
    update()
}
