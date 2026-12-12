// Dynamic pill: a compact, Dynamic Island style view of the overlay.
//
// Collapsed it shows only the current lyric line, with the same word by word
// highlight as the overlay. Hovering it reveals a small chevron that says
// "press me". Pressing it expands the pill into a card with the album artwork,
// title, artist, elapsed time and the lyric.
//
// Expanded, pressing anywhere on the card opens the full overlay again, and
// pressing anywhere outside of it (or switching to another window) collapses
// it.
//
// While a background (backing vocal) lyric is sung, a smaller secondary pill
// appears under the collapsed pill and disappears when that lyric is done.
//
// The window itself is resized by the main process (see electron/main.js); the
// smooth morph between the sizes is pure CSS (styles/pill.css).
//
// The overlay window is a `-webkit-app-region: drag` surface, but the pill
// must receive clicks, so it is not a drag region. Dragging is done here with
// pointer events instead: the pointer deltas are sent to the main process,
// which moves the window.

import Kawarp
from '../../node_modules/@kawarp/core/dist/index.js'
import { PlaybackProgress } from './playback-progress.js'
import { renderWordRow, updateWordEntries } from './lyric-lines.js'
import { createWaitingDots, updateWaitingDots } from './waiting-dots.js'

const DRAG_THRESHOLD_PX = 5

// Low power mode: how long the pill background animates before it holds still
// (long enough for the artwork to load and cross-fade, see startBackground).
const LOW_POWER_SETTLE_MS = 1300

// Keep in sync with --pill-collapse-ms in styles/pill.css.
const COLLAPSE_ANIMATION_MS = 480

// Keep in sync with the exit transition of #pill-subtitle-text.
const SUBTITLE_EXIT_MS = 300

// The subtitle pill appears slightly before its words start and stays a
// moment after they end, so the highlight can finish and the glow fade.
const SUBTITLE_LEAD_MS = 150
const SUBTITLE_HOLD_MS = 500

// Ignore a window blur right after expanding (focus is still settling).
const BLUR_GRACE_MS = 250

// Collapsed text area: the pill is 40px high with 4px padding.
const COMPACT_MAX_HEIGHT_PX = 32
const COMPACT_MIN_FONT_PX = 10
const CARD_MIN_FONT_PX = 12
const SUBTITLE_MIN_FONT_PX = 9.5

export function createPill(api) {

    const root = document.getElementById('pill')
    const surface = document.getElementById('pill-surface')

    if (!root || !surface) return null

    const backgroundCanvas = document.getElementById('pill-background')
    const compactText = document.getElementById('pill-compact-text')
    const artwork = document.getElementById('pill-artwork')
    const title = document.getElementById('pill-title')
    const artist = document.getElementById('pill-artist')
    const elapsedLabel = document.getElementById('pill-elapsed')
    const durationLabel = document.getElementById('pill-duration')
    const progressFill = document.getElementById('pill-progress-fill')
    const cardLyrics = document.getElementById('pill-card-lyrics')
    const cardMain = document.getElementById('pill-card-main')
    const cardSub = document.getElementById('pill-card-sub')
    const subtitleText = document.getElementById('pill-subtitle-text')

    const state = {
        active: false,
        expanded: false,
        busy: false,
        collapsing: false,
        playing: true,
        track: null,
        artworkUrl: '',
        lyric: {
            available: false,
            id: '',
            main: '',
            background: '',
            mainWords: [],
            backgroundWords: [],
            estimated: false,
            backgroundStartMs: Number.NaN,
            backgroundEndMs: Number.NaN
        },
        sub: null,
        lastCompactKey: null,
        lastCardKey: null,
        lastElapsedSecond: -1,
        lastDurationMs: -1,
        elapsedMs: 0,
        durationMs: 0,
        waitingUntilMs: Number.NaN,
        waitingFromMs: 0,
        waitingKey: null,
        waitDots: {
            compact: [],
            card: []
        },
        expandedAt: 0,
        collapseTimer: null,
        opening: false,
        openAnimation: null,

        // Word entries of the highlighted texts (see renderWordRow).
        compactWords: [],
        cardMainWords: [],
        cardSubWords: [],
        subtitleWords: [],

        // Secondary (subtitle) pill.
        subShown: false,
        subWindow: false,
        subRenderedKey: null,
        subHideTimer: null,

        // Which screen edge the pill is docked to: 'top' grows the card down,
        // 'bottom' grows it up and flips the card, subtitle and chevron.
        edge: 'top',

        // Kawarp background.
        kawarp: null,
        kawarpFailed: false,
        lowPower: false,
        lowPowerTimer: null
    }

    // ---------- background ----------

    function ensureBackground() {

        if (state.kawarp || state.kawarpFailed || !backgroundCanvas) return

        try {

            // The canvas is always the full expanded size (the surface clips
            // it). The blur makes a higher resolution pointless.
            backgroundCanvas.width = 300
            backgroundCanvas.height = 170

            state.kawarp = new Kawarp(backgroundCanvas, {
                warpIntensity: 1.0,
                blurPasses: 3,
                animationSpeed: 0.4,
                transitionDuration: 900,
                saturation: 2.0,
                scale: 1.8,
                tintColor: [0, 0, 0],
                tintIntensity: 0.4,
                dithering: 0.012,
                patternScale: 220
            })

            if (state.artworkUrl) {
                state.kawarp.loadImage(state.artworkUrl)
            }

        } catch (error) {

            // The pill still works with its plain dark background.
            state.kawarpFailed = true
            console.error('Pill background failed to start:', error)
        }
    }

    function startBackground() {

        if (!state.active || document.hidden) return

        ensureBackground()

        if (!state.kawarp) return

        state.kawarp.animationSpeed = state.lowPower ? 0.2 : 0.4
        state.kawarp.start?.()

        // Low power mode: the same as the overlay's background. It animates
        // just long enough to draw (and cross-fade to) the current artwork,
        // then stops and holds the frame.
        clearTimeout(state.lowPowerTimer)

        state.lowPowerTimer = state.lowPower
            ? setTimeout(() => {
                state.lowPowerTimer = null
                state.kawarp?.stop?.()
            }, LOW_POWER_SETTLE_MS)
            : null
    }

    function stopBackground() {

        clearTimeout(state.lowPowerTimer)
        state.lowPowerTimer = null

        state.kawarp?.stop?.()
    }

    function setLowPower(enabled) {

        enabled = Boolean(enabled)

        if (enabled === state.lowPower) return

        state.lowPower = enabled

        startBackground()
    }

    document.addEventListener('visibilitychange', () => {

        if (document.hidden) {
            stopBackground()
        } else {
            startBackground()
        }
    })

    // ---------- text ----------

    function getCompactText() {

        const { available, main, background } = state.lyric

        if (!available) {
            return state.track?.name || 'Waiting for music'
        }

        return main || background || '♪'
    }

    // Fills `element` with the highlightable words, or with plain text when
    // the line has no words. Returns the word entries to animate.
    function fillLyricText(element, words, estimated, text) {

        element.textContent = ''
        element.classList.remove('is-waiting-dots')

        if (words.length > 0) {

            element.dataset.sync = estimated ? 'estimated' : 'word'
            element.classList.add('pill-karaoke')

            return renderWordRow(element, words, estimated)
        }

        delete element.dataset.sync
        element.classList.remove('pill-karaoke')
        element.textContent = text

        return []
    }

    function renderWaitingDots() {

        compactText.classList.add('pill-waiting')
        compactText.classList.remove('pill-karaoke')
        delete compactText.dataset.sync
        state.waitDots.compact = createWaitingDots(compactText)
    }

    function renderCardWaitingDots() {

        cardMain.classList.remove('pill-karaoke')
        delete cardMain.dataset.sync
        state.waitDots.card = createWaitingDots(cardMain)
    }

    // The wave spans the remaining time to the first lyric. Each dot rises
    // in turn while its highlight fills, using playback time as the clock.
    function updateWaitDots() {

        const dots = [...state.waitDots.compact, ...state.waitDots.card]
        if (!dots.length) return

        const duration = Math.max(1, state.waitingUntilMs - state.waitingFromMs)
        const progress = Math.max(0, Math.min(
            1,
            (state.elapsedMs - state.waitingFromMs) / duration
        ))
        updateWaitingDots(dots, progress)
    }

    // Shrinks the font until the text fits, instead of cutting lyrics off.
    function fitCompactText() {

        if (!state.active) return

        compactText.style.fontSize = ''

        let size = parseFloat(getComputedStyle(compactText).fontSize)

        compactText.classList.add('is-measuring')

        for (
            let i = 0;
            i < 14 && size > COMPACT_MIN_FONT_PX &&
                compactText.getBoundingClientRect().height > COMPACT_MAX_HEIGHT_PX;
            i++
        ) {
            size -= 0.5
            compactText.style.fontSize = `${size}px`
        }

        compactText.classList.remove('is-measuring')
    }

    function fitCardLyric() {

        if (!state.active || !state.expanded) return

        cardMain.style.fontSize = ''

        let size = parseFloat(getComputedStyle(cardMain).fontSize)

        for (
            let i = 0;
            i < 14 && size > CARD_MIN_FONT_PX &&
                cardLyrics.scrollHeight > cardLyrics.clientHeight + 0.5;
            i++
        ) {
            size -= 0.5
            cardMain.style.fontSize = `${size}px`
        }
    }

    function fitSubtitle() {

        subtitleText.style.fontSize = ''

        let size = parseFloat(getComputedStyle(subtitleText).fontSize)

        for (
            let i = 0;
            i < 12 && size > SUBTITLE_MIN_FONT_PX &&
                subtitleText.scrollWidth > subtitleText.clientWidth + 0.5;
            i++
        ) {
            size -= 0.5
            subtitleText.style.fontSize = `${size}px`
        }
    }

    function playEnterAnimation(element) {

        if (!element.animate) return

        element.animate(
            [
                {
                    opacity: 0,
                    transform: 'translateY(7px)',
                    filter: 'blur(4px)'
                },
                {
                    opacity: 1,
                    transform: 'translateY(0)',
                    filter: 'blur(0)'
                }
            ],
            {
                duration: 320,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
            }
        )
    }

    function renderCompact() {

        const { available, id, mainWords, estimated } = state.lyric

        const text = getCompactText()
        const useWords = available && mainWords.length > 0

        // Repeated lines (a chorus) have the same text but different timing,
        // so the line id is part of the key.
        const key = `${useWords ? id : ''}|${text}`

        if (key === state.lastCompactKey) return

        const isFirst = state.lastCompactKey === null

        state.lastCompactKey = key

        if (text === '♪') {
            state.compactWords = []
            renderWaitingDots()
        } else {
            compactText.classList.remove('pill-waiting')
            state.waitDots.compact = []
            state.compactWords = fillLyricText(
                compactText,
                useWords ? mainWords : [],
                estimated,
                text
            )
        }

        root.classList.toggle('is-fallback', !available)
        root.classList.toggle('is-note', text === '♪')

        fitCompactText()

        if (!state.expanded) {
            updateWordEntries(state.compactWords, state.elapsedMs)
        }

        if (!isFirst && state.active && !state.expanded) {
            playEnterAnimation(compactText)
        }
    }

    function renderCard() {

        const { available, id, main, background, mainWords, backgroundWords, estimated } =
            state.lyric

        const mainText = available
            ? (main || background || '♪')
            : 'No lyrics available'

        const subText = available && main ? background : ''

        const useWords = available && mainWords.length > 0

        const key = `${useWords ? id : ''}|${mainText}\n${subText}`

        if (key === state.lastCardKey) return

        const isFirst = state.lastCardKey === null

        state.lastCardKey = key

        if (mainText === '♪') {
            state.cardMainWords = []
            renderCardWaitingDots()
        } else {
            state.waitDots.card = []
            state.cardMainWords = fillLyricText(
                cardMain,
                useWords ? mainWords : [],
                estimated,
                mainText
            )
        }

        state.cardSubWords = fillLyricText(
            cardSub,
            useWords && subText ? backgroundWords : [],
            estimated,
            subText
        )

        cardSub.hidden = !subText
        cardLyrics.classList.toggle('is-fallback', !available)

        fitCardLyric()

        if (state.expanded) {
            updateHighlights()
        }

        if (!isFirst && state.active && state.expanded) {
            playEnterAnimation(cardLyrics)
        }
    }

    // ---------- highlight ----------

    function updateHighlights() {

        if (!state.active) return

        if (state.expanded) {
            updateWordEntries(state.cardMainWords, state.elapsedMs)
            updateWordEntries(state.cardSubWords, state.elapsedMs)
        } else {
            updateWordEntries(state.compactWords, state.elapsedMs)
            updateWordEntries(state.subtitleWords, state.elapsedMs)
        }
    }

    // ---------- subtitle pill ----------

    function paintSubtitle(sub) {

        state.subRenderedKey = sub.key

        state.subtitleWords = fillLyricText(
            subtitleText,
            sub.words,
            sub.estimated,
            sub.text
        )

        fitSubtitle()

        updateWordEntries(state.subtitleWords, state.elapsedMs)
    }

    async function showSubtitle() {

        clearTimeout(state.subHideTimer)
        state.subHideTimer = null

        if (state.subShown) return

        state.subShown = true

        // Make room in the window first, then let CSS pop the pill in.
        if (!state.subWindow) {

            state.subWindow = true

            try {
                await api?.setPillSubtitle?.(true)
            } catch (error) {
                console.error(error)
            }

            // It may have been hidden again while the window was resizing.
            if (!state.subShown || !state.active) return
        }

        root.classList.add('has-sub')
    }

    function hideSubtitle() {

        if (!state.subShown) return

        state.subShown = false

        root.classList.remove('has-sub')

        clearTimeout(state.subHideTimer)

        // Give the room back once the exit animation has finished.
        state.subHideTimer = setTimeout(async () => {

            state.subHideTimer = null

            if (state.subShown || !state.subWindow) return

            state.subWindow = false

            try {
                await api?.setPillSubtitle?.(false)
            } catch (error) {
                console.error(error)
            }

        }, SUBTITLE_EXIT_MS)
    }

    function resetSubtitle() {

        clearTimeout(state.subHideTimer)
        state.subHideTimer = null

        state.subShown = false
        state.subWindow = false
        state.subRenderedKey = null
        state.subtitleWords = []

        root.classList.remove('has-sub')
    }

    // Shows the subtitle pill only while the background lyric is sung.
    function updateSubtitle() {

        const sub = state.sub
        const elapsedMs = state.elapsedMs

        let want = false

        if (state.active && !state.expanded && !state.collapsing && sub) {

            want =
                (!Number.isFinite(sub.startMs) ||
                    elapsedMs >= sub.startMs - SUBTITLE_LEAD_MS) &&
                (!Number.isFinite(sub.endMs) ||
                    elapsedMs <= sub.endMs + SUBTITLE_HOLD_MS)
        }

        if (!want) {
            hideSubtitle()
            return
        }

        if (state.subRenderedKey !== sub.key) {

            const wasShown = state.subShown

            paintSubtitle(sub)

            if (wasShown) {
                playEnterAnimation(subtitleText)
            }
        }

        showSubtitle()
    }

    // ---------- public setters ----------

    function setLyric(lyric) {

        const backgroundStartMs = Number(lyric?.backgroundStartMs)
        const backgroundEndMs = Number(lyric?.backgroundEndMs)

        state.lyric = {
            available: Boolean(lyric?.available),
            id: String(lyric?.id ?? ''),
            main: lyric?.main || '',
            background: lyric?.background || '',
            mainWords: Array.isArray(lyric?.mainWords) ? lyric.mainWords : [],
            backgroundWords: Array.isArray(lyric?.backgroundWords)
                ? lyric.backgroundWords
                : [],
            estimated: Boolean(lyric?.estimated),
            backgroundStartMs: Number.isFinite(backgroundStartMs)
                ? backgroundStartMs
                : Number.NaN,
            backgroundEndMs: Number.isFinite(backgroundEndMs)
                ? backgroundEndMs
                : Number.NaN
        }

        const waitingUntilMs = lyric?.waitingUntilMs
        const waitingKey = state.lyric.available &&
            !state.lyric.main && !state.lyric.background
            ? `${state.lyric.id}|${Number.isFinite(waitingUntilMs) ? waitingUntilMs : 'unknown'}`
            : null

        if (waitingKey !== state.waitingKey) {
            state.waitingKey = waitingKey
            state.waitingFromMs = state.elapsedMs
            state.waitingUntilMs = waitingKey
                ? (Number.isFinite(waitingUntilMs)
                    ? waitingUntilMs
                    : state.elapsedMs + 1800)
                : Number.NaN
        }

        const { available, id, background, backgroundWords, estimated } =
            state.lyric

        state.sub = available && background
            ? {
                key: `${id}|${background}`,
                text: background,
                words: backgroundWords,
                estimated,
                startMs: state.lyric.backgroundStartMs,
                endMs: state.lyric.backgroundEndMs
            }
            : null

        renderCompact()
        renderCard()
        updateSubtitle()
    }

    function setTrack(track) {

        if (!track) return

        state.track = track

        title.textContent = track.name || 'Unknown Track'

        artist.textContent =
            Array.isArray(track.artists) && track.artists.length
                ? track.artists.join(', ')
                : 'Unknown Artist'

        if (track.imageUrl && artwork.getAttribute('src') !== track.imageUrl) {
            artwork.src = track.imageUrl
        }

        artwork.hidden = !track.imageUrl && !artwork.getAttribute('src')

        const imageUrl = track.imageUrl || ''

        if (imageUrl !== state.artworkUrl) {

            state.artworkUrl = imageUrl

            if (imageUrl) {
                state.kawarp?.loadImage?.(imageUrl)

                // Held still in low power mode: run it for the cross-fade.
                if (state.lowPower) {
                    startBackground()
                }
            }
        }

        root.classList.toggle('has-artwork', Boolean(imageUrl))

        // The fallback text of the collapsed pill is the track name.
        renderCompact()
    }

    function setPlaying(playing) {

        state.playing = Boolean(playing)
        root.classList.toggle('is-paused', !state.playing)
    }

    // Called every animation frame while a song plays, and once on pause.
    function setElapsed(elapsedMs, durationMs) {

        // Remembered so the card is correct the moment it expands, even while
        // paused (when no frames arrive).
        state.elapsedMs = elapsedMs
        state.durationMs = durationMs

        if (!state.active) return

        updateWaitDots()
        updateHighlights()
        updateSubtitle()

        if (state.expanded) {
            renderElapsed()
        }
    }

    function renderElapsed() {

        const elapsedMs = state.elapsedMs
        const durationMs = state.durationMs

        if (durationMs !== state.lastDurationMs) {
            state.lastDurationMs = durationMs
            durationLabel.textContent = PlaybackProgress.formatTime(durationMs)
        }

        const second = Math.floor(elapsedMs / 1000)

        if (second !== state.lastElapsedSecond) {
            state.lastElapsedSecond = second
            elapsedLabel.textContent = PlaybackProgress.formatTime(elapsedMs)
        }

        progressFill.style.width = durationMs > 0
            ? `${Math.min(100, (elapsedMs / durationMs) * 100)}%`
            : '0%'
    }

    // ---------- expand / collapse / open ----------

    function applyExpanded(expanded) {

        state.expanded = expanded

        root.classList.toggle('is-expanded', expanded)
        surface.setAttribute('aria-expanded', String(expanded))
        surface.setAttribute(
            'aria-label',
            expanded ? 'Open overlay' : 'Expand'
        )

        if (expanded) {
            state.expandedAt = performance.now()

            // Force the labels to refresh on the next frame.
            state.lastElapsedSecond = -1
            state.lastDurationMs = -1
            renderElapsed()
            updateHighlights()
            requestAnimationFrame(fitCardLyric)
        } else {
            updateHighlights()
            requestAnimationFrame(fitCompactText)
        }

        updateSubtitle()
    }

    async function expand() {

        if (state.expanded || state.busy || !state.active) return

        state.busy = true
        clearTimeout(state.collapseTimer)

        try {
            // Grow the window first, then let CSS morph the pill into it.
            await api?.setPillExpanded?.(true)
            applyExpanded(true)
        } finally {
            state.busy = false
        }
    }

    async function collapse() {

        if (!state.expanded || state.busy) return

        state.busy = true

        // The subtitle pill waits until the pill is small again.
        state.collapsing = true

        // Shrink with CSS first, then shrink the window once it has finished.
        applyExpanded(false)

        await new Promise((resolve) => {
            state.collapseTimer = setTimeout(resolve, COLLAPSE_ANIMATION_MS)
        })

        try {
            await api?.setPillExpanded?.(false)
        } finally {
            state.busy = false
            state.collapsing = false

            updateSubtitle()
        }
    }

    // Back to the full overlay: the pill shrinks and fades out first, then
    // the window switches (the overlay pops in, see js/renderer.js).
    function openOverlay() {

        if (state.opening) return

        const reduceMotion =
            window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

        if (reduceMotion || !surface.animate) {
            api?.togglePill?.()
            return
        }

        state.opening = true

        state.openAnimation = surface.animate(
            [
                {
                    opacity: 1,
                    transform: 'scale(1)',
                    filter: 'blur(0)'
                },
                {
                    opacity: 0,
                    transform: 'scale(0.6, 0.35)',
                    filter: 'blur(6px)'
                }
            ],
            {
                duration: 220,
                easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
                fill: 'forwards'
            }
        )

        state.openAnimation.onfinish = () => {
            api?.togglePill?.()
        }
    }

    function cancelOpenAnimation() {

        state.openAnimation?.cancel()
        state.openAnimation = null
        state.opening = false
    }

    function activate() {

        if (state.expanded) {
            openOverlay()
        } else {
            expand()
        }
    }

    // The pill pops in, as if the minimized overlay had shrunk into it.
    function playMinimizeEnter() {

        if (!surface.animate) return
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

        surface.animate(
            [
                {
                    opacity: 0,
                    transform: 'scale(1.5, 1.1)',
                    filter: 'blur(8px)'
                },
                {
                    opacity: 1,
                    transform: 'scale(1)',
                    filter: 'blur(0)'
                }
            ],
            {
                duration: 520,
                easing: 'cubic-bezier(0.32, 1.18, 0.5, 1)'
            }
        )
    }

    // Which screen edge the pill is docked to. The main process decides it
    // from the window position (electron/services/pill-geometry.js) and can
    // change it while the pill is active, after a drag.
    function setEdge(edge) {

        const next = edge === 'bottom' ? 'bottom' : 'top'

        if (next === state.edge) return

        state.edge = next

        const isBottom = next === 'bottom'

        root.classList.toggle('is-bottom', isBottom)

        // The card and the subtitle are laid out the other way round now, so
        // their text has to be measured again.
        if (state.active) {
            requestAnimationFrame(() => {
                fitCompactText()
                fitCardLyric()
                fitSubtitle()
            })
        }
    }

    // Called when the main process enters or leaves pill mode.
    function setActive(active, expanded = false, edge = 'top') {

        const wasActive = state.active

        cancelOpenAnimation()

        state.active = Boolean(active)

        clearTimeout(state.collapseTimer)
        state.busy = false
        state.collapsing = false

        resetSubtitle()

        root.classList.toggle('is-active', state.active)
        root.setAttribute('aria-hidden', String(!state.active))

        setEdge(edge)

        applyExpanded(state.active && Boolean(expanded))

        if (state.active) {
            state.lastCompactKey = null
            state.lastCardKey = null
            renderCompact()
            renderCard()
            updateSubtitle()
            startBackground()

            if (!wasActive) {
                playMinimizeEnter()
            }
        } else {
            stopBackground()
        }
    }

    // ---------- close when pressing outside, or switching windows ----------

    // Pressing the transparent margin around the pill.
    document.addEventListener('pointerdown', (event) => {

        if (!state.active || !state.expanded) return
        if (surface.contains(event.target)) return

        collapse()
    })

    // Pressing anything outside the window takes the focus away from it.
    window.addEventListener('blur', () => {

        if (!state.active || !state.expanded) return
        if (performance.now() - state.expandedAt < BLUR_GRACE_MS) return

        collapse()
    })

    // ---------- pointer: click to expand / open, drag to move ----------

    let pointer = null

    surface.addEventListener('pointerdown', (event) => {

        if (event.button !== 0) return

        pointer = {
            id: event.pointerId,
            startX: event.screenX,
            startY: event.screenY,
            lastX: event.screenX,
            lastY: event.screenY,
            dragging: false,
            pendingX: 0,
            pendingY: 0,
            frame: null
        }

        surface.setPointerCapture(event.pointerId)
    })

    function flushDrag() {

        if (!pointer) return

        pointer.frame = null

        const dx = pointer.pendingX
        const dy = pointer.pendingY

        pointer.pendingX = 0
        pointer.pendingY = 0

        if (dx || dy) {
            api?.movePill?.({ dx, dy })
        }
    }

    surface.addEventListener('pointermove', (event) => {

        if (!pointer || event.pointerId !== pointer.id) return

        if (!pointer.dragging) {

            const distance = Math.hypot(
                event.screenX - pointer.startX,
                event.screenY - pointer.startY
            )

            if (distance < DRAG_THRESHOLD_PX) return

            pointer.dragging = true
            root.classList.add('is-dragging')
        }

        pointer.pendingX += event.screenX - pointer.lastX
        pointer.pendingY += event.screenY - pointer.lastY
        pointer.lastX = event.screenX
        pointer.lastY = event.screenY

        if (!pointer.frame) {
            pointer.frame = requestAnimationFrame(flushDrag)
        }
    })

    function endPointer(event, cancelled) {

        if (!pointer || event.pointerId !== pointer.id) return

        const finished = pointer

        pointer = null

        if (finished.frame) {
            cancelAnimationFrame(finished.frame)
            api?.movePill?.({ dx: finished.pendingX, dy: finished.pendingY })
        }

        if (surface.hasPointerCapture(event.pointerId)) {
            surface.releasePointerCapture(event.pointerId)
        }

        root.classList.remove('is-dragging')

        if (finished.dragging) {
            api?.finishPillDrag?.()
        } else if (!cancelled) {
            activate()
        }
    }

    surface.addEventListener('pointerup', (event) => endPointer(event, false))
    surface.addEventListener('pointercancel', (event) => endPointer(event, true))

    surface.addEventListener('keydown', (event) => {

        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            activate()
        } else if (event.key === 'Escape' && state.expanded) {
            collapse()
        }
    })

    return {
        setActive,
        setLowPower,
        setEdge,
        setTrack,
        setLyric,
        setPlaying,
        setElapsed
    }
}
