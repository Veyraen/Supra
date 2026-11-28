export function setupShortcutRecorder(input) {

    const modifierKeys = new Set([
        'Control',
        'Shift',
        'Alt',
        'Meta'
    ])

    const formatShortcutKey = (event) => {

        if (/^Key[A-Z]$/.test(event.code)) {
            return event.code.slice(3)
        }

        if (/^Digit[0-9]$/.test(event.code)) {
            return event.code.slice(5)
        }

        if (/^Numpad[0-9]$/.test(event.code)) {
            return `Num${event.code.slice(6)}`
        }

        if (/^F[0-9]{1,2}$/.test(event.key)) {
            return event.key.toUpperCase()
        }

        const namedKeys = {
            ' ': 'Space',
            ArrowUp: 'Up',
            ArrowDown: 'Down',
            ArrowLeft: 'Left',
            ArrowRight: 'Right',
            Escape: 'Esc',
            '+': 'Plus',
            '-': 'Minus',
            '=': 'Plus',
            ',': 'Comma',
            '.': 'Period',
            '/': 'Slash',
            '\\': 'Backslash',
            ';': 'Semicolon',
            "'": 'Quote',
            '[': 'BracketLeft',
            ']': 'BracketRight',
            '`': 'Backtick'
        }

        if (namedKeys[event.key]) {
            return namedKeys[event.key]
        }

        if (event.key.length === 1) {
            return event.key.toUpperCase()
        }

        return event.key
    }

    const buildShortcut = (event) => {

        const parts = []

        if (event.ctrlKey) parts.push('Ctrl')
        if (event.shiftKey) parts.push('Shift')
        if (event.altKey) parts.push('Alt')
        if (event.metaKey) parts.push('Meta')

        if (!modifierKeys.has(event.key)) {
            parts.push(formatShortcutKey(event))
        }

        return parts.join('+')
    }

    input.addEventListener(
        'keydown',
        (event) => {

            event.preventDefault()
            event.stopPropagation()

            if (
                event.key === 'Backspace' ||
                event.key === 'Delete'
            ) {
                input.value = ''
                return
            }

            const shortcut =
                buildShortcut(event)

            if (shortcut) {
                input.value = shortcut
            }
        }
    )
}
