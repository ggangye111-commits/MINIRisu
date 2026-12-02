import { describe, expect, it } from 'vitest'
import { backLayerCount, handleBackRequest, pushBackLayer } from './backNavigation'

describe('backNavigation', () => {
    it('closes the newest layer first and reports when nothing is open', () => {
        const closed: string[] = []
        const removeSettings = pushBackLayer(() => closed.push('settings'))
        const removeAlert = pushBackLayer(() => closed.push('alert'))

        expect(handleBackRequest()).toBe(true)
        expect(closed).toEqual(['alert'])

        // the alert closes itself (unmount) -> settings is on top again
        removeAlert()
        expect(handleBackRequest()).toBe(true)
        expect(closed).toEqual(['alert', 'settings'])

        removeSettings()
        expect(backLayerCount()).toBe(0)
        expect(handleBackRequest()).toBe(false)
    })

    it('removing a lower layer keeps the order of the rest', () => {
        const closed: string[] = []
        const a = pushBackLayer(() => closed.push('a'))
        const b = pushBackLayer(() => closed.push('b'))
        const c = pushBackLayer(() => closed.push('c'))
        b()
        handleBackRequest(); c()
        handleBackRequest(); a()
        expect(closed).toEqual(['c', 'a'])
        a() // removing twice is harmless
        expect(backLayerCount()).toBe(0)
    })
})
