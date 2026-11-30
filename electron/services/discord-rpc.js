const net = require('net')
const os = require('os')
const path = require('path')

// Discord Rich Presence over the local IPC socket.
//
// There is no library here on purpose: the protocol is a small binary frame
// around JSON, and doing it directly keeps a third-party package out of the
// main process. See https://discord.com/developers/docs/topics/rpc
//
//   [opcode: int32 LE][length: int32 LE][json payload, utf8]
//
// Nothing the app does may depend on Discord: if the client is not running the
// service simply stays disconnected and every call is a no-op.

const OP_HANDSHAKE = 0
const OP_FRAME = 1
const OP_CLOSE = 2
const OP_PING = 3
const OP_PONG = 4

const RPC_VERSION = 1

// Discord answers with one socket per client; the first free one wins.
const MAX_SOCKETS = 10

const RECONNECT_DELAY_MS = 15_000

// Discord truncates these itself, but keeping within the limits avoids a
// rejected payload and makes the intent obvious.
const MAX_DETAILS_LENGTH = 128
const MAX_STATE_LENGTH = 128

function encodeFrame(opcode, payload) {

    const body =
        Buffer.from(JSON.stringify(payload), 'utf8')

    const header =
        Buffer.allocUnsafe(8)

    header.writeInt32LE(opcode, 0)
    header.writeInt32LE(body.length, 4)

    return Buffer.concat([header, body])
}

// Splits whatever arrived into whole frames, returning the leftovers so a
// frame split across two reads is reassembled.
function decodeFrames(buffer) {

    const messages = []
    let offset = 0

    while (buffer.length - offset >= 8) {

        const opcode =
            buffer.readInt32LE(offset)

        const length =
            buffer.readInt32LE(offset + 4)

        if (length < 0 || buffer.length - offset - 8 < length) break

        const body =
            buffer.subarray(offset + 8, offset + 8 + length)

        offset += 8 + length

        let payload

        try {
            payload = JSON.parse(body.toString('utf8'))
        } catch {
            payload = null
        }

        messages.push({ opcode, payload })
    }

    return { messages, rest: buffer.subarray(offset) }
}

// Discord accepts a plain https:// image URL and rewrites it into its own
// mp:external/... form. Hand-built mp: forms are rejected (the hash is not
// something we can reproduce), so the raw URL is the only safe input.
function toExternalImageUrl(url) {

    if (typeof url != 'string') return null

    if (!url.startsWith('https://')) return null

    // Discord rejects very long values; a CDN art URL is far inside this.
    if (url.length > 512) return null

    return url
}

function truncate(value, limit) {

    if (typeof value != 'string') return ''

    return value.length > limit
        ? value.slice(0, limit - 1) + '…'
        : value
}

// The socket path differs per platform. On Windows it is a named pipe; on
// macOS/Linux it is a unix socket under a directory Discord also decides at
// runtime, so each candidate prefix is tried in order.
function getSocketCandidates() {

    const names =
        Array.from({ length: MAX_SOCKETS }, (_, index) => `discord-ipc-${index}`)

    if (process.platform === 'win32') {
        return names.map((name) => `\\\\.\\pipe\\${name}`)
    }

    const base =
        process.env.XDG_RUNTIME_DIR ||
        process.env.TMPDIR ||
        process.env.TMP ||
        process.env.TEMP ||
        os.tmpdir() ||
        '/tmp'

    const dirs = [base, os.tmpdir(), '/tmp']
        .filter(Boolean)
        .filter((dir, index, all) => all.indexOf(dir) === index)

    return dirs.flatMap((dir) => names.map((name) => path.join(dir, name)))
}

// Builds the activity object Discord expects, or null when there is nothing
// worth showing. Pure, so it can be tested without a connection.
function buildActivity({
    track,
    isPlaying,
    progressMs = 0,
    durationMs = 0,
    showWhenPaused = true,
    idleText = "Nothing playing",
    spotifyTrackId = null
} = {}) {

    if (!track) {

        return idleText
            ? { details: idleText, state: 'Idle' }
            : null
    }

    if (!isPlaying && !showWhenPaused) return null

    const artists =
        Array.isArray(track.artists) && track.artists.length
            ? track.artists.join(', ')
            : 'Unknown artist'

    const activity = {
        details: truncate(track.name || 'Unknown track', MAX_DETAILS_LENGTH),
        state: truncate(artists, MAX_STATE_LENGTH),
        assets: {}
    }

    if (track.album) {
        activity.assets.large_text = truncate(track.album, MAX_DETAILS_LENGTH)
    }

    if (isPlaying) {

        // The elapsed timestamp lets Discord run the timer itself, so the
        // presence stays accurate without us re-sending every second.
        const elapsed =
            Math.max(0, Math.round(progressMs))

        activity.timestamps = {
            start: Date.now() - elapsed
        }

        if (durationMs > 0) {
            activity.timestamps.end =
                activity.timestamps.start + Math.round(durationMs)
        }

        // The album art from the Spotify API is a public https:// URL, which
        // Discord accepts directly and turns into its own external asset. The
        // bundled cover is the fallback whenever no usable URL is present.
        activity.assets.large_image =
            toExternalImageUrl(track.imageUrl) || 'supra_cover'

    } else {

        // Keep the real cover while paused when one is available.
        activity.assets.large_image =
            toExternalImageUrl(track.imageUrl) || 'supra_paused'
        activity.assets.small_text = 'Paused'
        activity.assets.small_image = 'supra_paused'
    }

    return activity
}

class DiscordRpc {

    constructor({
        clientId,
        idleText = 'Nothing playing',
        showWhenPaused = true,
        logger = console
    } = {}) {

        this.clientId = clientId || ''
        this.idleText = idleText
        this.showWhenPaused = showWhenPaused
        this.logger = logger

        this.socket = null
        this.buffer = Buffer.alloc(0)
        this.ready = false
        this.stopped = true
        this.failed = false
        this.lastError = null
        this.lastActivityKey = null
        this.reconnectTimer = null
        this.warnedOnce = false
    }

    isConfigured() {

        return Boolean(this.clientId)
    }

    isConnected() {

        return this.ready
    }

    setShowWhenPaused(value) {

        this.showWhenPaused = Boolean(value)

        // The next update re-sends even if the activity is unchanged.
        this.lastActivityKey = null
    }

    // Resolves true once the handshake with Discord completes. A missing
    // client resolves false rather than throwing: that is a normal state.
    start() {

        if (!this.isConfigured()) {
            this.failed = true
            return Promise.resolve(false)
        }

        this.stopped = false

        return new Promise((resolve) => {

            let settled = false

            // The handshake can land after the timeout below has already
            // answered, so readiness is tracked on the instance as well as in
            // this promise. Callers that must know the real state should read
            // isConnected() rather than trust a false from a slow start.
            this.pendingResolve = (value) => {
                if (settled) return
                settled = true
                resolve(value)
            }

            this.connect(getSocketCandidates(), (value) => {
                this.pendingResolve?.(value)
            })

            // Do not hold up startup for a client that is not running. The
            // socket keeps trying in the background, so a late handshake still
            // takes effect even though this promise already answered false.
            setTimeout(() => {
                if (this.ready) return
                this.pendingResolve?.(false)
            }, 5_000)
        })
    }

    connect(candidates, onResult) {

        if (this.stopped) return

        if (!candidates.length) {
            this.noteUnavailable()
            onResult(false)
            return
        }

        const [next, ...rest] = candidates

        const socket = net.createConnection(next)

        this.socket = socket
        this.buffer = Buffer.alloc(0)

        let advanced = false

        const onFailure = () => {

            if (advanced) return
            advanced = true

            try { socket.destroy() } catch { /* already gone */ }

            if (this.socket === socket) this.socket = null

            // Going through the same helper means the, timeout stays armed.
            this.connect(rest, onResult)
        }

        socket.once('error', onFailure)

        // Closed before READY: Discord is not accepting this connection yet,
        // so move on rather than leaving the client stuck without presence.
        const onEarlyClose = () => {

            if (this.ready) return

            try { socket.destroy() } catch { /* already gone */ }

            if (this.socket === socket) this.socket = null

            onFailure()
        }

        socket.once('close', onEarlyClose)

        socket.once('connect', () => {

            socket.removeListener('close', onEarlyClose)

            socket.removeListener('error', onFailure)

            socket.on('error', (error) => {
                this.lastError = error.message
                this.handleDisconnect(socket)
            })

            socket.on('close', () => this.handleDisconnect(socket))
            socket.on('data', (chunk) => this.handleData(chunk, onResult))

            socket.write(encodeFrame(OP_HANDSHAKE, {
                v: RPC_VERSION,
                client_id: this.clientId
            }))
        })
    }

    handleData(chunk, onResult) {

        this.buffer =
            Buffer.concat([this.buffer, chunk])

        const { messages, rest } =
            decodeFrames(this.buffer)

        this.buffer = Buffer.from(rest)

        for (const { opcode, payload } of messages) {

            if (opcode === OP_PING) {
                this.write(OP_PONG, payload)
                continue
            }

            if (opcode === OP_CLOSE) {
                this.handleDisconnect(this.socket)
                continue
            }

            if (opcode !== OP_FRAME) continue

            if (payload?.evt === 'READY') {
                this.ready = true
                this.failed = false
                this.warnedOnce = false
                this.pendingResolve?.(true)
                if (onResult) onResult(true)
                continue
            }

            if (payload?.evt === 'ERROR') {
                this.lastError = payload?.data?.message || 'unknown error'
                this.logger.warn('Discord RPC error:', this.lastError)
            }
        }
    }

    handleDisconnect(socket) {

        if (socket && this.socket !== socket) return

        this.socket = null
        this.ready = false

        if (this.stopped) return

        this.scheduleReconnect()
    }

    scheduleReconnect() {

        if (this.reconnectTimer) return

        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null
            this.connect(getSocketCandidates(), () => {})
        }, RECONNECT_DELAY_MS)

        if (this.reconnectTimer.unref) this.reconnectTimer.unref()
    }

    noteUnavailable() {

        this.failed = true
        this.lastError = 'Discord is not running'

        if (!this.warnedOnce) {
            this.warnedOnce = true
            this.logger.log('Discord Rich Presence idle: Discord is not running')
        }
    }

    write(opcode, payload) {

        if (!this.socket || this.socket.destroyed) return false

        try {
            this.socket.write(encodeFrame(opcode, payload))
            return true
        } catch (error) {
            this.lastError = error.message
            return false
        }
    }

    // Sends the current track. Repeated calls with the same state are ignored,
    // because Discord only needs to hear about a change.
    setActivity(state = {}) {

        if (!this.ready) return false

        const activity =
            buildActivity({
                ...state,
                showWhenPaused: this.showWhenPaused,
                idleText: this.idleText,
                // Resolved by the caller before the update, so this is
                // always a plain id (or null) rather than a pending look-up.
                spotifyTrackId: state.spotifyTrackId ?? null
            })

        const key =
            JSON.stringify({
                details: activity.details,
                state: activity.state,
                assets: activity.assets,
                // Durations only: the absolute start moves every tick.
                length: activity.timestamps
                    ? activity.timestamps.end - activity.timestamps.start
                    : null,
                startOffset: activity.timestamps
                    ? Math.round((Date.now() - activity.timestamps.start) / 15_000)
                    : null
            })

        if (key === this.lastActivityKey) return false

        const sent =
            this.write(OP_FRAME, {
                cmd: 'SET_ACTIVITY',
                args: {
                    pid: process.pid,
                    activity
                },
                nonce: `${Date.now()}-${Math.random().toString(16).slice(2)}`
            })

        // Only remember it once Discord has accepted the write, so a failure is
        // retried on the next update instead of being silently swallowed.
        if (sent) this.lastActivityKey = key

        return sent
    }

    clearActivity() {

        this.lastActivityKey = null

        if (!this.ready) return false

        return this.write(OP_FRAME, {
            cmd: 'SET_ACTIVITY',
            args: {
                pid: process.pid,
                activity: null
            },
            nonce: `${Date.now()}-${Math.random().toString(16).slice(2)}`
        })
    }

    stop() {

        this.stopped = true
        this.ready = false
        this.lastActivityKey = null

        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer)
            this.reconnectTimer = null
        }

        if (this.socket) {

            try {
                this.write(OP_CLOSE, {
                    code: 1000,
                    message: 'Closing'
                })
            } catch { /* the socket may already be gone */ }

            try { this.socket.destroy() } catch { /* already destroyed */ }
            this.socket = null
        }
    }


    updateOptions({ clientId, showWhenPaused } = {}) {

        if (typeof clientId === 'string' && clientId !== this.clientId) {
            this.clientId = clientId
            this.lastActivityKey = null
        }

        if (typeof showWhenPaused == 'boolean') {
            this.setShowWhenPaused(showWhenPaused)
        }
    }
}

module.exports = DiscordRpc
module.exports.buildActivity = buildActivity
module.exports.toExternalImageUrl = toExternalImageUrl
module.exports.encodeFrame = encodeFrame
module.exports.decodeFrames = decodeFrames
module.exports.truncate = truncate
module.exports.getSocketCandidates = getSocketCandidates
module.exports.OP_HANDSHAKE = OP_HANDSHAKE
module.exports.OP_FRAME = OP_FRAME
module.exports.OP_PING = OP_PING
module.exports.OP_PONG = OP_PONG
module.exports.OP_CLOSE = OP_CLOSE
