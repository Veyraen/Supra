// Pill geometry: which screen edge the pill is docked to, and where the window
// should sit for each of the pill's three heights.
//
// Kept separate from main.js (which needs Electron) so the maths can be tested
// directly.
//
// Sizes must stay in sync with renderer/styles/pill.css.

const COLLAPSED_HEIGHT = 64
const EXPANDED_HEIGHT = 194

// Extra window height while the small subtitle pill is shown (gap + height).
const SUBTITLE_HEIGHT = 34

// A pill has to be this far past the middle of the screen before it flips to
// growing upwards. Without the slack, a pill sitting just under the middle
// would try to open a card taller than the room below it.
const EDGE_TRIGGER_RATIO = 0.5

const clamp = (value, min, max) =>
    Math.min(Math.max(value, min), Math.max(min, max))

// 'top' when the pill sits in the upper part of the work area, 'bottom' when
// it sits low enough that it should grow upwards instead.
function getPillEdge({ y, height = COLLAPSED_HEIGHT }, workArea) {

    if (!workArea || !Number.isFinite(workArea.height)) return 'top'

    const pillCenterY =
        y + (height / 2)

    const workAreaCenterY =
        workArea.y + (workArea.height / 2)

    const slack =
        (EXPANDED_HEIGHT - COLLAPSED_HEIGHT) * EDGE_TRIGGER_RATIO

    return pillCenterY > workAreaCenterY - slack ? 'bottom' : 'top'
}

// The window height for the current pill state.
function getPillWindowHeight({
    expanded,
    subtitleVisible
}) {

    if (expanded) return EXPANDED_HEIGHT

    return COLLAPSED_HEIGHT + (subtitleVisible ? SUBTITLE_HEIGHT : 0)
}

// Where the window goes when its height changes.
//
// Docked to the top, the top edge stays put and the window grows downwards.
// Docked to the bottom, the BOTTOM edge stays put and the window grows
// upwards, so the collapsed pill stays exactly where the user left it.
function getPillWindowBounds({
    edge,
    height,
    y,
    workArea
}) {

    const maxY = workArea.y + workArea.height

    if (edge === 'bottom') {

        // Keep the collapsed pill's bottom edge fixed, then clamp.
        const bottom =
            y + COLLAPSED_HEIGHT

        const nextY = clamp(
            bottom - height,
            workArea.y,
            maxY - height
        )

        return { y: nextY }
    }

    // Docked to the top: keep the top edge, only shifting up if the window
    // would otherwise overflow the bottom of the screen.
    const nextY = clamp(
        y,
        workArea.y,
        maxY - height
    )

    return { y: nextY }
}

module.exports = {
    COLLAPSED_HEIGHT,
    EXPANDED_HEIGHT,
    SUBTITLE_HEIGHT,
    EDGE_TRIGGER_RATIO,
    getPillEdge,
    getPillWindowHeight,
    getPillWindowBounds
}
