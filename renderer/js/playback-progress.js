export class PlaybackProgress {

    constructor({ fill, elapsedLabel, durationLabel, onFrame = () => {} }) {
        this.fill = fill
        this.elapsedLabel = elapsedLabel
        this.durationLabel = durationLabel
        this.onFrame = onFrame
        this.anchorPositionMs = 0
        this.anchorTimestamp = 0
        this.lastDisplayedMs = 0
        this.durationMs = 0
        this.isPlaying = false
        this.trackId = null
        this.frameId = null
        this.lastLabelSeconds = -1
    }

    static formatTime(ms) {
        if (!Number.isFinite(ms) || ms < 0) return '0:00'

        const totalSeconds = Math.floor(ms / 1000)
        const minutes = Math.floor(totalSeconds / 60)
        const seconds = totalSeconds % 60
        return `${minutes}:${String(seconds).padStart(2, '0')}`
    }

    getPredictedProgressMs() {
        if (!this.isPlaying) return this.anchorPositionMs
        return this.anchorPositionMs + performance.now() - this.anchorTimestamp
    }

    update(payload) {
        if (!this.fill) return

        const verifiedMs = payload?.progressMs || 0
        const durationMs = payload?.track?.durationMs || 0
        const isPlaying = Boolean(payload?.isPlaying)
        const trackId = payload?.track?.id || null
        const isNewTrack = trackId !== this.trackId

        this.trackId = trackId
        this.durationMs = durationMs
        this.durationLabel.textContent = PlaybackProgress.formatTime(durationMs)
        this.anchorPositionMs = verifiedMs
        this.anchorTimestamp = performance.now()
        this.isPlaying = isPlaying

        if (!isPlaying || isNewTrack) {
            this.lastDisplayedMs = verifiedMs
            this.lastLabelSeconds = -1
        }

        if (this.frameId) {
            cancelAnimationFrame(this.frameId)
            this.frameId = null
        }

        this.render()
    }

    render() {
        const rawMs = this.getPredictedProgressMs()
        const displayMs = Math.min(
            this.durationMs || rawMs,
            Math.max(this.lastDisplayedMs, rawMs)
        )

        this.onFrame(displayMs)
        this.lastDisplayedMs = displayMs

        const percent = this.durationMs > 0
            ? Math.min(100, (displayMs / this.durationMs) * 100)
            : 0
        this.fill.style.width = `${percent}%`

        const wholeSeconds = Math.floor(displayMs / 1000)
        if (wholeSeconds !== this.lastLabelSeconds) {
            this.lastLabelSeconds = wholeSeconds
            this.elapsedLabel.textContent = PlaybackProgress.formatTime(displayMs)
        }

        if (this.isPlaying) {
            this.frameId = requestAnimationFrame(() => this.render())
        }
    }
}
