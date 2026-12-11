// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { daysSinceBackup, recordBackupDone } from './backupRecord'

const DAY = 24 * 60 * 60 * 1000

describe('backupRecord', () => {
    beforeEach(() => localStorage.clear())

    it('counts from the first look when there was never a backup', () => {
        const t0 = 1_800_000_000_000
        expect(daysSinceBackup(t0)).toBe(0)
        expect(daysSinceBackup(t0 + 15 * DAY)).toBe(15)
    })

    it('counts from the last backup', () => {
        const t0 = 1_800_000_000_000
        daysSinceBackup(t0)
        recordBackupDone(t0 + 10 * DAY)
        expect(daysSinceBackup(t0 + 13 * DAY)).toBe(3)
    })
})
