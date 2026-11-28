// Dynamic pill: a compact, Dynamic Island style view of the overlay.
//
// Collapsed it shows only the current lyric line. Hovering it reveals a small
// chevron that says "press me". Pressing it expands the pill into a card with
// the album artwork, title, artist, elapsed time and the lyric. Pressing the
// card again collapses it.
//
// The window itself is resized by the main process (see electron/main.js); the
// smooth morph between the two sizes is pure CSS (styles/pill.css).
//
// The overlay window is a `-webkit-app-region: drag` surface, but the pill
// must receive clicks, so it is not a drag region. Dragging is done here with
// pointer events instead: the pointer deltas are sent to the main process,
// which moves the window.

import { PlaybackProgress } from './playback-progress.js'

const DRAG_THRESHOLD_PX = 5

// Keep in sync with --pill-collapse-ms in styles/pill.css.
const COLLAPSE_ANIMATION_MS = 480

const COMPACT_MIN_FONT_PX = 11
const CARD_MIN_FONT_PX = 13

export function createPill(api) {

    const root = document.getElementById('pill')
    const surface = document.getElementById('pill-surface')

    if (!root || !surface) return null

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
    const fullViewButton = document.getElementById('pill-full-view')

    const state = {
        active: false,
        expanded: false,
        busy: false,
        playing: true,
        track: null,
        lyric: { available: false, main: '', background: '' },
        lastCompactText: null,
        lastCardKey: null,
        lastElapsedSecond: -1,
        lastDurationMs: -1,
        elapsedMs: 0,
        durationMs: 0,
        collapseTimer: null
    }

    // ---------- text ----------

    function getCompactText() {

        const { available, main, background } = state.lyric

        if (!available) {
            return state.track?.name || 'Waiting for music'
        }

        return main || background || '♪'
    }

    // Shrinks the font until the text fits, instead of cutting lyrics off.
    function fitCompactText() {

        if (!state.active) return

        compactText.style.fontSize = ''

        const limit = 36
        let size = parseFloat(getComputedStyle(compactText).fontSize)

        compactText.classList.add('is-measuring')

        for (
            let i = 0;
            i < 12 && size > COMPACT_MIN_FONT_PX &&
                compactText.getBoundingClientRect().height > limit;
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

        const text = getCompactText()

        if (text === state.lastCompactText) return

        const isFirst = state.lastCompactText === null

        state.lastCompactText = text

        compactText.textContent = text
        root.classList.toggle('is-fallback', !state.lyric.available)
        root.classList.toggle('is-note', text === '♪')

        fitCompactText()

        if (!isFirst && state.active && !state.expanded) {
            playEnterAnimation(compactText)
        }
    }

    function renderCard() {

        const { available, main, background } = state.lyric

        const mainText = available
            ? (main || background || '♪')
            : 'No lyrics available'

        const subText = available && main ? background : ''

        const key = `${mainText}\n${subText}`

        if (key === state.lastCardKey) return

        const isFirst = state.lastCardKey === null

        state.lastCardKey = key

        cardMain.textContent = mainText
        cardSub.textContent = subText
        cardSub.hidden = !subText
        cardLyrics.classList.toggle('is-fallback', !available)

        fitCardLyric()

        if (!isFirst && state.active && state.expanded) {
            playEnterAnimation(cardLyrics)
        }
    }

    // ---------- public setters ----------

    function setLyric(lyric) {

        state.lyric = {
            available: Boolean(lyric?.available),
            main: lyric?.main || '',
            background: lyric?.background || ''
        }

        renderCompact()
        renderCard()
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

        if (!state.active || !state.expanded) return

        renderElapsed()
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

    // ---------- expand / collapse ----------

    function applyExpanded(expanded) {

        state.expanded = expanded

        root.classList.toggle('is-expanded', expanded)
        surface.setAttribute('aria-expanded', String(expanded))
        surface.setAttribute(
            'aria-label',
            expanded ? 'Collapse' : 'Expand'
        )
        surface.title = expanded ? '' : 'Click to expand'

        if (expanded) {
            // Force the labels to refresh on the next frame.
            state.lastElapsedSecond = -1
            state.lastDurationMs = -1
            renderElapsed()
            requestAnimationFrame(fitCardLyric)
        } else {
            requestAnimationFrame(fitCompactText)
        }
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

        // Shrink with CSS first, then shrink the window once it has finished.
        applyExpanded(false)

        await new Promise((resolve) => {
            state.collapseTimer = setTimeout(resolve, COLLAPSE_ANIMATION_MS)
        })

        try {
            await api?.setPillExpanded?.(false)
        } finally {
            state.busy = false
        }
    }

    function toggle() {

        if (state.expanded) {
            collapse()
        } else {
            expand()
        }
    }

    // Called when the main process enters or leaves pill mode.
    function setActive(active, expanded = false) {

        state.active = Boolean(active)

        clearTimeout(state.collapseTimer)
        state.busy = false

        root.classList.toggle('is-active', state.active)
        root.setAttribute('aria-hidden', String(!state.active))

        applyExpanded(state.active && Boolean(expanded))

        if (state.active) {
            state.lastCompactText = null
            state.lastCardKey = null
            renderCompact()
            renderCard()
        }
    }

    // ---------- pointer: click to toggle, drag to move ----------

    let pointer = null

    surface.addEventListener('pointerdown', (event) => {

        if (event.button !== 0) return
        if (event.target.closest('.pill-icon-button')) return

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
            toggle()
        }
    }

    surface.addEventListener('pointerup', (event) => endPointer(event, false))
    surface.addEventListener('pointercancel', (event) => endPointer(event, true))

    surface.addEventListener('keydown', (event) => {

        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            toggle()
        } else if (event.key === 'Escape' && state.expanded) {
            collapse()
        }
    })

    fullViewButton?.addEventListener('click', (event) => {
        event.stopPropagation()
        api?.togglePill?.()
    })

    // Keep the pointer from starting a drag on the button.
    fullViewButton?.addEventListener('pointerdown', (event) => {
        event.stopPropagation()
    })

    return {
        setActive,
        setTrack,
        setLyric,
        setPlaying,
        setElapsed
    }
}
