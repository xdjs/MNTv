import Foundation

/// MusicKit can change queue entries before resetting playbackTime.
/// Ignore the outgoing position briefly, until the new clock settles.
struct AppleQueueClock {
    private var entryID: String?
    private var settlingUntil: TimeInterval = 0

    mutating func read(entry: String, position: TimeInterval, now: TimeInterval)
        -> (position: TimeInterval, changed: Bool) {
        let changed = entryID != entry
        if changed {
            entryID = entry
            settlingUntil = now + 0.6
        }
        guard position.isFinite, position >= 0,
              now >= settlingUntil || position < 2 else { return (0, changed) }
        return (position, changed)
    }

    mutating func seek() { settlingUntil = 0 }
}
