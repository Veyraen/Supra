const SpotifyApi = require('../services/spotify-api')
const SpotifyAuth = require('../services/spotify-auth')
const SmtcSource = require('../services/smtc-source')
const LyricsProvider = require('../services/lyrics-provider')

const PLAYBACK_VERIFY_INTERVAL_MS = 5_000
const PAUSED_VERIFY_INTERVAL_MS = 3_000
const SCHEDULER_WATCHDOG_MS = 8_000
const SOFT_RESYNC_THRESHOLD_MS = 150
const HARD_RESYNC_THRESHOLD_MS = 500
const SOFT_RESYNC_STRENGTH = 0.2
const LYRIC_LEAD_MS = 0
const SMTC_POLL_INTERVAL_MS = 1_000
const RENDERER_DRIFT_THRESHOLD_MS = 300

function getCompensatedProgressMs(playbackState) {

    if (!playbackState) {
        return 0
    }

    const baseProgressMs =
        playbackState.progressMs || 0

    const latencyMs =
        playbackState.isPlaying
            ? playbackState.responseLatencyMs || 0
            : 0

    return Math.max(
        0,
        baseProgressMs + latencyMs + LYRIC_LEAD_MS
    )
}

function startSpotifyIPC(win, app, lyricsController, settings = {}, {
    onSourceChange = () => {},
    onTrackChange = () => {},
    onPlaybackState = () => {}
} = {}) {

    const auth =
        new SpotifyAuth({
            userDataPath: app.getPath('userData'),
            clientId: settings.spotify?.clientId
        })

    const spotifyApi =
        new SpotifyApi({
            auth
        })

    const lyricsProvider =
        new LyricsProvider({
            userDataPath: app.getPath('userData')
        })

    let activeTrackId = null
    let playbackGeneration = 0
    let watchdogId = null
    let timelineVerificationTimer = null
    let timelineVerificationInFlight = false
    let timelineVerificationInFlightGeneration = null
    let lastPlaybackState = null
    let lastIsPlaying = false
    let authenticationInFlight = null

    // Playback comes from the Windows media session (SMTC) by default, which
    // needs no Spotify account. The Spotify Web API is the fallback.
    const smtc =
        new SmtcSource({
            appFilter: settings.playback?.appFilter ?? 'spotify'
        })
    let wantsSmtc =
        (settings.playback?.source ?? 'smtc') === 'smtc'
    let usingSmtc = false
    let smtcPollTimer = null
    let smtcPollInFlight = false
    let lastSentToRenderer = null

    // title|artist -> spotify id (or null when nothing matched), so a track
    // is looked up once however many times the playback loop sees it.
    const trackIdCache = new Map()
    const trackIdPending = new Set()
    const TRACK_ID_CACHE_LIMIT = 200

    // Track -> Spotify id, used only to decorate Rich Presence with the real
    // cover. Never throws: a miss simply leaves the bundled art in place.
    async function resolveSpotifyTrackId(track) {

        if (!track) return null

        // The Spotify source already knows the real id.
        if (typeof track.uri == 'string' && track.uri.startsWith('spotify:track:')) {
            return track.uri.slice('spotify:track:'.length) || null
        }

        const artist =
            Array.isArray(track.artists) ? track.artists[0] || '' : ''

        const key =
            `${track.name || ''}|${artist}`.toLowerCase()

        if (!track.name || !key.trim()) return null

        if (trackIdCache.has(key)) return trackIdCache.get(key)

        let id = null

        try {
            id = await spotifyApi.findTrackId({
                name: track.name,
                artist,
                durationMs: track.durationMs
            })
        } catch (error) {
            console.error('Spotify track lookup failed:', error)
        }

        // Remember misses too, so a track not on Spotify is not re-searched.
        if (trackIdCache.size >= TRACK_ID_CACHE_LIMIT) {
            trackIdCache.delete(trackIdCache.keys().next().value)
        }

        trackIdCache.set(key, id)

        return id
    }

    // Synchronous view of the cache, for callers that must build presence in
    // one tick. A track that has not been resolved yet reports null and is
    // corrected on the next update once the lookup lands.
    function peekSpotifyTrackId(track) {

        if (!track) return null

        if (typeof track.uri == 'string' && track.uri.startsWith('spotify:track:')) {
            return track.uri.slice('spotify:track:'.length) || null
        }

        const artist =
            Array.isArray(track.artists) ? track.artists[0] || '' : ''

        const key =
            `${track.name || ''}|${artist}`.toLowerCase()

        if (!key.trim()) return null

        // Trimmed for the same-reason: the id must not be rounded to a
        // Promise or an object by the presence builder.
        const cached = trackIdCache.get(key)

        return typeof cached == 'string' ? cached : null
    }

    // Kicks off a lookup for a track if it has not been seen. Fire and forget:
    // the caller is the playback loop, which will repaint once it resolves.
    function primeSpotifyTrackId(track) {

        if (!track || !track.name) return

        const artist =
            Array.isArray(track.artists) ? track.artists[0] || '' : ''

        const key =
            `${track.name}|${artist}`.toLowerCase()

        if (trackIdCache.has(key) || trackIdPending.has(key)) return

        trackIdPending.add(key)

        resolveSpotifyTrackId(track)
            .catch(() => null)
            .finally(() => { trackIdPending.delete(key) })
    }

    function fetchPlaybackState() {

        return usingSmtc
            ? smtc.getPlaybackState()
            : spotifyApi.getPlaybackState()
    }

    // SMTC is polled locally every second, so only forward a state to the
    // renderer when something it shows has changed.
    function shouldSendToRenderer(playbackState) {

        if (!usingSmtc || !lastSentToRenderer) return true

        const previous = lastSentToRenderer

        if (
            getPlaybackTrackId(playbackState) !== previous.trackId ||
            Boolean(playbackState.isPlaying) !== previous.isPlaying ||
            (Boolean(playbackState.track?.imageUrl) && !previous.hasImage)
        ) {
            return true
        }

        const predictedMs =
            previous.isPlaying
                ? previous.progressMs + (Date.now() - previous.at)
                : previous.progressMs

        return Math.abs(
            (playbackState.progressMs || 0) - predictedMs
        ) > RENDERER_DRIFT_THRESHOLD_MS
    }

    function getPlaybackTrackId(playbackState) {

        return playbackState?.track?.id || null
    }

    function invalidatePlaybackGeneration(nextTrackId = null) {

        playbackGeneration += 1
        activeTrackId = nextTrackId

        clearTimelineVerificationTimer()
        timelineVerificationInFlight = false
        timelineVerificationInFlightGeneration = null
    }

    function isStaleVerifierResponse({
        generation,
        expectedTrackId
    } = {}) {

        if (!Number.isInteger(generation)) {
            return false
        }

        if (generation !== playbackGeneration) {
            return true
        }

        if (
            expectedTrackId &&
            activeTrackId &&
            expectedTrackId !== activeTrackId
        ) {
            return true
        }

        return false
    }

    async function findLyricsForTrack(track) {

        return lyricsProvider.findSyncedLyrics(track)
    }

    async function loadLyricsForPlayback(
        playbackState,
        generation = playbackGeneration
    ) {

        if (!playbackState?.track || !lyricsController) {
            return null
        }

        const track =
            playbackState.track

        const trackId =
            getPlaybackTrackId(playbackState)

        try {

            const lyricFetchStartedAt =
                Date.now()

            const lyricResult =
                await findLyricsForTrack(track)

            const lyricFetchElapsedMs =
                playbackState.isPlaying
                    ? Date.now() - lyricFetchStartedAt
                    : 0

            if (
                generation !== playbackGeneration ||
                trackId !== activeTrackId
            ) {
                return null
            }

            if (!lyricResult) {
                console.log(
                    'Lyrics not found:',
                    `${track.artists.join(', ')} - ${track.name}`
                )

                lyricsController.clearLyrics({ track })
                return null
            }

            console.log(
                'Lyrics loaded:',
                JSON.stringify(
                    {
                        source: lyricResult.source,
                        track: track.name,
                        artist: track.artists.join(', '),
                        lines: lyricResult.lines.length,
                        startPositionMs:
                            getCompensatedProgressMs(playbackState)
                            + lyricFetchElapsedMs
                    },
                    null,
                    2
                )
            )

            if (lyricResult.source === 'lrclib' && lyricResult.id) {

                const lrclibDebugUrl =
                    `https://lrclib.net/api/get/${lyricResult.id}`

                win.webContents.executeJavaScript(
                    `console.log(${JSON.stringify(
                        `[LRCLIB] ${track.name} — ${lrclibDebugUrl}`
                    )})`
                ).catch(() => {})
            }

            lyricsController.loadLyrics({
                lines: lyricResult.lines,
                startPositionMs:
                    getCompensatedProgressMs(playbackState)
                    + lyricFetchElapsedMs,
                loop: false,
                source: lyricResult.source,
                track,
                playing: playbackState.isPlaying
            })

            if (
                playbackState.isPlaying &&
                generation === playbackGeneration &&
                trackId === activeTrackId
            ) {
                startTimelineVerifier()
            }

            return lyricResult

        } catch (error) {

            console.error('Lyrics load failed:', error)
            return null
        }
    }

    async function reconcilePlayback(playbackState) {

        const responseTrackId =
            getPlaybackTrackId(playbackState)

        if (!playbackState?.connected || !playbackState.track) {
            if (activeTrackId !== null) {
                invalidatePlaybackGeneration(null)
                onTrackChange(null)
            }
            lastPlaybackState =
                playbackState
            lyricsController?.pause()
            clearTimelineVerificationTimer()
            lastIsPlaying = false
            return
        }

        const trackChanged =
            responseTrackId !== activeTrackId

        if (trackChanged) {
            invalidatePlaybackGeneration(responseTrackId)
            lastPlaybackState =
                playbackState

            // A per-track lyric offset, if one is saved, has to take over from
            // the previous track's offset before the lyrics are scheduled.
            onTrackChange(playbackState.track)

            const generation =
                playbackGeneration
            await loadLyricsForPlayback(
                playbackState,
                generation
            )
            lastIsPlaying = playbackState.isPlaying
            return
        }

        lastPlaybackState =
            playbackState

        if (!playbackState.isPlaying) {

            if (lastIsPlaying) {
                lyricsController?.seek(
                    getCompensatedProgressMs(playbackState),
                    false
                )
                console.log('Lyrics scheduler paused')
            }

            lastIsPlaying = false
            startTimelineVerifier()
            return
        }

        if (!lastIsPlaying) {
            lyricsController?.seek(getCompensatedProgressMs(playbackState), true)
            console.log('Lyrics scheduler resumed')
            lastIsPlaying = true
            startTimelineVerifier()
            return
        }

        const localPositionMs =
            lyricsController?.getElapsedMs() || 0

        const spotifyPositionMs =
            getCompensatedProgressMs(playbackState)

        const driftMs =
            Math.abs(spotifyPositionMs - localPositionMs)

        if (driftMs > HARD_RESYNC_THRESHOLD_MS) {
            lyricsController?.seek(spotifyPositionMs, true)
            console.log(
                'Timeline verifier hard-corrected drift:',
                `${Math.round(driftMs)}ms`,
                `(lead ${LYRIC_LEAD_MS}ms)`
            )
        } else if (driftMs > SOFT_RESYNC_THRESHOLD_MS) {
            lyricsController?.softSeek(spotifyPositionMs, SOFT_RESYNC_STRENGTH)
            console.log(
                'Timeline verifier soft-corrected drift:',
                `${Math.round(driftMs)}ms`,
                `(strength ${SOFT_RESYNC_STRENGTH})`
            )
        }

        lastIsPlaying = true
    }

    async function sendPlaybackState({
        log = true,
        generation = null,
        expectedTrackId = null
    } = {}) {

        const playbackState =
            await fetchPlaybackState()

        if (
            isStaleVerifierResponse({
                generation,
                expectedTrackId
            })
        ) {
            return playbackState
        }

        if (log) {
            console.log(
                'Spotify playback state:',
                JSON.stringify(
                    {
                        ...playbackState,
                        track: playbackState.track && {
                            ...playbackState.track,
                            imageUrl: playbackState.track.imageUrl
                                ? '[image]'
                                : ''
                        }
                    },
                    null,
                    2
                )
            )
        }

        if (win.isDestroyed()) return playbackState

        // Consumers outside the renderer (Rich Presence) want every
        // state, not only the ones the renderer would redraw for.
        try {
            onPlaybackState(playbackState)
        } catch (error) {
            console.error('Playback observer failed:', error)
        }

        if (shouldSendToRenderer(playbackState)) {
            lastSentToRenderer = {
                trackId: getPlaybackTrackId(playbackState),
                isPlaying: Boolean(playbackState.isPlaying),
                hasImage: Boolean(playbackState.track?.imageUrl),
                progressMs: playbackState.progressMs || 0,
                at: Date.now()
            }

            win.webContents.send(
                'spotify:playback-state',
                playbackState
            )
        }

        await reconcilePlayback(playbackState)

        return playbackState
    }

    function clearTimelineVerificationTimer() {

        if (!timelineVerificationTimer) return

        clearTimeout(timelineVerificationTimer)
        timelineVerificationTimer = null
    }

    function getVerificationInterval() {

        if (!lastPlaybackState?.isPlaying) {
            return PAUSED_VERIFY_INTERVAL_MS
        }

        const trackDurationMs =
            lastPlaybackState?.track?.durationMs || 0

        if (!trackDurationMs) {
            return PLAYBACK_VERIFY_INTERVAL_MS
        }

        const localPositionMs =
            lyricsController?.getElapsedMs() || 0

        const remainingMs =
            Math.max(0, trackDurationMs - localPositionMs)

        if (remainingMs <= 1_000) return 350
        if (remainingMs <= 2_000) return 500
        if (remainingMs <= 3_000) return 1_000

        return PLAYBACK_VERIFY_INTERVAL_MS
    }

    function startTimelineVerifier({
        immediate = false
    } = {}) {

        clearTimelineVerificationTimer()

        // SMTC has its own poll loop (see startSmtcPolling).
        if (usingSmtc) return

        if (!activeTrackId) return

        const intervalMs =
            immediate
                ? 0
                : getVerificationInterval()

        timelineVerificationTimer =
            setTimeout(() => {
                verifyTimeline().catch((error) => {
                    console.error('Timeline verifier failed:', error)
                    startTimelineVerifier()
                })
            }, intervalMs)
    }

    async function verifyTimeline() {

        if (timelineVerificationInFlight) {
            startTimelineVerifier()
            return
        }

        const generation =
            playbackGeneration

        const expectedTrackId =
            activeTrackId

        timelineVerificationInFlight = true
        timelineVerificationInFlightGeneration =
            generation

        try {
            await sendPlaybackState({
                log: false,
                generation,
                expectedTrackId
            })
        } finally {
            if (
                timelineVerificationInFlightGeneration ===
                generation
            ) {
                timelineVerificationInFlight = false
                timelineVerificationInFlightGeneration = null
            }
        }

        if (
            generation === playbackGeneration &&
            expectedTrackId === activeTrackId &&
            activeTrackId
        ) {
            startTimelineVerifier()
        }
    }

    // Switches between the Windows media session and the Spotify API while
    // the app is running (the Playback source setting).
    async function setSource(source) {

        const nextWantsSmtc = source !== 'spotify'

        if (nextWantsSmtc === wantsSmtc) return

        wantsSmtc = nextWantsSmtc

        stopPlaybackMonitor()
        invalidatePlaybackGeneration(null)

        usingSmtc = false
        lastPlaybackState = null
        lastSentToRenderer = null
        lastIsPlaying = false
        lyricsController?.pause()

        // The Spotify path has nothing to wait for; SMTC announces itself in
        // initialize() once the helper is running.
        if (!wantsSmtc) {
            onSourceChange('spotify')
        }

        await initialize()

        onSourceChange(usingSmtc ? 'smtc' : 'spotify')
    }

    function startSmtcPolling() {

        if (smtcPollTimer) return

        smtcPollTimer = setInterval(() => {

            if (smtcPollInFlight) return

            if (smtc.isUnavailable()) {
                fallBackToSpotify()
                return
            }

            smtcPollInFlight = true

            sendPlaybackState({ log: false })
                .catch((error) => {
                    console.error('SMTC poll failed:', error)
                })
                .finally(() => {
                    smtcPollInFlight = false
                })

        }, SMTC_POLL_INTERVAL_MS)
    }

    function stopSmtcPolling() {

        if (!smtcPollTimer) return

        clearInterval(smtcPollTimer)
        smtcPollTimer = null
    }

    // The media session helper died for good: use the Spotify API if it is set up.
    function fallBackToSpotify() {

        console.warn(
            'SMTC unavailable, falling back to Spotify API:',
            smtc.lastError || 'unknown error'
        )

        stopSmtcPolling()
        smtc.stop()
        usingSmtc = false
        lastSentToRenderer = null
        onSourceChange('spotify')

        initializeSpotify().catch((error) => {
            console.error(error)
        })
    }

    function startPlaybackMonitor() {

        if (usingSmtc) {
            startSmtcPolling()
        }

        startTimelineVerifier({
            immediate: true
        })

        if (watchdogId) return

        watchdogId = setInterval(() => {

            if (!lastIsPlaying) return

            lyricsController?.verifyAlignment(false)

        }, SCHEDULER_WATCHDOG_MS)
    }

    function stopPlaybackMonitor() {

        stopSmtcPolling()
        smtc.stop()
        clearTimelineVerificationTimer()
        timelineVerificationInFlight = false
        timelineVerificationInFlightGeneration = null

        if (watchdogId) {
            clearInterval(watchdogId)
            watchdogId = null
        }
    }

    async function authenticate() {

        // Signing in is only needed for the Spotify API fallback.
        if (usingSmtc) {
            console.log('Using the Windows media session; Spotify sign-in is not needed.')
            return
        }

        if (authenticationInFlight) {
            return authenticationInFlight
        }

        authenticationInFlight = authenticateWithSpotify()

        try {
            return await authenticationInFlight
        } finally {
            authenticationInFlight = null
        }
    }

    async function authenticateWithSpotify() {

        const token =
            await auth.authenticate()

        if (!win.isDestroyed()) {
            win.webContents.send(
                'spotify:auth-change',
                {
                    connected: Boolean(token?.access_token)
                }
            )
        }

        console.log('Spotify auth connected:', Boolean(token?.access_token))

        await sendPlaybackState()
        startPlaybackMonitor()
    }

    async function initialize() {

        if (wantsSmtc) {

            usingSmtc = await smtc.start()

            if (usingSmtc) {

                if (!win.isDestroyed()) {
                    win.webContents.send(
                        'spotify:auth-change',
                        {
                            connected: true,
                            configured: true,
                            source: 'smtc'
                        }
                    )
                }

                console.log('Playback source: Windows media session (SMTC)')
                onSourceChange('smtc')

                await sendPlaybackState()
                startPlaybackMonitor()
                return
            }

            console.warn(
                'SMTC could not start, using Spotify API:',
                smtc.lastError || 'unavailable'
            )
        }

        await initializeSpotify()
    }

    async function initializeSpotify() {

        await auth.loadToken()

        if (auth.token && auth.isTokenExpiringSoon()) {
            try {
                await auth.refreshToken()
            } catch (error) {
                console.error('Spotify startup token refresh failed:', error)
                auth.token = null
            }
        }

        if (!win.isDestroyed()) {
            win.webContents.send(
                'spotify:auth-change',
                {
                    connected: Boolean(auth.token?.access_token),
                    configured: auth.isConfigured()
                }
            )
        }

        console.log(
            'Spotify auth state:',
            JSON.stringify(
                {
                    connected: Boolean(auth.token?.access_token),
                    configured: auth.isConfigured()
                },
                null,
                2
            )
        )

        if (auth.token?.access_token) {
            await sendPlaybackState()
            startPlaybackMonitor()
            return
        }

        if (auth.isConfigured()) {
            await authenticate()
        }
    }

    if (win.webContents.isLoading()) {
            win.webContents.once('did-finish-load', () => {
                initialize().catch((error) => {
                    console.error(error)
                })
            })
        } else {
            initialize().catch((error) => {
                console.error(error)
            })
        }

    return {
        authenticate,
        updateClientId(clientId) {
            auth.clientId = typeof clientId === 'string' ? clientId.trim() : ''
            if (!win.isDestroyed()) {
                win.webContents.send('spotify:auth-change', {
                    connected: Boolean(auth.token?.access_token),
                    configured: auth.isConfigured()
                })
            }
        },
        getSource: () => (usingSmtc ? 'smtc' : 'spotify'),
        resolveSpotifyTrackId,
        peekSpotifyTrackId,
        primeSpotifyTrackId,
        setSource,
        sendPlaybackState,
        getVerificationInterval,
        verifyTimeline,
        startPlaybackMonitor,
        stopPlaybackMonitor
    }
}

module.exports = startSpotifyIPC
