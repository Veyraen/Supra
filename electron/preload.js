const {
    contextBridge,
    ipcRenderer
} = require('electron')

contextBridge.exposeInMainWorld(
    'electronAPI',
    {

        onLyricsLoad: (callback) => {

            const listener =
                (_, data) => callback(data)

            ipcRenderer.on('lyrics:load', listener)

            return () => {
                ipcRenderer.removeListener('lyrics:load', listener)
            }

        },

        onLyricsUpdate: (callback) => {

            const listener =
                (_, data) => callback(data)

            ipcRenderer.on('lyrics:update', listener)

            return () => {
                ipcRenderer.removeListener('lyrics:update', listener)
            }

        },

        onLyricsUnavailable: (callback) => {

            const listener =
                (_, data) => callback(data)

            ipcRenderer.on('lyrics:unavailable', listener)

            return () => {
                ipcRenderer.removeListener('lyrics:unavailable', listener)
            }

        },

        onClickThroughChange: (callback) => {

            const listener =
                (_, data) => callback(data)

            ipcRenderer.on('overlay:click-through-change', listener)

            return () => {
                ipcRenderer.removeListener(
                    'overlay:click-through-change',
                    listener
                )
            }

        },

        onPointerActivity: (callback) => {

            const listener =
                (_, data) => callback(data)

            ipcRenderer.on('overlay:pointer', listener)

            return () => {
                ipcRenderer.removeListener('overlay:pointer', listener)
            }

        },

        onSettingsLoad: (callback) => {

            const listener =
                (_, data) => callback(data)

            ipcRenderer.on('settings:load', listener)

            return () => {
                ipcRenderer.removeListener('settings:load', listener)
            }

        },

        saveSettings: (settings) => (
            ipcRenderer.invoke('settings:save', settings)
        ),

        getSettingsDefaults: () => (
            ipcRenderer.invoke('settings:get-defaults')
        ),

        getLyricOffset: () => (
            ipcRenderer.invoke('lyric-offset:get')
        ),

        setLyricOffset: (offsetMs) => (
            ipcRenderer.invoke('lyric-offset:set', offsetMs)
        ),

        clearLyricOffset: () => (
            ipcRenderer.invoke('lyric-offset:clear')
        ),

        minimizeWindow: () => {
            ipcRenderer.send('window:minimize')
        },

        closeWindow: () => {
            ipcRenderer.send('window:close')
        },

        toggleFullscreen: () => (
            ipcRenderer.invoke('window:toggle-fullscreen')
        ),

        onFullscreenChange: (callback) => {

            const listener =
                (_, data) => callback(data)

            ipcRenderer.on('window:fullscreen-change', listener)

            return () => {
                ipcRenderer.removeListener('window:fullscreen-change', listener)
            }

        },

        togglePill: () => (
            ipcRenderer.invoke('pill:toggle')
        ),

        setPillExpanded: (expanded) => (
            ipcRenderer.invoke('pill:set-expanded', expanded)
        ),

        setPillSubtitle: (visible) => (
            ipcRenderer.invoke('pill:set-subtitle', visible)
        ),

        movePill: (payload) => {
            ipcRenderer.send('pill:move-by', payload)
        },

        finishPillDrag: () => {
            ipcRenderer.send('pill:drag-end')
        },

        onPillChange: (callback) => {

            const listener =
                (_, data) => callback(data)

            ipcRenderer.on('pill:change', listener)

            return () => {
                ipcRenderer.removeListener('pill:change', listener)
            }

        },

        startWindowResize: () => (
            ipcRenderer.invoke('window:resize-start')
        ),

        resizeWindowFromTopLeft: (payload) => {
            ipcRenderer.send('window:resize-top-left', payload)
        },

        finishWindowResize: () => {
            ipcRenderer.send('window:resize-end')
        },

        onMediaPlaybackState: (callback) => {

            const listener =
                (_, data) => callback(data)

            ipcRenderer.on('spotify:playback-state', listener)

            return () => {
                ipcRenderer.removeListener('spotify:playback-state', listener)
            }

        }

    }
)
