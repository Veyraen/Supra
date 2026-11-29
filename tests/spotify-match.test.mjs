import { describe, expect, it } from 'vitest'

const { pickBestMatch, normalizeMatchText } = require('../electron/services/spotify-api.js')

function track(overrides = {}) {
    return {
        id: 'id-1',
        name: 'Kindness',
        artists: [{ name: 'Artist' }],
        duration_ms: 200_000,
        ...overrides
    }
}

describe('normalizeMatchText', () => {
    it('lowercases and strips punctuation', () => {
        expect(normalizeMatchText("Don't Stop Me Now!")).toBe('don t stop me now')
    })

    it('treats a missing value as empty', () => {
        expect(normalizeMatchText(null)).toBe('')
        expect(normalizeMatchText(undefined)).toBe('')
    })
})

describe('pickBestMatch', () => {
    it('takes an exact title and artist match', () => {
        const result = pickBestMatch([track()], {
            name: 'Kindness',
            artist: 'Artist',
            durationMs: 200_000
        })

        expect(result.id).toBe('id-1')
    })

    it('ignores case and punctuation differences', () => {
        const result = pickBestMatch(
            [track({ name: 'THE KINDNESS!!' })],
            { name: 'the kindness', artist: 'Artist', durationMs: 200_000 }
        )

        expect(result).not.toBeNull()
    })

    it('rejects a different title outright', () => {
        const result = pickBestMatch(
            [track({ name: 'Something Else' })],
            { name: 'Kindness', artist: 'Artist', durationMs: 200_000 }
        )

        expect(result).toBeNull()
    })

    it('rejects a wrong artist', () => {
        const result = pickBestMatch(
            [track({ artists: [{ name: 'Someone Else' }] })],
            { name: 'Kindness', artist: 'Artist', durationMs: 200_000 }
        )

        expect(result).toBeNull()
    })

    it('rejects a version whose length is far off', () => {
        const result = pickBestMatch(
            [track({ duration_ms: 500_000 })],
            { name: 'Kindness', artist: 'Artist', durationMs: 200_000 }
        )

        expect(result).toBeNull()
    })

    it('prefers the closest length when several titles match', () => {
        const result = pickBestMatch(
            [
                track({ id: 'live', duration_ms: 280_000 }),
                track({ id: 'studio', duration_ms: 201_000 })
            ],
            { name: 'Kindness', artist: 'Artist', durationMs: 200_000 }
        )

        expect(result.id).toBe('studio')
    })

    it('accepts a match when no duration is known', () => {
        const result = pickBestMatch([track()], {
            name: 'Kindness',
            artist: 'Artist'
        })

        expect(result).not.toBeNull()
    })

    it('accepts a match when no artist is known', () => {
        const result = pickBestMatch([track()], { name: 'Kindness' })

        expect(result).not.toBeNull()
    })

    it('returns null for an empty candidate list', () => {
        expect(pickBestMatch([], { name: 'Kindness' })).toBeNull()
    })

    it('skips candidates with no id', () => {
        const result = pickBestMatch([track({ id: null })], { name: 'Kindness' })

        expect(result).toBeNull()
    })

    it('skips candidates that are not objects', () => {
        expect(pickBestMatch([null, undefined], { name: 'Kindness' })).toBeNull()
    })

    it('matches when the track artist is contained in a longer credit', () => {
        const result = pickBestMatch(
            [track({ artists: [{ name: 'Artist feat. Someone' }] })],
            { name: 'Kindness', artist: 'Artist', durationMs: 200_000 }
        )

        expect(result).not.toBeNull()
    })
})
