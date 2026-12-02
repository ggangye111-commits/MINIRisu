/**
 * Android back button for the MINIRisu app.
 *
 * The Android side (MainActivity.kt) never lets the system close the app on back.
 * It calls window.__minirisuBack() instead, and this file decides what back means:
 *   1. close the top open layer (see backNavigation.ts), or
 *   2. when nothing is open, ask before closing the app, save, then close.
 */
import { exit } from '@tauri-apps/plugin-process'
import { language } from 'src/lang'
import { alertConfirm } from '../alert'
import { flushPendingSave } from '../globalApi.svelte'
import { isTauriMobile } from '../platform'
import { sleep } from '../util'
import { handleBackRequest } from './backNavigation'

/** Upper bound for waiting on the last save before closing, so a failing save can't trap the user. */
const EXIT_SAVE_WAIT_MS = 10_000

let askingExit = false

async function askToExit() {
    // While the question is open it is itself a back layer, so a second back press
    // answers "no" through the stack. This flag only blocks a duplicate question.
    if (askingExit) {
        return
    }
    askingExit = true
    try {
        const yes = await alertConfirm(language.exitAppConfirm)
        if (!yes) {
            return
        }
        await Promise.race([flushPendingSave(), sleep(EXIT_SAVE_WAIT_MS)])
        await exit(0)
    } finally {
        askingExit = false
    }
}

export function installAndroidBackHandler() {
    if (!isTauriMobile) {
        return
    }
    ;(window as Window & { __minirisuBack?: () => void }).__minirisuBack = () => {
        if (handleBackRequest()) {
            return
        }
        void askToExit()
    }
}
