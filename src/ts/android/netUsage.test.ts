// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

const confirmSpy = vi.hoisted(() => vi.fn(async () => false))
vi.mock('../alert', () => ({ alertConfirm: confirmSpy }))

import { confirmBigDownloadOnMobileData, formatBytes, isOnMobileData, readMonthUsage } from './netUsage'

describe('netUsage', () => {
    it('without the Android bridge nothing counts as mobile data and no question is asked', async () => {
        delete (window as any).MINIRisuNetUsage
        expect(isOnMobileData()).toBe(false)
        expect(readMonthUsage()).toBeNull()
        expect(await confirmBigDownloadOnMobileData('x')).toBe(true)
        expect(confirmSpy).not.toHaveBeenCalled()
    })

    it('asks first on mobile data', async () => {
        ;(window as any).MINIRisuNetUsage = {
            isMetered: () => true,
            monthUsage: () => JSON.stringify({ month: '2026-12', mobile: 5 * 1024 * 1024, wifi: 0, since: 0, metered: true }),
        }
        expect(await confirmBigDownloadOnMobileData('빠진 에셋 3장')).toBe(false)
        expect(confirmSpy).toHaveBeenCalledOnce()
        expect(readMonthUsage()?.mobile).toBe(5 * 1024 * 1024)
    })

    it('formats sizes', () => {
        expect(formatBytes(500 * 1024)).toBe('500KB')
        expect(formatBytes(48.24 * 1024 * 1024)).toBe('48.2MB')
        expect(formatBytes(1.5 * 1024 ** 3)).toBe('1.50GB')
    })
})
