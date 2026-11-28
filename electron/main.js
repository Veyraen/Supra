const {
    app,
    BrowserWindow,
    dialog,
    globalShortcut,
    ipcMain,
    screen
} = require('electron')
const { autoUpdater } = require('electron-updater')
app.setAppUserModelId('com.elvan.spotifylyricsoverlay')

app.commandLine.appendSwitch('enable-transparent-visuals')
app.commandLine.appendSwitch('disable-renderer-backgrounding')

const createOverlayWindow = require('./windows/overlay-window')
const startLyricsIPC = require('./ipc/lyrics-ipc')
const startSpotifyIPC = require('./ipc/spotify-ipc')
const SettingsStore = require('./services/settings-store')

const hasSingleInstanceLock =
    app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
    app.exit(0)
}

let overlayWindow
let spotifyController
let lyricsController
let settingsStore
let resizeStartBounds = null
let isWindowFullscreen = false
let preFullscreenBounds = null

process.on('uncaughtException', (error) => {
    console.error('Uncaught main process error:', error)
})

process.on('unhandledRejection', (error) => {
    console.error('Unhandled main process rejection:', error)
})

const DEFAULT_SPOTIFY_OFFSET_MS = 120
const DEFAULT_SMTC_OFFSET_MS = 0

// The lyric delay is stored per playback source: the Spotify Web API source
// needs a few ms of latency compensation, SMTC is real time (0 ms). The
// renderer's single "lyric delay" control always shows the active one.
let rendererOffsetMs = null

function isSmtcActive() {

    return spotifyController?.getSource?.() === 'smtc'
}

function getActiveOffset(settings) {

    const smtc = isSmtcActive()
    const value = smtc
        ? settings.overlay.lyricOffsetSmtcMs
        : settings.overlay.lyricOffsetMs

    return Number.isFinite(value)
        ? value
        : (smtc ? DEFAULT_SMTC_OFFSET_MS : DEFAULT_SPOTIFY_OFFSET_MS)
}

function toRendererSettings(settings) {

    const view = JSON.parse(JSON.stringify(settings))
    view.overlay.lyricOffsetMs = getActiveOffset(settings)
    rendererOffsetMs = view.overlay.lyricOffsetMs

    return view
}

// Maps the renderer's single offset value back onto the active source's key.
function fromRendererSettings(nextSettings) {

    if (!isSmtcActive()) return nextSettings

    return {
        ...nextSettings,
        overlay: {
            ...nextSettings.overlay,
            lyricOffsetSmtcMs: nextSettings.overlay?.lyricOffsetMs,
            lyricOffsetMs: settingsStore.get().overlay.lyricOffsetMs
        }
    }
}

// Called when the playback source is known (or changes): switch the scheduler
// to that source's offset and update the settings screen if it differs.
function applyActiveOffset() {

    if (!settingsStore || !overlayWindow || overlayWindow.isDestroyed()) return

    const settings = settingsStore.get()
    const offsetMs = getActiveOffset(settings)

    lyricsController?.setOffset(offsetMs)

    if (offsetMs !== rendererOffsetMs) {
        overlayWindow.webContents.send(
            'settings:load',
            toRendererSettings(settings)
        )
    }
}

// ---------------------------------------------------------------------------
// Dynamic pill: a compact Dynamic Island style mode of the overlay window.
// The window is resized to the pill; the renderer morphs the pill between its
// collapsed (lyric only) and expanded (full card) look.
// Keep the sizes in sync with renderer/styles/pill.css.
// ---------------------------------------------------------------------------

const PILL_WINDOW_WIDTH = 324
const PILL_COLLAPSED_HEIGHT = 64
const PILL_EXPANDED_HEIGHT = 194

// Extra window height while the small subtitle pill is shown under the
// collapsed pill (gap + pill height, see --pill-sub-* in styles/pill.css).
const PILL_SUBTITLE_HEIGHT = 34

// The window was 408 wide before the pill was made smaller. A saved position
// without a width comes from then.
const LEGACY_PILL_WINDOW_WIDTH = 408

let isPillMode = false
let isPillExpanded = false
let isPillSubtitleVisible = false
let boundsBeforePill = null
let pillShiftY = 0

function clampNumber(value, min, max) {

    return Math.min(Math.max(value, min), Math.max(min, max))
}

function notifyPillChange() {

    if (!overlayWindow || overlayWindow.isDestroyed()) return

    overlayWindow.webContents.send(
        'pill:change',
        {
            active: isPillMode,
            expanded: isPillExpanded
        }
    )
}

function getPillStartPosition() {

    const saved = settingsStore.get().pill

    if (Number.isInteger(saved?.x) && Number.isInteger(saved?.y)) {

        // Keep the pill's centre where it was left, even if the window width
        // has changed since the position was saved.
        const savedWidth = Number.isInteger(saved.width)
            ? saved.width
            : LEGACY_PILL_WINDOW_WIDTH

        const savedX = Math.round(
            saved.x + (savedWidth - PILL_WINDOW_WIDTH) / 2
        )

        const workArea =
            screen.getDisplayNearestPoint({ x: savedX, y: saved.y }).workArea

        return {
            x: clampNumber(
                savedX,
                workArea.x,
                workArea.x + workArea.width - PILL_WINDOW_WIDTH
            ),
            y: clampNumber(
                saved.y,
                workArea.y,
                workArea.y + workArea.height - PILL_COLLAPSED_HEIGHT
            )
        }
    }

    // Default: top centre of the main display, like a Dynamic Island.
    const workArea = screen.getPrimaryDisplay().workArea

    return {
        x: Math.round(workArea.x + (workArea.width - PILL_WINDOW_WIDTH) / 2),
        y: workArea.y
    }
}

async function savePillState(changes) {

    if (!settingsStore) return

    await settingsStore.update((settings) => {

        Object.assign(settings.pill, changes)

        return settings
    })
}

async function savePillPosition() {

    if (!isPillMode || !overlayWindow || overlayWindow.isDestroyed()) return

    const bounds = overlayWindow.getBounds()

    await savePillState({
        x: bounds.x,
        y: bounds.y - pillShiftY,
        width: PILL_WINDOW_WIDTH
    })
}

function enterPillMode({ persist = true } = {}) {

    if (!overlayWindow || overlayWindow.isDestroyed()) return false
    if (isPillMode) return true

    // Leave fullscreen first; it restores the window asynchronously.
    if (isWindowFullscreen) {

        exitWindowFullscreen()

        setTimeout(() => {
            enterPillMode({ persist })
        }, 400)

        return true
    }

    // The pill has to receive clicks.
    if (overlayWindow.isClickThrough) {

        overlayWindow.setClickThrough(false)

        overlayWindow.webContents.send(
            'overlay:click-through-change',
            { enabled: false }
        )

        saveClickThrough(false).catch((error) => {
            console.error(error)
        })
    }

    boundsBeforePill = overlayWindow.getBounds()

    isPillMode = true
    isPillExpanded = false
    isPillSubtitleVisible = false
    pillShiftY = 0

    const position = getPillStartPosition()

    overlayWindow.setBounds(
        {
            x: position.x,
            y: position.y,
            width: PILL_WINDOW_WIDTH,
            height: PILL_COLLAPSED_HEIGHT
        },
        false
    )

    notifyPillChange()

    if (persist) {
        savePillState({ enabled: true }).catch((error) => {
            console.error(error)
        })
    }

    return true
}

function exitPillMode({ persist = true } = {}) {

    if (!overlayWindow || overlayWindow.isDestroyed()) return false
    if (!isPillMode) return false

    savePillPosition().catch((error) => {
        console.error(error)
    })

    isPillMode = false
    isPillExpanded = false
    isPillSubtitleVisible = false
    pillShiftY = 0

    if (boundsBeforePill) {
        overlayWindow.setBounds(boundsBeforePill, false)
        boundsBeforePill = null
    }

    notifyPillChange()

    if (persist) {
        savePillState({ enabled: false }).catch((error) => {
            console.error(error)
        })
    }

    return false
}

function togglePillMode() {

    return isPillMode
        ? exitPillMode()
        : enterPillMode()
}

function getPillWindowHeight() {

    if (isPillExpanded) return PILL_EXPANDED_HEIGHT

    return PILL_COLLAPSED_HEIGHT +
        (isPillSubtitleVisible ? PILL_SUBTITLE_HEIGHT : 0)
}

// Resizes the window to the current pill state. The top edge stays where it
// is (the pill grows downwards); the window only shifts up when the screen is
// too short, and the shift is undone again when the pill shrinks.
function layoutPill() {

    if (!overlayWindow || overlayWindow.isDestroyed()) return
    if (!isPillMode) return

    const bounds = overlayWindow.getBounds()

    const workArea =
        screen.getDisplayMatching(bounds).workArea

    const height = getPillWindowHeight()
    const anchorY = bounds.y - pillShiftY

    const y = clampNumber(
        anchorY,
        workArea.y,
        workArea.y + workArea.height - height
    )

    pillShiftY = y - anchorY

    overlayWindow.setBounds(
        {
            x: bounds.x,
            y,
            width: PILL_WINDOW_WIDTH,
            height
        },
        false
    )
}

function setPillExpanded(expanded) {

    if (!overlayWindow || overlayWindow.isDestroyed()) return false
    if (!isPillMode) return false

    expanded = Boolean(expanded)

    if (expanded === isPillExpanded) return isPillExpanded

    isPillExpanded = expanded

    layoutPill()

    // The expanded pill closes when focus leaves the window (a click outside
    // of it), so the window has to have focus to begin with.
    if (expanded && !overlayWindow.isFocused()) {
        overlayWindow.focus()
    }

    return isPillExpanded
}

function setPillSubtitleVisible(visible) {

    isPillSubtitleVisible = Boolean(visible)

    // While expanded the subtitle room is not used; it is applied again
    // when the pill collapses.
    if (isPillMode && !isPillExpanded) {
        layoutPill()
    }

    return isPillSubtitleVisible
}

async function saveWindowPosition() {

    if (!settingsStore || !overlayWindow || overlayWindow.isDestroyed()) return
    if (isWindowFullscreen) return

    // The pill has its own size and position (see savePillPosition).
    if (isPillMode) return

    const bounds =
        overlayWindow.getBounds()

    await settingsStore.update((settings) => {

        settings.window.x = bounds.x
        settings.window.y = bounds.y
        settings.window.size = bounds.width

        return settings
    })
}

async function persistPreFullscreenBounds() {

    if (!settingsStore || !preFullscreenBounds) return

    const bounds = preFullscreenBounds

    await settingsStore.update((settings) => {

        settings.window.x = bounds.x
        settings.window.y = bounds.y
        settings.window.size = bounds.width

        return settings
    })
}

function notifyFullscreenChange(isFullscreen) {

    overlayWindow?.webContents.send(
        'window:fullscreen-change',
        { isFullscreen }
    )
}

function restorePreFullscreenBounds() {

    if (!overlayWindow || overlayWindow.isDestroyed()) return
    if (!preFullscreenBounds) return

    overlayWindow.setBounds(preFullscreenBounds)
    preFullscreenBounds = null
}

function refreshWindowInputRegion(win) {

    if (!win || win.isDestroyed()) return

    win.setShape([])

    if (!isWindowFullscreen) {
        win.setBounds(win.getBounds())
    }

    win.setAlwaysOnTop(!isWindowFullscreen, 'screen-saver')
    win.focus()
}

function enterWindowFullscreen() {

    if (!overlayWindow || overlayWindow.isDestroyed()) return false
    if (isWindowFullscreen) return true

    preFullscreenBounds =
        overlayWindow.getBounds()

    isWindowFullscreen = true

    overlayWindow.setFullScreen(true)
    notifyFullscreenChange(true)

    setTimeout(() => {
        refreshWindowInputRegion(overlayWindow)
    }, 50)

    return true
}

function exitWindowFullscreen() {

    if (!overlayWindow || overlayWindow.isDestroyed()) return false
    if (!isWindowFullscreen) return false

    overlayWindow.setFullScreen(false)

    setTimeout(() => {

        if (!isWindowFullscreen) return

        isWindowFullscreen = false
        restorePreFullscreenBounds()
        notifyFullscreenChange(false)
        refreshWindowInputRegion(overlayWindow)

    }, 250)

    return false
}

async function saveClickThrough(enabled) {

    if (!settingsStore) return

    await settingsStore.update((settings) => {

        settings.overlay.clickThrough = enabled

        return settings
    })
}

function registerShortcuts() {
    const settings =
        settingsStore.get()

    const shortcuts =
        settings.shortcuts

    globalShortcut.unregisterAll()

    const registerShortcut = (shortcut, callback) => {

        if (!shortcut || typeof shortcut !== 'string') return false

        let registered = false

        try {
            registered =
                globalShortcut.register(shortcut, callback)
        } catch (error) {
            console.warn(
                'Shortcut registration failed:',
                shortcut,
                error
            )
            return false
        }

        if (!registered) {
            console.warn('Shortcut registration failed:', shortcut)
        }

        return registered
    }

    registerShortcut(shortcuts.pillToggle, () => {
        togglePillMode()
    })

    registerShortcut(shortcuts.clickThrough, () => {

        if (!overlayWindow || overlayWindow.isDestroyed()) return

        const isClickThrough =
            overlayWindow.toggleClickThrough()

        overlayWindow.webContents.send(
            'overlay:click-through-change',
            {
                enabled: isClickThrough
            }
        )

        saveClickThrough(isClickThrough).catch((error) => {
            console.error(error)
        })

    })

    const nudgeShortcuts = {
        [shortcuts.nudgeUp]: 'up',
        [shortcuts.nudgeDown]: 'down',
        [shortcuts.nudgeLeft]: 'left',
        [shortcuts.nudgeRight]: 'right'
    }

    Object.entries(nudgeShortcuts).forEach(([shortcut, direction]) => {

        registerShortcut(shortcut, () => {

            if (!overlayWindow || overlayWindow.isDestroyed()) return

            overlayWindow.nudge(direction)

            saveWindowPosition().catch((error) => {
                console.error(error)
            })

        })

    })

    registerShortcut(shortcuts.quitAlternate, () => {

        app.quit()

    })

    registerShortcut(shortcuts.quit, () => {

        app.quit()

    })

    const loginShortcutRegistered = registerShortcut(shortcuts.spotifyLogin, () => {
        spotifyController?.authenticate().catch((error) => {
            console.error('Spotify login failed:', error)
            dialog.showErrorBox('Spotify login', error.message || 'Spotify login could not start.')
        })
    })
    const refreshShortcutRegistered = registerShortcut(shortcuts.playbackRefresh, () => {
        spotifyController?.sendPlaybackState().then((state) => {
            if (!state?.connected) {
                dialog.showErrorBox(
                    'Spotify playback',
                    'Spotify is not connected. Add your Client ID in Settings, then press Ctrl+Shift+S to sign in.'
                )
            }
        }).catch((error) => {
            console.error('Spotify refresh failed:', error)
            dialog.showErrorBox('Spotify playback', error.message || 'Playback refresh failed.')
        })
    })
    if (!loginShortcutRegistered || !refreshShortcutRegistered) {
        const unavailable = [
            !loginShortcutRegistered && `login (${shortcuts.spotifyLogin || 'unset'})`,
            !refreshShortcutRegistered && `refresh (${shortcuts.playbackRefresh || 'unset'})`
        ].filter(Boolean).join(' and ')
        dialog.showErrorBox(
            'Spotify shortcut unavailable',
            `Windows could not register the Spotify ${unavailable} shortcut. Another app may already be using it.`
        )
    }

    const adjustLyricOffset = (amountMs) => {

        if (!settingsStore) return

        settingsStore.update((currentSettings) => {
            const key = isSmtcActive()
                ? 'lyricOffsetSmtcMs'
                : 'lyricOffsetMs'
            const currentOffset = getActiveOffset(currentSettings)

            currentSettings.overlay[key] = Math.max(
                -1000,
                Math.min(1000, currentOffset + amountMs)
            )

            return currentSettings
        }).then((updatedSettings) => {
            lyricsController?.setOffset(getActiveOffset(updatedSettings))
            overlayWindow?.webContents.send(
                'settings:load',
                toRendererSettings(updatedSettings)
            )
        }).catch((error) => {
            console.error('Lyrics delay update failed:', error)
        })
    }

    registerShortcut(shortcuts.lyricDelayLater, () => adjustLyricOffset(50))
    registerShortcut(shortcuts.lyricDelayEarlier, () => adjustLyricOffset(-50))
}

async function createAppWindow() {

    const settings =
        await settingsStore.load()

    // The pill has to receive clicks, so it never starts click-through.
    if (settings.pill?.enabled && settings.overlay.clickThrough) {
        settings.overlay.clickThrough = false
    }

    overlayWindow = createOverlayWindow(settings)
    rendererOffsetMs = settings.overlay.lyricOffsetMs

    overlayWindow.on('enter-full-screen', () => {
        isWindowFullscreen = true

        setTimeout(() => {
            refreshWindowInputRegion(overlayWindow)
        }, 50)
    })

    overlayWindow.on('leave-full-screen', () => {
        isWindowFullscreen = false
        restorePreFullscreenBounds()
        notifyFullscreenChange(false)

        setTimeout(() => {
            refreshWindowInputRegion(overlayWindow)
        }, 50)
    })

    // Reload-safe: tell the renderer the mode once it has loaded.
    overlayWindow.webContents.on('did-finish-load', () => {
        if (isPillMode) notifyPillChange()
    })

    if (settings.pill?.enabled) {
        enterPillMode({ persist: false })
    }

    lyricsController = startLyricsIPC(overlayWindow, settings)
    spotifyController = startSpotifyIPC(
        overlayWindow,
        app,
        lyricsController,
        settings,
        { onSourceChange: () => applyActiveOffset() }
    )

    let isResizingFromHandle = false

    overlayWindow.on('moved', () => {
        if (isResizingFromHandle) return
        saveWindowPosition().catch((error) => { console.error(error) })
    })

    overlayWindow.on('resized', () => {
        saveWindowPosition().catch((error) => { console.error(error) })
    })
}

app.whenReady().then(async () => {

    settingsStore =
        new SettingsStore({
            userDataPath: app.getPath('userData')
        })

    await createAppWindow()
    if (app.isPackaged) {
        autoUpdater.checkForUpdatesAndNotify().catch((error) => {
            console.error('Update check failed:', error)
        })
    }
    registerShortcuts()
    ipcMain.handle('settings:save', async (_, nextSettings) => {

        const previousSource =
            settingsStore.get().playback?.source

        // The pill position is owned by the main process; the renderer's copy
        // of it can be out of date.
        const settings =
            await settingsStore.save({
                ...fromRendererSettings(nextSettings),
                pill: settingsStore.get().pill
            })

        registerShortcuts()

        // Not awaited: starting the media session helper can take a moment.
        if (settings.playback?.source !== previousSource) {
            spotifyController?.setSource?.(settings.playback.source)
                .catch((error) => {
                    console.error('Switching playback source failed:', error)
                })
        }

        lyricsController?.setOffset(getActiveOffset(settings))
        spotifyController?.updateClientId?.(settings.spotify?.clientId)

        const rendererSettings = toRendererSettings(settings)

        overlayWindow?.webContents.send('settings:load', rendererSettings)

        return rendererSettings
    })

    ipcMain.handle('settings:get-defaults', () => {
        const defaults = SettingsStore.DEFAULT_SETTINGS

        return {
            ...defaults,
            overlay: {
                ...defaults.overlay,
                lyricOffsetMs: isSmtcActive()
                    ? defaults.overlay.lyricOffsetSmtcMs
                    : defaults.overlay.lyricOffsetMs
            }
        }
    })

    ipcMain.on('window:minimize', () => {
        overlayWindow?.minimize()
    })

    ipcMain.on('window:close', () => {
        app.quit()
    })

    ipcMain.handle('window:toggle-fullscreen', () => {

        if (!overlayWindow || overlayWindow.isDestroyed()) return false

        if (isWindowFullscreen) {
            return exitWindowFullscreen()
        }

        return enterWindowFullscreen()
    })

    ipcMain.handle('pill:toggle', () => togglePillMode())

    ipcMain.handle('pill:set-expanded', (_, expanded) => {
        return setPillExpanded(expanded)
    })

    ipcMain.handle('pill:set-subtitle', (_, visible) => {
        return setPillSubtitleVisible(visible)
    })

    ipcMain.on('pill:move-by', (_, payload = {}) => {

        if (!isPillMode) return
        if (!overlayWindow || overlayWindow.isDestroyed()) return

        overlayWindow.moveBy(
            Math.round(Number(payload.dx)) || 0,
            Math.round(Number(payload.dy)) || 0
        )
    })

    ipcMain.on('pill:drag-end', () => {

        savePillPosition().catch((error) => {
            console.error(error)
        })
    })

    ipcMain.handle('window:resize-start', () => {

        isResizingFromHandle = true

        if (!overlayWindow || overlayWindow.isDestroyed()) return null

        resizeStartBounds =
            overlayWindow.getBounds()

        return resizeStartBounds
    })

    ipcMain.on('window:resize-top-left', (_, payload = {}) => {

        if (!overlayWindow || overlayWindow.isDestroyed()) return
        if (!resizeStartBounds) return

        overlayWindow.resizeFromTopLeft({
            deltaX: Number(payload.deltaX) || 0,
            deltaY: Number(payload.deltaY) || 0,
            startBounds: resizeStartBounds
        })
    })

    ipcMain.on('window:resize-end', () => {

        isResizingFromHandle = false

        resizeStartBounds = null

        saveWindowPosition().catch((error) => {
            console.error(error)
        })
    })

    app.on('second-instance', () => {

        if (!overlayWindow || overlayWindow.isDestroyed()) return

        if (overlayWindow.isMinimized()) {
            overlayWindow.restore()
        }

        overlayWindow.focus()
    })

    app.on('activate', () => {

        if (BrowserWindow.getAllWindows().length === 0) {
            createAppWindow().catch((error) => {
                console.error(error)
            })
        }

    })

}).catch((error) => {
    console.error('App startup failed:', error)
})

app.on('will-quit', () => {

    spotifyController?.stopPlaybackMonitor?.()
    globalShortcut.unregisterAll()

})

let isPersistingBoundsOnQuit = false

app.on('before-quit', (event) => {

    if (!isWindowFullscreen || !preFullscreenBounds || isPersistingBoundsOnQuit) return

    event.preventDefault()
    isPersistingBoundsOnQuit = true

    persistPreFullscreenBounds()
        .catch((error) => {
            console.error(error)
        })
        .finally(() => {
            app.quit()
        })

})

app.on('window-all-closed', () => {

    if (process.platform !== 'darwin') {
        app.quit()
    }

})
