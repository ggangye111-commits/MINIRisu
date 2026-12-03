import { relaunch } from '@tauri-apps/plugin-process'
import { isTauriDesktop } from './platform'

/**
 * Restarts the app so it loads its save data from scratch (after a backup is restored, for example).
 *
 * Desktop: relaunches the program.
 * Android/iOS: Tauri's relaunch starts the program file again and exits, which a mobile app
 * cannot do (the MINIRisu app froze with "not responding"). Everything Risu runs lives in the
 * WebView, so reloading the page is the mobile equivalent of a restart.
 */
export async function restartApp() {
    if (isTauriDesktop) {
        await relaunch()
        return
    }
    location.reload()
}
