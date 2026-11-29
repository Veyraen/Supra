import { describe, expect, it } from 'vitest'

import {
    COLLAPSED_HEIGHT,
    EDGE_TRIGGER_RATIO,
    EXPANDED_HEIGHT,
    SUBTITLE_HEIGHT,
    getPillEdge,
    getPillWindowBounds,
    getPillWindowHeight
} from '../electron/services/pill-geometry.js'

// A 1080p work area with a taskbar, which is the common case.
const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1032 }

// The centre y at which the pill flips to growing upwards.
const flipCenterY =
    (WORK_AREA.y + WORK_AREA.height / 2) -
    (EXPANDED_HEIGHT - COLLAPSED_HEIGHT) * EDGE_TRIGGER_RATIO

const yForCenter = (centerY) => centerY - COLLAPSED_HEIGHT / 2

describe('getPillEdge', () => {
    it('docks to the top when the pill sits at the top', () => {
        expect(getPillEdge({ y: 0 }, WORK_AREA)).toBe('top')
    })

    it('docks to the top just above the flip point', () => {
        expect(getPillEdge({ y: yForCenter(flipCenterY - 1) }, WORK_AREA)).toBe('top')
    })

    it('docks to the bottom at the flip point', () => {
        expect(getPillEdge({ y: yForCenter(flipCenterY + 1) }, WORK_AREA)).toBe('bottom')
    })

    it('docks to the bottom when sitting at the bottom edge', () => {
        const y = WORK_AREA.height - COLLAPSED_HEIGHT

        expect(getPillEdge({ y }, WORK_AREA)).toBe('bottom')
    })

    it('flips before the exact middle, leaving room for the card below', () => {
        const justBelowMiddle = yForCenter(WORK_AREA.height / 2 + 1)

        expect(getPillEdge({ y: justBelowMiddle }, WORK_AREA)).toBe('bottom')
    })

    it('respects a work area that does not start at zero', () => {
        const offset = { x: 0, y: 200, width: 1920, height: 1032 }

        expect(getPillEdge({ y: 200 }, offset)).toBe('top')
        expect(getPillEdge({ y: 200 + 1032 - COLLAPSED_HEIGHT }, offset)).toBe('bottom')
    })

    it('defaults to the top for a missing or invalid work area', () => {
        expect(getPillEdge({ y: 500 }, null)).toBe('top')
        expect(getPillEdge({ y: 500 }, {})).toBe('top')
        expect(getPillEdge({ y: 500 }, { height: Number.NaN })).toBe('top')
    })

    it('honours an explicit height instead of the collapsed default', () => {
        // An expanded pill is much taller, so its centre is much lower.
        expect(getPillEdge({ y: 400, height: EXPANDED_HEIGHT }, WORK_AREA)).toBe('bottom')
        expect(getPillEdge({ y: 400, height: COLLAPSED_HEIGHT }, WORK_AREA)).toBe('top')
    })
})

describe('getPillWindowHeight', () => {
    it('returns the collapsed height by default', () => {
        expect(getPillWindowHeight({ expanded: false, subtitleVisible: false }))
            .toBe(COLLAPSED_HEIGHT)
    })

    it('adds the subtitle room while the subtitle pill is shown', () => {
        expect(getPillWindowHeight({ expanded: false, subtitleVisible: true }))
            .toBe(COLLAPSED_HEIGHT + SUBTITLE_HEIGHT)
    })

    it('returns the expanded height, ignoring the subtitle room', () => {
        expect(getPillWindowHeight({ expanded: true, subtitleVisible: true }))
            .toBe(EXPANDED_HEIGHT)
    })
})

describe('getPillWindowBounds when docked to the top', () => {
    it('keeps the top edge and grows downwards', () => {
        const result = getPillWindowBounds({
            edge: 'top',
            height: EXPANDED_HEIGHT,
            y: 100,
            workArea: WORK_AREA
        })

        expect(result.y).toBe(100)
    })

    it('shifts up when the window would overflow the bottom', () => {
        const y = WORK_AREA.height - COLLAPSED_HEIGHT

        const result = getPillWindowBounds({
            edge: 'top',
            height: EXPANDED_HEIGHT,
            y,
            workArea: WORK_AREA
        })

        expect(result.y).toBe(WORK_AREA.height - EXPANDED_HEIGHT)
        expect(result.y).toBeLessThan(y)
    })

    it('never places the window above the work area', () => {
        const tiny = { x: 0, y: 0, width: 1920, height: 150 }

        const result = getPillWindowBounds({
            edge: 'top',
            height: EXPANDED_HEIGHT,
            y: 0,
            workArea: tiny
        })

        expect(result.y).toBeGreaterThanOrEqual(tiny.y)
    })
})

describe('getPillWindowBounds when docked to the bottom', () => {
    it('keeps the collapsed bottom edge fixed and grows upwards', () => {
        const y = WORK_AREA.height - COLLAPSED_HEIGHT

        const result = getPillWindowBounds({
            edge: 'bottom',
            height: EXPANDED_HEIGHT,
            y,
            workArea: WORK_AREA
        })

        // The window's bottom edge on screen is unchanged.
        expect(result.y + EXPANDED_HEIGHT).toBe(y + COLLAPSED_HEIGHT)
        expect(result.y).toBeLessThan(y)
    })

    it('keeps the window bottom fixed while the subtitle shows', () => {
        // Taken from a pill sitting mid-screen, so there is room above it.
        const y = 600

        const result = getPillWindowBounds({
            edge: 'bottom',
            height: COLLAPSED_HEIGHT + SUBTITLE_HEIGHT,
            y,
            workArea: WORK_AREA
        })

        // The window's bottom edge is unchanged, so the collapsed pill (which
        // is anchored to that bottom edge in CSS) stays where it was and the
        // subtitle room is taken from above it.
        expect(result.y + COLLAPSED_HEIGHT + SUBTITLE_HEIGHT)
            .toBe(y + COLLAPSED_HEIGHT)
        expect(result.y).toBe(y - SUBTITLE_HEIGHT)
    })

    it('clamps only the subtitle room when the pill is at the very bottom', () => {
        const y = WORK_AREA.height - COLLAPSED_HEIGHT

        const result = getPillWindowBounds({
            edge: 'bottom',
            height: COLLAPSED_HEIGHT + SUBTITLE_HEIGHT,
            y,
            workArea: WORK_AREA
        })

        // No room above, so the window is pushed down as far as it can go and
        // the subtitle room overlaps the pill slightly. It must stay on
        // screen, which is the important part.
        expect(result.y).toBeGreaterThanOrEqual(WORK_AREA.y)
        expect(result.y + COLLAPSED_HEIGHT + SUBTITLE_HEIGHT)
            .toBeLessThanOrEqual(WORK_AREA.y + WORK_AREA.height)
    })

    it('clamps to the top of the work area when very close to the bottom', () => {
        const small = { x: 0, y: 0, width: 1920, height: 200 }
        const y = small.height - COLLAPSED_HEIGHT

        const result = getPillWindowBounds({
            edge: 'bottom',
            height: EXPANDED_HEIGHT,
            y,
            workArea: small
        })

        expect(result.y).toBe(small.height - EXPANDED_HEIGHT)
        expect(result.y).toBeGreaterThanOrEqual(0)
    })
})

describe('expand then collapse round-trips', () => {
    it('returns a bottom-docked pill to where it started', () => {
        const startY = WORK_AREA.height - COLLAPSED_HEIGHT

        const expanded = getPillWindowBounds({
            edge: 'bottom',
            height: EXPANDED_HEIGHT,
            y: startY,
            workArea: WORK_AREA
        })

        // Collapsing asks for the collapsed height at the resting y again.
        const collapsed = getPillWindowBounds({
            edge: 'bottom',
            height: COLLAPSED_HEIGHT,
            y: startY,
            workArea: WORK_AREA
        })

        expect(expanded.y).toBeLessThan(startY)
        expect(collapsed.y).toBe(startY)
    })

    it('returns a top-docked pill to where it started', () => {
        const expanded = getPillWindowBounds({
            edge: 'top',
            height: EXPANDED_HEIGHT,
            y: 200,
            workArea: WORK_AREA
        })

        const collapsed = getPillWindowBounds({
            edge: 'top',
            height: COLLAPSED_HEIGHT,
            y: 200,
            workArea: WORK_AREA
        })

        expect(expanded.y).toBe(200)
        expect(collapsed.y).toBe(200)
    })
})

