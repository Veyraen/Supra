const LRCMUX_GET_URL = 'https://api.lrcmux.dev/get'
const USER_AGENT = 'Supra/2.0.0'
const REQUEST_TIMEOUT_MS = 10_000

class LrcmuxApi {

    async findSyncedLyrics(track) {

        return await this.findWordSyncedLyrics(track)
            || this.findLineSyncedLyrics(track)
    }

    async findWordSyncedLyrics(track) {

        if (!track?.name || !track.artists?.length) return null

        const result = await this.requestSyncedLyrics(track, 'word')
        return result?.lines.some((line) => line.words.length > 0)
            ? result
            : null
    }

    async findLineSyncedLyrics(track) {

        if (!track?.name || !track.artists?.length) return null
        return this.requestSyncedLyrics(track, 'line')
    }

    async requestSyncedLyrics(track, level) {

        const searchParams =
            new URLSearchParams({
                artist: track.artists[0],
                title: track.name,
                format: 'json',
                level,
                strict: 'true'
            })

        if (track.album) {
            searchParams.set('album', track.album)
        }

        if (track.durationMs) {
            searchParams.set(
                'duration',
                String(Math.round(track.durationMs / 1000))
            )
        }

        const controller = new AbortController()
        const timeout = setTimeout(
            () => controller.abort(),
            REQUEST_TIMEOUT_MS
        )

        let response

        try {
            response = await fetch(
                `${LRCMUX_GET_URL}?${searchParams}`,
                {
                    headers: {
                        'User-Agent': USER_AGENT
                    },
                    signal: controller.signal
                }
            )
        } catch (error) {
            if (error.name === 'AbortError') {
                throw new Error(`LRCMux request timed out after ${REQUEST_TIMEOUT_MS}ms`)
            }

            throw error
        } finally {
            clearTimeout(timeout)
        }

        if (response.status === 404) {
            return null
        }

        if (!response.ok) {
            throw new Error(`LRCMux lookup failed: ${response.status}`)
        }

        const result =
            await response.json()

        const lines =
            Array.isArray(result?.lines)
                ? result.lines
                    .filter((line) => (
                        Number.isFinite(line?.start) &&
                        typeof line.text === 'string' &&
                        line.text.trim()
                    ))
                    .map((line) => ({
                        timeMs: line.start,
                        text: line.text.trim(),
                        words: Array.isArray(line.words)
                            ? line.words
                                .filter((word) => (
                                    Number.isFinite(word?.start) &&
                                    Number.isFinite(word?.end) &&
                                    typeof word.text === 'string' &&
                                    word.text.trim()
                                ))
                                .map((word) => ({
                                    startMs: word.start,
                                    endMs: word.end,
                                    text: word.text
                                }))
                            : []
                    }))
                    .sort((firstLine, secondLine) => firstLine.timeMs - secondLine.timeMs)
                : []

        if (lines.length === 0) {
            return null
        }

        return {
            source: `lrcmux-${level}`,
            lines
        }
    }
}

module.exports = LrcmuxApi
