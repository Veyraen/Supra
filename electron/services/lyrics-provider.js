const LocalLrc = require('./local-lrc')
const LrclibApi = require('./lrclib-api')
const LrcmuxApi = require('./lrcmux-api')
const LyricsCache = require('./lyrics-cache')
const { cleanTrackTitle } = require('./lrclib-api')

class LyricsProvider {

    constructor({ userDataPath }) {
        this.localLrc = new LocalLrc({ userDataPath })
        this.lrclib = new LrclibApi()
        this.lrcmux = new LrcmuxApi()
        this.cache = new LyricsCache(userDataPath)
    }

    async findSyncedLyrics(track) {

        const lookupTrack = {
            ...track,
            name: cleanTrackTitle(track.name)
        }
        const cached = await this.cache.get(track)
        const cachedHasWordTiming =
            cached.result?.lines?.some((line) => line.words?.length > 0)

        if (cached.hit && cachedHasWordTiming) {
            return cached.result
        }

        if (cached.hit && cached.result === null) {
            return await this.localLrc.findSyncedLyrics(track)
        }

        const errors = []
        let completedProviderCount = 0

        const tryProvider = async (lookup) => {
            try {
                const result = await lookup()
                completedProviderCount += 1
                if (result) {
                    await this.cacheResult(track, result)
                    return { result }
                }
            } catch (error) {
                errors.push(error)
                console.warn('Lyrics provider lookup failed:', error.message)
            }

            return { result: null }
        }

        const wordLyrics = await tryProvider(() => (
            this.lrcmux.findWordSyncedLyrics(lookupTrack)
        ))
        if (wordLyrics.result) return wordLyrics.result

        const localLyrics = await this.localLrc.findSyncedLyrics(track)
        if (localLyrics) return localLyrics

        if (cached.hit) return cached.result

        const lrclibLyrics = await tryProvider(() => (
            this.lrclib.findSyncedLyrics(lookupTrack)
        ))
        if (lrclibLyrics.result) return lrclibLyrics.result

        const lineLyrics = await tryProvider(() => (
            this.lrcmux.findLineSyncedLyrics(lookupTrack)
        ))
        if (lineLyrics.result) return lineLyrics.result

        if (errors.length === 0) {
            await this.cacheResult(track, null)
            return null
        }

        if (completedProviderCount === 0) {
            throw errors[0]
        }

        return null
    }

    async cacheResult(track, result) {

        try {
            await this.cache.set(track, result)
        } catch (error) {
            console.warn('Lyrics cache write failed:', error.message)
        }
    }
}

module.exports = LyricsProvider
