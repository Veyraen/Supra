import { beforeEach, describe, expect, it, vi } from 'vitest'

import PlaybackClock from '../electron/services/playback-clock.js'

// PlaybackClock reads process.hrtime.bigint() for its timeline, so the clock is
// faked here to make elapsed time deterministic. The spy is (re)installed before
// every test because the vitest config restores mocks between tests.
const NS_PER_MS = 1_000_000n
let nowNs = 0n

const advance = (ms) => {
    nowNs += BigInt(ms) * NS_PER_MS
}

beforeEach(() => {
    nowNs = 0n

    vi.spyOn(process.hrtime, 'bigint').mockImplementation(() => nowNs)
})

describe('PlaybackClock', () => {
    it('stays at the anchored position while paused', () => {
        const clock = new PlaybackClock()
        clock.hardResync(5_000, false)

        advance(1_000)

        expect(clock.nowMs()).toBe(5_000)
    })

    it('advances with time while playing', () => {
        const clock = new PlaybackClock()
        clock.hardResync(5_000, true)

        advance(1_000)

        expect(clock.nowMs()).toBe(6_000)
    })

    it('does not advance after pauseAt', () => {
        const clock = new PlaybackClock()
        clock.resumeFrom(1_000)
        advance(500)

        clock.pauseAt(clock.nowMs())
        advance(2_000)

        expect(clock.nowMs()).toBe(1_500)
    })

    it('resumes from the paused position', () => {
        const clock = new PlaybackClock()
        clock.resumeFrom(1_000)
        advance(500)
        clock.pauseAt(clock.nowMs())
        advance(10_000)

        clock.resumeFrom(clock.nowMs())
        advance(250)

        expect(clock.nowMs()).toBe(1_750)
    })

    it('clamps a negative hard resync to zero', () => {
        const clock = new PlaybackClock()
        clock.hardResync(-500, false)

        expect(clock.nowMs()).toBe(0)
    })

    it('softResync corrects only a fraction of the drift', () => {
        const clock = new PlaybackClock()
        clock.hardResync(1_000, true)

        // Target is 2,000 ms; a 0.2 strength correction should move 200 ms.
        clock.softResync(2_000, 0.2)

        expect(clock.nowMs()).toBe(1_200)
    })

    it('softResync defaults to 0.2 strength', () => {
        const clock = new PlaybackClock()
        clock.hardResync(1_000, true)

        clock.softResync(1_500)

        expect(clock.nowMs()).toBe(1_100)
    })

    it('softResync never moves behind zero', () => {
        const clock = new PlaybackClock()
        clock.hardResync(100, true)

        clock.softResync(-5_000, 1)

        expect(clock.nowMs()).toBe(0)
    })

    it('keeps playing-state through a soft resync', () => {
        const clock = new PlaybackClock()
        clock.hardResync(1_000, true)
        clock.softResync(1_100, 0.5)
        advance(1_000)

        expect(clock.playing).toBe(true)
        expect(clock.nowMs()).toBe(2_050)
    })

    it('starts paused at position zero', () => {
        const clock = new PlaybackClock()

        expect(clock.playing).toBe(false)
        expect(clock.nowMs()).toBe(0)
    })

    it('a hard resync after playing re-anchors the timeline', () => {
        const clock = new PlaybackClock()
        clock.hardResync(1_000, true)
        advance(5_000)

        clock.hardResync(2_000, true)

        expect(clock.nowMs()).toBe(2_000)

        advance(100)

        expect(clock.nowMs()).toBe(2_100)
    })
})
