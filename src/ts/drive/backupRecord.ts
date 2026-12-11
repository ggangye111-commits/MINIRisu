// MINIRisu: when the last local backup (.bin) was made, so A can remind Jeongmin when it has been a while.
// Only the time is kept (localStorage, this device). Nothing is backed up automatically: she decided against
// automatic backups (phone storage), so a gentle reminder is all there is.

const LAST_BACKUP_KEY = 'minirisu_last_backup_at_v1'
/** Set the first time there is no backup record, so an update does not greet her with "you never backed up". */
const COUNT_FROM_KEY = 'minirisu_backup_count_from_v1'

const DAY = 24 * 60 * 60 * 1000

export function recordBackupDone(now = Date.now()): void {
    try {
        localStorage.setItem(LAST_BACKUP_KEY, String(now))
    } catch {
        // storage unavailable: no reminder later, nothing else breaks
    }
}

/** Whole days since the last backup (or since counting began when there is none); null when storage is unavailable. */
export function daysSinceBackup(now = Date.now()): number | null {
    try {
        let from = Number(localStorage.getItem(LAST_BACKUP_KEY) ?? '')
        if (!from) {
            from = Number(localStorage.getItem(COUNT_FROM_KEY) ?? '')
            if (!from) {
                localStorage.setItem(COUNT_FROM_KEY, String(now))
                from = now
            }
        }
        return Math.max(0, Math.floor((now - from) / DAY))
    } catch {
        return null
    }
}
