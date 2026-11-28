# Supra

Supra is a Windows lyrics overlay that follows Spotify playback and displays synced lyrics from online providers or local lyric files.

## Download and install

Download the latest Windows installer (`.exe`) from [Supra Releases](https://github.com/Veyraen/Spotify-Overlay-App/releases/latest) and run it.

## Use Supra

1. Open Spotify (the desktop app) and play a track. Supra reads what is playing from Windows' media session, so no Spotify account, developer app or Client ID is needed.
2. Use Supra's Settings to adjust lyrics delay, background, animation, and shortcuts.

### Optional: Spotify Web API fallback

If the Windows media session can't be read, or you set `"playback": { "source": "spotify" }` in `settings.json`, Supra uses the Spotify Web API instead:

1. Create a Spotify app in the Spotify Developer Dashboard and add `http://127.0.0.1:4387/callback` as a Redirect URI.
2. Copy its Client ID into Supra Settings, save, then press `Ctrl+Shift+S` to connect your Spotify account.

`playback.appFilter` (default `spotify`) limits which media app Supra follows; leave it empty to follow whatever Windows reports as current.

Supra checks for updates and can install them from the app. You can also download the latest `.exe` installer from Releases.

See the [MIT License](LICENSE).
