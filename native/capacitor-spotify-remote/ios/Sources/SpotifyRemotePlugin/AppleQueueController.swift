import Combine
import Foundation
import MusicKit

/// Own only playback initiated here. All state transitions run on the main queue.
final class AppleQueueController {
    let player = ApplicationMusicPlayer.shared
    private var owner = ApplePlaybackOwner()
    private var observation: AnyCancellable?
    private var flight: Task<Void, Never>?
    private let changed: () -> Void

    init(changed: @escaping () -> Void) { self.changed = changed }

    func active(systemPlaying: Bool) -> Bool {
        let previous = owner.ownsQueue
        owner.observe(appPlaying: player.state.playbackStatus == .playing, systemPlaying: systemPlaying)
        if previous && !owner.ownsQueue {
            flight?.cancel()
            observation = nil
        }
        return owner.ownsQueue
    }

    func start(kind: String, id: String, then: String, from: String, cached: Any?,
               completed: @escaping (String?) -> Void) {
        flight?.cancel()
        let request = owner.begin()
        flight = Task { @MainActor in
            do {
                guard let plan = try await AppleQueuePlan.make(kind: kind, id: id, then: then, from: from, cached: cached)
                else { throw CocoaError(.fileNoSuchFile) }
                guard owner.install(request) else { completed(nil); return }
                player.queue = plan.queue
                player.state.shuffleMode = .off
                player.state.repeatMode = MusicPlayer.RepeatMode.none
                observation = player.state.objectWillChange.merge(with: player.queue.objectWillChange)
                    .receive(on: DispatchQueue.main).sink { [weak self] in self?.changed() }
                do {
                    try await player.play()
                } catch {
                    // Apple can report a transient failure while the requested item starts.
                    guard owner.current(request) else { completed(nil); return }
                    try await Task.sleep(nanoseconds: 1_500_000_000)
                    guard player.state.playbackStatus == .playing,
                          kind != "song" || appleQueueState(player)?["id"] as? String == id else { throw error }
                }
                guard owner.finish(request) else { completed(nil); return }
                completed(nil)
                changed()
                await plan.appendFollowUp(to: player.queue)
            } catch {
                guard owner.finish(request) else { completed(nil); return }
                completed("Apple Music couldn’t start this selection. Try again.")
                changed()
            }
        }
    }

    /// Pausing during preparation cancels this pick without pausing another app.
    func pauseIfOwned() -> Bool {
        let handled = owner.ownsQueue || owner.starting
        if owner.starting {
            flight?.cancel()
            owner.cancel()
        }
        if owner.ownsQueue { player.pause() }
        return handled
    }

    func stopOwned() {
        flight?.cancel()
        observation = nil
        if owner.ownsQueue { player.stop() }
        owner.release()
    }
}
