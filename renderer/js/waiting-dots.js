export function createWaitingDots(container) {

    container.replaceChildren()
    container.classList.add('is-waiting-dots')

    const row = document.createElement('span')
    row.className = 'wait-dots'
    row.setAttribute('aria-label', 'Waiting for lyrics')

    const dots = Array.from({ length: 3 }, () => {
        const dot = document.createElement('span')
        dot.className = 'wait-dot'
        row.appendChild(dot)
        return dot
    })

    container.appendChild(row)
    return dots
}

export function updateWaitingDots(dots, progress) {

    const clampedProgress = Number.isFinite(progress)
        ? Math.max(0, Math.min(1, progress))
        : 0
    const waveCenter = clampedProgress * 1.3 - 0.15

    dots.forEach((dot, index) => {
        const position = index / (dots.length - 1)
        const distance = (position - waveCenter) / 0.34
        const lift = Math.sin(Math.PI * clampedProgress) * Math.exp(-distance * distance)
        const fill = Math.max(0, Math.min(1, clampedProgress * dots.length - index))

        dot.style.setProperty('--wait-offset', `${(-lift * 7).toFixed(2)}px`)
        dot.style.setProperty('--wait-unfilled', `${((1 - fill) * 100).toFixed(1)}%`)
    })
}
