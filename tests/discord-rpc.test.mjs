import { describe, expect, it, vi } from 'vitest'

import DiscordRpc, {
    OP_CLOSE,
    OP_FRAME,
    OP_HANDSHAKE,
    OP_PING,
    OP_PONG,
    buildActivity,
    decodeFrames,
    encodeFrame,
    getSocketCandidates,
    truncate
} from '../electron/services/discord-rpc.js'

const TRACK = {
    id: 'smtc:Artist|Title|Album|200',
    name: 'Title',
    artists: ['Artist'],
    album: 'Album',
    durationMs: 200_000
}

function silentLogger() {
    return { log: () => {}, warn: () => {}, error: () => {} }
}

describe('encodeFrame', () => {
    it('writes the opcode and length as little-endian int32', () => {
        const frame = encodeFrame(OP_HANDSHAKE, { v: 1, client_id: '1' })

        expect(frame.readInt32LE(0)).toBe(OP_HANDSHAKE)
        expect(frame.readInt32LE(4)).toBe(frame.length - 8)
        expect(JSON.parse(frame.subarray(8).toString('utf8'))).toEqual({
            v: 1,
            client_id: '1'
        })
    })
})

describe('decodeFrames', () => {
    it('round-trips a single frame', () => {
        const { messages, rest } = decodeFrames(
            encodeFrame(OP_FRAME, { evt: 'READY' })
        )

        expect(messages).toHaveLength(1)
        expect(messages[0].opcode).toBe(OP_FRAME)
        expect(messages[0].payload).toEqual({ evt: 'READY' })
        expect(rest).toHaveLength(0)
    })

    it('splits several frames out of one chunk', () => {
        const chunk = Buffer.concat([
            encodeFrame(OP_FRAME, { evt: 'ONE' }),
            encodeFrame(OP_FRAME, { evt: 'TWO' })
        ])

        const { messages } = decodeFrames(chunk)

        expect(messages.map((m) => m.payload.evt)).toEqual(['ONE', 'TWO'])
    })

    it('keeps an incomplete frame for the next chunk', () => {
        const whole = encodeFrame(OP_FRAME, { evt: 'SPLIT' })

        // Feed all but the last two bytes, then the remainder.
        const first = decodeFrames(whole.subarray(0, whole.length - 2))
        expect(first.messages).toHaveLength(0)
        expect(first.rest.length).toBeGreaterThan(0)

        const second = decodeFrames(
            Buffer.concat([first.rest, whole.subarray(whole.length - 2)])
        )

        expect(second.messages).toHaveLength(1)
        expect(second.messages[0].payload.evt).toBe('SPLIT')
    })

    it('survives a frame whose body is not JSON', () => {
        const header = Buffer.alloc(8)
        header.writeInt32LE(OP_FRAME, 0)
        header.writeInt32LE(3, 4)

        const { messages } = decodeFrames(Buffer.concat([header, Buffer.from('{o}')]))

        expect(messages).toHaveLength(1)
        expect(messages[0].payload).toBeNull()
    })

    it('handles an empty buffer', () => {
        expect(decodeFrames(Buffer.alloc(0)).messages).toEqual([])
    })
})

describe('truncate', () => {
    it('leaves a short string alone', () => {
        expect(truncate('hello', 10)).toBe('hello')
    })

    it('trims a long string to the limit with an ellipsis', () => {
        const result = truncate('x'.repeat(50), 10)

        expect(result).toHaveLength(10)
        expect(result.endsWith('…')).toBe(true)
    })

    it('treats a non-string as empty', () => {
        expect(truncate(null, 10)).toBe('')
        expect(truncate(42, 10)).toBe('')
    })
})

describe('getSocketCandidates', () => {
    it('returns the ten numbered sockets', () => {
        expect(getSocketCandidates()).toHaveLength(10)
    })

    it('uses the named pipe on Windows', () => {
        if (process.platform !== 'win32') return

        expect(getSocketCandidates()[0]).toMatch(/discord-ipc-0$/)
        expect(getSocketCandidates()[0]).toContain('pipe')
    })
})

describe('buildActivity', () => {
    it('returns null when nothing is playing and no idle text is wanted', () => {
        expect(buildActivity({ track: null, idleText: "" })).toBeNull()
    })

    it('shows idle text when there is no track', () => {
        expect(buildActivity({ track: null })).toMatchObject({
            details: 'Nothing playing'
        })
    })

    it('shows the track name and joined artists', () => {
        const activity = buildActivity({ track: TRACK, isPlaying: true })

        expect(activity.details).toBe('Title')
        expect(activity.state).toBe('Artist')
    })

    it('joins several artists', () => {
        const activity = buildActivity({
            track: { ...TRACK, artists: ['A', 'B'] },
            isPlaying: true
        })

        expect(activity.state).toBe('A, B')
    })

    it('falls back when the artists are missing', () => {
        const activity = buildActivity({
            track: { ...TRACK, artists: [] },
            isPlaying: true
        })

        expect(activity.state).toBe('Unknown artist')
    })

    it('puts the album in the large image tooltip', () => {
        const activity = buildActivity({ track: TRACK, isPlaying: true })

        expect(activity.assets.large_text).toBe('Album')
    })

    it('sets start and end timestamps while playing', () => {
        const activity = buildActivity({
            track: TRACK,
            isPlaying: true,
            progressMs: 30_000,
            durationMs: 200_000
        })

        expect(activity.timestamps.end - activity.timestamps.start).toBe(200_000)
        // The start is in the past by however far the track has progressed.
        expect(Date.now() - activity.timestamps.start).toBeGreaterThanOrEqual(29_000)
    })

    it('omits the end timestamp when the duration is unknown', () => {
        const activity = buildActivity({
            track: { ...TRACK, durationMs: 0 },
            isPlaying: true,
            durationMs: 0
        })

        expect(activity.timestamps.start).toBeTypeOf('number')
        expect(activity.timestamps.end).toBeUndefined()
    })

    it('marks the paused state', () => {
        const activity = buildActivity({ track: TRACK, isPlaying: false })

        expect(activity.assets.small_text).toBe('Paused')
        expect(activity.timestamps).toBeUndefined()
    })

    it('omits the activity entirely when paused and the option is off', () => {
        expect(
            buildActivity({
                track: TRACK,
                isPlaying: false,
                showWhenPaused: false
            })
        ).toBeNull()
    })

    it('keeps the activity when paused and the option is on', () => {
        expect(
            buildActivity({
                track: TRACK,
                isPlaying: false,
                showWhenPaused: true
            })
        ).not.toBeNull()
    })

    it('truncates an over-long title and artist', () => {
        const activity = buildActivity({
            track: {
                ...TRACK,
                name: 'n'.repeat(300),
                artists: ['a'.repeat(300)]
            },
            isPlaying: true
        })

        expect(activity.details.length).toBeLessThanOrEqual(128)
        expect(activity.state.length).toBeLessThanOrEqual(128)
    })
})

describe('DiscordRpc', () => {
    it('reports itself unconfigured without a client id', () => {
        const rpc = new DiscordRpc({ clientId: "", logger: silentLogger() })

        expect(rpc.isConfigured()).toBe(false)
    })

    it('resolves false from start() when unconfigured', async () => {
        const rpc = new DiscordRpc({ clientId: "", logger: silentLogger() })

        await expect(rpc.start()).resolves.toBe(false)
    })

    it('ignores setActivity while it is not connected', () => {
        const rpc = new DiscordRpc({ clientId: "123", logger: silentLogger() })

        expect(rpc.setActivity({ track: TRACK, isPlaying: true })).toBe(false)
    })

    it('writes a SET_ACTIVITY frame once connected', () => {
        const rpc = new DiscordRpc({ clientId: "123", logger: silentLogger() })
        rpc.ready = true

        const writes = []
        rpc.socket = { destroyed: false, write: (buf) => { writes.push(buf); return true } }

        expect(rpc.setActivity({ track: TRACK, isPlaying: true })).toBe(true)

        const { messages } = decodeFrames(writes[0])
        expect(messages[0].opcode).toBe(OP_FRAME)
        expect(messages[0].payload.cmd).toBe('SET_ACTIVITY')
        expect(messages[0].payload.args.activity.details).toBe('Title')
        expect(messages[0].payload.args.pid).toBe(process.pid)
    })

    it('does not re-send an unchanged activity', () => {
        const rpc = new DiscordRpc({ clientId: "123", logger: silentLogger() })
        rpc.ready = true

        let count = 0
        rpc.socket = { destroyed: false, write: () => { count += 1; return true } }

        rpc.setActivity({ track: TRACK, isPlaying: true, progressMs: 0 })
        const afterFirst = count

        rpc.setActivity({ track: TRACK, isPlaying: true, progressMs: 0 })

        expect(count).toBe(afterFirst)
    })

    it('re-sends when the track changes', () => {
        const rpc = new DiscordRpc({ clientId: "123", logger: silentLogger() })
        rpc.ready = true

        const writes = []
        rpc.socket = { destroyed: false, write: (b) => { writes.push(b); return true } }

        rpc.setActivity({ track: TRACK, isPlaying: true })
        rpc.setActivity({ track: { ...TRACK, name: 'Other' }, isPlaying: true })

        expect(writes).toHaveLength(2)
    })

    it('re-sends after the paused option changes', () => {
        const rpc = new DiscordRpc({ clientId: "123", logger: silentLogger() })
        rpc.ready = true

        let count = 0
        rpc.socket = { destroyed: false, write: () => { count += 1; return true } }

        rpc.setActivity({ track: TRACK, isPlaying: true })
        const before = count

        rpc.setShowWhenPaused(false)
        rpc.setActivity({ track: TRACK, isPlaying: true })

        expect(count).toBeGreaterThan(before)
    })

    it('clears the activity', () => {
        const rpc = new DiscordRpc({ clientId: "123", logger: silentLogger() })
        rpc.ready = true

        const writes = []
        rpc.socket = { destroyed: false, write: (b) => { writes.push(b); return true } }

        rpc.setActivity({ track: TRACK, isPlaying: true })
        rpc.clearActivity()

        const { messages } = decodeFrames(writes[writes.length - 1])
        expect(messages[0].payload.args.activity).toBeNull()
    })

    it('marks itself ready on a READY frame', () => {
        const rpc = new DiscordRpc({ clientId: "123", logger: silentLogger() })
        rpc.socket = { destroyed: false, write: () => true }

        rpc.handleData(encodeFrame(OP_FRAME, { evt: 'READY' }))

        expect(rpc.isConnected()).toBe(true)
    })

    it('answers a PING with a PONG', () => {
        const rpc = new DiscordRpc({ clientId: "123", logger: silentLogger() })

        const writes = []
        rpc.socket = { destroyed: false, write: (b) => { writes.push(b); return true } }

        rpc.handleData(encodeFrame(OP_PING, { evt: null }))

        expect(decodeFrames(writes[0]).messages[0].opcode).toBe(OP_PONG)
    })

    it('records an ERROR frame without throwing', () => {
        const rpc = new DiscordRpc({ clientId: "123", logger: silentLogger() })
        rpc.socket = { destroyed: false, write: () => true }

        rpc.handleData(
            encodeFrame(OP_FRAME, { evt: 'ERROR', data: { message: 'nope' } })
        )

        expect(rpc.lastError).toBe('nope')
    })

    it('stop() closes the socket and forgets the last activity', () => {
        const rpc = new DiscordRpc({ clientId: "123", logger: silentLogger() })
        rpc.ready = true
        rpc.lastActivityKey = 'something'

        let destroyed = false
        rpc.socket = {
            destroyed: false,
            write: () => true,
            destroy: () => { destroyed = true }
        }

        rpc.stop()

        expect(rpc.isConnected()).toBe(false)
        expect(rpc.lastActivityKey).toBeNull()
        expect(destroyed).toBe(true)
        expect(rpc.socket).toBeNull()
    })

    it('updateOptions picks up a new client id and option', () => {
        const rpc = new DiscordRpc({ clientId: "1", logger: silentLogger() })

        rpc.updateOptions({ clientId: "2", showWhenPaused: false })

        expect(rpc.clientId).toBe('2')
        expect(rpc.showWhenPaused).toBe(false)
    })
})

describe('buildActivity with a resolved Spotify id', () => {
    it('uses the real cover asset when an id is known', () => {
        const activity = buildActivity({
            track: TRACK,
            isPlaying: true,
            spotifyTrackId: '4uLU6hMCjMI75M1A2tKUQC'
        })

        expect(activity.assets.large_image).toBe('spotify:4uLU6hMCjMI75M1A2tKUQC')
    })

    it('falls back to the bundled cover without an id', () => {
        const activity = buildActivity({ track: TRACK, isPlaying: true })

        expect(activity.assets.large_image).toBe('supra_cover')
    })

    it('uses the bundled paused art even when an id is known', () => {
        const activity = buildActivity({
            track: TRACK,
            isPlaying: false,
            spotifyTrackId: '4uLU6hMCjMI75M1A2tKUQC'
        })

        expect(activity.assets.large_image).toBe('supra_paused')
    })
})

describe('DiscordRpc track id handling', () => {
    it('sends the id the caller resolved', () => {
        const rpc = new DiscordRpc({ clientId: '123', logger: silentLogger() })
        rpc.ready = true

        const writes = []
        rpc.socket = { destroyed: false, write: (b) => { writes.push(b); return true } }

        rpc.setActivity({ track: TRACK, isPlaying: true, spotifyTrackId: 'abc123' })

        const { messages } = decodeFrames(writes[0])
        expect(messages[0].payload.args.activity.assets.large_image)
            .toBe('spotify:abc123')
    })

    it('re-sends when the id arrives after the first update', () => {
        const rpc = new DiscordRpc({ clientId: '123', logger: silentLogger() })
        rpc.ready = true

        let count = 0
        rpc.socket = { destroyed: false, write: () => { count += 1; return true } }

        // First update: the lookup has not landed, so bundled art is used.
        rpc.setActivity({ track: TRACK, isPlaying: true, spotifyTrackId: null })
        const before = count

        // The lookup lands on a later tick.
        rpc.setActivity({ track: TRACK, isPlaying: true, spotifyTrackId: 'abc123' })

        expect(count).toBeGreaterThan(before)
    })

    it('never resolves the id itself, so no promise can leak in', () => {
        const rpc = new DiscordRpc({ clientId: '123', logger: silentLogger() })

        expect(typeof rpc.spotifyTrackIdFor).toBe('undefined')
    })

    it('stays quiet across many polls of the same track', () => {
        const rpc = new DiscordRpc({ clientId: '123', logger: silentLogger() })
        rpc.ready = true

        let count = 0
        rpc.socket = { destroyed: false, write: () => { count += 1; return true } }

        // The elapsed timestamp moves every millisecond. Before the key was
        // narrowed to the meaningful fields this wrote on every poll.
        for (let i = 0; i < 12; i += 1) {
            rpc.setActivity({ track: TRACK, isPlaying: true, progressMs: i })
        }

        expect(count).toBe(1)
    })

    it('re-sends once the elapsed clock drifts', () => {
        const rpc = new DiscordRpc({ clientId: '123', logger: silentLogger() })
        rpc.ready = true

        let count = 0
        rpc.socket = { destroyed: false, write: () => { count += 1; return true } }

        rpc.setActivity({ track: TRACK, isPlaying: true, progressMs: 0 })

        // Discord runs the timer itself, so a periodic refresh keeps it honest.
        rpc.lastActivityKey = rpc.lastActivityKey.replace(/[0-9]+$/, '999')
        rpc.setActivity({ track: TRACK, isPlaying: true, progressMs: 60_000 })

        expect(count).toBeGreaterThanOrEqual(2)
    })

    it('re-sends when only the cover art changes', () => {
        const rpc = new DiscordRpc({ clientId: '123', logger: silentLogger() })
        rpc.ready = true

        let count = 0
        rpc.socket = { destroyed: false, write: () => { count += 1; return true } }

        rpc.setActivity({ track: TRACK, isPlaying: true, spotifyTrackId: null })
        const before = count

        // The lookup lands: the asset changes even though the track did not.
        rpc.setActivity({ track: TRACK, isPlaying: true, spotifyTrackId: 'abc' })

        expect(count).toBeGreaterThan(before)
    })
})
