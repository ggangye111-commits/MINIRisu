import { describe, expect, it } from 'vitest'
import { pluginRunSignature, pluginsToStop } from './pluginReloadPlan'

const plugin = (name: string, script = 'x', realArg: Record<string, string> = {}) =>
    ({ name, script, version: '3.0', realArg, arguments: {}, customLink: [], argMeta: {}, enabled: true }) as any

describe('pluginsToStop', () => {
    const running = [plugin('provider-manager'), plugin('spark'), plugin('tts')].map((p) => ({ name: p.name, signature: pluginRunSignature(p) }))

    it('installing a new plugin stops nothing that is already running', () => {
        expect(pluginsToStop(running, [plugin('provider-manager'), plugin('spark'), plugin('tts'), plugin('asset-maid')])).toEqual([])
    })

    it('updating one plugin stops only that plugin', () => {
        expect(pluginsToStop(running, [plugin('provider-manager'), plugin('spark', 'new code'), plugin('tts')])).toEqual(['spark'])
    })

    it('disabling or removing a plugin stops only that plugin', () => {
        expect(pluginsToStop(running, [plugin('provider-manager'), plugin('tts')])).toEqual(['spark'])
    })

    it('a plugin changing its own setting values (setArg) keeps running', () => {
        expect(pluginsToStop(running, [plugin('provider-manager', 'x', { proxy: 'on' }), plugin('spark'), plugin('tts')])).toEqual([])
    })
})
