import { describe, expect, it } from 'vitest'
import { isFestiveSeason } from '../src/utils/festive'

const d = (month: number, day: number) => new Date(2026, month - 1, day, 12)

describe('isFestiveSeason', () => {
    it('couvre du 1er décembre au 6 janvier', () => {
        expect(isFestiveSeason(d(12, 1))).toBe(true)
        expect(isFestiveSeason(d(12, 25))).toBe(true)
        expect(isFestiveSeason(d(12, 31))).toBe(true)
        expect(isFestiveSeason(d(1, 1))).toBe(true)
        expect(isFestiveSeason(d(1, 6))).toBe(true)
    })

    it('exclut le reste de l\'année', () => {
        expect(isFestiveSeason(d(11, 30))).toBe(false)
        expect(isFestiveSeason(d(1, 7))).toBe(false)
        expect(isFestiveSeason(d(7, 14))).toBe(false)
    })
})
