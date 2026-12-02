/**
 * Back navigation stack.
 *
 * Every screen layer that can be "closed" (a modal, the settings page, a sub menu,
 * the mobile side menu, an open alert...) pushes a close action here while it is
 * on screen, and removes it when it goes away. The newest layer is on top.
 *
 * A back request (the Android back button in the MINIRisu app) closes the top
 * layer only. When no layer is left, the request is reported as unhandled so the
 * caller can decide what to do (ask before leaving the app).
 *
 * Layers register themselves through the <BackLayer> component, so the code that
 * opens a layer and the code that knows how to close it stay in the same place.
 */

type BackEntry = {
    id: number
    onBack: () => void
}

const stack: BackEntry[] = []
let nextId = 0

/**
 * Adds a layer to the top of the stack.
 * @returns a function that removes this layer again (call it when the layer closes).
 */
export function pushBackLayer(onBack: () => void): () => void {
    const entry: BackEntry = { id: nextId++, onBack }
    stack.push(entry)
    return () => {
        const index = stack.findIndex((e) => e.id === entry.id)
        if (index !== -1) {
            stack.splice(index, 1)
        }
    }
}

/**
 * Closes the top layer.
 * @returns true when a layer handled the request, false when nothing is open.
 */
export function handleBackRequest(): boolean {
    const top = stack[stack.length - 1]
    if (!top) {
        return false
    }
    top.onBack()
    return true
}

/** Number of open layers. Used by tests and debugging. */
export function backLayerCount(): number {
    return stack.length
}
