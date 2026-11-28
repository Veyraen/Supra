const fs = require('fs/promises')
const path = require('path')
const crypto = require('crypto')

const POSITIVE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000
const NEGATIVE_CACHE_TTL_MS = 24 * 60 * 60 * 1000

class LyricsCache {

    constructor(userDataPath) {
        this.cacheDirectory = path.join(userDataPath, 'lyrics-cache')
    }

    getCachePath(track) {

        const key = JSON.stringify({
            title: String(track.name || '').toLowerCase().trim(),
            artist: String(track.artists?.[0] || '').toLowerCase().trim(),
            album: String(track.album || '').toLowerCase().trim(),
            durationSeconds: Math.round((track.durationMs || 0) / 1000)
        })
        const hash = crypto.createHash('sha256').update(key).digest('hex')
        return path.join(this.cacheDirectory, `${hash}.json`)
    }

    async get(track) {

        const filePath = this.getCachePath(track)
        try {
            const record = JSON.parse(await fs.readFile(filePath, 'utf8'))
            const ttl = record.result ? POSITIVE_CACHE_TTL_MS : NEGATIVE_CACHE_TTL_MS
            if (!Number.isFinite(record.cachedAt) || Date.now() - record.cachedAt > ttl) {
                await fs.rm(filePath, { force: true }).catch(() => {})
                return { hit: false }
            }
            return { hit: true, result: record.result }
        } catch {
            return { hit: false }
        }
    }

    async set(track, result) {

        const filePath = this.getCachePath(track)
        await fs.mkdir(this.cacheDirectory, { recursive: true })
        await fs.writeFile(filePath, JSON.stringify({
            cachedAt: Date.now(),
            result
        }))
    }
}

module.exports = LyricsCache
