// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
    buildAlphaIntroText,
    buildAlphaLinePool,
    dayOfWeekLines,
    pickAlphaOpeningLine,
    readAndRecordAlphaVisit,
    replyingLines,
    returnLines,
    specialDateLines,
    STREAK_LINES,
    backupReminderLines,
    BACKUP_REMIND_DAYS,
    STREAK_RESET_AT,
} from './alphaLines'

const DAY = 24 * 60 * 60 * 1000
const ctx = (over: Partial<Parameters<typeof buildAlphaLinePool>[0]> = {}) => ({
    now: new Date(2026, 5, 10, 14, 0), // Wed 10 June 2026, 14:00
    who: '정민',
    awayMs: 0,
    replyingNames: [] as string[],
    ...over,
})

describe('alpha lines', () => {
    beforeEach(() => localStorage.clear())

    it('pool has no duplicates and uses the user name', () => {
        const pool = buildAlphaLinePool(ctx())
        expect(new Set(pool).size).toBe(pool.length)
        expect(pool.some((l) => l.includes('정민'))).toBe(true)
        expect(pool.length).toBeGreaterThan(60)
    })

    it('special dates only appear on that day', () => {
        expect(specialDateLines(new Date(2026, 11, 25))).not.toHaveLength(0)
        expect(specialDateLines(new Date(2026, 11, 26))).toHaveLength(0)
    })

    it('Sunday evening has its own lines besides the weekend ones', () => {
        expect(dayOfWeekLines(0, 20).some((l) => l.includes('일요일'))).toBe(true)
        expect(dayOfWeekLines(0, 20).some((l) => l.includes('주말이네'))).toBe(true)
    })

    it('reply lines name the bot', () => {
        expect(replyingLines(['카즈키']).some((l) => l.includes('카즈키'))).toBe(true)
        expect(replyingLines([])).toHaveLength(0)
        expect(replyingLines(['카즈키', '엘리오']).some((l) => l.includes('2명'))).toBe(true)
    })

    it('opening line speaks about a long absence first', () => {
        const line = pickAlphaOpeningLine(ctx({ awayMs: 8 * DAY }), () => 0)
        expect(returnLines(8 * DAY, '정민')).toContain(line)
        expect(returnLines(null, '정민')).toHaveLength(0)
        expect(returnLines(2 * 60 * 60 * 1000, '정민')).toHaveLength(0)
    })

    it('visit record keeps the gap for the whole visit', () => {
        const t0 = 1_000_000_000_000
        expect(readAndRecordAlphaVisit(t0)).toBeNull()
        expect(readAndRecordAlphaVisit(t0 + 4 * DAY)).toBe(4 * DAY)
        // Opening another screen a minute later is the same visit.
        expect(readAndRecordAlphaVisit(t0 + 4 * DAY + 60_000)).toBe(4 * DAY)
        expect(readAndRecordAlphaVisit(t0 + 5 * DAY + 60_000)).toBe(DAY)
    })

    it('streak resets at its last line', () => {
        expect(STREAK_LINES[STREAK_RESET_AT]).toBeTruthy()
    })

    it('intro mentions room and errors when there are some', () => {
        const text = buildAlphaIntroText({ now: new Date(2026, 5, 10, 14), who: '정민', roomName: '카즈키', unseenErrors: 3 }, () => 0)
        expect(text).toContain('카즈키')
        expect(text).toContain('3')
        const calm = buildAlphaIntroText({ now: new Date(2026, 5, 10, 14), who: '정민', roomName: null, unseenErrors: 0 }, () => 0.99)
        expect(calm).not.toContain("''")
    })

    it('reminds about backups only after a while', () => {
        expect(backupReminderLines(BACKUP_REMIND_DAYS - 1)).toHaveLength(0)
        expect(backupReminderLines(null)).toHaveLength(0)
        expect(backupReminderLines(20).some((l) => l.includes('20일'))).toBe(true)
        expect(buildAlphaLinePool(ctx({ daysSinceBackup: 20 }))).toEqual(expect.arrayContaining(backupReminderLines(20)))
    })
})
