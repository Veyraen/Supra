// Lines made up only of parenthetical text, like "(ooh, ooh)", are backing
// vocals. The first one after a lyric is merged into that line, which keeps it
// active while the backing is sung; the renderer draws the parenthetical words
// as a smaller subtitle under the main lyric.
//
// If the next line is parenthetical too, it is not merged: it stays its own
// line, marked align: 'right' so it is drawn as a big, right-aligned lyric.
// The same goes for every parenthetical line that follows, until they end.

const GROUP = /[(（][^)）]*[)）]?/g

function isParentheticalOnly(text) {

    if (typeof text !== 'string' || !/[(（]/.test(text)) return false

    return text.replace(GROUP, '').trim() === ''
}

function hasWords(line) {

    return Array.isArray(line.words) && line.words.length > 0
}

// Word-timed lines can only merge with word-timed lines, and plain text lines
// with plain text lines; anything else stays a separate line.
function canMerge(previous, line) {

    if (!previous || !previous.text?.trim()) return false
    if (isParentheticalOnly(previous.text)) return false

    return hasWords(previous) === hasWords(line)
}

function mergeParentheticalLines(lines) {

    if (!Array.isArray(lines)) return lines

    const merged = []
    let previousWasParenthetical = false

    for (const line of lines) {

        const parenthetical = isParentheticalOnly(line?.text)
        const previous = merged[merged.length - 1]
        const wasParenthetical = previousWasParenthetical

        previousWasParenthetical = parenthetical

        if (parenthetical && wasParenthetical) {

            merged.push({ ...line, align: 'right' })
            continue
        }

        if (parenthetical && canMerge(previous, line)) {

            const next = {
                ...previous,
                text: `${previous.text} ${line.text}`
            }

            if (hasWords(previous)) {
                next.words = [...previous.words, ...line.words]
            }

            merged[merged.length - 1] = next
            continue
        }

        merged.push(line)
    }

    return merged
}

module.exports = {
    mergeParentheticalLines,
    isParentheticalOnly
}
