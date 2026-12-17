// Full-screen MINIRisu tool windows, opened from Settings → MINIRisu and shown in App.svelte.
export const minirisuPanels = $state({
    devConsole: false,
    botManager: false,
    storageViewer: false,
    executionOrder: false,
    assetGod: false,
    organizeGod: false,
    assetGodContext: null as Record<string, any> | null,
    organizeGodContext: null as Record<string, any> | null,
    sparkTheme: false,
    alphaChat: false,
})

export function openAssetGodFullscreen(ctx?: Record<string, any> | null) {
    minirisuPanels.assetGodContext = ctx ?? null
    minirisuPanels.assetGod = true
}

export function openOrganizeGodFullscreen(ctx?: Record<string, any> | null) {
    minirisuPanels.organizeGodContext = ctx ?? null
    minirisuPanels.organizeGod = true
}
