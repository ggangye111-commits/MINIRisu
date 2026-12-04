// MINIRisu: which V3 plugins to stop when the plugin list changes.
//
// Installing, updating, enabling, disabling or removing one plugin calls loadPlugins(). It used to stop and
// restart every plugin, which cut replies streaming through a provider plugin (e.g. Provider Manager) and reset
// every plugin's state. Now only plugins whose source changed, or that are gone/disabled, are stopped; the rest
// keep running, and executePluginV3 starts whatever is not running.

import type { RisuPlugin } from '../plugins.svelte'

/**
 * What a running plugin was started from. Same signature = same plugin, keep it running.
 * Argument values (realArg) are left out on purpose: plugins read them live with getArg, and some plugins
 * (Provider Manager, memory_note) change their own values with setArg while running — counting them would
 * restart those plugins on the next unrelated plugin install and cut the reply again.
 */
export function pluginRunSignature(plugin: RisuPlugin): string {
    return JSON.stringify([plugin.version, plugin.script, plugin.arguments ?? null, plugin.allowedIPC ?? null])
}

/** Names of running plugins to stop so that the running set matches `wanted` (the enabled plugins). */
export function pluginsToStop(running: { name: string; signature: string }[], wanted: RisuPlugin[]): string[] {
    const next = new Map(wanted.map((plugin) => [plugin.name, plugin]))
    return running
        .filter((instance) => {
            const plugin = next.get(instance.name)
            return !plugin || instance.signature !== pluginRunSignature(plugin)
        })
        .map((instance) => instance.name)
}
