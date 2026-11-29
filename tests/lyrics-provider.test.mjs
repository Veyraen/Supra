import { describe, expect, it } from 'vitest'

import LyricsProvider from '../electron/services/lyrics-provider.js'

// A LyricsProvider subclass that records which provider answered, so the
// fallback order can be asserted without touching the network or the disk.
class RecordingProvider extends LyricsProvider {

    constructor({ atoms = {}, localResult = null } = {}) {
        super({ userDataPath: 'unused' })

        this.calls = []
        this.atoms = atoms

        this.cache = { get: async () => ({ hit: false }), set: async () => {} }
        this.localLrc = {
            findSyncedLyrics: async () => {
                this.calls.push('local')
                return localResult
            }
        }

        const provider = (name) => async () => {
            this.calls.push(name)
            return atoms[name] || null
        }

        this.lrcmux = {
            findWordSyncedLyrics: provider('lrcmux-word'),
            findLineSyncedLyrics: provider('lrcmux-line')
        }

        this.lrclib = { findSyncedLyrics: provider('lrclib') }
    }
}

const TRACK = { name: 'Song', artists: ['Artist'], album: 'Album', durationMs: 200_000 }
const RESULT = (source) => ({ source, lines: [{ timeMs: 0, text: 'hi' }] })

describe('LyricsProvider fallback order', () => {
    it('prefers word-synced lyrics', async () => {
        const provider = new RecordingProvider({
            atoms: {
                'lrcmux-word': RESULT('lrcmux-word'),
                lrclib: RESULT('lrclib'),
                'lrcmux-line': RESULT('lrcmux-line')
            },
            localResult: RESULT('local-lrc')
        })

        const result = await provider.findSyncedLyrics(TRACK)

        expect(result.source).toBe('lrcmux-word')
        expect(provider.calls).toEqual(['lrcmux-word'])
    })

    it('falls back to the local file when the word provider has nothing', async () => {
        const provider = new RecordingProvider({
            atoms: { lrclib: RESULT('lrclib') },
            localResult: RESULT('local-lrc')
        })

        const result = await provider.findSyncedLyrics(TRACK)

        expect(result.source).toBe('local-lrc')
        expect(provider.calls).toEqual(['lrcmux-word', 'local'])
    })

    it('falls back to LRCLIB when word and local both miss', async () => {
        const provider = new RecordingProvider({
            atoms: { lrclib: RESULT('lrclib'), 'lrcmux-line': RESULT('lrcmux-line') }
        })

        const result = await provider.findSyncedLyrics(TRACK)

        expect(result.source).toBe('lrclib')
        expect(provider.calls).toEqual(['lrcmux-word', 'local', 'lrclib'])
    })

    it('falls back to line-synced lyrics last', async () => {
        const provider = new RecordingProvider({
            atoms: { 'lrcmux-line': RESULT('lrcmux-line') }
        })

        const result = await provider.findSyncedLyrics(TRACK)

        expect(result.source).toBe('lrcmux-line')
        expect(provider.calls).toEqual([
            'lrcmux-word',
            'local',
            'lrclib',
            'lrcmux-line'
        ])
    })

    it('returns null when every provider misses', async () => {
        const provider = new RecordingProvider()

        expect(await provider.findSyncedLyrics(TRACK)).toBeNull()
    })

    it('keeps trying after a provider throws', async () => {
        const provider = new RecordingProvider({ atoms: { lrclib: RESULT('lrclib') } })

        provider.lrcmux.findWordSyncedLyrics = async () => {
            provider.calls.push('lrcmux-word')
            throw new Error('network down')
        }

        const result = await provider.findSyncedLyrics(TRACK)

        expect(result.source).toBe('lrclib')
        expect(provider.calls).toContain('lrclib')
    })

    it('rethrows when no provider could even complete', async () => {
        const provider = new RecordingProvider()

        provider.lrcmux.findWordSyncedLyrics = async () => {
            provider.calls.push('lrcmux-word')
            throw new Error('network down')
        }
        provider.lrcmux.findLineSyncedLyrics = async () => {
            provider.calls.push('lrcmux-line')
            throw new Error('network down')
        }
        provider.lrclib.findSyncedLyrics = async () => {
            provider.calls.push('lrclib')
            throw new Error('network down')
        }

        await expect(provider.findSyncedLyrics(TRACK)).rejects.toThrow('network down')
    })
})
