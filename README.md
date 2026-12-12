<p align="center">
  <img src="renderer/assets/misc/banner.png" alt="Supra" width="720">
</p>

<h1 align="center">Supra</h1>

<p align="center">A customizable, animated lyrics overlay for Windows.</p>

---

Supra follows your music, finds synchronized lyrics, and keeps them visible in a lightweight desktop overlay. Customize its look, lyric timing, and controls to fit your setup.

## Features

- Follow playback through the Windows media session, with no Spotify login required.
- Optionally connect through the Spotify API using your own Spotify Client ID.
- View synchronized lyrics with adjustable global timing and per-track corrections.
- Choose from CSS Liquid, WebGL, and Kawarp animated backgrounds.
- Switch between Spring and Stagger lyric animations.
- Use configurable keyboard shortcuts for overlay controls and lyric timing.
- Share playback through Discord Rich Presence when using the Spotify API source.
- Enable low-power mode to reduce background animation work.

## Install

Download and run the latest Windows installer from [Supra Releases](https://github.com/Veyraen/Supra/releases/latest). The setup wizard lets you choose an install folder and creates Start Menu and desktop shortcuts.

## Get started

1. Install and open Supra.
2. Open Spotify and play a track. Supra uses the Windows media session by default, so no Spotify account setup is needed.
3. Open **Settings** to choose a background and lyric animation, adjust timing, and configure shortcuts.

### Spotify API playback source

Use this option if you want Supra to read playback through Spotify directly:

1. Create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. Add `http://127.0.0.1:4387/callback` as a Redirect URI in the app settings.
3. Select **Spotify API** in Supra Settings and enter the app's Client ID.
4. Use the configured Spotify login shortcut to connect your account.

The Windows media session source works without a Spotify login. The Spotify API source requires your own Spotify app credentials.

## Development

Install dependencies and launch the app with Node.js and npm:

```bash
npm install
npm start
```

Create a Windows installer with:

```bash
npm run dist
```

## License

Supra is released under the [MIT License](LICENSE).
