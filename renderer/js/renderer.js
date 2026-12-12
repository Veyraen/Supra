import Kawarp
from '../../node_modules/@kawarp/core/dist/index.js'
import {
    createLyricLineElement,
    getPillLyricParts,
    settleLyricLine,
    updateWordHighlight
} from './lyric-lines.js'
import { createWaitingDots, updateWaitingDots } from './waiting-dots.js'
import { setupShortcutRecorder } from './shortcut-recorder.js'
import { PlaybackProgress } from './playback-progress.js'
import { createPill } from './pill.js'

const lyricsList =
    document.getElementById('lyrics-list')

const pausedOverlay =
    document.getElementById('paused-overlay')

const noLyricsMessage =
    document.getElementById('no-lyrics-message')

const lyricsWrapper =
    document.getElementById('lyrics-wrapper')

const lyricsWaitIndicator =
    document.getElementById('lyrics-wait-indicator')

const lyricsWaitDots = createWaitingDots(lyricsWaitIndicator)

const webglCanvas =
    document.getElementById(
        'webgl-background'
    )

const kawarpCanvas =
    document.getElementById(
        'kawarp-background'
    )

const overlay =
    document.getElementById('overlay')

const resizeHandle =
    document.getElementById('resize-handle')

const sceneA =
    document.getElementById('scene-a')

const sceneB =
    document.getElementById('scene-b')

let activeScene =
    sceneA

const trackArtwork =
    document.getElementById('track-artwork')

const liquidBackground =
    document.getElementById('liquid-background')

const liquidLayers =
    document.querySelectorAll('.liquid-layer')

const trackTitle =
    document.getElementById('track-title')

const trackArtist =
    document.getElementById('track-artist')

const settingsPanel =
    document.getElementById('settings-panel')

const settingsButton =
    document.getElementById('settings-button')

const minimizeButton =
    document.getElementById('minimize-button')

const closeButton =
    document.getElementById('close-button')

const fullscreenButton =
    document.getElementById('fullscreen-button')

const playbackProgress =
    document.getElementById('playback-progress')

const playbackProgressFill =
    document.getElementById('playback-progress-fill')

const playbackElapsedLabel =
    document.getElementById('playback-elapsed')

const playbackDurationLabel =
    document.getElementById('playback-duration')

// Dynamic pill (compact Dynamic Island style mode, see js/pill.js).
const pill = createPill(window.electronAPI)
const pillRoot = document.getElementById('pill')
let pillActive = false

const playbackProgressController = new PlaybackProgress({
    fill: playbackProgressFill,
    elapsedLabel: playbackElapsedLabel,
    durationLabel: playbackDurationLabel,
    onFrame: (elapsedMs) => {
        updateWordHighlights(elapsedMs)
        pill?.setElapsed(elapsedMs, playbackProgressController.durationMs)
    }
})

const syncLyricsButton =
    document.getElementById('sync-lyrics-button')

const saveSettingsButton =
    document.getElementById('save-settings')

const cancelSettingsButton =
    document.getElementById('cancel-settings')

const resetSettingsButton =
    document.getElementById('reset-settings')

const resetConfirmDialog =
    document.getElementById('reset-confirm-dialog')

const resetConfirmYesButton =
    document.getElementById('reset-confirm-yes')

const resetConfirmNoButton =
    document.getElementById('reset-confirm-no')

const backgroundModeInputs =
    document.querySelectorAll(
        'input[name="background-mode"]'
    )

const lyricAnimationInputs =
    document.querySelectorAll(
        'input[name="lyric-animation"]'
    )

const playbackSourceInputs =
    document.querySelectorAll(
        'input[name="playback-source"]'
    )

const spotifyConnectionFields =
    document.getElementById('spotify-connection-fields')

// The Client ID only matters for the Spotify API source, and so does Rich
// Presence: only Spotify can resolve a real track id for the cover art.
function updateSpotifyConnectionVisibility() {

    const selected =
        [...playbackSourceInputs]
            .find(radio => radio.checked)
            ?.value || 'smtc'

    spotifyConnectionFields.hidden = selected !== 'spotify'

    syncDiscordAvailability(selected === 'spotify')
}

playbackSourceInputs.forEach((radio) => {
    radio.addEventListener('change', updateSpotifyConnectionVisibility)
})

const webglPreviewCanvas =
    document.getElementById('webgl-preview')

const kawarpPreviewCanvas =
    document.getElementById('kawarp-preview')

const previewLiquidLayers =
    document.querySelectorAll('.preview-liquid-layer')

const settingsInputs = {
    spotifyClientId: document.getElementById('spotify-client-id'),
    clickThrough: document.getElementById('shortcut-click-through'),
    quit: document.getElementById('shortcut-quit'),
    lyricDelay: document.getElementById('lyric-delay'),
    lowPowerMode: document.getElementById('low-power-mode'),
    discordEnabled: document.getElementById('discord-enabled'),
    discordShowPaused: document.getElementById('discord-show-paused'),
    spotifyLogin: document.getElementById('shortcut-spotify-login'),
    playbackRefresh: document.getElementById('shortcut-playback-refresh'),
    lyricDelayLater: document.getElementById('shortcut-lyric-delay-later'),
    lyricDelayEarlier: document.getElementById('shortcut-lyric-delay-earlier')
}

const lyricDelayValue = document.getElementById('lyric-delay-value')

const saveTrackOffsetButton = document.getElementById('save-track-offset')
const clearTrackOffsetButton = document.getElementById('clear-track-offset')
const trackOffsetValue = document.getElementById('track-offset-value')

// The per-track offset that is currently saved for the playing track, or null
// when the track is using the global delay.
let savedTrackOffsetMs = null
let hasActiveTrack = false

function updateLyricDelayValue() {
    const value = Number(settingsInputs.lyricDelay.value)
    lyricDelayValue.textContent = `${value > 0 ? '+' : ''}${value} ms`
}

function formatOffsetMs(value) {
    return `${value > 0 ? '+' : ''}${value} ms`
}

function renderTrackOffset() {

    if (!trackOffsetValue) return

    if (!hasActiveTrack) {

        trackOffsetValue.textContent = 'No track playing'
        trackOffsetValue.classList.remove('is-saved')

    } else if (savedTrackOffsetMs === null) {

        trackOffsetValue.textContent = 'Using global delay'
        trackOffsetValue.classList.remove('is-saved')

    } else {

        trackOffsetValue.textContent = `Saved: ${formatOffsetMs(savedTrackOffsetMs)}`
        trackOffsetValue.classList.add('is-saved')
    }

    if (saveTrackOffsetButton) {
        saveTrackOffsetButton.disabled = !hasActiveTrack
    }

    if (clearTrackOffsetButton) {
        clearTrackOffsetButton.disabled = !hasActiveTrack || savedTrackOffsetMs === null
    }
}

// Asks the main process which track is playing and whether it has an offset.
async function refreshTrackOffset() {

    if (!window.electronAPI?.getLyricOffset) return

    try {

        const result = await window.electronAPI.getLyricOffset()

        hasActiveTrack = Boolean(result?.track)
        savedTrackOffsetMs =
            Number.isFinite(result?.offsetMs) ? result.offsetMs : null

    } catch (error) {
        console.error('Reading the track offset failed:', error)
        hasActiveTrack = false
        savedTrackOffsetMs = null
    }

    renderTrackOffset()
}

async function saveTrackOffset() {

    if (!window.electronAPI?.setLyricOffset) return

    const value =
        Math.max(-1000, Math.min(1000, Number(settingsInputs.lyricDelay.value)))

    try {

        const saved = await window.electronAPI.setLyricOffset(value)

        if (Number.isFinite(saved)) {
            savedTrackOffsetMs = saved
            renderTrackOffset()
        }

    } catch (error) {
        console.error('Saving the track offset failed:', error)
    }
}

async function clearTrackOffset() {

    if (!window.electronAPI?.clearLyricOffset) return

    try {

        await window.electronAPI.clearLyricOffset()

        savedTrackOffsetMs = null

        renderTrackOffset()

    } catch (error) {
        console.error('Clearing the track offset failed:', error)
    }
}

// Rich Presence is only offered with the Spotify source.
let discordAvailable = false

function syncDiscordAvailability(available) {

    discordAvailable = Boolean(available)

    const enabled =
        discordAvailable && settingsInputs.discordEnabled.checked

    if (!discordAvailable) {
        settingsInputs.discordEnabled.checked = false
    }

    settingsInputs.discordEnabled.disabled = !discordAvailable

    settingsInputs.discordShowPaused.disabled = !enabled

    const note = document.getElementById('discord-source-note')

    if (note) note.hidden = discordAvailable
}

// The paused option only means anything while Rich Presence is switched on.
function syncDiscordFieldState() {

    settingsInputs.discordShowPaused.disabled =
        !discordAvailable || !settingsInputs.discordEnabled.checked
}

settingsInputs.discordEnabled.addEventListener('change', syncDiscordFieldState)

settingsInputs.lyricDelay.addEventListener('input', updateLyricDelayValue)

saveTrackOffsetButton?.addEventListener('click', () => {
    saveTrackOffset().catch((error) => {
        console.error(error)
    })
})

clearTrackOffsetButton?.addEventListener('click', () => {
    clearTrackOffset().catch((error) => {
        console.error(error)
    })
})

renderTrackOffset()

setupShortcutRecorder(
    settingsInputs.clickThrough
)

setupShortcutRecorder(
    settingsInputs.quit
)

setupShortcutRecorder(settingsInputs.lyricDelayLater)
setupShortcutRecorder(settingsInputs.lyricDelayEarlier)
setupShortcutRecorder(settingsInputs.spotifyLogin)
setupShortcutRecorder(settingsInputs.playbackRefresh)

function updateOverlayScale() {

    const scale =
        Math.min(
            window.innerWidth,
            window.innerHeight
        ) / BASE_OVERLAY_SIZE

    const isFullscreen =
        overlay?.classList.contains('is-fullscreen')

    const controlsScale =
        Math.max(0.7, Math.min(scale, 1.45))

    const uiScale = isFullscreen
        ? scale
        : controlsScale

    document.documentElement.style.setProperty(
        '--ui-scale',
        uiScale.toFixed(3)
    )

    document.documentElement.style.setProperty(
        '--controls-scale',
        controlsScale.toFixed(3)
    )

    requestAnimationFrame(cacheLyricLayout)
}

function setupTopLeftResize() {

    if (!resizeHandle || !window.electronAPI?.startWindowResize) return

    let pointerId = null
    let startScreenX = 0
    let startScreenY = 0

    resizeHandle.addEventListener('pointerdown', async (event) => {

        if (event.button !== 0) return
        if (settingsPanel?.classList.contains('is-open')) return

        event.preventDefault()
        event.stopPropagation()

        pointerId = event.pointerId
        startScreenX = event.screenX
        startScreenY = event.screenY

        resizeHandle.setPointerCapture(pointerId)
        overlay?.classList.add('is-resizing')

        try {
            await window.electronAPI.startWindowResize()
        } catch (error) {
            console.error(error)
            pointerId = null
            overlay?.classList.remove('is-resizing')
        }
    })

    let pendingResizeEvent = null

    resizeHandle.addEventListener('pointermove', (event) => {

        if (pointerId !== event.pointerId) return

        event.preventDefault()

        pendingResizeEvent = event

        if (pendingResizeEvent === event) {
            requestAnimationFrame(() => {
                if (!pendingResizeEvent) return
                window.electronAPI.resizeWindowFromTopLeft?.({
                    deltaX: pendingResizeEvent.screenX - startScreenX,
                    deltaY: pendingResizeEvent.screenY - startScreenY
                })
                pendingResizeEvent = null
            })
        }
    })

    const finishResize = (event) => {

        if (pointerId !== event.pointerId) return

        try {
            resizeHandle.releasePointerCapture(pointerId)
        } catch {
            // Pointer capture may already be released by Chromium.
        }

        pointerId = null
        overlay?.classList.remove('is-resizing')
        window.electronAPI.finishWindowResize?.()
    }

    resizeHandle.addEventListener('pointerup', finishResize)
    resizeHandle.addEventListener('pointercancel', finishResize)
}

let previewKawarp = null
let previewKawarpInitialized = false
let previewKawarpLowPowerTimer = null
let kawarpLowPowerTimer = null
let threeModulePromise = null

let webglPreviewInitialized = false
let webglPreviewRenderer = null
let webglPreviewRunning = false
let webglPreviewAnimationFrame = null
let webglPreviewFrameTimer = null
let activeSettingsPreviewMode = null

let kawarp = null
let kawarpInitialized = false

let webglInitialized = false
let webglRenderer = null
let webglScene = null
let webglCamera = null
let webglMaterial = null
let webglTextureLoader = null
let webglClock = null
let webglAnimationFrame = null
let webglFrameTimer = null
let webglRunning = false

let currentTexture = null
let webglFallbackTexture = null
let pendingWebGLTextureDispose = null
let webglArtworkUrl = null
let fadeStartTime = 0
const CROSSFADE_DURATION = 800
const WEBGL_FRAME_INTERVAL_MS = 1000 / 30
const WEBGL_PIXEL_RATIO_LIMIT = 1.15
const BASE_OVERLAY_SIZE = 400

function loadThreeModule() {
    if (!threeModulePromise) {
        threeModulePromise = import('../../node_modules/three/build/three.module.js')
            .catch((error) => {
                threeModulePromise = null
                throw error
            })
    }
    return threeModulePromise
}

function isLowPowerMode() {
    return Boolean(currentSettings?.overlay?.lowPowerMode)
}

function getWebGLPixelRatio() {
    const qualityLimit = isLowPowerMode() ? 0.75 : WEBGL_PIXEL_RATIO_LIMIT
    return Math.min(window.devicePixelRatio || 1, qualityLimit)
}

function getWebGLFrameIntervalMs() {
    return isLowPowerMode() ? 1000 / 15 : WEBGL_FRAME_INTERVAL_MS
}

let currentTrackId = null
let currentArtworkUrl =
    null

// Shown until a real track starts and its lyrics arrive. Deliberately not
// song lyrics: an app waiting for music should look like it is waiting,
// not like it is playing something the user did not choose.
let lyrics = [

    {
        timeMs: 0,
        text: 'Play something on Spotify'
    },

    {
        timeMs: 3000,
        text: 'and the lyrics follow'
    },

    {
        timeMs: 6000,
        text: 'along line by line'
    }

]

let activeIndex = 0
// False while the placeholder preview lyrics are showing.
let hasRealLyrics = false
let pendingActiveLyricIndex = null
let pendingActiveLyricEndMs = null
let pendingActiveLyricFrame = null

let wasMediaPlaying = true
let pausedBadgeTimer = null

// The badge only appears once the state is steady. A brief pause (a skip, a
// seek, a stutter) resolves before it shows, so it never flashes.
const PAUSED_BADGE_DELAY_MS = 320

// Keep in sync with the .paused-badge opacity transition in overlay.css: how
// long the overlay element must stay mounted after the badge starts fading.
const PAUSED_BADGE_FADE_MS = 480

// Which state the badge is showing: 'paused', 'stopped' or 'idle'.
let pausedState = null

const pausedBadgeText = document.getElementById('paused-text')

function getInactiveState(playbackState) {

    // A track exists and is merely not playing: this is a genuine pause.
    if (playbackState?.track) return 'paused'

    // Nothing at all is playing yet, or the session went away.
    return 'idle'
}

function getInactiveLabel(state, playbackState) {

    if (state === 'paused') return 'Paused'

    if (playbackState?.track) return 'Stopped'

    return 'Nothing playing'
}

function renderPausedState(state, playbackState) {

    if (!pausedOverlay) return

    // The label depends on the track, not just the state, so it is refreshed
    // whenever this runs even if the state itself has not changed.
    const label = getInactiveLabel(state, playbackState)

    if (pausedBadgeText && pausedBadgeText.textContent !== label) {
        pausedBadgeText.textContent = label
    }

    if (state === pausedState) return

    pausedState = state

    pausedOverlay.dataset.state = state

    pausedOverlay.setAttribute('aria-hidden', state === null ? 'true' : 'false')

    // The lyric reel only settles for a real pause. When nothing has played
    // yet there is nothing to hold, so the overlay just shows the badge.
    overlay?.classList.toggle(
        'is-settled',
        state === 'paused' || state === 'stopped'
    )
}

function clearPausedBadgeTimer() {

    if (pausedBadgeTimer) {
        clearTimeout(pausedBadgeTimer)
        pausedBadgeTimer = null
    }
}

function showPausedOverlay(playbackState) {

    const nextState = getInactiveState(playbackState)

    // Always keep the label in sync (the track can change while paused), but
    // only run the reveal once: this is called on every playback poll, and
    // restarting the timer each time would keep the badge from settling in.
    renderPausedState(nextState, playbackState)

    if (!pausedOverlay) return

    if (pausedOverlay.classList.contains('is-visible')) return

    clearPausedBadgeTimer()

    // Mount first, then reveal on the next frame so the transition runs.
    pausedOverlay.classList.add('is-visible')

    pausedBadgeTimer = setTimeout(() => {
        pausedBadgeTimer = null
        pausedOverlay.classList.add('show-badge')
    }, PAUSED_BADGE_DELAY_MS)
}

function hidePausedOverlay() {

    clearPausedBadgeTimer()

    if (!pausedOverlay) return

    pausedOverlay.classList.remove('show-badge')

    // Drop the reel back to its resting state straight away; the badge fades
    // out independently.
    overlay?.classList.remove('is-settled')

    renderPausedState(null, null)

    // The overlay element only needs to stay mounted for as long as the badge
    // takes to fade, which the CSS transition defines.
    pausedBadgeTimer = setTimeout(() => {
        pausedBadgeTimer = null
        pausedOverlay.classList.remove('is-visible')
    }, PAUSED_BADGE_FADE_MS)
}

let lyricElements = []
let centerFrame = null
let activeArtworkUrl = ''
let currentSettings = null
let lyricPreviewOffset = 0
let lyricPreviewFrame = null
let cachedWrapperHeight = 0
let cachedLyricsHeight = 0
let cachedLyricOffsets = []
let lyricStaggerFrame = null
let lyricStaggerCleanupTimer = null
const LYRIC_WHEEL_SENSITIVITY = 1.05
const LYRIC_SYNC_BUTTON_THRESHOLD_RATIO = 0.22
const LYRIC_STAGGER_DELAY_MS = 55
const LYRIC_STAGGER_DURATION_MS = 640
const LYRIC_STAGGER_MAX_DELAY_MS = 440

function clamp(value, min, max) {

    return Math.min(Math.max(value, min), max)
}

function cacheLyricLayout() {

    cachedWrapperHeight =
        lyricsWrapper.clientHeight

    cachedLyricsHeight =
        lyricsList.scrollHeight

    cachedLyricOffsets =
        lyricElements.map(
            element => element.offsetTop
        )
}

function getLyricVisualTops() {

    const wrapperRect =
        lyricsWrapper.getBoundingClientRect()

    return lyricElements.map((element) => (
        element.getBoundingClientRect().top - wrapperRect.top
    ))
}

function clearLyricStaggerState() {

    if (lyricStaggerFrame) {
        cancelAnimationFrame(lyricStaggerFrame)
        lyricStaggerFrame = null
    }

    if (lyricStaggerCleanupTimer) {
        clearTimeout(lyricStaggerCleanupTimer)
        lyricStaggerCleanupTimer = null
    }

    lyricElements.forEach((element) => {
        element.getAnimations().forEach((anim) => anim.cancel())
    })
}


function rgbToHsl(red, green, blue) {

    const r = red / 255
    const g = green / 255
    const b = blue / 255

    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const lightness = (max + min) / 2

    if (max === min) {
        return {
            hue: 0,
            saturation: 0,
            lightness
        }
    }

    const delta = max - min
    const saturation =
        lightness > 0.5
            ? delta / (2 - max - min)
            : delta / (max + min)

    let hue

    if (max === r) {
        hue = ((g - b) / delta) + (g < b ? 6 : 0)
    } else if (max === g) {
        hue = ((b - r) / delta) + 2
    } else {
        hue = ((r - g) / delta) + 4
    }

    return {
        hue: hue / 6,
        saturation,
        lightness
    }
}

function hslToRgb(hue, saturation, lightness) {

    if (saturation === 0) {
        const value = Math.round(lightness * 255)
        return [value, value, value]
    }

    const hueToRgb = (p, q, t) => {

        let nextT = t

        if (nextT < 0) nextT += 1
        if (nextT > 1) nextT -= 1
        if (nextT < 1 / 6) return p + ((q - p) * 6 * nextT)
        if (nextT < 1 / 2) return q
        if (nextT < 2 / 3) return p + ((q - p) * ((2 / 3) - nextT) * 6)

        return p
    }

    const q =
        lightness < 0.5
            ? lightness * (1 + saturation)
            : lightness + saturation - (lightness * saturation)

    const p =
        (2 * lightness) - q

    return [
        Math.round(hueToRgb(p, q, hue + (1 / 3)) * 255),
        Math.round(hueToRgb(p, q, hue) * 255),
        Math.round(hueToRgb(p, q, hue - (1 / 3)) * 255)
    ]
}

function tuneColor(rgb) {

    const hsl =
        rgbToHsl(rgb[0], rgb[1], rgb[2])

    return hslToRgb(
        hsl.hue,
        hsl.saturation < 0.12
            ? clamp(hsl.saturation, 0, 0.10)
            : clamp(hsl.saturation * 1.25, 0.22, 0.78),
        clamp(hsl.lightness, 0.28, 0.62)
    )
}

function formatRgb(rgb, alpha = 1) {

    return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`
}

function chooseArtworkColors(imageData) {

    const buckets =
        new Map()

    for (let index = 0; index < imageData.length; index += 4) {

        const alpha =
            imageData[index + 3]

        if (alpha < 180) continue

        const red =
            imageData[index]

        const green =
            imageData[index + 1]

        const blue =
            imageData[index + 2]

        const hsl =
            rgbToHsl(red, green, blue)

        if (hsl.lightness < 0.08 || hsl.lightness > 0.92) continue

        const bucketKey =
            [
                Math.round(red / 24),
                Math.round(green / 24),
                Math.round(blue / 24)
            ].join(',')

        const existing =
            buckets.get(bucketKey) || {
                red: 0,
                green: 0,
                blue: 0,
                count: 0,
                saturation: 0,
                lightness: 0
            }

        existing.red += red
        existing.green += green
        existing.blue += blue
        existing.count += 1
        existing.saturation += hsl.saturation
        existing.lightness += hsl.lightness

        buckets.set(bucketKey, existing)
    }

    return [...buckets.values()]
        .map((bucket) => {

        const count =
            bucket.count

        const averageSaturation =
            bucket.saturation / count

        const averageLightness =
            bucket.lightness / count

        const contrast =
            1 - Math.abs(averageLightness - 0.5) * 1.35

            const score =
            Math.log(count + 1)
            * (0.35 + averageSaturation * 2.6)
            * Math.max(0.2, contrast)

            return {
                score,
                rgb: tuneColor([
                Math.round(bucket.red / count),
                Math.round(bucket.green / count),
                Math.round(bucket.blue / count)
                ])
            }
        })
        .sort((firstColor, secondColor) => secondColor.score - firstColor.score)
        .slice(0, 3)
        .map((color) => color.rgb)
}

function applyArtworkColors(colors) {

    const palette =
        colors.length > 0
            ? colors
            : [[150, 150, 150]]

    const primary =
        palette[0]

    const secondary =
        palette[1] || primary

    const tertiary =
        palette[2] || secondary

    const primaryHsl =
        rgbToHsl(primary[0], primary[1], primary[2])

    const shadowColor =
        hslToRgb(
            primaryHsl.hue,
            clamp(primaryHsl.saturation * 0.75, 0.12, 0.55),
            clamp(primaryHsl.lightness * 0.42, 0.12, 0.32)
        )

    const lightColor =
        hslToRgb(
            primaryHsl.hue,
            clamp(primaryHsl.saturation * 0.55, 0.10, 0.42),
            clamp(primaryHsl.lightness + 0.18, 0.52, 0.74)
        )

    overlay.style.setProperty('--artwork-accent', formatRgb(primary, 0.46))
    overlay.style.setProperty('--artwork-accent-soft', formatRgb(primary, 0.22))
    overlay.style.setProperty('--artwork-secondary', formatRgb(secondary, 0.34))
    overlay.style.setProperty('--artwork-tertiary', formatRgb(tertiary, 0.30))
    overlay.style.setProperty('--artwork-shadow', formatRgb(shadowColor, 0.68))
    overlay.style.setProperty('--artwork-light', formatRgb(lightColor, 0.42))
    overlay.style.setProperty('--artwork-glow', formatRgb(lightColor, 1))
    pillRoot?.style.setProperty('--artwork-glow', formatRgb(lightColor, 1))
    overlay.style.setProperty('--artwork-base', formatRgb(shadowColor, 1))
}

function resetArtworkTheme() {

    [
        '--artwork-accent',
        '--artwork-accent-soft',
        '--artwork-secondary',
        '--artwork-tertiary',
        '--artwork-shadow',
        '--artwork-light',
        '--artwork-base'
    ].forEach((property) => {
        overlay.style.removeProperty(property)
    })
}

function updateArtworkTheme(imageUrl) {

    if (!imageUrl) {
        activeArtworkUrl = ''
        resetArtworkTheme()
        return
    }

    if (imageUrl === activeArtworkUrl) return

    activeArtworkUrl = imageUrl
    resetArtworkTheme()

    const image =
        new Image()

    image.crossOrigin = 'anonymous'

    image.onload = () => {

        if (imageUrl !== activeArtworkUrl) return

        const canvas =
            document.createElement('canvas')

        const size =
            48

        canvas.width = size
        canvas.height = size

        const context =
            canvas.getContext('2d', {
                willReadFrequently: true
            })

        context.drawImage(
            image,
            0,
            0,
            size,
            size
        )

        const imageData =
            context.getImageData(0, 0, size, size).data

        applyArtworkColors(
            chooseArtworkColors(imageData)
        )
    }

    image.onerror = () => {
        activeArtworkUrl = ''
    }

    image.src = imageUrl
}

function getLyricText(line) {

    if (typeof line === 'string') {
        return line
    }

    if (line && typeof line.text === 'string') {
        return line.text
    }

    return ''
}

function getLyricTimeMs(line) {

    if (line && Number.isFinite(line.timeMs)) {
        return line.timeMs
    }

    return null
}

function getActiveRevealDurationMs(index) {

    const currentTimeMs =
        getLyricTimeMs(lyrics[index])

    const nextTimeMs =
        getLyricTimeMs(lyrics[index + 1])

    if (!Number.isFinite(currentTimeMs) || !Number.isFinite(nextTimeMs)) {
        return 1200
    }

    return Math.max(
        450,
        nextTimeMs - currentTimeMs - 1000
    )
}

function renderLyrics(nextLyrics = lyrics) {

    clearPendingActiveLyric()

    clearLyricStaggerState()

    lyrics = nextLyrics
    lyricPreviewOffset = 0

    lyricsList.innerHTML = ''
    lyricElements = []

    lyrics.forEach((line, index) => {
        const lyricText =
            getLyricText(line)
        const div = createLyricLineElement(line, lyricText, {
            startMs: getLyricTimeMs(line),
            durationMs: getActiveRevealDurationMs(index)
        })
        lyricElements.push(div)
        lyricsList.appendChild(div)

    })

    activeIndex =
        Math.max(-1, Math.min(activeIndex, lyrics.length - 1))

    updateLyricClasses()
    requestAnimationFrame(() => {

        cacheLyricLayout()
        centerActiveLyric(false)
    })
}

function updateWordHighlights(progressMs) {

    // The overlay is hidden in pill mode (which has its own highlight), so
    // its words are not updated; they catch up when the overlay returns.
    if (!pillActive) {
        updateWordHighlight(lyricElements[activeIndex], progressMs, clamp)
    }

    updateLyricsWaitIndicator(progressMs)

    if (
        pendingActiveLyricIndex !== null &&
        Number.isFinite(progressMs) &&
        progressMs >= pendingActiveLyricEndMs
    ) {
        schedulePendingActiveLyric()
    }
}

function clearPendingActiveLyric() {
    if (pendingActiveLyricFrame !== null) {
        cancelAnimationFrame(pendingActiveLyricFrame)
        pendingActiveLyricFrame = null
    }

    pendingActiveLyricIndex = null
    pendingActiveLyricEndMs = null
}

function schedulePendingActiveLyric() {
    if (pendingActiveLyricFrame !== null) return

    const requestedIndex = pendingActiveLyricIndex
    pendingActiveLyricFrame = requestAnimationFrame(() => {
        pendingActiveLyricFrame = null

        if (pendingActiveLyricIndex !== requestedIndex) return
        if (computePredictedProgressMs() < pendingActiveLyricEndMs) return

        pendingActiveLyricIndex = null
        pendingActiveLyricEndMs = null
        setActiveLyric(requestedIndex)
    })
}

function requestActiveLyric(index) {
    if (!Number.isInteger(index)) return

    const nextIndex = Math.max(-1, Math.min(index, lyrics.length - 1))
    if (nextIndex === activeIndex) return

    const activeWords = lyrics[activeIndex]?.words
    const wordEndMs = Array.isArray(activeWords)
        ? Math.max(...activeWords.map((word) => word?.endMs).filter(Number.isFinite))
        : Number.NEGATIVE_INFINITY

    if (nextIndex > activeIndex && Number.isFinite(wordEndMs)) {
        pendingActiveLyricIndex = nextIndex
        pendingActiveLyricEndMs = wordEndMs + 32

        if (computePredictedProgressMs() >= pendingActiveLyricEndMs) {
            schedulePendingActiveLyric()
        }
        return
    }

    clearPendingActiveLyric()
    setActiveLyric(nextIndex)
}

function getActiveLyricBaseY() {

    if (
        activeIndex < 0 ||
        activeIndex >= cachedLyricOffsets.length
    ) {
        return 0
    }

    const activeTopLockPoint =
        cachedWrapperHeight * 0.28

    return (
        activeTopLockPoint -
        cachedLyricOffsets[activeIndex]
    )
}

function getLyricPreviewBounds(baseY) {

    const wrapperHeight =
        cachedWrapperHeight

    const listHeight =
        cachedLyricsHeight

    if (listHeight <= wrapperHeight) {
        return {
            min: 0,
            max: 0
        }
    }

    const edgeRoom =
        wrapperHeight * 0.24

    const maxReelY =
        edgeRoom

    const minReelY =
        wrapperHeight - listHeight - edgeRoom

    return {
        min: minReelY - baseY,
        max: maxReelY - baseY
    }
}

function getLyricSyncThreshold() {

    return Math.max(
        72,
        cachedWrapperHeight *
        LYRIC_SYNC_BUTTON_THRESHOLD_RATIO
    )
}

function updateLyricSyncButton(effectiveOffset = lyricPreviewOffset) {

    if (!syncLyricsButton) return

    const shouldShow =
        Math.abs(effectiveOffset) >
        getLyricSyncThreshold()

    syncLyricsButton.classList.toggle(
        'is-visible',
        shouldShow
    )
}

function applyLyricReelPosition(animate = true) {

    const baseY =
        getActiveLyricBaseY()

    const previewBounds =
        getLyricPreviewBounds(baseY)

    const effectivePreviewOffset =
        clamp (
            lyricPreviewOffset,
            previewBounds.min,
            previewBounds.max
        )

    if (!animate) {
        clearLyricStaggerState()
        lyricsList.classList.add('is-positioning')
    }

    lyricsList.style.setProperty(
        '--lyric-reel-y',
        `${baseY + effectivePreviewOffset}px`
    )

    updateLyricSyncButton(effectivePreviewOffset)

    if (!animate) {
        requestAnimationFrame(() => {
            lyricsList.classList.remove('is-positioning')
        })
    }
}

function updatePillLyric() {

    if (!pill) return

    if (!hasRealLyrics || lyrics.length === 0) {
        pill.setLyric({ available: false })
        return
    }

    const line = lyrics[activeIndex]

    pill.setLyric({
        available: true,
        id: `${activeIndex}:${getLyricTimeMs(line) ?? ''}`,
        waitingUntilMs: activeIndex < 0
            ? getLyricTimeMs(lyrics[0])
            : null,
        ...(line
            ? getPillLyricParts(line, getLyricText(line), {
                startMs: getLyricTimeMs(line),
                durationMs: getActiveRevealDurationMs(activeIndex)
            })
            : { main: '', background: '' })
    })
}

function updateLyricsWaitIndicator(progressMs = computePredictedProgressMs()) {

    const isWaiting = hasRealLyrics && lyrics.length > 0 && activeIndex < 0
    lyricsWaitIndicator.classList.toggle('is-visible', isWaiting)

    if (!isWaiting) return

    const firstLyricMs = getLyricTimeMs(lyrics[0])
    const progress = Number.isFinite(firstLyricMs)
        ? (firstLyricMs <= 0 ? 1 : progressMs / firstLyricMs)
        : 0

    updateWaitingDots(lyricsWaitDots, progress)
}

function updateLyricClasses() {

    // Nothing is playing yet, so the lines are a hint rather than lyrics.
    lyricsList.classList.toggle('is-placeholder', !hasRealLyrics)

    updatePillLyric()
    updateLyricsWaitIndicator()

    lyricElements.forEach((lineElement, index) => {

        const distance =
            Math.abs(index - activeIndex)

        lineElement.classList.remove(
            'active',
            'near',
            'far'
        )

        lineElement.dataset.distance = String(distance)

        if (index === activeIndex) {

            lineElement.style.setProperty(
                '--active-reveal-duration',
                `${getActiveRevealDurationMs(index)}ms`
            )

            lineElement.classList.add('active')

        } else if (distance === 1) {

            lineElement.classList.add('near')

        } else {

            lineElement.classList.add('far')
        }

        // Lines behind the active one are fully sung, lines ahead unsung.
        if (index !== activeIndex) {
            settleLyricLine(lineElement, index < activeIndex)
        }

    })
}

function centerActiveLyric(animate = true) {

    if (centerFrame) {
        cancelAnimationFrame(centerFrame)
    }

    centerFrame = requestAnimationFrame(() => {

        centerFrame = null

        applyLyricReelPosition(animate)
    })
}

function setupScrollingText(container) {

    const text =
        container.querySelector('.track-scroll-text')

    if (!text) return

    // Ignore measurements queued by an earlier track or window size.
    const measurementId = (text._scrollMeasurementId || 0) + 1
    text._scrollMeasurementId = measurementId

    if (text._scrollAnimation) {

        clearTimeout(text._scrollAnimation.pauseTimer)
        clearTimeout(text._scrollAnimation.moveTimer)
    }

    text.style.transition = 'none'
    text.style.transform = 'translateX(0px)'
    container.classList.remove('is-overflowing')

    // Fullscreen has a different, spacious layout. Keep titles static there.
    if (overlay?.classList.contains('is-fullscreen')) {
        text._scrollAnimation = null
        return
    }

    requestAnimationFrame(() => {

        if (text._scrollMeasurementId !== measurementId) return

        // The mode may have changed while this measurement was queued.
        if (overlay?.classList.contains('is-fullscreen')) {
            text._scrollAnimation = null
            return
        }

        // Compare rendered widths. scrollWidth is rounded to whole pixels and
        // can report a tiny overflow for text that visually fits.
        const overflow =
            text.getBoundingClientRect().width -
            container.getBoundingClientRect().width

        if (overflow <= 1) {
            text._scrollAnimation = null
            return
        }

        container.classList.add('is-overflowing')

        const speed = 18

        const travelTime =
            (overflow / speed) * 1000

        const pauseTime = 3000

        let direction = -1

        const run = () => {

            text.style.transition = 'none'

            text._scrollAnimation.pauseTimer =
                setTimeout(() => {

                    text.style.transition =
                        `transform ${travelTime}ms linear`

                    text.style.transform =
                        direction === -1
                            ? `translateX(-${overflow}px)`
                            : 'translateX(0px)'

                    text._scrollAnimation.moveTimer =
                        setTimeout(() => {

                            direction *= -1

                            run()

                        }, travelTime)

                }, pauseTime)
        }

        text._scrollAnimation = {
            pauseTimer: null,
            moveTimer: null
        }

        run()
    })
}

function updateLiquidBackground(
    imageUrl
) {

    const nextScene =

        activeScene === sceneA
            ? sceneB
            : sceneA

    nextScene
        .querySelectorAll('.liquid-layer')
        .forEach(layer => {

            layer.style.backgroundImage =
                `url("${imageUrl}")`

        })

    requestAnimationFrame(() => {

        nextScene.classList.add(
            'active'
        )

        activeScene.classList.remove(
            'active'
        )

        activeScene =
            nextScene
    })
}

function setActiveLyric(index) {

    if (!Number.isInteger(index)) return

    const nextIndex =
        Math.max(-1, Math.min(index, lyrics.length - 1))

    if (nextIndex === activeIndex) return

    if (centerFrame) {
        cancelAnimationFrame(centerFrame)
        centerFrame = null
    }

    const lyricAnimation =
        currentSettings?.overlay?.lyricAnimation || 'smooth'

    if (lyricAnimation === 'stagger' && !settingsPanel?.classList.contains('is-open')) {
        setActiveLyricStagger(nextIndex)
    } else {
        setActiveLyricSmooth(nextIndex)
    }
}

function setActiveLyricSmooth(nextIndex) {

    // Cancel any in-flight stagger before switching back to smooth
    if (lyricStaggerFrame) {
        cancelAnimationFrame(lyricStaggerFrame)
        lyricStaggerFrame = null
    }

    if (lyricStaggerCleanupTimer) {
        clearTimeout(lyricStaggerCleanupTimer)
        lyricStaggerCleanupTimer = null
    }

    lyricElements.forEach((el) => {
        el.getAnimations().forEach((anim) => anim.cancel())
    })

    activeIndex = nextIndex
    lyricPreviewOffset = 0

    updateWordHighlights(computePredictedProgressMs())

    updateLyricClasses()
    cacheLyricLayout()
    applyLyricReelPosition(true)
}

function setActiveLyricStagger(nextIndex) {

    const previousTops = getLyricVisualTops()

    if (lyricStaggerFrame) {
        cancelAnimationFrame(lyricStaggerFrame)
        lyricStaggerFrame = null
    }

    if (lyricStaggerCleanupTimer) {
        clearTimeout(lyricStaggerCleanupTimer)
        lyricStaggerCleanupTimer = null
    }

    lyricElements.forEach((el) => {
        el.getAnimations().forEach((anim) => anim.cancel())
    })

    activeIndex = nextIndex

    updateWordHighlights(computePredictedProgressMs())

    updateLyricClasses()
    cacheLyricLayout()

    const baseY = getActiveLyricBaseY()
    const previewBounds = getLyricPreviewBounds(baseY)

    const effectivePreviewOffset =
        clamp(
            lyricPreviewOffset,
            previewBounds.min,
            previewBounds.max
        )

    lyricsList.classList.add('is-positioning')
    lyricsList.style.setProperty('--lyric-reel-y', `${baseY + effectivePreviewOffset}px`)
    updateLyricSyncButton(effectivePreviewOffset)
    lyricsList.offsetHeight

    const nextTops = getLyricVisualTops()

    lyricsList.classList.remove('is-positioning')

    const wrapperHeight = lyricsWrapper.clientHeight

    const visibleOrder = lyricElements
        .map((element, i) => ({ element, i, top: nextTops[i] }))
        .filter(({ top }) => top > -wrapperHeight && top < wrapperHeight * 2)
        .sort((a, b) => a.top - b.top)

    const lineRanks = new Map(visibleOrder.map((entry, rank) => [entry.element, rank]))

    let longestDelay = 0

    lyricElements.forEach((element, i) => {

        const deltaY = previousTops[i] - nextTops[i]

        if (Math.abs(deltaY) < 1 || !lineRanks.has(element)) return

        const rank = lineRanks.get(element)
        const delayMs = Math.min(rank * LYRIC_STAGGER_DELAY_MS, LYRIC_STAGGER_MAX_DELAY_MS)

        longestDelay = Math.max(longestDelay, delayMs)

        const anim = element.animate(
            [
                { transform: `translateY(${deltaY}px)` },
                { transform: `translateY(0px)` }
            ],
            {
                duration: LYRIC_STAGGER_DURATION_MS,
                delay: delayMs,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                fill: 'backwards',
                composite: 'add'
            }
        )

        anim.onfinish = () => anim.cancel()
    })

    lyricStaggerCleanupTimer = setTimeout(() => {
        lyricStaggerCleanupTimer = null
    }, longestDelay + LYRIC_STAGGER_DURATION_MS + 80)
}

function syncLyricsToCurrent() {

    lyricPreviewOffset = 0
    applyLyricReelPosition(true)
}

function handleLyricsWheel(event) {

    if (
        settingsPanel &&
        settingsPanel.getAttribute('aria-hidden') === 'false'
    ) {
        return
    }

    if (lyrics.length <= 1) return

    event.preventDefault()
    event.stopPropagation()

    const modeMultiplier =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
            ? 18
            : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
                ? lyricsWrapper.clientHeight
                : 1

    lyricPreviewOffset -=
        event.deltaY *
        modeMultiplier *
        LYRIC_WHEEL_SENSITIVITY

    if (lyricPreviewFrame) {
        cancelAnimationFrame(lyricPreviewFrame)
    }

    lyricsList.classList.add('is-positioning')

    lyricPreviewFrame =
        requestAnimationFrame(() => {
            lyricPreviewFrame = null
            applyLyricReelPosition(false)
        })
}

function setDebugState(key, value) {

    window.spotifyLyricsOverlay =
        window.spotifyLyricsOverlay || {}

    window.spotifyLyricsOverlay[key] =
        value
}

function applySettings(settings) {

    currentSettings =
        settings

    pill?.setLowPower(Boolean(settings?.overlay?.lowPowerMode))

    if (Number.isFinite(settings?.overlay?.clickThroughOpacity)) {
        overlay.style.setProperty(
            '--click-through-opacity',
            settings.overlay.clickThroughOpacity
        )
    }

    overlay.classList.toggle(
        'is-click-through',
        Boolean(settings?.overlay?.clickThrough)
    )

    const backgroundMode =
        settings?.overlay?.backgroundMode || "kawarp"

    backgroundModeInputs.forEach((radio) => {

        radio.checked =
            radio.value === backgroundMode

    })

    const lyricAnimation =
        settings?.overlay?.lyricAnimation || 'smooth'

    lyricAnimationInputs.forEach((radio) => {

        radio.checked =
            radio.value === lyricAnimation

    })

    const playbackSource =
        settings?.playback?.source === 'spotify' ? 'spotify' : 'smtc'

    playbackSourceInputs.forEach((radio) => {

        radio.checked =
            radio.value === playbackSource

    })

    updateSpotifyConnectionVisibility()

    settingsInputs.clickThrough.value =
        settings?.shortcuts?.clickThrough || ''

    settingsInputs.spotifyClientId.value = settings?.spotify?.clientId || ''

    settingsInputs.quit.value =
        settings?.shortcuts?.quit || ''

    settingsInputs.spotifyLogin.value =
        settings?.shortcuts?.spotifyLogin || ''

    settingsInputs.playbackRefresh.value =
        settings?.shortcuts?.playbackRefresh || ''

    settingsInputs.lyricDelay.value =
        Math.max(-1000, Math.min(1000, Number(settings?.overlay?.lyricOffsetMs ?? 120)))
    settingsInputs.lowPowerMode.checked =
        Boolean(settings?.overlay?.lowPowerMode)
    overlay.classList.toggle('is-low-power', settingsInputs.lowPowerMode.checked)

    settingsInputs.discordEnabled.checked =
        Boolean(settings?.discord?.enabled)

    settingsInputs.discordShowPaused.checked =
        settings?.discord?.showWhenPaused !== false

    updateSpotifyConnectionVisibility()
    updateLyricDelayValue()
    settingsInputs.lyricDelayLater.value =
        settings?.shortcuts?.lyricDelayLater || ''
    settingsInputs.lyricDelayEarlier.value =
        settings?.shortcuts?.lyricDelayEarlier || ''
}

function openSettings() {

    settingsPanel.classList.add('is-open')
    settingsPanel.setAttribute('aria-hidden', 'false')

    resizeHandle?.classList.add('is-disabled')

    // The overlay is covered by the settings panel; the paused treatment would
    // only sit underneath it.
    pausedOverlay?.classList.remove('show-badge')

    syncSettingsPreviewPlayback()

    refreshTrackOffset().catch((error) => {
        console.error(error)
    })
}

function toggleSettings() {

    if (settingsPanel.classList.contains('is-open')) {
        closeSettings()
        return
    }

    openSettings()
}

function closeSettings() {

    settingsPanel.classList.remove('is-open')
    settingsPanel.setAttribute('aria-hidden', 'true')

    resizeHandle?.classList.remove('is-disabled')

    pauseAllSettingsPreviews()

    if (currentSettings) {
        applySettings(currentSettings)
    }

    if (!document.hidden) {
        initializeSelectedBackground()
    }
}

function openResetConfirm() {

    resetConfirmDialog.classList.add('is-open')
    resetConfirmDialog.setAttribute('aria-hidden', 'false')
}

function closeResetConfirm() {

    resetConfirmDialog.classList.remove('is-open')
    resetConfirmDialog.setAttribute('aria-hidden', 'true')
}

async function confirmResetSettings() {

    if (
        !window.electronAPI?.getSettingsDefaults ||
        !window.electronAPI?.saveSettings
    ) return

    const defaults =
        await window.electronAPI.getSettingsDefaults()

    const nextSettings = {
        ...defaults,
        window: {
            ...defaults.window,
            ...(currentSettings?.window || {})
        }
    }

    const savedSettings =
        await window.electronAPI.saveSettings(nextSettings)

    applySettings(savedSettings)
    initializeSelectedBackground()

    closeResetConfirm()
    closeSettings()
}

async function saveSettings() {

    if (!currentSettings || !window.electronAPI?.saveSettings) return

    const selectedBackgroundMode =
        [...backgroundModeInputs]
            .find(radio => radio.checked)
            ?.value || 'kawarp'

    const selectedLyricAnimation =
        [...lyricAnimationInputs]
            .find(radio => radio.checked)
            ?.value || 'smooth'

    const selectedPlaybackSource =
        [...playbackSourceInputs]
            .find(radio => radio.checked)
            ?.value || 'smtc'

    const nextSettings =
        {
            ...currentSettings,
            playback: {
                ...currentSettings.playback,
                source: selectedPlaybackSource
            },
            overlay: {
                ...currentSettings.overlay,
                backgroundMode: selectedBackgroundMode,
                lyricAnimation: selectedLyricAnimation,
                lyricOffsetMs: Number(settingsInputs.lyricDelay.value),
                lowPowerMode: settingsInputs.lowPowerMode.checked
        },

        discord: {
            ...currentSettings.discord,
            enabled: settingsInputs.discordEnabled.checked,
            showWhenPaused: settingsInputs.discordShowPaused.checked
            },
            spotify: {
                ...currentSettings.spotify,
                clientId: settingsInputs.spotifyClientId.value.trim()
            },
            
            shortcuts: {
                ...currentSettings.shortcuts,
                clickThrough: settingsInputs.clickThrough.value.trim(),
                quit: settingsInputs.quit.value.trim(),
                spotifyLogin: settingsInputs.spotifyLogin.value.trim(),
                playbackRefresh: settingsInputs.playbackRefresh.value.trim(),
                lyricDelayLater: settingsInputs.lyricDelayLater.value.trim(),
                lyricDelayEarlier: settingsInputs.lyricDelayEarlier.value.trim()
            }
        }

    const savedSettings =
        await window.electronAPI.saveSettings(nextSettings)

    applySettings(savedSettings)
    initializeSelectedBackground()
    closeSettings()
}

function updateTrackHeader(playbackState) {

    const track =
        playbackState?.track

    if (!track) return

    pill?.setTrack(track)

    let titleText =
        trackTitle.querySelector('.track-scroll-text')

    let artistText =
        trackArtist.querySelector('.track-scroll-text')

    if (!titleText) {

        trackTitle.innerHTML =
            '<span class="track-scroll-text"></span>'

        titleText =
            trackTitle.querySelector('.track-scroll-text')
    }

    if (!artistText) {

        trackArtist.innerHTML =
            '<span class="track-scroll-text"></span>'

        artistText =
            trackArtist.querySelector('.track-scroll-text')
    }

    titleText.textContent =
        track.name || 'Unknown Track'

    artistText.textContent =
        Array.isArray(track.artists) && track.artists.length
            ? track.artists.join(', ')
            : 'Unknown Artist'

    setupScrollingText(trackTitle)
    setupScrollingText(trackArtist)

    if (track.imageUrl) {

        currentArtworkUrl =
            track.imageUrl

        trackArtwork.src =
            track.imageUrl

        if (previewKawarpInitialized) {
            previewKawarp?.loadImage(track.imageUrl)
        }

        previewLiquidLayers.forEach((layer) => {
            layer.style.backgroundImage = `url("${track.imageUrl}")`
        })

        const backgroundMode =
            currentSettings?.overlay?.backgroundMode || 'kawarp'

        if (
            backgroundMode === 'kawarp' &&
            kawarp &&
            track.imageUrl
        ) {

            kawarp.loadImage(
                track.imageUrl
            )

        }

        if (backgroundMode === 'css') {
            updateLiquidBackground(
                track.imageUrl
            )
        }

        trackArtwork.classList.add(
            'has-artwork'
        )
    } else {
        currentArtworkUrl = ''
        trackArtwork.removeAttribute('src')
        trackArtwork.classList.remove('has-artwork')
        previewLiquidLayers.forEach((layer) => {
            layer.style.backgroundImage = ''
        })
    }
}

function syncKawarpCanvasSize() {

    if (!kawarpCanvas) return

    const pixelRatio = getWebGLPixelRatio()

    const width =
        Math.max(1, Math.round(kawarpCanvas.clientWidth * pixelRatio))

    const height =
        Math.max(1, Math.round(kawarpCanvas.clientHeight * pixelRatio))

    if (kawarpCanvas.width === width && kawarpCanvas.height === height) return

    kawarpCanvas.width = width
    kawarpCanvas.height = height

    kawarp?.resize?.()
}

function initializeKawarp() {

    if (!kawarpCanvas || kawarpInitialized)
        return

    syncKawarpCanvasSize()

    if (!kawarp) {

        kawarp =
            new Kawarp(

                kawarpCanvas,

                {

                    warpIntensity: 1.0,

                    blurPasses: 3,

                    animationSpeed: 0.55,

                    transitionDuration: 1000,

                    saturation: 2.4,

                    scale: 1.8,

                    tintColor: [0, 0, 0],

                    tintIntensity: 0.18,

                    dithering: 0.012,

                    patternScale: 400

                }

            )
    }

    kawarpInitialized = true

    if (currentArtworkUrl) {
        kawarp.loadImage(currentArtworkUrl)
    }
}

function syncKawarpPreviewCanvasSize() {

    if (!kawarpPreviewCanvas) return

    const pixelRatio =
        Math.min(window.devicePixelRatio || 1, WEBGL_PIXEL_RATIO_LIMIT)

    const width =
        Math.max(1, Math.round(kawarpPreviewCanvas.clientWidth * pixelRatio))

    const height =
        Math.max(1, Math.round(kawarpPreviewCanvas.clientHeight * pixelRatio))

    if (kawarpPreviewCanvas.width === width && kawarpPreviewCanvas.height === height) return

    kawarpPreviewCanvas.width = width
    kawarpPreviewCanvas.height = height

    previewKawarp?.resize?.()
}

function initializeKawarpPreview() {

    if (!kawarpPreviewCanvas || previewKawarpInitialized) return

    syncKawarpPreviewCanvasSize()

    previewKawarp =
        new Kawarp(
            kawarpPreviewCanvas,
            {
                warpIntensity: 1.0,
                blurPasses: 3,
                animationSpeed: 0.55,
                transitionDuration: 1000,
                saturation: 2.4,
                scale: 1.8,
                tintColor: [0, 0, 0],
                tintIntensity: 0.18,
                dithering: 0.012,
                patternScale: 140
            }
        )

    previewKawarpInitialized = true

    if (currentArtworkUrl) {
        previewKawarp.loadImage(currentArtworkUrl)
    }
}

function resumeKawarpPreview() {

    if (!previewKawarpInitialized) {
        initializeKawarpPreview()
    }

    syncKawarpPreviewCanvasSize()
    previewKawarp.animationSpeed = isLowPowerMode() ? 0.25 : 0.55
    previewKawarp?.start?.()

    clearTimeout(previewKawarpLowPowerTimer)
    previewKawarpLowPowerTimer = isLowPowerMode()
        ? setTimeout(() => {
            previewKawarp?.stop?.()
            previewKawarpLowPowerTimer = null
        }, 150)
        : null
}

function pauseKawarpPreview() {

    clearTimeout(previewKawarpLowPowerTimer)
    previewKawarpLowPowerTimer = null
    previewKawarp?.stop?.()
}

function getSelectedBackgroundMode() {

    return [...backgroundModeInputs]
        .find((radio) => radio.checked)
        ?.value || currentSettings?.overlay?.backgroundMode || 'kawarp'
}

function pauseAllSettingsPreviews() {

    activeSettingsPreviewMode = null

    settingsPanel?.classList.remove(
        'is-previewing-css',
        'is-previewing-webgl',
        'is-previewing-kawarp'
    )

    pauseKawarpPreview()
    pauseWebGLPreviewBackground()
}

function syncSettingsPreviewPlayback() {

    if (!settingsPanel?.classList.contains('is-open')) return

    if (document.hidden) {
        pauseAllSettingsPreviews()
        return
    }

    const mode =
        getSelectedBackgroundMode()

    if (activeSettingsPreviewMode === mode) return

    pauseAllSettingsPreviews()
    activeSettingsPreviewMode = mode

    settingsPanel?.classList.add(`is-previewing-${mode}`)

    if (mode === 'kawarp') {
        resumeKawarpPreview()
        return
    }

    if (mode === 'webgl') {
        resumeWebGLPreviewBackground().catch((error) => {
            console.error('WebGL settings preview failed to start:', error)
        })
    }
}

function resumeKawarpBackground() {

    if (document.hidden || pillActive) return

    if (!kawarpInitialized) {
        initializeKawarp()
    }

    syncKawarpCanvasSize()
    kawarp.animationSpeed = isLowPowerMode() ? 0.25 : 0.55
    kawarp?.start?.()

    clearTimeout(kawarpLowPowerTimer)
    kawarpLowPowerTimer = isLowPowerMode()
        ? setTimeout(() => {
            kawarp?.stop?.()
            kawarpLowPowerTimer = null
        }, 150)
        : null
}

function pauseKawarpBackground() {

    clearTimeout(kawarpLowPowerTimer)
    kawarpLowPowerTimer = null
    kawarp?.stop?.()
}

async function initializeWebGLTest() {

    if (!webglCanvas || webglInitialized) return

    const THREE = await loadThreeModule()
    if (webglInitialized) return

    webglRenderer =
        new THREE.WebGLRenderer({

            canvas: webglCanvas,

            alpha: true,

            antialias: false,

            powerPreference: 'low-power'

        })

    webglRenderer.setPixelRatio(
        getWebGLPixelRatio()
    )

    webglRenderer.setSize(
        window.innerWidth,
        window.innerHeight
    )

    webglScene =
        new THREE.Scene()

    webglCamera =
        new THREE.OrthographicCamera(
            -1,
            1,
            1,
            -1,
            0.1,
            10
        )

    webglCamera.position.z = 1

    const geometry =
        new THREE.PlaneGeometry(
            2,
            2
        )

    webglMaterial =
        new THREE.ShaderMaterial({

            transparent: true,

            uniforms: {

                uTextureA: {
                    value: null
                },

                uTextureB: {
                    value: null
                },

                uMix: {
                    value: 0
                },

                uTime: {
                    value: 0
                }

            },

            vertexShader: `

                varying vec2 vUv;

                void main() {

                    vUv = uv;

                    gl_Position =
                        projectionMatrix *
                        modelViewMatrix *
                        vec4(position, 1.0);
                }

            `,

            fragmentShader: `

                uniform sampler2D uTextureA;
                uniform sampler2D uTextureB;
                uniform float uMix;
                uniform float uTime;

                varying vec2 vUv;

                void main() {

                    vec2 uv = vUv;

                    uv -= 0.5;

                    float angle =
                        uTime * 0.05;

                    mat2 rot = mat2(

                        cos(angle),
                        -sin(angle),

                        sin(angle),
                        cos(angle)

                    );

                    uv = rot * uv;

                    uv += 0.5;

                    uv = (uv - 0.5) * 3.5 + 0.5;

                    float noise1 =
                        sin(
                            uv.x * 12.0 +
                            uTime * 0.15
                        ) *
                        cos(
                            uv.y * 8.0 -
                            uTime * 0.12
                        );

                    float noise2 =
                        sin(
                            uv.y * 17.0 -
                            uTime * 0.18
                        ) *
                        cos(
                            uv.x * 11.0 +
                            uTime * 0.10
                        );

                    float noise3 =

                        sin(
                            uv.x * 3.0 +
                            uTime * 0.05
                        ) *

                        cos(
                            uv.y * 4.0 -
                            uTime * 0.07
                        );

                        uv.x += noise1 * 0.08;
                        uv.y += noise2 * 0.08;

                        uv.x += noise2 * 0.04;
                        uv.y += noise1 * 0.04;

                        uv.x += noise3 * 0.12;
                        uv.y += noise3 * 0.08;

                    vec2 uv2 = uv;

                    uv2 -= 0.5;

                    float angle2 =
                        -uTime * 0.08;

                    mat2 rot2 = mat2(

                        cos(angle2),
                        -sin(angle2),

                        sin(angle2),
                        cos(angle2)

                    );

                    uv2 = rot2 * uv2;

                    uv2 += 0.5;

                    uv2.x +=
                        noise1 * 0.25;

                    uv2.y +=
                        noise2 * 0.25;

                    vec4 colorA1 =
                        texture2D(
                            uTextureA,
                            uv
                        );

                    vec4 colorA2 =
                        texture2D(
                            uTextureA,
                            uv2
                        );

                    vec4 colorA =
                        mix(
                            colorA1,
                            colorA2,
                            0.5
                        );

                    vec4 colorB1 =
                        texture2D(
                            uTextureB,
                            uv
                        );

                    vec4 colorB2 =
                        texture2D(
                            uTextureB,
                            uv2
                        );

                    vec4 colorB =
                        mix(
                            colorB1,
                            colorB2,
                            0.5
                        );

                    vec4 color =
                        mix(
                            colorA,
                            colorB,
                            uMix
                        );

                    color.a *= 0.85;

                    gl_FragColor =
                        color;
                }

            `
        })

    webglTextureLoader =
        new THREE.TextureLoader()

    const fallbackTexture =
        new THREE.DataTexture(
            new Uint8Array([24, 24, 24, 255]),
            1,
            1
        )

    fallbackTexture.needsUpdate =
        true

    webglFallbackTexture =
        fallbackTexture

    webglMaterial.uniforms.uTextureA.value =
        fallbackTexture

    webglMaterial.uniforms.uTextureB.value =
        fallbackTexture

    currentTexture =
        fallbackTexture

    const plane =
        new THREE.Mesh(
            geometry,
            webglMaterial
        )

    webglScene.add(plane)

    webglClock =
        new THREE.Clock()

    webglInitialized = true

    if (currentArtworkUrl) {
        updateWebGLArtwork(currentArtworkUrl)
    }

    console.log(
        'WEBGL INITIALIZED'
    )

}

function syncWebglPreviewCanvasSize() {

    if (!webglPreviewRenderer || !webglPreviewCanvas) return

    const pixelRatio = getWebGLPixelRatio()

    webglPreviewRenderer.setPixelRatio(pixelRatio)

    webglPreviewRenderer.setSize(
        webglPreviewCanvas.clientWidth,
        webglPreviewCanvas.clientHeight,
        false
    )
}

async function initializeWebGLPreview() {

    if (!webglPreviewCanvas || webglPreviewInitialized) return

    if (!webglInitialized) {
        await initializeWebGLTest()
    }

    if (webglPreviewInitialized) return
    const THREE = await loadThreeModule()

    webglPreviewRenderer =
        new THREE.WebGLRenderer({
            canvas: webglPreviewCanvas,
            alpha: true,
            antialias: false,
            powerPreference: 'low-power'
        })

    webglPreviewInitialized = true

    syncWebglPreviewCanvasSize()
}

function renderWebGLPreviewFrame() {

    if (
        !webglPreviewRunning ||
        !webglPreviewRenderer ||
        !webglScene ||
        !webglCamera ||
        !webglMaterial ||
        !webglClock
    ) return

    webglMaterial.uniforms.uTime.value =
        webglClock.getElapsedTime()

    if (fadeStartTime > 0) {

        const elapsed = performance.now() - fadeStartTime

        webglMaterial.uniforms.uMix.value =
            Math.min(elapsed / CROSSFADE_DURATION, 1)

        if (webglMaterial.uniforms.uMix.value >= 1) {
            completeWebGLCrossfade()
        }
    }

    webglPreviewRenderer.render(webglScene, webglCamera)

    webglPreviewFrameTimer =
        setTimeout(() => {
            webglPreviewFrameTimer = null
            if (!webglPreviewRunning) return
            webglPreviewAnimationFrame =
                requestAnimationFrame(renderWebGLPreviewFrame)
        }, getWebGLFrameIntervalMs())
}

async function resumeWebGLPreviewBackground() {

    if (document.hidden) return

    if (!webglPreviewInitialized) {
        await initializeWebGLPreview()
    }

    if (
        document.hidden ||
        !settingsPanel?.classList.contains('is-open') ||
        getSelectedBackgroundMode() !== 'webgl'
    ) return

    if (!webglPreviewRenderer || webglPreviewRunning) return

    syncWebglPreviewCanvasSize()

    webglPreviewRunning = true

    webglClock?.start?.()
    renderWebGLPreviewFrame()
}

function pauseWebGLPreviewBackground() {

    webglPreviewRunning = false

    if (webglPreviewAnimationFrame) {
        cancelAnimationFrame(webglPreviewAnimationFrame)
        webglPreviewAnimationFrame = null
    }

    if (webglPreviewFrameTimer) {
        clearTimeout(webglPreviewFrameTimer)
        webglPreviewFrameTimer = null
    }

    if (!webglRunning) {           // don't stop the shared clock if the
        completeWebGLCrossfade()    // real webgl background still needs it
        webglClock?.stop?.()
    }
}

function renderWebGLFrame() {

    if (
        !webglRunning ||
        !webglRenderer ||
        !webglScene ||
        !webglCamera ||
        !webglMaterial ||
        !webglClock
    ) {
        return
    }

    webglMaterial.uniforms.uTime.value =
        webglClock.getElapsedTime()

    if (fadeStartTime > 0) {

        const elapsed =
            performance.now() -
            fadeStartTime

        webglMaterial
            .uniforms
            .uMix
            .value = Math.min(

                elapsed /
                CROSSFADE_DURATION,

                1

            )

        if (

            webglMaterial
                .uniforms
                .uMix
                .value >= 1

        ) {

            completeWebGLCrossfade()
        }
    }

    webglRenderer.render(
        webglScene,
        webglCamera
    )

    webglFrameTimer =
        setTimeout(() => {

            webglFrameTimer = null

            if (!webglRunning) return

            webglAnimationFrame =
                requestAnimationFrame(
                    renderWebGLFrame
                )

        }, getWebGLFrameIntervalMs())
}

async function resumeWebGLBackground() {

    if (document.hidden || pillActive) return

    if (!webglInitialized) {
        await initializeWebGLTest()
    }

    if (
        document.hidden ||
        pillActive ||
        currentSettings?.overlay?.backgroundMode !== 'webgl'
    ) return

    if (!webglRenderer) return
    webglRenderer.setPixelRatio(getWebGLPixelRatio())
    webglRenderer.setSize(window.innerWidth, window.innerHeight)
    if (webglRunning) return

    webglRunning =
        true

    webglClock?.start?.()
    renderWebGLFrame()
}

function pauseWebGLBackground() {

    webglRunning =
        false

    if (webglAnimationFrame) {
        cancelAnimationFrame(webglAnimationFrame)
        webglAnimationFrame = null
    }

    if (webglFrameTimer) {
        clearTimeout(webglFrameTimer)
        webglFrameTimer = null
    }

    if (!webglPreviewRunning) {
        completeWebGLCrossfade()
    }

    webglClock?.stop?.()
}

function disposeWebGLTexture(texture) {

    if (
        !texture ||
        texture === currentTexture ||
        texture === webglFallbackTexture
    ) {
        return
    }

    texture.dispose?.()
}

function completeWebGLCrossfade() {

    fadeStartTime = 0

    if (webglMaterial && currentTexture) {
        webglMaterial.uniforms.uTextureA.value = currentTexture
        webglMaterial.uniforms.uTextureB.value = currentTexture
        webglMaterial.uniforms.uMix.value = 1
    }

    disposeWebGLTexture(pendingWebGLTextureDispose)
    pendingWebGLTextureDispose = null
}

function updateWebGLArtwork(url) {

    if (
        !url ||
        !webglMaterial ||
        !webglTextureLoader
    ) {
        return
    }

    if (webglArtworkUrl === url) {
        return
    }

    webglTextureLoader.load(

        url,

        (newTexture) => {

            webglArtworkUrl =
                url

            if (!currentTexture) {

                currentTexture =
                    newTexture

                webglMaterial
                    .uniforms
                    .uTextureA
                    .value = newTexture

                webglMaterial
                    .uniforms
                    .uTextureB
                    .value = newTexture

                return
            }

            disposeWebGLTexture(pendingWebGLTextureDispose)

            const previousTexture =
                currentTexture

            webglMaterial
                .uniforms
                .uTextureA
                .value = previousTexture

            webglMaterial
                .uniforms
                .uTextureB
                .value = newTexture

            webglMaterial
                .uniforms
                .uMix
                .value = 0

            currentTexture =
                newTexture

            pendingWebGLTextureDispose =
                previousTexture

            fadeStartTime =
                performance.now()

            console.log(
                'STARTING CROSSFADE'
            )

        }
    )
}

renderLyrics()


if (window.electronAPI) {

    window.electronAPI.onSettingsLoad((settings) => {

        applySettings(settings)

        initializeSelectedBackground()

        // The active offset can change with the playback source, and the
        // per-track value is owned by the main process.
        refreshTrackOffset().catch((error) => {
            console.error(error)
        })

    })

    window.electronAPI.onLyricsLoad((payload) => {

        if (!payload || !Array.isArray(payload.lines)) return

        noLyricsMessage?.classList.remove('is-visible')

        activeIndex = -1
        hasRealLyrics = true

        renderLyrics(payload.lines)

    })

    window.electronAPI.onLyricsUpdate((payload) => {

        if (!payload || !Number.isInteger(payload.index)) return

        requestActiveLyric(payload.index)

    })

    window.electronAPI.onLyricsUnavailable((payload) => {

        clearPendingActiveLyric()
        activeIndex = -1
        hasRealLyrics = false

        renderLyrics([])

        if (noLyricsMessage) {
            noLyricsMessage.textContent =
                payload?.reason === 'loading'
                    ? 'Fetching lyrics...'
                    : 'No lyrics available for this track.'
        }

        noLyricsMessage?.classList.add('is-visible')

    })

    window.electronAPI.onClickThroughChange((payload) => {

        overlay.classList.toggle(
            'is-click-through',
            Boolean(payload && payload.enabled)
        )

    })

    window.electronAPI.onMediaPlaybackState((payload) => {

        setDebugState('mediaPlayback', payload)

        updatePlaybackProgress(payload)

        if (typeof payload?.isPlaying === 'boolean') {
            pill?.setPlaying(payload.isPlaying)
        }

        // The paused/journey state follows playback, but also covers the case
        // where a track is present and simply not playing. It is evaluated on
        // every state, not only on an isPlaying flip, so the label stays right
        // when the track changes while paused.
        if (typeof payload?.isPlaying === 'boolean') {

            const isInactive =
                !payload.isPlaying

            if (isInactive) {
                showPausedOverlay(payload)
            } else if (payload.isPlaying !== wasMediaPlaying) {
                hidePausedOverlay()
            }
        }

        wasMediaPlaying = Boolean(payload?.isPlaying)

        const trackId =
            payload?.track?.id

        // Artwork can arrive a moment after the track itself (Windows media
        // session), so apply it when it shows up for the current track.
        const lateArtwork =
            trackId &&
            trackId === currentTrackId &&
            payload?.track?.imageUrl &&
            payload.track.imageUrl !== currentArtworkUrl

        if (
            trackId &&
            (trackId !== currentTrackId || lateArtwork)
        ) {

            currentTrackId =
                trackId

            // The per-track offset belongs to this track now.
            refreshTrackOffset().catch((error) => {
                console.error(error)
            })

            updateTrackHeader(payload)

            updateArtworkTheme(
                payload?.track?.imageUrl
            )

            if (
                (currentSettings?.overlay?.backgroundMode || 'kawarp') === 'webgl' ||
                webglPreviewRunning
            ) {
                updateWebGLArtwork(
                    payload?.track?.imageUrl
                )
            }
        }

    })
}

settingsButton.addEventListener('click', toggleSettings)

backgroundModeInputs.forEach((radio) => {
    radio.addEventListener('change', syncSettingsPreviewPlayback)
})

window.addEventListener('blur', pauseAllSettingsPreviews)

window.addEventListener('focus', () => {
    syncSettingsPreviewPlayback()
})

document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        pauseAllSettingsPreviews()
        pauseKawarpBackground()
        pauseWebGLBackground()
        overlay.classList.add('is-document-hidden')
        return
    }

    overlay.classList.remove('is-document-hidden')

    if (settingsPanel?.classList.contains('is-open')) {
        syncSettingsPreviewPlayback()
        return
    }

    initializeSelectedBackground()
})

cancelSettingsButton.addEventListener('click', closeSettings)
saveSettingsButton.addEventListener('click', () => {
    saveSettings().catch((error) => {
        console.error(error)
    })
})

// Minimizing switches to the dynamic pill instead of hiding the window.
// The overlay first shrinks towards the top and fades out; the window is then
// resized to the pill, which pops in (see js/pill.js).
const MINIMIZE_ANIMATION_MS = 240

let minimizeAnimation = null

function cancelMinimizeAnimation() {

    minimizeAnimation?.cancel()
    minimizeAnimation = null

    overlay.style.transformOrigin = ''
}

// The overlay pops back in when the pill is left.
function playOverlayEnter() {

    const reduceMotion =
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    if (reduceMotion || !overlay.animate) return

    overlay.style.transformOrigin = '50% 0'

    minimizeAnimation = overlay.animate(
        [
            { transform: 'scale(0.55, 0.3)', opacity: 0 },
            { transform: 'scale(1)', opacity: 1 }
        ],
        {
            duration: 420,
            easing: 'cubic-bezier(0.32, 1.18, 0.5, 1)'
        }
    )

    minimizeAnimation.onfinish = cancelMinimizeAnimation
}

minimizeButton.addEventListener('click', () => {

    if (minimizeAnimation || pillActive) return

    const reduceMotion =
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    if (reduceMotion || !overlay.animate) {
        window.electronAPI?.togglePill?.()
        return
    }

    overlay.style.transformOrigin = '50% 0'

    minimizeAnimation = overlay.animate(
        [
            { transform: 'scale(1)', opacity: 1 },
            { transform: 'scale(0.55, 0.3)', opacity: 0 }
        ],
        {
            duration: MINIMIZE_ANIMATION_MS,
            easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
            fill: 'forwards'
        }
    )

    minimizeAnimation.onfinish = () => {
        window.electronAPI?.togglePill?.()
    }
})

resetSettingsButton?.addEventListener(
    'click',
    openResetConfirm
)

resetConfirmNoButton?.addEventListener(
    'click',
    closeResetConfirm
)

resetConfirmYesButton?.addEventListener(
    'click',
    () => {
        confirmResetSettings().catch((error) => {
            console.error(error)
        })
    }
)

function computePredictedProgressMs() {
    return playbackProgressController.getPredictedProgressMs()
}

function updatePlaybackProgress(payload) {
    playbackProgressController.update(payload)
}

function refreshLyricsModeChange() {

    requestAnimationFrame(() => {

        cacheLyricLayout()
        syncLyricsToCurrent()

    })
}

closeButton.addEventListener('click', () => {
    window.electronAPI?.closeWindow?.()
})

window.electronAPI?.onPillChange?.((payload) => {

    const wasPillActive = pillActive

    pillActive = Boolean(payload?.active)

    // The main process decides which way the card opens, based on where the
    // pill is docked. It can change while the pill is active (a drag to the
    // other half of the screen), so it is always re-applied.
    const pillEdge =
        payload?.edge === 'bottom' ? 'bottom' : 'top'

    // The overlay is hidden (or shown again) now; drop the minimize effect.
    cancelMinimizeAnimation()

    document.body.classList.toggle('is-pill', pillActive)

    if (wasPillActive && pillActive && pill) {
        pill.setEdge(pillEdge)
    }

    pill?.setActive(pillActive, Boolean(payload?.expanded), pillEdge)

    if (!pillActive) {
        playOverlayEnter()

        // Words skipped while the overlay was hidden (see updateWordHighlights).
        updateWordHighlights(playbackProgressController.lastDisplayedMs)
    }

    if (pillActive) {
        // The overlay is hidden; stop its animated backgrounds.
        pauseKawarpBackground()
        pauseWebGLBackground()
        return
    }

    initializeSelectedBackground()
    updateOverlayScale()
    setupScrollingText(trackTitle)
    setupScrollingText(trackArtist)
    refreshLyricsModeChange()
})

// Overlay <-> fullscreen. The window cannot be resized smoothly, so the
// content is animated instead: it fades out, the window switches, then the new
// layout fades in (entering fullscreen also brings its parts in one by one).
const FULLSCREEN_EXIT_MS = 180
const FULLSCREEN_ENTER_MS = 380

// The window needs a moment to reach fullscreen size before the layout shows.
const FULLSCREEN_ENTER_DELAY_MS = 120

// Fullscreen parts, in the order they appear.
const FULLSCREEN_STAGGER_IDS = [
    'track-artwork',
    'track-meta',
    'playback-progress',
    'lyrics-wrapper'
]

let fullscreenAnimation = null
let fullscreenSafetyTimer = null

function prefersReducedMotion() {

    return Boolean(
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    )
}

function clearFullscreenAnimation() {

    clearTimeout(fullscreenSafetyTimer)
    fullscreenSafetyTimer = null

    fullscreenAnimation?.cancel()
    fullscreenAnimation = null
}

function toggleFullscreenAnimated() {

    if (prefersReducedMotion() || !overlay.animate) {
        window.electronAPI?.toggleFullscreen?.()
        return
    }

    if (fullscreenAnimation) return

    fullscreenAnimation = overlay.animate(
        [
            { opacity: 1, scale: 1 },
            { opacity: 0, scale: 0.97 }
        ],
        {
            duration: FULLSCREEN_EXIT_MS,
            easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
            fill: 'forwards'
        }
    )

    // Stays faded out until the window has switched (see below); if that
    // never happens the overlay comes back.
    fullscreenSafetyTimer = setTimeout(clearFullscreenAnimation, 1500)

    fullscreenAnimation.onfinish = () => {
        window.electronAPI?.toggleFullscreen?.()
    }
}

function playFullscreenEnter(isFullscreen) {

    clearFullscreenAnimation()

    if (prefersReducedMotion() || !overlay.animate) return

    const delay = isFullscreen ? FULLSCREEN_ENTER_DELAY_MS : 0

    fullscreenAnimation = overlay.animate(
        [
            { opacity: 0, scale: 0.96 },
            { opacity: 1, scale: 1 }
        ],
        {
            duration: FULLSCREEN_ENTER_MS,
            delay,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'both'
        }
    )

    fullscreenAnimation.onfinish = () => {
        fullscreenAnimation?.cancel()
        fullscreenAnimation = null
    }

    if (!isFullscreen) return

    FULLSCREEN_STAGGER_IDS.forEach((id, index) => {

        const element = document.getElementById(id)

        element?.animate?.(
            [
                { opacity: 0, translate: '0 16px' },
                { opacity: 1, translate: '0 0' }
            ],
            {
                duration: 480,
                delay: delay + 90 + index * 70,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                fill: 'backwards'
            }
        )
    })
}

fullscreenButton?.addEventListener('click', (event) => {
    event.stopPropagation()
    toggleFullscreenAnimated()
})

window.electronAPI?.onFullscreenChange?.((payload) => {
    overlay.classList.toggle(
        'is-fullscreen',
        Boolean(payload?.isFullscreen)
    )
    playFullscreenEnter(Boolean(payload?.isFullscreen))
    updateOverlayScale()
    setupScrollingText(trackTitle)
    setupScrollingText(trackArtist)
    refreshLyricsModeChange()
})

syncLyricsButton?.addEventListener(
    'click',
    syncLyricsToCurrent
)

lyricsWrapper.addEventListener(
    'wheel',
    handleLyricsWheel,
    {
        passive: false
    }
)

setupTopLeftResize()
updateOverlayScale()
window.addEventListener('resize', () => {
    updateOverlayScale()
    cacheLyricLayout()
    centerActiveLyric(false)
    setupScrollingText(trackTitle)
    setupScrollingText(trackArtist)

    if (webglRenderer) {
        webglRenderer.setSize(
            window.innerWidth,
            window.innerHeight
        )
    }

    syncKawarpCanvasSize()
})

window.spotifyLyricsOverlay = {
    ...window.spotifyLyricsOverlay,
    renderLyrics,
    setActiveLyric
}

function setBackgroundVisibility({
    css = false,
    webgl = false,
    kawarp: showKawarp = false
}) {

    if (liquidBackground) {
        liquidBackground.style.display =
            css ? 'block' : 'none'
    }

    if (webglCanvas) {
        webglCanvas.style.display =
            webgl ? 'block' : 'none'
    }

    if (kawarpCanvas) {
        kawarpCanvas.style.display =
            showKawarp ? 'block' : 'none'
    }
}

function initializeSelectedBackground() {

    if (document.hidden || pillActive) {
        pauseWebGLBackground()
        pauseKawarpBackground()
        return
    }

    const mode =
        currentSettings?.overlay?.backgroundMode
        || "kawarp"

    if (mode === "css") {

        if (currentArtworkUrl) {
            updateLiquidBackground(currentArtworkUrl)
        }

        setBackgroundVisibility({
            css: true
        })

        pauseWebGLBackground()
        pauseKawarpBackground()
        return
    }

    if (mode === "webgl") {
        setBackgroundVisibility({
            webgl: true
        })

        pauseKawarpBackground()
        resumeWebGLBackground().catch((error) => {
            console.error('WebGL background failed to start:', error)
        })
        return
    }

    if (mode === "kawarp") {

        initializeKawarp()

        setBackgroundVisibility({
            kawarp: true
        })

        pauseWebGLBackground()
        resumeKawarpBackground()
    }
}
