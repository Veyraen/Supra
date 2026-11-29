import { describe, expect, it } from 'vitest'

import { isParentheticalOnly, mergeParentheticalLines } from '../electron/services/lyric-merge.js'

const line = (text, extra = {}) => ({ timeMs: 0, text, ...extra })
const words = (text) => ({ timeMs: 0, text, words: [{ startMs: 0, endMs: 100, text }] })

describe('isParentheticalOnly', () => {
    it('accepts text that is entirely inside parentheses', () => {
        expect(isParentheticalOnly('(ooh, ooh)')).toBe(true)
        expect(isParentheticalOnly('(ah) (ah)')).toBe(true)
    })

    it('rejects text with any words outside the parentheses', () => {
        expect(isParentheticalOnly('hello (ooh)')).toBe(false)
        expect(isParentheticalOnly('hello')).toBe(false)
    })

    it('handles full-width parentheses', () => {
        expect(isParentheticalOnly('（啦啦）')).toBe(true)
    })

    it('rejects non-strings and text without parentheses', () => {
        expect(isParentheticalOnly(null)).toBe(false)
        expect(isParentheticalOnly(undefined)).toBe(false)
        expect(isParentheticalOnly('plain line')).toBe(false)
    })
})

describe('mergeParentheticalLines', () => {
    it('merges a lone backing-vocal line into the lyric before it', () => {
        const merged = mergeParentheticalLines([
            line('hold on'),
            line('(ooh)')
        ])

        expect(merged).toHaveLength(1)
        expect(merged[0].text).toBe('hold on (ooh)')
    })

    it('does not merge when the previous line is also parenthetical', () => {
        const merged = mergeParentheticalLines([
            line('hold on'),
            line('(ooh)'),
            line('(ah)')
        ])

        expect(merged).toHaveLength(2)
        expect(merged[1].text).toBe('(ah)')
        expect(merged[1].align).toBe('right')
    })

    it('marks every parenthetical line after the first as right-aligned', () => {
        const merged = mergeParentheticalLines([
            line('hold on'),
            line('(ooh)'),
            line('(ah)'),
            line('(yeah)')
        ])

        expect(merged.map((entry) => entry.align)).toEqual([
            undefined,
            'right',
            'right'
        ])
    })

    it('keeps a parenthetical line with no lyric before it', () => {
        const merged = mergeParentheticalLines([line('(ooh)')])

        expect(merged).toHaveLength(1)
        expect(merged[0].text).toBe('(ooh)')
    })

    it('will not merge into an empty previous line', () => {
        const merged = mergeParentheticalLines([
            line('   '),
            line('(ooh)')
        ])

        expect(merged).toHaveLength(2)
    })

    it('concatenates word timings when both lines are word-timed', () => {
        const merged = mergeParentheticalLines([
            words('hold on'),
            words('(ooh)')
        ])

        expect(merged).toHaveLength(1)
        expect(merged[0].words).toHaveLength(2)
        expect(merged[0].text).toBe('hold on (ooh)')
    })

    it('merges word-timed lines only with word-timed lines', () => {
        const merged = mergeParentheticalLines([
            words('hold on'),
            line('(ooh)')
        ])

        // Different timing shapes stay apart.
        expect(merged).toHaveLength(2)
    })

    it('does not mutate the incoming lines', () => {
        const input = [line('hold on'), line('(ooh)')]
        const snapshot = JSON.parse(JSON.stringify(input))

        mergeParentheticalLines(input)

        expect(input).toEqual(snapshot)
    })

    it('returns the input unchanged when it is not an array', () => {
        expect(mergeParentheticalLines(null)).toBeNull()
        expect(mergeParentheticalLines('nope')).toBe('nope')
    })
})
