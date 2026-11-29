import { mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import LyricsCache from '../electron/services/lyrics-cache.js'

const TRACK = {
    name: 'Kindness',
    artists: ['Artist'],
    album: 'Album',
    durationMs: 200_000
}

let userDataPath

beforeEach(async () => {
    userDataPath = await mkdtemp(path.join(tmpdir(), 'supra-cache-'))
})

afterEach(async () => {
    await rm(userDataPath, { recursive: true, force: true })
})

describe('LyricsCache', () => {
    it('reports a miss when nothing has been cached', async () => {
        const cache = new LyricsCache(userDataPath)

        expect(await cache.get(TRACK)).toEqual({ hit: false })
    })

    it('round-trips a positive result', async () => {
        const cache = new LyricsCache(userDataPath)
        const result = { source: 'lrclib', lines: [{ timeMs: 0, text: 'hi' }] }

        await cache.set(TRACK, result)

        expect(await cache.get(TRACK)).toEqual({ hit: true, result })
    })

    it('round-trips a negative result', async () => {
        const cache = new LyricsCache(userDataPath)

        await cache.set(TRACK, null)

        expect(await cache.get(TRACK)).toEqual({ hit: true, result: null })
    })

    it('keys on normalized track identity', async () => {
        const cache = new LyricsCache(userDataPath)
        const result = { source: 'lrclib', lines: [] }

        await cache.set(TRACK, result)

        const differentlyCased = {
            ...TRACK,
            name: '  KINDNESS ',
            artists: ['artist'],
            album: 'ALBUM'
        }

        expect(await cache.get(differentlyCased)).toEqual({ hit: true, result })
    })

    it('keeps separate entries for different artists', async () => {
        const cache = new LyricsCache(userDataPath)

        await cache.set(TRACK, { source: 'a' })

        const other = { ...TRACK, artists: ['Someone Else'] }

        expect(await cache.get(other)).toEqual({ hit: false })
    })

    it('keeps separate entries when the duration differs', async () => {
        const cache = new LyricsCache(userDataPath)

        await cache.set(TRACK, { source: 'a' })

        const other = { ...TRACK, durationMs: 300_000 }

        expect(await cache.get(other)).toEqual({ hit: false })
    })

    it('expires a positive entry after its TTL', async () => {
        const cache = new LyricsCache(userDataPath)

        await cache.set(TRACK, { source: 'lrclib' })

        const entryPath = cache.getCachePath(TRACK)
        const stale = JSON.parse(await readFile(entryPath, 'utf8'))

        // 31 days old: past the 30-day positive TTL.
        stale.cachedAt = Date.now() - 31 * 24 * 60 * 60 * 1000
        await writeFile(entryPath, JSON.stringify(stale))

        expect(await cache.get(TRACK)).toEqual({ hit: false })
    })

    it('expires a negative entry after its shorter TTL', async () => {
        const cache = new LyricsCache(userDataPath)

        await cache.set(TRACK, null)

        const entryPath = cache.getCachePath(TRACK)
        const stale = JSON.parse(await readFile(entryPath, 'utf8'))

        // 25 hours old: past the 24-hour negative TTL but inside the positive one.
        stale.cachedAt = Date.now() - 25 * 60 * 60 * 1000
        await writeFile(entryPath, JSON.stringify(stale))

        expect(await cache.get(TRACK)).toEqual({ hit: false })
    })

    it('removes the stale file it rejected', async () => {
        const cache = new LyricsCache(userDataPath)

        await cache.set(TRACK, null)

        const entryPath = cache.getCachePath(TRACK)
        const stale = JSON.parse(await readFile(entryPath, 'utf8'))
        stale.cachedAt = Date.now() - 25 * 60 * 60 * 1000
        await writeFile(entryPath, JSON.stringify(stale))

        await cache.get(TRACK)

        await expect(readFile(entryPath, 'utf8')).rejects.toThrow()
    })

    it('treats a corrupt entry as a miss', async () => {
        const cache = new LyricsCache(userDataPath)
        const entryPath = cache.getCachePath(TRACK)

        await mkdir(path.dirname(entryPath), { recursive: true })
        await writeFile(entryPath, '{ not json')

        expect(await cache.get(TRACK)).toEqual({ hit: false })
    })

    it('treats an entry with no timestamp as expired', async () => {
        const cache = new LyricsCache(userDataPath)

        await cache.set(TRACK, { source: 'lrclib' })
        await writeFile(cache.getCachePath(TRACK), JSON.stringify({ result: { source: 'x' } }))

        expect(await cache.get(TRACK)).toEqual({ hit: false })
    })
})
