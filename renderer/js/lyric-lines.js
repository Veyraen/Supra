// Lyric line rendering and the per-word highlight ("karaoke") effect.
//
// Any line that has words is drawn as a row of words, each with a dim base
// layer and a bright fill layer. The words come from real word timings when the
// lyrics provider has them; otherwise they are estimated from the line's
// duration, so line-synced lyrics get the same effects.
//
// updateWordHighlight() turns the playback position into three CSS variables
// per word (see the "lyric highlight" block in styles/overlay-content.css):
//   --wp  fill progress, 0..1: drives the soft-edged sweep
//   --wl  lift, 0..1: the word rises and swells while it is sung
//   --wg  glow, 0..1: builds while sung, then fades behind it as a light trail

const GLOW_TRAIL_MS = 600
const EPSILON = 0.004

const clamp01 = (value) => Math.min(1, Math.max(0, value))
const smooth = (x) => x * x * (3 - 2 * x)

const segmenter = typeof Intl?.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null

function toGraphemes(text) {
    return segmenter
        ? Array.from(segmenter.segment(text), (part) => part.segment)
        : Array.from(text)
}

// Splits text into words. Very long unspaced runs (e.g. Japanese) become one
// token per character, so the line can still wrap.
function tokenize(text) {
    const parts = text.trim().split(/\s+/).filter(Boolean)
    const tokens = []

    parts.forEach((part, index) => {
        const hasMore = index < parts.length - 1
        const characters = toGraphemes(part)

        if (characters.length <= 18) {
            tokens.push({ text: part, spaceAfter: hasMore })
            return
        }

        characters.forEach((character, characterIndex) => {
            tokens.push({
                text: character,
                spaceAfter: hasMore && characterIndex === characters.length - 1
            })
        })
    })

    return tokens
}

// Spreads the line's duration over its words, longer words getting more time.
function estimateWords(text, startMs, durationMs) {
    const tokens = tokenize(text)
    if (tokens.length === 0) return []

    const weights = tokens.map((token) => (
        toGraphemes(token.text.replace(/[^\p{L}\p{N}]/gu, '')).length + 1.5
    ))
    const total = weights.reduce((sum, weight) => sum + weight, 0)

    let elapsed = 0

    return tokens.map((token, index) => {
        const wordStart = startMs + (elapsed / total) * durationMs
        elapsed += weights[index]

        return {
            text: token.text,
            startMs: wordStart,
            endMs: startMs + (elapsed / total) * durationMs,
            spaceAfter: token.spaceAfter
        }
    })
}

const PAREN_OPEN = /[(\uFF08]/g
const PAREN_CLOSE = /[)\uFF09]/g

// Separates words inside (...) from the rest, dropping the parentheses.
// A word counts as background if it opens or sits inside a parenthesis.
function splitBackgroundWords(words) {
    const main = []
    const background = []
    let depth = 0

    for (const word of words) {
        const opens = (word.text.match(PAREN_OPEN) || []).length
        const closes = (word.text.match(PAREN_CLOSE) || []).length
        const isBackground = depth > 0 || opens > 0

        depth = Math.max(0, depth + opens - closes)

        const text = word.text.replace(PAREN_OPEN, '').replace(PAREN_CLOSE, '')
        if (!text.trim()) continue

        const cleaned = { ...word, text }
        ;(isBackground ? background : main).push(cleaned)
    }

    return { main, background }
}

function appendWordRow(lineElement, words, estimated, container = lineElement) {

    words.forEach((word, wordIndex) => {
        const wordElement = document.createElement('span')
        wordElement.classList.add('lyric-word')

        // Longer words swell a little more; estimated timing is less precise,
        // so it gets a calmer version of the effect.
        const duration = Math.max(1, word.endMs - word.startMs)
        const pop = (0.028 + 0.05 * clamp01((duration - 350) / 1400)) *
            (estimated ? 0.6 : 1)
        wordElement.style.setProperty('--wpop', pop.toFixed(3))

        const baseWord = document.createElement('span')
        baseWord.classList.add('lyric-word-base')
        baseWord.textContent = word.text

        const highlightedWord = document.createElement('span')
        highlightedWord.classList.add('lyric-word-fill')
        highlightedWord.textContent = word.text

        wordElement.append(baseWord, highlightedWord)
        container.appendChild(wordElement)
        lineElement.wordElements.push({
            element: wordElement,
            word,
            wp: Number.NaN,
            wl: Number.NaN,
            wg: Number.NaN
        })

        const nextWord = words[wordIndex + 1]
        const needsSpace = estimated
            ? word.spaceAfter
            : nextWord &&
                !/\s$/.test(word.text) &&
                !/^\s/.test(nextWord.text) &&
                !/^[,.;:!?)}\]]/.test(nextWord.text)

        if (needsSpace) {
            container.appendChild(document.createTextNode(' '))
        }
    })
}

function joinWords(words) {

    let text = ''

    words.forEach((word, index) => {

        text += word.text

        const next = words[index + 1]

        if (
            next &&
            !/\s$/.test(word.text) &&
            !/^\s/.test(next.text) &&
            !/^[,.;:!?)}\]]/.test(next.text)
        ) {
            text += ' '
        }
    })

    return text.replace(/\s+/g, ' ').trim()
}

// The lyric split into its main text and its (backing vocal) background text,
// without the parentheses. Used by the dynamic pill.
export function getLyricDisplayParts(line, lyricText = '') {

    const source =
        Array.isArray(line?.words) && line.words.length > 0
            ? line.words
            : String(lyricText || line?.text || '')
                .split(/\s+/)
                .filter(Boolean)
                .map((text) => ({ text }))

    const { main, background } = splitBackgroundWords(source)

    const mainText = joinWords(main)
    const backgroundText = joinWords(background)

    return mainText
        ? { main: mainText, background: backgroundText }
        : { main: backgroundText, background: '' }
}

// Draws a row of highlightable words into `container` (used by the pill) and
// returns the word entries to feed to updateWordEntries().
export function renderWordRow(container, words, estimated = false) {

    const holder = { wordElements: [] }

    appendWordRow(holder, words, estimated, container)

    return holder.wordElements
}

function getTimedWords(line) {

    return Array.isArray(line?.words)
        ? line.words.filter((word) => (
            Number.isFinite(word?.startMs) &&
            Number.isFinite(word?.endMs) &&
            typeof word.text === 'string' &&
            word.text.length > 0
        ))
        : []
}

// Everything the dynamic pill needs about a line: the main and background
// (backing vocal) text, their timed words for the highlight, and when the
// background part is sung, so the pill can show it only for that long.
export function getPillLyricParts(line, lyricText = '', timing = {}) {

    const text = getLyricDisplayParts(line, lyricText)

    let words = getTimedWords(line)
    let estimated = false

    if (
        words.length === 0 &&
        Number.isFinite(timing.startMs) &&
        Number.isFinite(timing.durationMs)
    ) {
        words = estimateWords(lyricText || '', timing.startMs, timing.durationMs)
        estimated = words.length > 0
    }

    const split = splitBackgroundWords(words)

    // A line made only of backing vocals is shown as the main lyric.
    const mainWords = split.main.length > 0 ? split.main : split.background
    const backgroundWords = split.main.length > 0 ? split.background : []

    const backgroundTimed = !estimated && backgroundWords.length > 0

    return {
        ...text,
        mainWords,
        backgroundWords,
        estimated,
        backgroundStartMs: backgroundTimed
            ? Math.min(...backgroundWords.map((word) => word.startMs))
            : Number.NaN,
        backgroundEndMs: backgroundTimed
            ? Math.max(...backgroundWords.map((word) => word.endMs))
            : Number.NaN
    }
}

export function createLyricLineElement(line, lyricText, timing = {}) {

    const element = document.createElement('div')
    element.classList.add('lyric-line')
    element.dataset.text = lyricText

    // Consecutive backing-vocal lines are drawn as big, right-aligned lyrics.
    if (line?.align === 'right') {
        element.classList.add('align-right')
    }

    const timedWords = Array.isArray(line?.words)
        ? line.words.filter((word) => (
            Number.isFinite(word?.startMs) &&
            Number.isFinite(word?.endMs) &&
            typeof word.text === 'string' &&
            word.text.length > 0
        ))
        : []

    let words = timedWords
    let estimated = false

    if (
        words.length === 0 &&
        Number.isFinite(timing.startMs) &&
        Number.isFinite(timing.durationMs)
    ) {
        words = estimateWords(lyricText || '', timing.startMs, timing.durationMs)
        estimated = words.length > 0
    }

    if (words.length === 0) {
        const baseText = document.createElement('span')
        baseText.classList.add('lyric-text-base')
        baseText.textContent = lyricText

        const highlightText = document.createElement('span')
        highlightText.classList.add('lyric-text-highlight')
        highlightText.textContent = lyricText

        element.append(baseText, highlightText)
        return element
    }

    element.classList.add('word-level')
    element.dataset.sync = estimated ? 'estimated' : 'word'
    element.wordElements = []

    // Words inside (...) become a smaller secondary row under the main lyric.
    const { main, background } = splitBackgroundWords(words)

    if (background.length === 0) {
        appendWordRow(element, main, estimated)
    } else if (main.length === 0) {
        // The whole line is in parentheses: show it as the main lyric.
        appendWordRow(element, background, estimated)
    } else {
        appendWordRow(element, main, estimated)

        const sub = document.createElement('div')
        sub.classList.add('lyric-sub')
        element.appendChild(sub)
        appendWordRow(element, background, estimated, sub)
    }

    return element
}

function changed(next, previous) {
    return next !== previous && (
        Number.isNaN(previous) ||
        next === 0 ||
        next === 1 ||
        Math.abs(next - previous) > EPSILON
    )
}

// Only touches the DOM when a value actually changed.
function writeWord(entry, wp, wl, wg) {
    const style = entry.element.style

    if (changed(wp, entry.wp)) {
        entry.wp = wp
        style.setProperty('--wp', wp.toFixed(3))
    }
    if (changed(wl, entry.wl)) {
        entry.wl = wl
        style.setProperty('--wl', wl.toFixed(3))
    }
    if (changed(wg, entry.wg)) {
        entry.wg = wg
        style.setProperty('--wg', wg.toFixed(3))
    }
}

// Drives a list of word entries (see renderWordRow) from the playback position.
export function updateWordEntries(entries, progressMs) {

    if (!Number.isFinite(progressMs) || !entries) return

    for (const entry of entries) {
        const { word } = entry
        const t = (progressMs - word.startMs) / Math.max(1, word.endMs - word.startMs)

        let wp = 0
        let wl = 0
        let wg = 0

        if (t >= 1) {
            wp = 1
            wg = 1 - smooth(clamp01((progressMs - word.endMs) / GLOW_TRAIL_MS))
        } else if (t > 0) {
            wp = t
            wl = Math.sin(Math.PI * t)
            wg = clamp01(t * 2.2)
        }

        writeWord(entry, wp, wl, wg)
    }
}

export function updateWordHighlight(lineElement, progressMs) {

    updateWordEntries(lineElement?.wordElements, progressMs)
}

// Lines that aren't active sit fully sung (behind the active line) or fully
// unsung (ahead of it), with no lift or glow.
export function settleLyricLine(lineElement, sung) {

    if (!lineElement?.wordElements) return

    for (const entry of lineElement.wordElements) {
        writeWord(entry, sung ? 1 : 0, 0, 0)
    }
}
