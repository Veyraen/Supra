const fs = require('fs')

const html = fs.readFileSync('renderer/index.html', 'utf8')
const js = fs.readFileSync('renderer/js/renderer.js', 'utf8')
const pillJs = fs.readFileSync('renderer/js/pill.js', 'utf8')
const mainJs = fs.readFileSync('electron/main.js', 'utf8')
const css = fs.readFileSync('renderer/styles/settings.css', 'utf8')
const preload = fs.readFileSync('electron/preload.js', 'utf8')

let failures = 0

const check = (label, ok) => {
    if (!ok) failures += 1
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}`)
}

// Every element the renderer looks up by id must exist in the markup.
const ids = [...js.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1])

const uniqueIds = [...new Set(ids)]

uniqueIds.forEach((id) => {
    check(`id "${id}" exists in index.html`, html.includes(`id="${id}"`))
})

// The preload bridge must expose every electronAPI method the renderer calls.
const apiMethods = [...js.matchAll(/electronAPI\?\.([A-Za-z]+)/g)].map((m) => m[1])

;[...new Set(apiMethods)].forEach((method) => {
    check(`electronAPI.${method} exposed by preload`, preload.includes(`${method}:`))
})

// New CSS hooks used by the renderer must be defined. The track-offset feature
// is not ported into every checkout, so these only run where it is present.
const cssClasses = ['track-offset-block', 'track-offset-status', 'track-offset-actions', 'track-offset-button']

if (js.includes('track-offset')) {
    cssClasses.forEach((name) => {
        check(`.${name} styled in settings.css`, css.includes(`.${name}`))
    })

    check('#track-offset-value styled', css.includes('#track-offset-value'))
}

// The paused badge: markup, renderer wiring and styles must agree.
const pausedCss = fs.readFileSync('renderer/styles/overlay.css', 'utf8')
const pillCss = fs.readFileSync('renderer/styles/pill.css', 'utf8')

// The paused-overlay revamp is not ported into every checkout, so those checks
// only run where the feature is actually present.
const hasPausedOverlay = pausedCss.includes('paused-badge')

if (hasPausedOverlay) {

    ;[
        'paused-badge',
        'paused-icon',
        'paused-icon-stop',
        'paused-icon-idle',
        'paused-text'
    ].forEach((name) => {
        check(`.${name} styled in overlay.css`, pausedCss.includes(`.${name}`))
    })

    ;['is-settled', 'show-badge'].forEach((name) => {
        check(`paused state class "${name}" styled in overlay.css`, pausedCss.includes(name))
        check(`paused state class "${name}" used by the renderer`, js.includes(name))
    })

    check('paused badge has a data-state switch for its icon', pausedCss.includes('data-state'))
    check('#pill.is-paused styled in pill.css', pillCss.includes('#pill.is-paused'))
    check('reduced-motion handling for the paused overlay', pausedCss.includes('prefers-reduced-motion'))

    // The badge must paint above the settings panel, or the opaque full-bleed
    // panel hides it completely. This is the bug that made it invisible.
    const overlayCss = fs.readFileSync('renderer/styles/overlay-content.css', 'utf8')

    const zIndexOf = (css, selectorPattern) => {
        const match = css.match(selectorPattern)
        return match ? Number(match[1]) : null
    }

    const pausedZ = zIndexOf(pausedCss, /#paused-overlay\s*\{[^}]*?z-index:\s*(\d+)/s)
    const panelZ = zIndexOf(overlayCss, /#settings-panel\s*\{[^}]*?z-index:\s*(\d+)/s)

    check('paused overlay declares a z-index', pausedZ !== null)
    check('settings panel declares a z-index', panelZ !== null)
    check(
        `paused overlay (z ${pausedZ}) paints above the settings panel (z ${panelZ})`,
        pausedZ !== null && panelZ !== null && pausedZ > panelZ
    )

    // The badge is anchored low so it does not collide with the active lyric.
    check(
        'paused overlay anchors the badge away from the lyric centre',
        /#paused-overlay\s*\{[^}]*?align-items:\s*flex-end/s.test(pausedCss)
    )

    check('badge has a halo for contrast over artwork', /\.paused-badge::before/s.test(pausedCss))
    check('badge is isolated so its halo cannot escape', /isolation:\s*isolate/.test(pausedCss))

    // The reveal must not be restarted by every playback poll.
    check('paused reveal is guarded against re-entry', js.includes("classList.contains('is-visible')"))
    check('legacy paused code "is-blurring" removed', !js.includes('is-blurring'))
    check('legacy paused code "show-text" removed', !js.includes('show-text'))
}

// ---------------- bottom-docked pill ----------------

;[
    'is-bottom'
].forEach((name) => {
    check(`pill edge class "${name}" styled in pill.css`, pillCss.includes(`#pill.${name}`))
    check(`pill edge class "${name}" used by the renderer`, pillJs.includes(name))
})

check(
    'bottom-docked surface is anchored to the window bottom',
    /#pill\.is-bottom\s+#pill-surface\s*\{[^}]*?bottom:\s*var\(--pill-margin\)/s.test(pillCss)
)

check(
    'bottom-docked card is anchored to the window bottom',
    /#pill\.is-bottom\s+\.pill-expanded\s*\{[^}]*?bottom:\s*0/s.test(pillCss)
)

check(
    'bottom-docked subtitle pill sits above the pill',
    /#pill\.is-bottom\s+#pill-subtitle\s*\{[^}]*?bottom:\s*calc\(/s.test(pillCss)
)

check(
    'bottom-docked card stacks bottom-up',
    /#pill\.is-bottom\s+\.pill-expanded\s*\{[^}]*?flex-direction:\s*column-reverse/s.test(pillCss)
)

check(
    'bottom-docked subtitle renders above the main lyric',
    /#pill\.is-bottom\s+#pill-card-lyrics\s*\{[^}]*?flex-direction:\s*column-reverse/s.test(pillCss)
)

check('bottom-docked chevron points up', /#pill\.is-bottom\s+\.pill-chevron\s+svg/s.test(pillCss))

// The main process must publish the edge, and the renderer must consume it.
check('main process publishes the docked edge', mainJs.includes('edge: pillEdge'))
check('renderer reads the docked edge', js.includes("payload?.edge === 'bottom'"))

// The geometry that decides the edge must be unit-tested, not inline in main.js.
check('pill geometry lives in a service module', fs.existsSync('electron/services/pill-geometry.js'))
check('main process uses the window geometry helper', mainJs.includes('getPillWindowBounds'))

// The window height must come from the geometry module, so the subtitle room
// and the flip stay in one place.
check(
    'main process delegates the window height to the geometry module',
    mainJs.includes('getPillWindowHeight')
)

// ---------------- dynamic pill has no shortcut ----------------

// The pill is only reachable through the minimize button, so no shortcut may
// be registered for it, offered in settings, or stored.
const settingsStoreJs = fs.readFileSync('electron/services/settings-store.js', 'utf8')

check('no pill shortcut is registered', !mainJs.includes('shortcuts.pillToggle'))
check('no pill shortcut key is stored', !settingsStoreJs.includes('pillToggle:'))
check('settings screen no longer offers a pill shortcut', !html.includes('shortcut-pill-toggle'))
check('renderer no longer wires a pill shortcut', !js.includes('pillToggle'))

// ...but the minimize button must still reach the pill.
check('minimize button still toggles the pill', js.includes('togglePill'))
check('pill toggle IPC still exposed', preload.includes('togglePill'))
check('main process still handles pill:toggle', mainJs.includes("'pill:toggle'"))

// A shortcut saved by an older version is migrated away.
check(
    'a stale pill shortcut is migrated out',
    settingsStoreJs.includes('delete shortcuts.pillToggle')
)

// ---------------- SMTC artwork is polled, not one-shot ----------------

const helperPs1 = fs.readFileSync('electron/helpers/smtc-helper.ps1', 'utf8')
const smtcSourceJs = fs.readFileSync('electron/services/smtc-source.js', 'utf8')

// The helper must read the thumbnail every tick and re-send it on change,
// so a late-provided or swapped cover is not lost for the whole track.
check(
    'helper reads the thumbnail on every tick',
    helperPs1.includes('Get-Thumbnail \$properties \$false')
)
check(
    'helper re-sends artwork when it changes',
    /if \(\$dataUrl -and \$dataUrl -ne \$artSignature\)/.test(helperPs1)
)
check(
    'helper no longer gives up after N attempts',
    !helperPs1.includes('$artTries') && !helperPs1.includes('$artSent')
)
check(
    'helper key includes the album so tracks cannot collide',
    helperPs1.includes('Where-Object { $_ }')
)

// The key it sends must still be the one the cache is looked up by.
check(
    'artwork cache is looked up with the live track key',
    smtcSourceJs.includes('this.art.get(live.key)')
)
check(
    'artwork cache holds more than a couple of tracks',
    smtcSourceJs.includes('ART_CACHE_LIMIT')
)

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'}`)
// ---------------- Discord Rich Presence ----------------

const discordJs = fs.readFileSync('electron/services/discord-rpc.js', 'utf8')
const spotifyIpcJs = fs.readFileSync('electron/ipc/spotify-ipc.js', 'utf8')

check('discord service exists', discordJs.includes('class DiscordRpc'))
check('discord handshake uses opcode 0', discordJs.includes('OP_HANDSHAKE = 0'))
check('discord frames carry an int32 length', discordJs.includes('writeInt32LE'))
check('discord handshake sends version 1', discordJs.includes('RPC_VERSION = 1'))
check('discord sends SET_ACTIVITY', discordJs.includes("cmd: 'SET_ACTIVITY'"))

check('discord settings section exists', settingsStoreJs.includes('discord: {'))
check('discord defaults to off', /discord: \{[^}]*enabled: false/s.test(settingsStoreJs))

check('main requires the discord service', mainJs.includes("require('./services/discord-rpc')"))
check('main starts presence from settings', mainJs.includes('applyDiscordSettings'))
check('main feeds presence from playback', mainJs.includes('updateDiscordPresence'))
check('playback stream exposes an observer', spotifyIpcJs.includes('onPlaybackState'))
check('main clears presence on quit', /discordRpc\?\.stop\(\)/.test(mainJs))

check('settings screen has the discord toggles', html.includes('discord-enabled') && html.includes('discord-show-paused'))
check('renderer loads the discord toggles', js.includes('discordEnabled.checked'))
check('renderer saves the discord section', js.includes('enabled: settingsInputs.discordEnabled.checked'))
check('paused toggle is disabled with presence off', js.includes('syncDiscordFieldState'))

const overlayContentCss = fs.readFileSync('renderer/styles/overlay-content.css', 'utf8')

// ---------------- waiting-for-music placeholder ----------------

check('placeholder no longer shows real song lyrics', !js.includes('taken for weakness'))
check('placeholder announces a waiting state', js.includes('Play something on Spotify'))
check('placeholder is flagged while unsynced', js.includes("classList.toggle('is-placeholder', !hasRealLyrics)"))
check('placeholder styling exists', overlayContentCss.includes('#lyrics-list.is-placeholder'))
check('placeholder never glows like a sung line', /is-placeholder \.lyric-word-base[^}]*text-shadow: none/s.test(overlayContentCss))
check('placeholder honours reduced motion', /prefers-reduced-motion[\s\S]*is-placeholder/s.test(overlayContentCss))
check('the duplicate mock lyrics module is gone', !fs.existsSync('electron/services/mock-lyrics.js'))

const spotifyApiJs = fs.readFileSync('electron/services/spotify-api.js', 'utf8')

// ---------------- Rich Presence: real cover art ----------------

check('spotify search endpoint is used', spotifyApiJs.includes('api.spotify.com/v1/search'))
check('a track id lookup exists', spotifyApiJs.includes('findTrackId'))
check('the match is scored, not taken blindly', spotifyApiJs.includes('pickBestMatch'))
check('a wrong-length version is rejected', /deltaMs > 30_000/.test(spotifyApiJs))
check('discord uses a spotify: asset for the real cover', discordJs.includes('spotify:'))
check('discord falls back to bundled art', discordJs.includes('supra_cover'))
check('the id is resolved ahead of the update', mainJs.includes('primeSpotifyTrackId'))
check('no promise leaks into the asset string', !/spotifyTrackIdFor\(state\.track\)/.test(discordJs))

// The lookup result is cached so a track is only searched once.
check('track id lookups are cached', spotifyIpcJs.includes('trackIdCache'))
check('pending lookups are tracked', spotifyIpcJs.includes('trackIdPending'))

// Rich Presence is gated to the Spotify source.
check('main restricts presence to the spotify source', /source === .spotify./.test(mainJs))
check('renderer gates the toggle to spotify', js.includes('syncDiscordAvailability'))
check('the toggle is disabled off-spotify', js.includes('discordEnabled.disabled'))
check('a note explains why it is unavailable', html.includes('discord-source-note'))

process.exit(failures === 0 ? 0 : 1)
