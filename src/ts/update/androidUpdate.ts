/**
 * In-app updates for the MINIRisu Android app.
 *
 * New versions are published by GitHub Actions (.github/workflows/android-release.yml)
 * as releases tagged `android-v<version>` with the APK attached. This file reads the
 * latest release, compares it with the installed app version, and hands the download
 * to the Android side (MainActivity.Updater), which downloads with the system download
 * manager and opens the installer.
 */
import { getVersion } from '@tauri-apps/api/app'
import { confirmBigDownloadOnMobileData, formatBytes } from '../android/netUsage'
import { language } from 'src/lang'
import { alertConfirm, alertError, alertNormal, alertToast } from '../alert'
import { isTauriMobile } from '../platform'

/** Tag prefix the release workflow uses; the rest of the tag is the app version. */
export const ANDROID_RELEASE_TAG_PREFIX = 'android-v'
/** A version the user said "not now" to at startup. Manual checks ignore it. */
const SKIPPED_VERSION_KEY = 'minirisu_update_skipped_version'

type NativeUpdater = {
    getUpdateRepo(): string
    downloadAndInstall(url: string, fileName: string): string
}

type GitHubRelease = {
    tag_name: string
    name: string | null
    body: string | null
    assets: { name: string, browser_download_url: string, size?: number }[]
}

function nativeUpdater(): NativeUpdater | null {
    return (window as Window & { MINIRisuUpdater?: NativeUpdater }).MINIRisuUpdater ?? null
}

/** Parses "1.2.3" into numbers. Returns null for anything else. */
export function parseVersion(version: string): [number, number, number] | null {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim())
    if (!match) {
        return null
    }
    return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** True when `candidate` is a strictly newer version than `current`. */
export function isNewerVersion(candidate: string, current: string): boolean {
    const a = parseVersion(candidate)
    const b = parseVersion(current)
    if (!a || !b) {
        return false
    }
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) {
            return a[i] > b[i]
        }
    }
    return false
}

/** Version in a release tag, e.g. "android-v0.3.0" -> "0.3.0". Null for other tags. */
export function versionFromTag(tag: string): string | null {
    if (!tag.startsWith(ANDROID_RELEASE_TAG_PREFIX)) {
        return null
    }
    const version = tag.slice(ANDROID_RELEASE_TAG_PREFIX.length)
    return parseVersion(version) ? version : null
}

async function fetchLatestRelease(repo: string): Promise<GitHubRelease> {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json' },
    })
    if (!res.ok) {
        throw new Error(`GitHub ${res.status}`)
    }
    return await res.json() as GitHubRelease
}

let listening = false
function listenForNativeEvents() {
    if (listening) {
        return
    }
    listening = true
    ;(window as Window & { __minirisuUpdateEvent?: (type: string) => void }).__minirisuUpdateEvent = (type) => {
        if (type === 'failed') {
            alertError(language.appUpdateFailed)
        }
        // 'installing': the Android installer screen takes over from here.
    }
}

/**
 * Checks GitHub for a newer app version and offers to install it.
 * @param manual true when the user pressed the button: also reports "already latest" and errors,
 *               and asks again even for a version skipped before.
 */
export async function checkAndroidUpdate(manual: boolean) {
    const updater = nativeUpdater()
    if (!isTauriMobile || !updater) {
        return
    }
    listenForNativeEvents()

    try {
        const current = await getVersion()
        const release = await fetchLatestRelease(updater.getUpdateRepo())
        const latest = versionFromTag(release.tag_name)
        const apk = release.assets.find((asset) => asset.name.endsWith('.apk'))

        if (!latest || !apk || !isNewerVersion(latest, current)) {
            if (manual) {
                alertNormal(language.appUpdateLatest.replace('{version}', current))
            }
            return
        }
        if (!manual && localStorage.getItem(SKIPPED_VERSION_KEY) === latest) {
            return
        }

        const notes = (release.body ?? '').trim()
        const question = language.appUpdateAvailable
            .replace('{latest}', latest)
            .replace('{current}', current)
            + (notes ? `\n\n${notes}` : '')
        if (!await alertConfirm(question)) {
            localStorage.setItem(SKIPPED_VERSION_KEY, latest)
            return
        }

        const sizeNote = apk.size ? ` ${formatBytes(apk.size)}` : ''
        if (!await confirmBigDownloadOnMobileData(`앱 업데이트${sizeNote}`)) {
            return
        }

        if (updater.downloadAndInstall(apk.browser_download_url, apk.name) !== 'started') {
            alertError(language.appUpdateFailed)
            return
        }
        alertToast(language.appUpdateDownloading)
    } catch (error) {
        if (manual) {
            alertError(`${language.appUpdateFailed}\n${error}`)
        } else {
            console.error('[MINIRisu update]', error)
        }
    }
}
