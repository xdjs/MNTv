/// Main-thread ownership of the app queue. The Apple Music app retains
/// control until we install a queue, and can take it back by starting music.
struct ApplePlaybackOwner {
    private var generation = 0
    private(set) var starting = false
    private(set) var ownsQueue = false

    mutating func begin() -> Int {
        generation += 1
        starting = true
        return generation
    }

    func current(_ request: Int) -> Bool { request == generation }

    mutating func install(_ request: Int) -> Bool {
        guard current(request), starting else { return false }
        ownsQueue = true
        return true
    }

    mutating func finish(_ request: Int) -> Bool {
        guard current(request), starting else { return false }
        starting = false
        return true
    }

    mutating func cancel() {
        generation += 1
        starting = false
    }

    mutating func release() {
        cancel()
        ownsQueue = false
    }

    mutating func observe(appPlaying: Bool, systemPlaying: Bool) {
        guard ownsQueue, !starting, !appPlaying, systemPlaying else { return }
        release()
    }
}
