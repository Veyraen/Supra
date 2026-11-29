import { describe, expect, it } from 'vitest'

import SmtcSource from '../electron/services/smtc-source.js'

// The helper streams JSON lines on stdout; these tests drive handleLine
// directly, which is the seam between the PowerShell helper and the app.
function createSource() {
    return new SmtcSource({ appFilter: 'spotify' })
}

function stateLine(key, overrides = {}) {
    return JSON.stringify({
        type: 'state',
        session: true,
        app: 'Spotify.exe',
        key,
        title: 'Title',
        artist: 'Artist',
        album: 'Album',
        playing: true,
        positionMs: 1000,
        durationMs: 200_000,
        sampledAt: Date.now(),
        ...overrides
    })
}

function artLine(key, dataUrl = 'data:image/jpeg;base64,AAAA') {
    return JSON.stringify({ type: 'art', key, dataUrl })
}

describe('SmtcSource.handleLine', () => {
    it('ignores a line that is not JSON', () => {
        const source = createSource()

        expect(source.handleLine('not json')).toBe(false)
        expect(source.snapshot).toBeNull()
    })

    it('tolerates valid JSON that carries no known message type', () => {
        const source = createSource()

        // It parses, so handleLine reports it as consumed...
        expect(source.handleLine(JSON.stringify({ type: 'unknown' }))).toBe(true)
        // ...but it must not be mistaken for state or artwork.
        expect(source.snapshot).toBeNull()
        expect(source.art.size).toBe(0)
    })

    it('stores a state snapshot', () => {
        const source = createSource()

        expect(source.handleLine(stateLine('A|T|200'))).toBe(true)
        expect(source.snapshot.title).toBe('Title')
        expect(source.snapshot.key).toBe('A|T|200')
    })

    it('strips a leading byte-order mark before parsing', () => {
        const source = createSource()

        expect(source.handleLine('\uFEFF' + stateLine('A|T|200'))).toBe(true)
        expect(source.snapshot.title).toBe('Title')
    })

    it('records when a track key was first seen', () => {
        const source = createSource()

        source.handleLine(stateLine('A|T|200'))

        expect(source.keySeenAt.has('A|T|200')).toBe(true)
    })

    it('does not move the seen-at time when the same key repeats', () => {
        const source = createSource()

        source.handleLine(stateLine('A|T|200'))
        const first = source.keySeenAt.get('A|T|200')

        source.handleLine(stateLine('A|T|200', { positionMs: 5000 }))

        expect(source.keySeenAt.get('A|T|200')).toBe(first)
    })

    it('caches artwork against the track key', () => {
        const source = createSource()

        source.handleLine(stateLine('A|T|200'))
        source.handleLine(artLine('A|T|200'))

        expect(source.art.get('A|T|200')).toBe('data:image/jpeg;base64,AAAA')
    })

    it('lets a later artwork payload replace the cached one', () => {
        const source = createSource()

        source.handleLine(stateLine('A|T|200'))
        source.handleLine(artLine('A|T|200', 'data:image/jpeg;base64,PLACEHOLDER'))
        source.handleLine(artLine('A|T|200', 'data:image/jpeg;base64,REAL'))

        expect(source.art.get('A|T|200')).toBe('data:image/jpeg;base64,REAL')
    })

    it('ignores artwork with no key', () => {
        const source = createSource()

        expect(
            source.handleLine(JSON.stringify({ type: 'art', dataUrl: 'data:,' }))
        ).toBe(true)
        expect(source.art.size).toBe(0)
    })

    it('ignores artwork with no payload', () => {
        const source = createSource()

        source.handleLine(JSON.stringify({ type: 'art', key: 'A|T|200' }))

        expect(source.art.size).toBe(0)
    })

    it('records a helper error without throwing', () => {
        const source = createSource()

        expect(
            source.handleLine(JSON.stringify({ type: 'error', message: 'boom' }))
        ).toBe(true)
        expect(source.lastError).toBe('boom')
    })

    it('caps how many covers it keeps', () => {
        const source = createSource()

        for (let i = 0; i < 20; i += 1) {
            source.handleLine(artLine(`key-${i}`))
        }

        expect(source.art.size).toBeLessThanOrEqual(12)
        // The most recent cover survives; the oldest does not.
        expect(source.art.has('key-19')).toBe(true)
        expect(source.art.has('key-0')).toBe(false)
    })
})

describe('SmtcSource.getPlaybackState', () => {
    it('reports an empty state with no snapshot', async () => {
        const source = createSource()

        const state = await source.getPlaybackState()

        expect(state.connected).toBe(true)
        expect(state.isPlaying).toBe(false)
        expect(state.track).toBeNull()
    })

    it('reports an empty state when there is no session', async () => {
        const source = createSource()
        source.handleLine(JSON.stringify({ type: 'state', session: false }))

        const state = await source.getPlaybackState()

        expect(state.track).toBeNull()
    })

    it('maps the snapshot onto the shared track shape', async () => {
        const source = createSource()
        source.handleLine(stateLine('Artist|Title|Album|200'))
        source.handleLine(artLine('Artist|Title|Album|200'))

        const state = await source.getPlaybackState()

        expect(state.isPlaying).toBe(true)
        expect(state.track.id).toBe('smtc:Artist|Title|Album|200')
        expect(state.track.name).toBe('Title')
        expect(state.track.artists).toEqual(['Artist'])
        expect(state.track.album).toBe('Album')
        expect(state.track.imageUrl).toBe('data:image/jpeg;base64,AAAA')
    })

    it('leaves imageUrl empty when no cover arrived', async () => {
        const source = createSource()
        source.handleLine(
            stateLine('Artist|Title|Album|200', { playing: false })
        )

        const state = await source.getPlaybackState()

        expect(state.track.imageUrl).toBe('')
    })

    it('picks up a cover that arrives between polls', async () => {
        const source = createSource()
        source.handleLine(
            stateLine('Artist|Title|Album|200', { playing: false })
        )

        const before = await source.getPlaybackState()
        expect(before.track.imageUrl).toBe('')

        // The helper re-sends artwork while a track plays; the next poll must
        // see it even though the track itself never changed.
        source.handleLine(artLine('Artist|Title|Album|200'))

        const after = await source.getPlaybackState()
        expect(after.track.imageUrl).toBe('data:image/jpeg;base64,AAAA')
    })
})
