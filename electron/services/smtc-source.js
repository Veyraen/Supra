const path = require('path')
const { spawn } = require('child_process')

const MAX_RESTARTS = 5
const RESTART_DELAY_MS = 2_000
const ART_WAIT_MS = 400
const SNAPSHOT_STALE_MS = 5_000

// How many recent covers to keep. The helper re-sends artwork on every
// poll, so a small history is enough to cover track changes.
const ART_CACHE_LIMIT = 12

function getHelperPath() {

    // Scripts can't run from inside app.asar, so they are unpacked on build.
    return path
        .join(__dirname, '../helpers/smtc-helper.ps1')
        .replace('app.asar', 'app.asar.unpacked')
}

// Playback source backed by the Windows media session (SMTC). It exposes the
// same playback-state shape as SpotifyApi, so the rest of the app is unchanged.
class SmtcSource {

    constructor({ appFilter = 'spotify' } = {}) {

        this.appFilter = appFilter
        this.child = null
        this.buffer = ''
        this.snapshot = null
        this.snapshotAt = 0
        this.art = new Map()
        this.keySeenAt = new Map()
        this.restarts = 0
        this.stopped = false
        this.failed = false
        this.lastError = null
    }

    isSupported() {

        return process.platform === 'win32'
    }

    // Resolves true once the helper delivers its first message, false if it
    // can't run (not Windows, PowerShell missing, SMTC unavailable).
    start() {

        if (!this.isSupported()) {
            this.failed = true
            return Promise.resolve(false)
        }

        this.stopped = false
        this.failed = false
        this.restarts = 0
        this.snapshot = null

        return new Promise((resolve) => {

            let settled = false
            const settle = (value) => {
                if (settled) return
                settled = true
                resolve(value)
            }

            this.spawnHelper(() => settle(true), () => settle(false))

            setTimeout(() => settle(Boolean(this.snapshot)), 8_000)
        })
    }

    spawnHelper(onFirstMessage, onFailure) {

        let child

        try {
            child = spawn('powershell.exe', [
                '-NoProfile',
                '-NonInteractive',
                '-ExecutionPolicy', 'Bypass',
                '-File', getHelperPath(),
                '-AppFilter', this.appFilter || ''
            ], {
                windowsHide: true,
                stdio: ['ignore', 'pipe', 'pipe']
            })
        } catch (error) {
            this.failed = true
            this.lastError = error.message
            onFailure()
            return
        }

        this.child = child
        this.buffer = ''
        let gotMessage = false

        child.stdout.setEncoding('utf8')
        child.stdout.on('data', (chunk) => {

            this.buffer += chunk
            const lines = this.buffer.split(/\r?\n/)
            this.buffer = lines.pop()

            for (const line of lines) {
                if (this.handleLine(line) && !gotMessage) {
                    gotMessage = true
                    this.failed = false
                    this.restarts = 0
                    onFirstMessage()
                }
            }
        })

        child.stderr.setEncoding('utf8')
        child.stderr.on('data', (chunk) => {
            this.lastError = chunk.trim()
            console.warn('SMTC helper:', this.lastError)
        })

        child.on('error', (error) => {
            this.lastError = error.message
            console.warn('SMTC helper failed to start:', error.message)
        })

        child.on('exit', () => {

            if (this.child === child) this.child = null
            if (this.stopped) return

            if (!gotMessage) onFailure()

            if (this.restarts >= MAX_RESTARTS) {
                this.failed = true
                return
            }

            this.restarts += 1
            setTimeout(() => {
                if (!this.stopped) this.spawnHelper(() => {}, () => {})
            }, RESTART_DELAY_MS)
        })
    }

    handleLine(line) {

        const text = line.replace(/^﻿/, '').trim()
        if (!text.startsWith('{')) return false

        let message

        try {
            message = JSON.parse(text)
        } catch {
            return false
        }

        if (message.type === 'state') {
            this.snapshot = message
            this.snapshotAt = Date.now()
            if (message.key && !this.keySeenAt.has(message.key)) {
                this.keySeenAt.set(message.key, Date.now())
                if (this.keySeenAt.size > 50) {
                    this.keySeenAt.delete(this.keySeenAt.keys().next().value)
                }
            }
        } else if (message.type === 'art' && message.key && message.dataUrl) {
            this.art.set(message.key, message.dataUrl)
            if (this.art.size > ART_CACHE_LIMIT) {
                this.art.delete(this.art.keys().next().value)
            }
        } else if (message.type === 'debug') {
            console.log('SMTC helper:', message.message)
        } else if (message.type === 'error') {
            this.lastError = message.message
            console.warn('SMTC helper error:', message.message)
        }

        return true
    }

    stop() {

        this.stopped = true

        if (this.child) {
            this.child.kill()
            this.child = null
        }
    }

    // True when SMTC can't be used and the caller should fall back.
    isUnavailable() {

        return this.failed || !this.isSupported()
    }

    async getPlaybackState() {

        const receivedAt = Date.now()
        const snapshot = this.snapshot

        const empty = {
            connected: true,
            timestamp: receivedAt,
            progressMs: 0,
            observedProgressMs: 0,
            responseLatencyMs: 0,
            receivedAt,
            isPlaying: false,
            track: null
        }

        if (
            !snapshot?.session ||
            !snapshot.title ||
            receivedAt - this.snapshotAt > SNAPSHOT_STALE_MS
        ) {
            return empty
        }

        // Give a new track's artwork a moment to arrive, because the UI only
        // reads the artwork when the track first appears.
        const seenAt = this.keySeenAt.get(snapshot.key) || receivedAt
        while (
            !this.art.has(snapshot.key) &&
            Date.now() - seenAt < ART_WAIT_MS
        ) {
            await new Promise((resolve) => setTimeout(resolve, 100))
        }

        const live = this.snapshot?.key === snapshot.key
            ? this.snapshot
            : snapshot
        const now = Date.now()
        const ageMs = live.playing
            ? Math.max(0, now - this.snapshotAt)
            : 0
        const progressMs = Math.min(
            live.durationMs || Infinity,
            live.positionMs + ageMs
        )

        return {
            connected: true,
            timestamp: now,
            progressMs,
            observedProgressMs: progressMs,
            responseLatencyMs: 0,
            receivedAt: now,
            isPlaying: Boolean(live.playing),
            track: {
                id: `smtc:${live.key}`,
                uri: '',
                name: live.title,
                durationMs: live.durationMs,
                artists: live.artist ? [live.artist] : [],
                album: live.album || '',
                imageUrl: this.art.get(live.key) || ''
            }
        }
    }
}

module.exports = SmtcSource
