/// Serialize foreground and redirect events. Only a button press may
/// switch to Spotify. Foreground recovery is silent and bounded.
struct SpotifyConnection {
    private(set) var generation = 0
    private(set) var awaitingRedirect = false
    private(set) var wanted = false
    private(set) var connecting = false
    private var failures = 0

    mutating func enable() { wanted = true }

    mutating func authorize() {
        suspend()
        wanted = true
        awaitingRedirect = true
    }

    mutating func returned(success: Bool) -> Bool {
        guard awaitingRedirect else { return false }
        awaitingRedirect = false
        wanted = success
        generation += 1
        return true
    }

    /// A foreground return with no callback can still have a running Spotify
    /// session. A denial, service switch or prior callback already consumed it.
    mutating func timeout(hasSession: Bool) -> Bool {
        returned(success: hasSession) && hasSession
    }

    mutating func begin(active: Bool, connected: Bool) -> Bool {
        guard active, wanted, !connected, !awaitingRedirect, !connecting, failures <= 2 else { return false }
        connecting = true
        generation += 1
        return true
    }

    mutating func established() {
        connecting = false
        generation += 1
    }

    mutating func lost(active: Bool) -> Double? {
        connecting = false
        generation += 1
        guard active, wanted, !awaitingRedirect else { return nil }
        failures += 1
        return failures == 1 ? 0.35 : failures == 2 ? 1.2 : nil
    }

    mutating func suspend() {
        connecting = false
        generation += 1
        failures = 0
    }

    mutating func stop() {
        suspend()
        wanted = false
        awaitingRedirect = false
    }
}
