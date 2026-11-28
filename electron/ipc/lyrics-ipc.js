const LyricScheduler = require('../services/lyric-scheduler')
const { mergeParentheticalLines } = require('../services/lyric-merge')

// Diagnostics: shows how lines containing parentheses were received and merged.
function logParentheticalLines(rawLines, mergedLines) {

    const describe = (line) => line && ({
        t: line.timeMs,
        text: line.text,
        words: Array.isArray(line.words) ? line.words.length : 0,
        end: Array.isArray(line.words) && line.words.length
            ? line.words[line.words.length - 1].endMs
            : undefined
    })

    const entries = []

    rawLines.forEach((line, index) => {
        if (entries.length >= 10 || !/[()\uFF08\uFF09]/.test(line?.text || '')) return

        entries.push({
            prev: describe(rawLines[index - 1]),
            line: describe(line),
            next: describe(rawLines[index + 1])
        })
    })

    if (entries.length === 0) return

    console.log(
        `Parenthetical lines: ${rawLines.length} lines received, ` +
        `${mergedLines.length} after merging.\n` +
        JSON.stringify(entries, null, 1)
    )
}

function startLyricsIPC(win, settings = {}) {

    let scheduler = null
    let currentLyrics = []
    let currentOffsetMs = settings.overlay?.lyricOffsetMs ?? 120

    const sendActiveLyric = (payload) => {

        if (win.isDestroyed()) {
            scheduler?.stop()
            return
        }

        win.webContents.send(
            'lyrics:update',
            payload
        )

    }

    const loadLyrics = ({
        lines: rawLines,
        startPositionMs = 0,
        loop = false,
        source = 'unknown',
        track = null,
        playing = true
    }) => {

        if (!Array.isArray(rawLines) || rawLines.length === 0) {
            return
        }

        // "(backing vocals)" lines attach to the lyric before them.
        const lines = mergeParentheticalLines(rawLines)

        logParentheticalLines(rawLines, lines)

        if (win.webContents.isLoading()) {

            win.webContents.once('did-finish-load', () => {
                loadLyrics({
                    lines,
                    startPositionMs,
                    loop,
                    source,
                    track,
                    playing
                })
            })

            return
        }

        scheduler?.stop()

        currentLyrics = lines

        win.webContents.send(
            'lyrics:load',
            {
                lines: currentLyrics,
                source,
                track
            }
        )

        scheduler =
            new LyricScheduler({
                lyrics: currentLyrics,
                loop,
                lyricOffsetMs: currentOffsetMs,
                onLineChange: sendActiveLyric
            })

        scheduler.start(startPositionMs, playing)
    }

        const clearLyrics = ({
        track = null,
        reason = 'no-lyrics'
    } = {}) => {

        if (win.webContents.isLoading()) {

            win.webContents.once('did-finish-load', () => {
                clearLyrics({ track, reason })
            })

            return
        }

        scheduler?.stop()
        scheduler = null

        currentLyrics = []

        win.webContents.send(
            'lyrics:unavailable',
            {
                track,
                reason
            }
        )
    }

    const controller = {
        loadLyrics,
        clearLyrics,
        getElapsedMs: () => scheduler?.getElapsedMs() || 0,
        pause: () => scheduler?.pause(),
        resume: () => scheduler?.resume(),
        seek: (positionMs, playing = true) => scheduler?.seek(positionMs, playing),
        softSeek: (positionMs, strength = 0.2) => scheduler?.softSeek(positionMs, strength),
        setOffset: (offsetMs) => {
            if (Number.isFinite(offsetMs)) currentOffsetMs = offsetMs
            scheduler?.setOffset(offsetMs)
        },
        verifyAlignment: (allowBackward = false) => scheduler?.verifyAlignment(allowBackward),
        stop: () => scheduler?.stop()
    }

    return controller

}

module.exports = startLyricsIPC
