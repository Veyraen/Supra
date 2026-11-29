const { parseLrc } = require('./lrc-parser')

const LRCLIB_BASE_URL = 'https://lrclib.net/api'
const USER_AGENT = 'Supra/2.0'
const REQUEST_TIMEOUT_MS = 10_000

function cleanTrackTitle(title) {

    return String(title || '')
        .replace(/\s*(?:\([^)]*remaster[^)]*\)|\[[^\]]*remaster[^\]]*\])/gi, '')
        .replace(/\s*[-–—]\s*remaster(?:ed)?(?:\s+\d{4})?.*$/i, '')
        .replace(/\s*\(?\bfeat(?:uring)?\.?\s+.*$/i, '')
        .replace(/\s+/g, ' ')
        .trim()
}

function normalizeText(value) {

    return String(value || '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
}

function scoreCandidate(candidate, track) {

    let score = 0

    const candidateTrack = normalizeText(cleanTrackTitle(candidate.trackName || candidate.name))
    const candidateArtist = normalizeText(candidate.artistName)
    const candidateAlbum = normalizeText(candidate.albumName)
    const trackName = normalizeText(cleanTrackTitle(track.name))
    const artistName = normalizeText(track.artists?.[0])
    const albumName = normalizeText(track.album)

    if (candidateTrack === trackName) score += 6
    if (candidateArtist === artistName) score += 4
    if (candidateAlbum && candidateAlbum === albumName) score += 2
    if (candidate.syncedLyrics) score += 3

    const durationSeconds = Math.round((track.durationMs || 0) / 1000)
    if (durationSeconds && Number.isFinite(candidate.duration)) {
        const durationDelta = Math.abs(candidate.duration - durationSeconds)
        if (durationDelta <= 2) score += 3
        else if (durationDelta <= 5) score += 1
    }

    return score
}

class LrclibApi {

    async request(path, params) {

        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
        let response

        try {
            response = await fetch(`${LRCLIB_BASE_URL}${path}?${params}`, {
                headers: { 'User-Agent': USER_AGENT },
                signal: controller.signal
            })
        } catch (error) {
            if (error.name === 'AbortError') {
                throw new Error(`LRCLIB request timed out after ${REQUEST_TIMEOUT_MS}ms`)
            }
            throw error
        } finally {
            clearTimeout(timeout)
        }

        if (response.status === 404) return null
        if (!response.ok) throw new Error(`LRCLIB request failed: ${response.status}`)
        return response.json()
    }

    toLyricsResult(candidate) {

        if (!candidate?.syncedLyrics) return null

        const lines = parseLrc(candidate.syncedLyrics)
        if (lines.length === 0) return null

        return {
            source: 'lrclib',
            id: candidate.id,
            trackName: candidate.trackName || candidate.name,
            artistName: candidate.artistName,
            albumName: candidate.albumName,
            duration: candidate.duration,
            lines
        }
    }

    async findSyncedLyrics(track) {

        if (!track?.name || !track.artists?.length) return null

        const matchTrack = {
            ...track,
            name: cleanTrackTitle(track.name)
        }
        const exactParams = new URLSearchParams({
            track_name: matchTrack.name,
            artist_name: track.artists[0]
        })

        if (track.album) exactParams.set('album_name', track.album)
        if (track.durationMs) {
            exactParams.set('duration', String(Math.round(track.durationMs / 1000)))
        }

        let exactError = null
        try {
            const exactCandidate = await this.request('/get', exactParams)
            const exactResult = this.toLyricsResult(exactCandidate)
            if (exactResult) return exactResult
        } catch (error) {
            exactError = error
            console.warn('LRCLIB exact lookup failed; trying search:', error.message)
        }

        const searchParams = new URLSearchParams({
            track_name: matchTrack.name,
            artist_name: track.artists[0]
        })
        if (track.album) searchParams.set('album_name', track.album)

        const candidates = await this.request('/search', searchParams)
        if (!Array.isArray(candidates) || candidates.length === 0) {
            if (exactError) throw exactError
            return null
        }

        const bestCandidate = candidates
            .filter((candidate) => candidate.syncedLyrics)
            .sort((a, b) => scoreCandidate(b, matchTrack) - scoreCandidate(a, matchTrack))[0]

        return this.toLyricsResult(bestCandidate)
    }
}

module.exports = LrclibApi
module.exports.cleanTrackTitle = cleanTrackTitle
module.exports.scoreCandidate = scoreCandidate
module.exports.normalizeText = normalizeText
