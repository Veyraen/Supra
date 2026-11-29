import { describe, expect, it } from 'vitest'

import { parseLrc, parseTimestamp } from '../electron/services/lrc-parser.js'

describe('parseTimestamp', () => {
    it('reads minutes, seconds and centiseconds', () => {
        expect(parseTimestamp('1:02.50')).toBe(62_500)
    })

    it('pads fractional seconds to milliseconds', () => {
        expect(parseTimestamp('0:01.5')).toBe(1_500)
        expect(parseTimestamp('0:01.05')).toBe(1_050)
    })

    it('accepts three-digit fractions', () => {
        expect(parseTimestamp('2:03.456')).toBe(123_456)
    })

    it('treats a missing fraction as zero', () => {
        expect(parseTimestamp('1:30')).toBe(90_000)
    })

    it('rejects a fraction longer than three digits', () => {
        // The anchored pattern only accepts up to three fractional digits.
        expect(parseTimestamp('0:00.9999')).toBeNull()
    })

    it('rejects anything that is not a timestamp', () => {
        expect(parseTimestamp('nonsense')).toBeNull()
        expect(parseTimestamp('1:2.000')).toBeNull()
        expect(parseTimestamp('')).toBeNull()
    })
})

describe('parseLrc', () => {
    it('parses a simple lyric file', () => {
        const lines = parseLrc('[00:01.00]first\n[00:02.50]second')

        expect(lines).toEqual([
            { timeMs: 1_000, text: 'first' },
            { timeMs: 2_500, text: 'second' }
        ])
    })

    it('expands a line that carries several timestamps', () => {
        const lines = parseLrc('[00:01.00][00:10.00]repeated')

        expect(lines).toEqual([
            { timeMs: 1_000, text: 'repeated' },
            { timeMs: 10_000, text: 'repeated' }
        ])
    })

    it('sorts out-of-order lines', () => {
        const lines = parseLrc('[00:05.00]late\n[00:01.00]early')

        expect(lines.map((line) => line.text)).toEqual(['early', 'late'])
    })

    it('drops lines with no timestamp and blank lyric text', () => {
        const lines = parseLrc('[ar:Artist]\n[00:01.00]\n[00:02.00]real')

        expect(lines).toEqual([{ timeMs: 2_000, text: 'real' }])
    })

    it('strips metadata tags that sit next to the lyric', () => {
        const lines = parseLrc('[00:01.00][au:Someone]hello')

        expect(lines).toEqual([{ timeMs: 1_000, text: 'hello' }])
    })

    it('handles CRLF line endings', () => {
        const lines = parseLrc('[00:01.00]first\r\n[00:02.00]second')

        expect(lines.map((line) => line.text)).toEqual(['first', 'second'])
    })

    it('returns an empty list for non-string input', () => {
        expect(parseLrc(null)).toEqual([])
        expect(parseLrc(undefined)).toEqual([])
        expect(parseLrc(42)).toEqual([])
    })
})
