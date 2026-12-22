import Foundation
import SpotifyiOS

/// One observer per connection. A delayed snapshot must never overwrite a
/// later subscription event, even if the listener has already skipped again.
final class SpotifyPlayerObserver: NSObject, SPTAppRemotePlayerStateDelegate {
    private weak var remote: SPTAppRemote?
    private let receive: (SPTAppRemotePlayerState) -> Void
    private(set) var received = false
    private var revision = 0
    private var command = 0

    init(_ remote: SPTAppRemote, receive: @escaping (SPTAppRemotePlayerState) -> Void) {
        self.remote = remote
        self.receive = receive
        super.init()
        remote.playerAPI?.delegate = self
        subscribe()
        refresh()
        snapshot()
    }

    private func subscribe(remaining: Int = 2) {
        remote?.playerAPI?.subscribe(toPlayerState: { [weak self] _, error in
            guard error != nil, remaining > 0 else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                self?.subscribe(remaining: remaining - 1)
                self?.snapshot()
            }
        })
    }

    func playerStateDidChange(_ state: SPTAppRemotePlayerState) {
        guard remote?.isConnected == true else { return }
        received = true
        revision += 1
        receive(state)
    }

    func refresh() {
        // A successful control callback sometimes arrives without an event.
        command += 1
        revision += 1
        let request = command
        for delay in [0.18, 1.0] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                guard let self, self.command == request else { return }
                self.snapshot()
            }
        }
    }

    private func snapshot() {
        guard remote?.isConnected == true else { return }
        let start = revision
        remote?.playerAPI?.getPlayerState { [weak self] result, _ in
            guard let self, self.revision == start, let state = result as? SPTAppRemotePlayerState else { return }
            self.playerStateDidChange(state)
        }
    }
}
