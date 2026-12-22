import Foundation

@main
enum ApplePlaybackOwnerTests {
    static func main() {
        var state = ApplePlaybackOwner()
        precondition(!state.ownsQueue)
        let first = state.begin()
        let second = state.begin()
        precondition(!state.install(first))
        precondition(state.install(second))
        state.observe(appPlaying: false, systemPlaying: true)
        precondition(state.ownsQueue, "A system notification during preparation must not steal a new pick")
        precondition(!state.finish(first))
        precondition(state.finish(second))
        state.observe(appPlaying: false, systemPlaying: false)
        precondition(state.ownsQueue, "Pausing does not change ownership")
        state.observe(appPlaying: true, systemPlaying: true)
        precondition(state.ownsQueue)
        state.observe(appPlaying: false, systemPlaying: true)
        precondition(!state.ownsQueue, "Follow a new external play")
        precondition(!state.current(second))
        let pending = state.begin()
        state.cancel()
        precondition(!state.install(pending))
        precondition(!state.ownsQueue, "A cancelled pick must not gain control")
        let last = state.begin()
        precondition(state.install(last))
        state.cancel()
        precondition(state.ownsQueue && !state.current(last), "Pause can resume but pending work must stop")
        state.release()
        precondition(!state.ownsQueue)
        print("Apple Music ownership, dismissal, pause, takeover and rapid pick checks passed")
    }
}
