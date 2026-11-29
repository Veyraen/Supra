import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import SettingsStore from '../electron/services/settings-store.js'

const { DEFAULT_SETTINGS } = SettingsStore

let userDataPath

beforeEach(async () => {
    userDataPath = await mkdtemp(path.join(tmpdir(), 'supra-settings-'))
})

afterEach(async () => {
    await rm(userDataPath, { recursive: true, force: true })
})

const createStore = () => new SettingsStore({ userDataPath })

describe('SettingsStore defaults', () => {
    it('returns defaults when there is no settings file', async () => {
        const settings = await createStore().load()

        expect(settings.overlay.backgroundMode).toBe('kawarp')
        expect(settings.playback.source).toBe('smtc')
        expect(settings.pill.enabled).toBe(false)
    })

    it('returns defaults when the file is corrupt', async () => {
        await writeFile(path.join(userDataPath, 'settings.json'), '{ not json')

        const settings = await createStore().load()

        expect(settings).toEqual(DEFAULT_SETTINGS)
    })

    it('does not expose mutable shared defaults', async () => {
        const store = createStore()
        const settings = await store.load()

        settings.overlay.lyricOffsetMs = 9_999

        expect(DEFAULT_SETTINGS.overlay.lyricOffsetMs).toBe(120)
    })
})

describe('SettingsStore merging', () => {
    it('fills in missing sections from defaults', async () => {
        await writeFile(
            path.join(userDataPath, 'settings.json'),
            JSON.stringify({ overlay: { lowPowerMode: true } })
        )

        const settings = await createStore().load()

        expect(settings.overlay.lowPowerMode).toBe(true)
        expect(settings.overlay.backgroundMode).toBe('kawarp')
        expect(settings.playback.source).toBe('smtc')
        expect(settings.shortcuts.playbackRefresh).toBe('Ctrl+Shift+O')
    })

    it('keeps a partial shortcuts object merged with defaults', async () => {
        await writeFile(
            path.join(userDataPath, 'settings.json'),
            JSON.stringify({ shortcuts: { quit: 'Ctrl+Alt+Q' } })
        )

        const settings = await createStore().load()

        expect(settings.shortcuts.quit).toBe('Ctrl+Alt+Q')
        expect(settings.shortcuts.clickThrough).toBe('Ctrl+Shift+C')
    })

    it('drops the dynamic pill shortcut saved by an older version', async () => {
        await writeFile(
            path.join(userDataPath, 'settings.json'),
            JSON.stringify({
                shortcuts: { pillToggle: 'Ctrl+Shift+P', quit: 'Ctrl+Alt+Q' }
            })
        )

        const settings = await createStore().load()

        expect(settings.shortcuts.pillToggle).toBeUndefined()
        // The custom shortcut beside it is untouched.
        expect(settings.shortcuts.quit).toBe('Ctrl+Alt+Q')
    })

    it('round-trips a save through disk', async () => {
        const store = createStore()
        await store.load()

        await store.save({
            ...DEFAULT_SETTINGS,
            overlay: { ...DEFAULT_SETTINGS.overlay, backgroundMode: 'webgl' }
        })

        const reloaded = await createStore().load()

        expect(reloaded.overlay.backgroundMode).toBe('webgl')
    })

    it('writes readable JSON to disk', async () => {
        const store = createStore()
        await store.load()
        await store.save()

        const contents = await readFile(path.join(userDataPath, 'settings.json'), 'utf8')

        expect(contents).toContain('\n  "window"')
    })
})

describe('SettingsStore shortcut migrations', () => {
    it('migrates the old Spotify login accelerator', async () => {
        await writeFile(
            path.join(userDataPath, 'settings.json'),
            JSON.stringify({ shortcuts: { spotifyLogin: 'Ctrl+Shift+Alt+S' } })
        )

        const settings = await createStore().load()

        expect(settings.shortcuts.spotifyLogin).toBe('Ctrl+Shift+S')
    })

    it('migrates the old playback refresh accelerator', async () => {
        await writeFile(
            path.join(userDataPath, 'settings.json'),
            JSON.stringify({ shortcuts: { playbackRefresh: 'Ctrl+Shift+Alt+P' } })
        )

        const settings = await createStore().load()

        expect(settings.shortcuts.playbackRefresh).toBe('Ctrl+Shift+O')
    })

    it('leaves a custom accelerator alone', async () => {
        await writeFile(
            path.join(userDataPath, 'settings.json'),
            JSON.stringify({ shortcuts: { spotifyLogin: 'Ctrl+Alt+L' } })
        )

        const settings = await createStore().load()

        expect(settings.shortcuts.spotifyLogin).toBe('Ctrl+Alt+L')
    })
})

describe('SettingsStore.update', () => {
    it('applies the updater and persists the result', async () => {
        const store = createStore()
        await store.load()

        const updated = await store.update((settings) => {
            settings.overlay.lyricOffsetMs = 250
            return settings
        })

        expect(updated.overlay.lyricOffsetMs).toBe(250)
        expect(store.get().overlay.lyricOffsetMs).toBe(250)

        const reloaded = await createStore().load()
        expect(reloaded.overlay.lyricOffsetMs).toBe(250)
    })

    it('does not let the updater mutate the live settings object', async () => {
        const store = createStore()
        await store.load()

        let seen
        await store.update((settings) => {
            seen = settings
            settings.overlay.lyricOffsetMs = 999
            return settings
        })

        expect(seen).not.toBe(store.get())
        expect(seen.overlay).not.toBe(store.get().overlay)
    })

    it('re-merges defaults if the updater drops a section', async () => {
        const store = createStore()
        await store.load()

        const updated = await store.update(() => ({ overlay: { lowPowerMode: true } }))

        expect(updated.overlay.lowPowerMode).toBe(true)
        expect(updated.shortcuts.playbackRefresh).toBe('Ctrl+Shift+O')
    })
})
