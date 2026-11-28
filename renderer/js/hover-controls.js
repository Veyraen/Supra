// Hover-reveal window controls.
//
// The control cluster (#window-controls) stays hidden so the window shows only
// the song. It fades in when the cursor moves over the window and fades out
// again after a short idle period. The cursor position comes from the main
// process (see electron/windows/pointer-tracker.js) because drag regions
// swallow mouse events in the page.
//
// The CSS side lives at the end of styles/overlay.css and keys off the
// `controls-visible` class on #overlay.

const IDLE_HIDE_MS = 1600
const LEAVE_HIDE_MS = 250

const overlay = document.getElementById('overlay')
const controls = document.getElementById('window-controls')

if (overlay && controls) {

    let hideTimer = null
    let pointerOnControls = false

    const clearHideTimer = () => {
        clearTimeout(hideTimer)
        hideTimer = null
    }

    const hide = () => {
        clearHideTimer()
        overlay.classList.remove('controls-visible')
    }

    const scheduleHide = (delay) => {

        clearHideTimer()

        hideTimer = setTimeout(() => {

            // Never fade out from under the cursor.
            if (pointerOnControls) {
                scheduleHide(IDLE_HIDE_MS)
                return
            }

            hide()

        }, delay)
    }

    const reveal = () => {

        // Click-through windows can't be clicked, so the buttons are pointless.
        if (overlay.classList.contains('is-click-through')) {
            hide()
            return
        }

        overlay.classList.add('controls-visible')
        scheduleHide(IDLE_HIDE_MS)
    }

    controls.addEventListener('pointerenter', () => {
        pointerOnControls = true
        reveal()
    })

    controls.addEventListener('pointerleave', () => {
        pointerOnControls = false
        scheduleHide(IDLE_HIDE_MS)
    })

    window.electronAPI?.onPointerActivity?.((payload) => {

        if (payload?.inside) {
            reveal()
            return
        }

        pointerOnControls = false
        scheduleHide(LEAVE_HIDE_MS)
    })

    window.electronAPI?.onClickThroughChange?.((payload) => {

        if (payload?.enabled) hide()
    })
}
