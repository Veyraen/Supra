const fs = require('fs/promises')
const path = require('path')

const DEFAULT_SETTINGS = {
    window: {
        size: 400,
        x: null,
        y: null
    },
    overlay: {
        clickThrough: false,
        clickThroughOpacity: 0.5,
        backgroundMode: "kawarp",
        lyricAnimation: "smooth",
        // Offset used with the Spotify Web API (polling) source.
        lyricOffsetMs: 120,
        // Offset used with the Windows media session (SMTC) source, which
        // reports real-time positions and needs no latency compensation.
        lyricOffsetSmtcMs: 0,
        lowPowerMode: false
    },
    spotify: {
        clientId: ''
    },
    pill: {
        // Start in dynamic pill mode, and where the pill was last left.
        enabled: false,
        x: null,
        y: null
    },
    playback: {
        // 'smtc' reads the Windows media session (no Spotify account needed);
        // 'spotify' uses the Spotify Web API.
        source: 'smtc',
        // Only follow media sessions whose app id matches this (regex).
        // Leave empty to follow whatever Windows reports as current.
        appFilter: 'spotify'
    },
    discord: {
        // Off by default: Rich Presence tells everyone on your friends list
        // what you are listening to, so it is opt-in.
        enabled: false,
        // Keep showing the last track while playback is paused.
        showWhenPaused: true,
        // Blank falls back to the application id shipped with the app.
        clientId: ''
    },
    shortcuts: {
        clickThrough: 'Ctrl+Shift+C',
        quit: 'Ctrl+Shift+D',
        quitAlternate: 'CommandOrControl+Delete',
        nudgeUp: 'CommandOrControl+Shift+Up',
        nudgeDown: 'CommandOrControl+Shift+Down',
        nudgeLeft: 'CommandOrControl+Shift+Left',
        nudgeRight: 'CommandOrControl+Shift+Right',
        lyricDelayLater: 'Ctrl+Shift+Alt+Right',
        lyricDelayEarlier: 'Ctrl+Shift+Alt+Left',
        spotifyLogin: 'Ctrl+Shift+S',
        playbackRefresh: 'Ctrl+Shift+O'
    }
}

function cloneSettings(settings) {

    return JSON.parse(JSON.stringify(settings))
}

function mergeSettings(defaults, settings) {

    const shortcuts = {
        ...defaults.shortcuts,
        ...(settings.shortcuts || {})
    }

    // Migrate the previous built-in accelerators while preserving custom ones.
    if (shortcuts.spotifyLogin === 'Ctrl+Shift+Alt+S') {
        shortcuts.spotifyLogin = defaults.shortcuts.spotifyLogin
    }
    if (shortcuts.playbackRefresh === 'Ctrl+Shift+Alt+P') {
        shortcuts.playbackRefresh = defaults.shortcuts.playbackRefresh
    }

    // The dynamic pill lost its shortcut (it is reached through the minimize
    // button), so drop any key a previous version saved.
    delete shortcuts.pillToggle

    return {
        window: {
            ...defaults.window,
            ...(settings.window || {})
        },
        overlay: {
            ...defaults.overlay,
            ...(settings.overlay || {})
        },
        spotify: {
            ...defaults.spotify,
            ...(settings.spotify || {})
        },
        playback: {
            ...defaults.playback,
            ...(settings.playback || {})
        },
        pill: {
            ...defaults.pill,
            ...(settings.pill || {})
        },
        discord: {
            ...defaults.discord,
            ...(settings.discord || {})
        },
        shortcuts
    }
}

class SettingsStore {

    constructor({
        userDataPath
    }) {

        this.settingsPath =
            path.join(userDataPath, 'settings.json')

        this.settings =
            cloneSettings(DEFAULT_SETTINGS)
    }

    async load() {

        try {

            const settingsJson =
                await fs.readFile(this.settingsPath, 'utf8')

            this.settings =
                mergeSettings(
                    DEFAULT_SETTINGS,
                    JSON.parse(settingsJson)
                )

        } catch {

            this.settings =
                cloneSettings(DEFAULT_SETTINGS)
        }

        return this.settings
    }

    get() {

        return this.settings
    }

    async save(nextSettings = this.settings) {

        this.settings =
            mergeSettings(DEFAULT_SETTINGS, nextSettings)

        await fs.mkdir(
            path.dirname(this.settingsPath),
            {
                recursive: true
            }
        )

        await fs.writeFile(
            this.settingsPath,
            JSON.stringify(this.settings, null, 2)
        )

        return this.settings
    }

    async update(updater) {

        const nextSettings =
            updater(cloneSettings(this.settings))

        return this.save(nextSettings)
    }
}

module.exports = SettingsStore
module.exports.DEFAULT_SETTINGS = DEFAULT_SETTINGS
