const PLAYBACK_STATE_URL = 'https://api.spotify.com/v1/me/player'
const SEARCH_URL = 'https://api.spotify.com/v1/search'

// Case- and punctuation-insensitive comparison key.
function normalize(text) {

    return String(text || "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
}

// Picks the best search hit for what SMTC reported, or null when nothing is
// close enough to trust. Pure, so it is unit tested without the network.
function pickBestMatch(items, { name, artist, durationMs } = {}) {

    const wantedName =
        normalize(name)

    const wantedArtist =
        normalize(artist)

    let best = null
    let bestScore = 0

    for (const item of items) {

        if (!item?.id) continue

        const itemName =
            normalize(item.name)

        const itemArtist =
            normalize((item.artists || []).map((a) => a.name).join(" "))

        // The title has to match, or the artwork would be plainly wrong.
        if (!wantedName || !itemName || itemName !== wantedName) continue

        if (wantedArtist && itemArtist && !itemArtist.includes(wantedArtist)) {
            continue
        }

        // Prefer the hit whose length matches, which separates a studio cut
        // from a live or extended version of the same song.
        let score = 1

        if (Number.isFinite(durationMs) && durationMs > 0 && item.duration_ms) {

            const deltaMs =
                Math.abs(item.duration_ms - durationMs)

            if (deltaMs > 30_000) continue

            score += 1 - (deltaMs / 30_000)
        }

        if (score > bestScore) {
            bestScore = score
            best = item
        }
    }

    return best
}

class SpotifyApi {

    constructor({
        auth
    }) {

        this.auth = auth
    }

    // Authorised GET with the same 401-refresh the playback call uses. Returns
    // null instead of throwing when the caller can simply carry on without it.
    async requestJson(url, retriedAfterUnauthorized = false) {

        const accessToken =
            await this.auth.getAccessToken()

        if (!accessToken) return null

        let response

        try {

            response = await fetch(url, {
                headers: {
                    Authorization: `Bearer ${accessToken}`
                },
                signal: AbortSignal.timeout(10_000)
            })

        } catch {
            return null
        }

        if (response.status === 401 && !retriedAfterUnauthorized) {

            try {
                await this.auth.refreshToken()
            } catch {
                return null
            }

            return this.requestJson(url, true)
        }

        // Rate limited or otherwise unavailable: the caller falls back.
        if (!response.ok) return null

        try {
            return await response.json()
        } catch {
            return null
        }
    }

    // Finds the Spotify track for a title/artist pair, so a track playing in
    // another app (through SMTC) can still show real cover art on Discord.
    // Returns null when nothing matches convincingly enough to trust.
    async findTrackId({ name, artist, durationMs } = {}) {

        if (!name) return null

        const query =
            artist
                ? `track:"${name}" artist:"${artist}"`
                : `track:"${name}"`

        const url =
            `${SEARCH_URL}?q=${encodeURIComponent(query)}&type=track&limit=5`

        const body =
            await this.requestJson(url)

        const items =
            body?.tracks?.items

        if (!Array.isArray(items) || items.length === 0) return null

        return pickBestMatch(items, { name, artist, durationMs })?.id || null
    }

    async getPlaybackState(retriedAfterUnauthorized = false, retriedAfterRateLimit = false) {

        const requestedAt =
            Date.now()

        const accessToken =
            await this.auth.getAccessToken()

        if (!accessToken) {
            return {
                connected: false,
                reason: 'not-authenticated'
            }
        }

        const response =
            await fetch(
                PLAYBACK_STATE_URL,
                {
                    headers: {
                        Authorization: `Bearer ${accessToken}`
                    },
                    signal: AbortSignal.timeout(10_000)
                }
            )

        if (response.status === 204) {
            return {
                connected: true,
                isPlaying: false,
                item: null,
                progressMs: 0
            }
        }

        if (response.status === 401) {
            if (retriedAfterUnauthorized) {
                return { connected: false, reason: 'not-authenticated' }
            }
            try {
                await this.auth.refreshToken()
            } catch {
                return {
                    connected: false,
                    reason: 'not-authenticated'
                }
            }

            return this.getPlaybackState(true)
        }

        if (response.status === 429) {
            if (retriedAfterRateLimit) {
                throw new Error('Spotify playback request is still rate limited')
            }
            const retryAfterSeconds = Number(response.headers.get('retry-after'))
            const retryDelayMs = Number.isFinite(retryAfterSeconds)
                ? Math.min(30_000, Math.max(0, retryAfterSeconds * 1000))
                : 1000
            await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
            return this.getPlaybackState(retriedAfterUnauthorized, true)
        }

        if (!response.ok) {
            throw new Error(`Spotify playback request failed: ${response.status}`)
        }

        const playback =
            await response.json()

        return this.normalizePlaybackState(
            playback,
            {
                requestedAt,
                receivedAt: Date.now()
            }
        )
    }

    normalizePlaybackState(playback, timing = {}) {

        const item =
            playback.item || null

        const receivedAt =
            timing.receivedAt || Date.now()

        const requestedAt =
            timing.requestedAt || receivedAt

        const roundTripMs =
            Math.max(0, receivedAt - requestedAt)

        const responseLatencyMs =
            Math.round(roundTripMs / 2)

        return {
            connected: true,
            timestamp: playback.timestamp,
            progressMs: playback.progress_ms || 0,
            observedProgressMs: playback.progress_ms || 0,
            responseLatencyMs,
            receivedAt,
            isPlaying: Boolean(playback.is_playing),
            track: item
                ? {
                    id: item.id,
                    uri: item.uri,
                    name: item.name,
                    durationMs: item.duration_ms,
                    artists: Array.isArray(item.artists)
                        ? item.artists.map((artist) => artist.name)
                        : [],
                    album: item.album?.name || '',
                    imageUrl: item.album?.images?.[0]?.url || ''
                }
                : null
        }
    }
}

module.exports = SpotifyApi
module.exports.pickBestMatch = pickBestMatch
module.exports.normalizeMatchText = normalize
