import { describe, expect, it } from 'vitest'

import LrclibApi, { cleanTrackTitle, scoreCandidate } from '../electron/services/lrclib-api.js'

describe('cleanTrackTitle', () => {
    it('strips a remaster suffix', () => {
        expect(cleanTrackTitle('Song (Remastered)')).toBe('Song')
        expect(cleanTrackTitle('Song (2011 Remaster)')).toBe('Song')
        expect(cleanTrackTitle('Song [Remastered Version]')).toBe('Song')
        expect(cleanTrackTitle('Song - Remastered 2011')).toBe('Song')
    })

    it('strips a featuring credit', () => {
        expect(cleanTrackTitle('Song (feat. Someone)')).toBe('Song')
        expect(cleanTrackTitle('Song featuring Someone')).toBe('Song')
        expect(cleanTrackTitle('Song feat Someone')).toBe('Song')
    })

    it('collapses the whitespace left behind', () => {
        expect(cleanTrackTitle('Song   (Remastered)  ')).toBe('Song')
    })

    it('leaves a plain title untouched', () => {
        expect(cleanTrackTitle('Just A Song')).toBe('Just A Song')
    })

    it('tolerates missing input', () => {
        expect(cleanTrackTitle(null)).toBe('')
        expect(cleanTrackTitle(undefined)).toBe('')
    })
})

describe('scoreCandidate', () => {
    const track = {
        name: 'Kindness',
        artists: ['Artist'],
        album: 'Album',
        durationMs: 200_000
    }

    const candidate = (overrides = {}) => ({
        trackName: 'Kindness',
        artistName: 'Artist',
        albumName: 'Album',
        duration: 200,
        syncedLyrics: '[00:01.00]hi',
        ...overrides
    })

    it('scores a perfect match highest', () => {
        const perfect = scoreCandidate(candidate(), track)

        // exact title + artist + album + synced + duration
        expect(perfect).toBe(18)
    })

    it('prefers the candidate with synced lyrics', () => {
        const synced = scoreCandidate(candidate(), track)
        const plain = scoreCandidate(candidate({ syncedLyrics: '' }), track)

        expect(synced).toBeGreaterThan(plain)
    })

    it('prefers the artist and album match', () => {
        const wrongArtist = scoreCandidate(candidate({ artistName: 'Someone' }), track)
        const wrongAlbum = scoreCandidate(candidate({ albumName: 'Other' }), track)

        expect(wrongArtist).toBeLessThan(scoreCandidate(candidate(), track))
        expect(wrongAlbum).toBeLessThan(scoreCandidate(candidate(), track))
    })

    it('rewards a close duration over a distant one', () => {
        const close = scoreCandidate(candidate({ duration: 202 }), track)
        const near = scoreCandidate(candidate({ duration: 205 }), track)
        const far = scoreCandidate(candidate({ duration: 260 }), track)

        expect(close).toBeGreaterThan(near)
        expect(near).toBeGreaterThan(far)
    })

    it('matches a remastered candidate title to the cleaned track title', () => {
        const remaster = scoreCandidate(candidate({ trackName: 'Kindness (Remastered)' }), track)

        // Still scores the title match, because both sides are cleaned.
        expect(remaster).toBeGreaterThan(scoreCandidate(candidate({ trackName: 'Other' }), track))
    })

    it('ignores case when comparing', () => {
        const upperCase = scoreCandidate(
            candidate({ trackName: 'KINDNESS', artistName: 'ARTIST' }),
            track
        )

        expect(upperCase).toBe(scoreCandidate(candidate(), track))
    })

    it('treats punctuation as a separator, not as nothing', () => {
        // 'A.R.T.I.S.T' normalizes to 'a r t i s t', which is not 'artist',
        // so the artist match is lost while the rest still scores.
        const punctuated = scoreCandidate(candidate({ artistName: 'A.R.T.I.S.T' }), track)

        expect(punctuated).toBe(14)
        expect(punctuated).toBeLessThan(scoreCandidate(candidate(), track))
    })

    it('accepts the `name` field as a fallback for the title', () => {
        const named = scoreCandidate(candidate({ trackName: undefined, name: 'Kindness' }), track)

        expect(named).toBe(scoreCandidate(candidate(), track))
    })

    it('does not throw when the candidate has no metadata', () => {
        expect(() => scoreCandidate({}, track)).not.toThrow()
        expect(() => scoreCandidate({}, {})).not.toThrow()
    })

    it('does not throw when the track has no duration', () => {
        expect(() => scoreCandidate(candidate(), { name: 'Kindness' })).not.toThrow()
    })
})

describe('LrclibApi lookup guards', () => {
    it('returns null without a title or artist', async () => {
        const api = new LrclibApi()

        expect(await api.findSyncedLyrics(null)).toBeNull()
        expect(await api.findSyncedLyrics({ artists: ['Artist'] })).toBeNull()
        expect(await api.findSyncedLyrics({ name: 'Song' })).toBeNull()
    })

    it('returns null when a candidate has no synced lyrics', () => {
        const api = new LrclibApi()

        expect(api.toLyricsResult({ syncedLyrics: '' })).toBeNull()
        expect(api.toLyricsResult(null)).toBeNull()
    })

    it('returns null when the synced lyrics parse to nothing', () => {
        const api = new LrclibApi()

        expect(api.toLyricsResult({ syncedLyrics: 'not a lyric file' })).toBeNull()
    })

    it('maps a candidate onto the shared result shape', () => {
        const api = new LrclibApi()
        const result = api.toLyricsResult({
            id: 42,
            trackName: 'Song',
            artistName: 'Artist',
            albumName: 'Album',
            duration: 180,
            syncedLyrics: '[00:01.00]hi'
        })

        expect(result).toEqual({
            source: 'lrclib',
            id: 42,
            trackName: 'Song',
            artistName: 'Artist',
            albumName: 'Album',
            duration: 180,
            lines: [{ timeMs: 1_000, text: 'hi' }]
        })
    })
})
