const { screen } = require('electron')

// How often the cursor position is sampled. 10 Hz is plenty for revealing UI
// and costs next to nothing.
const POLL_MS = 100

/**
 * Tells the renderer whether the cursor is over the overlay window.
 *
 * This runs in the main process on purpose: the overlay is a
 * `-webkit-app-region: drag` surface, and on Windows drag regions swallow
 * mouse events, so `mousemove` / `mouseenter` in the page never fire over
 * them. Sampling the cursor here works regardless of drag regions.
 *
 * Sends `overlay:pointer` with `{ inside }` when the cursor enters or leaves
 * the window, and again whenever it moves while inside (so the renderer can
 * keep its idle timer fresh).
 */
function startPointerTracker(win) {

    let lastInside = null
    let lastX = null
    let lastY = null

    const timer = setInterval(() => {

        if (win.isDestroyed()) {
            clearInterval(timer)
            return
        }

        if (!win.isVisible() || win.isMinimized()) return

        const point = screen.getCursorScreenPoint()
        const bounds = win.getBounds()

        const inside =
            point.x >= bounds.x &&
            point.x < bounds.x + bounds.width &&
            point.y >= bounds.y &&
            point.y < bounds.y + bounds.height

        const moved = point.x !== lastX || point.y !== lastY

        lastX = point.x
        lastY = point.y

        if (inside === lastInside && !(inside && moved)) return

        lastInside = inside

        win.webContents.send('overlay:pointer', { inside })

    }, POLL_MS)

    win.once('closed', () => clearInterval(timer))
}

module.exports = startPointerTracker
