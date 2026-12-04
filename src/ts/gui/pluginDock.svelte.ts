// Plugin buttons pile up in three places (settings menu, side bar, chat ≡ menu) and made them long.
// MINIRisu keeps only the buttons Jeongmin stars in each place; the rest open from one
// "플러그인" button as a grid (src/lib/Others/PluginDockSheet.svelte). Kept on this device.

import { additionalChatMenu, additionalHamburgerMenu, additionalSettingsMenu, type MenuDef } from '../stores.svelte'

export type DockPlace = 'settings' | 'sidebar' | 'chat'

const KEY = 'minirisu_plugin_pins'

export const DOCK_PLACES: Record<DockPlace, { title: string, list: MenuDef[] }> = {
    settings: { title: '설정 메뉴의 플러그인', list: additionalSettingsMenu },
    sidebar: { title: '옆 줄의 플러그인', list: additionalHamburgerMenu },
    chat: { title: '채팅 메뉴의 플러그인', list: additionalChatMenu },
}

/**
 * A button's ids are often made fresh each time a plugin loads, so favorites are remembered by
 * plugin + button name instead.
 */
export const dockKey = (menu: MenuDef) => `${menu.pluginName ?? ''}::${menu.name}`

function load(): Record<DockPlace, string[]> {
    const empty = { settings: [], sidebar: [], chat: [] }
    try {
        const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null')
        if (!saved || typeof saved !== 'object') return empty
        return {
            settings: Array.isArray(saved.settings) ? saved.settings : [],
            sidebar: Array.isArray(saved.sidebar) ? saved.sidebar : [],
            chat: Array.isArray(saved.chat) ? saved.chat : [],
        }
    } catch {
        return empty
    }
}

export const dockPins: Record<DockPlace, string[]> = $state(load())

/** Which place's grid is open (null = closed). */
export const pluginDock = $state({ open: null as DockPlace | null })

function save() {
    try { localStorage.setItem(KEY, JSON.stringify(dockPins)) } catch {}
}

export function isPinned(place: DockPlace, menu: MenuDef) {
    return dockPins[place].includes(dockKey(menu))
}

export function togglePin(place: DockPlace, menu: MenuDef) {
    const key = dockKey(menu)
    const pins = dockPins[place]
    const at = pins.indexOf(key)
    if (at === -1) pins.push(key)
    else pins.splice(at, 1)
    save()
}

/** The starred buttons of a place, in the order they were starred. */
export function pinnedMenus(place: DockPlace, list: MenuDef[]): MenuDef[] {
    const byKey = new Map(list.map(menu => [dockKey(menu), menu]))
    return dockPins[place].map(key => byKey.get(key)).filter((menu): menu is MenuDef => !!menu)
}
