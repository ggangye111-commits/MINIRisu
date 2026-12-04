export const imageQuickZoom = $state({
    open: false,
    src: '',
    suggestedName: '',
})

export function openImageQuickZoom(src: string, suggestedName = '') {
    if (!src) return
    imageQuickZoom.src = src
    imageQuickZoom.suggestedName = suggestedName
    imageQuickZoom.open = true
}

export function closeImageQuickZoom() {
    imageQuickZoom.open = false
    imageQuickZoom.src = ''
    imageQuickZoom.suggestedName = ''
}
