import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import LyricOffsets, {
    clampOffsetMs,
    createTrackKey,
    MAX_OFFSET_MS
} from '../electron/services/lyric-offsets.js'

const TRACK = {
    name: 'Kindness',
    artists: ['Artist'],
    album: 'Album',
    durationMs: 200_000
}

let userDataPath

beforeEach(async () => {
    userDataPath = await mkdtemp(path.join(tmpdir(), 'supra-offsets-'))
})

afterEach(async () => {
    await rm(userDataPath, { recursive: true, force: true })
})

const createStore = () => new LyricOffsets({ userDataPath })

describe('createTrackKey', () => {
    it('is stable for the same track', () => {
        expect(createTrackKey(TRACK)).toBe(createTrackKey({ ...TRACK }))
    })

    it('ignores case and surrounding whitespace', () => {
        const messy = {
            name: '  KINDNESS ',
            artists: ['artist'],
            album: 'ALBUM',
            durationMs: 200_000
        }

        expect(createTrackKey(messy)).toBe(createTrackKey(TRACK))
    })

    it('differs per artist, album and duration', () => {
        const base = createTrackKey(TRACK)

        expect(createTrackKey({ ...TRACK, artists: ['Other'] })).not.toBe(base)
        expect(createTrackKey({ ...TRACK, album: 'Other' })).not.toBe(base)
        expect(createTrackKey({ ...TRACK, durationMs: 201_000 })).not.toBe(base)
    })

    it('tolerates a track with no metadata', () => {
        expect(() => createTrackKey(null)).not.toThrow()
        expect(createTrackKey(null)).toHaveLength(64)
    })
})

describe('clampOffsetMs', () => {
    it('rounds to whole milliseconds', () => {
        expect(clampOffsetMs(120.4)).toBe(120)
        expect(clampOffsetMs(120.6)).toBe(121)
    })

    it('clamps to the supported range', () => {
        expect(clampOffsetMs(5_000)).toBe(MAX_OFFSET_MS)
        expect(clampOffsetMs(-5_000)).toBe(-MAX_OFFSET_MS)
    })

    it('rejects non-numeric input', () => {
        expect(clampOffsetMs('nope')).toBeNull()
        expect(clampOffsetMs(Number.NaN)).toBeNull()
        expect(clampOffsetMs(Infinity)).toBeNull()
        expect(clampOffsetMs(undefined)).toBeNull()
    })
})

describe('LyricOffsets', () => {
    it('has no entry for an unknown track', async () => {
        expect(await createStore().get(TRACK)).toBeNull()
    })

    it('saves and reads back an offset', async () => {
        const store = createStore()

        expect(await store.set(TRACK, 240)).toBe(240)
        expect(await store.get(TRACK)).toBe(240)
    })

    it('persists across instances', async () => {
        await createStore().set(TRACK, -180)

        expect(await createStore().get(TRACK)).toBe(-180)
    })

    it('writes a readable JSON file', async () => {
        const store = createStore()
        await store.set(TRACK, 100)

        const contents = await readFile(path.join(userDataPath, 'lyric-offsets.json'), 'utf8')
        const parsed = JSON.parse(contents)

        expect(Object.values(parsed)).toEqual([100])
    })

    it('clamps an out-of-range offset on write', async () => {
        const store = createStore()

        expect(await store.set(TRACK, 9_000)).toBe(MAX_OFFSET_MS)
        expect(await store.get(TRACK)).toBe(MAX_OFFSET_MS)
    })

    it('ignores a non-numeric offset', async () => {
        const store = createStore()

        expect(await store.set(TRACK, 'later')).toBeNull()
        expect(await store.get(TRACK)).toBeNull()
    })

    it('refuses a track with no title', async () => {
        const store = createStore()

        expect(await store.set({ artists: ['Artist'] }, 100)).toBeNull()
        expect(await store.get({ artists: ['Artist'] })).toBeNull()
    })

    it('keeps tracks independent', async () => {
        const store = createStore()
        const other = { ...TRACK, name: 'Other Song' }

        await store.set(TRACK, 100)
        await store.set(other, -100)

        expect(await store.get(TRACK)).toBe(100)
        expect(await store.get(other)).toBe(-100)
    })

    it('clears an entry', async () => {
        const store = createStore()

        await store.set(TRACK, 100)

        expect(await store.clear(TRACK)).toBe(true)
        expect(await store.get(TRACK)).toBeNull()
    })

    it('reports nothing to clear for an unknown track', async () => {
        expect(await createStore().clear(TRACK)).toBe(false)
    })

    it('starts clean when the file is corrupt', async () => {
        await writeFile(path.join(userDataPath, 'lyric-offsets.json'), '{ not json')

        const store = createStore()

        expect(await store.get(TRACK)).toBeNull()
        expect(await store.set(TRACK, 50)).toBe(50)
    })

    it('ignores a JSON file that is not an object map', async () => {
        await writeFile(path.join(userDataPath, 'lyric-offsets.json'), '[1, 2, 3]')

        expect(await createStore().get(TRACK)).toBeNull()
    })

    it('overwrites an existing offset', async () => {
        const store = createStore()

        await store.set(TRACK, 100)
        await store.set(TRACK, 175)

        expect(await store.get(TRACK)).toBe(175)
        expect(Object.keys(await store.getAll())).toHaveLength(1)
    })
})
