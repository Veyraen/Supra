const fs = require('fs/promises')
const path = require('path')
const crypto = require('crypto')

const MAX_OFFSET_MS = 1000

// Per-track lyric delay corrections, so a track whose lyrics are consistently
// early or late can be fixed once and stay fixed. Keys are derived the same way
// as the lyrics cache (title/artist/album/duration), so a track maps to the
// same entry in both stores.
function createTrackKey(track) {

    const key = JSON.stringify({
        title: String(track?.name || '').toLowerCase().trim(),
        artist: String(track?.artists?.[0] || '').toLowerCase().trim(),
        album: String(track?.album || '').toLowerCase().trim(),
        durationSeconds: Math.round((track?.durationMs || 0) / 1000)
    })

    return crypto.createHash('sha256').update(key).digest('hex')
}

function clampOffsetMs(value) {

    const numeric = Number(value)

    if (!Number.isFinite(numeric)) return null

    return Math.max(-MAX_OFFSET_MS, Math.min(MAX_OFFSET_MS, Math.round(numeric)))
}

class LyricOffsets {

    constructor({
        userDataPath
    }) {

        this.offsetsPath =
            path.join(userDataPath, 'lyric-offsets.json')

        this.offsets =
            {}

        this.loaded =
            false

        this.loadPromise =
            null
    }

    async load() {

        if (this.loaded) return this.offsets

        if (this.loadPromise) return this.loadPromise

        this.loadPromise = (async () => {

            try {

                const contents =
                    await fs.readFile(this.offsetsPath, 'utf8')

                const parsed =
                    JSON.parse(contents)

                this.offsets =
                    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
                        ? parsed
                        : {}

            } catch {

                // Missing or unreadable file: start from no corrections.
                this.offsets = {}
            }

            this.loaded = true
            this.loadPromise = null

            return this.offsets

        })()

        return this.loadPromise
    }

    async save() {

        await fs.mkdir(
            path.dirname(this.offsetsPath),
            {
                recursive: true
            }
        )

        await fs.writeFile(
            this.offsetsPath,
            JSON.stringify(this.offsets, null, 2)
        )

        return this.offsets
    }

    // Returns the saved offset for the track, or null when the track has none
    // (which means "use the global delay").
    async get(track) {

        if (!track?.name) return null

        const offsets =
            await this.load()

        const value =
            clampOffsetMs(offsets[createTrackKey(track)])

        return value

    }

    async set(track, offsetMs) {

        if (!track?.name) return null

        const value =
            clampOffsetMs(offsetMs)

        if (value === null) return null

        const offsets =
            await this.load()

        offsets[createTrackKey(track)] = value

        await this.save()

        return value
    }

    async clear(track) {

        if (!track?.name) return false

        const offsets =
            await this.load()

        const key =
            createTrackKey(track)

        if (!(key in offsets)) return false

        delete offsets[key]

        await this.save()

        return true
    }

    async getAll() {

        return await this.load()
    }
}

module.exports = LyricOffsets
module.exports.createTrackKey = createTrackKey
module.exports.clampOffsetMs = clampOffsetMs
module.exports.MAX_OFFSET_MS = MAX_OFFSET_MS
