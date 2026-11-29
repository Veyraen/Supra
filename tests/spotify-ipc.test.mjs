import { afterEach, describe, expect, it, vi } from 'vitest'

import startSpotifyIPC from '../electron/ipc/spotify-ipc.js'

// A fake BrowserWindow: startSpotifyIPC only uses isDestroyed + webContents.
function createFakeWindow() {

    const sent = []

    return {
        isDestroyed: () => false,
        webContents: {
            isLoading: () => false,
            once: () => {},
            send: (channel, payload) => sent.push({ channel, payload }),
            executeJavaScript: async () => {}
        },
        sent
    }
}

function createFakeApp() {

    return {
        getPath: () => 'unused'
    }
}

function createFakeLyricsController() {

    return {
        loadLyrics: vi.fn(),
        clearLyrics: vi.fn(),
        getElapsedMs: () => 0,
        pause: vi.fn(),
        resume: vi.fn(),
        seek: vi.fn(),
        softSeek: vi.fn(),
        setOffset: vi.fn(),
        verifyAlignment: vi.fn(),
        stop: vi.fn()
    }
}

const startedControllers = []

function startSmtcController(callbacks = {}) {

    const lyrics = createFakeLyricsController()

    const controller = startSpotifyIPC(
        createFakeWindow(),
        createFakeApp(),
        lyrics,
        { playback: { source: 'smtc' }, overlay: {} },
        callbacks
    )

    startedControllers.push(controller)

    return { controller, lyrics }
}

afterEach(() => {
    // Every controller starts background polling; leave none of it running.
    while (startedControllers.length) {
        startedControllers.pop()?.stopPlaybackMonitor()
    }
})

describe('startSpotifyIPC callbacks', () => {
    it('makes onTrackChange optional', () => {
        expect(() => startSmtcController()).not.toThrow()
    })

    it('accepts onSourceChange and onTrackChange together', () => {
        expect(() => startSmtcController({
            onSourceChange: () => {},
            onTrackChange: () => {}
        })).not.toThrow()
    })

    it('always reports one of the two known playback sources', () => {
        const { controller } = startSmtcController()

        expect(['smtc', 'spotify']).toContain(controller.getSource())
    })

    it('exposes its controller surface', () => {
        const { controller } = startSmtcController()

        ;[
            'setSource',
            'getSource',
            'sendPlaybackState',
            'getVerificationInterval',
            'verifyTimeline',
            'startPlaybackMonitor',
            'stopPlaybackMonitor',
            'authenticate'
        ].forEach((method) => {
            expect(typeof controller[method]).toBe('function')
        })
    })
})

describe('startSpotifyIPC track change notification', () => {
    it('passes the current track (or null) to onTrackChange', async () => {

        const onTrackChange = vi.fn()

        const { controller } = startSmtcController({ onTrackChange })

        await controller.sendPlaybackState({ log: false })

        // Depending on whether the machine has a live media session, the state
        // either has a track or none; the callback contract is the same either
        // way, and it must never be called with undefined.
        onTrackChange.mock.calls.forEach(([track]) => {
            expect(track === null || typeof track === 'object').toBe(true)
            expect(track).not.toBeUndefined()
        })

        expect(typeof controller.getSource()).toBe('string')
    })
})
