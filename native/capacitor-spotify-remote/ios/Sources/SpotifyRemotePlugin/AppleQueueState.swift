import Foundation
import MusicKit

/// Only a catalog song can own a story feed. A queue entry's identifier
/// belongs to the queue, so use the underlying song's catalog ID.
func appleQueueState(_ player: ApplicationMusicPlayer) -> [String: Any]? {
    guard let entry = player.queue.currentEntry else { return nil }
    let song: Song
    if case .song(let item) = entry.item { song = item }
    else if let transient = entry.transientItem as? Song { song = transient }
    else { return nil }
    let id = song.id.rawValue
    let valid = !id.isEmpty && id != "0" && id.allSatisfy(\.isNumber)
    let seconds = player.playbackTime
    var state: [String: Any] = [
        "id": id, "uri": valid ? "apple:song:\(id)" : "", "title": song.title,
        "artist": song.artistName, "album": song.albumTitle ?? "",
        "durationMs": (song.duration ?? 0) * 1000,
        "positionMs": seconds.isFinite ? max(0, seconds * 1000) : 0,
        "isPaused": player.state.playbackStatus != .playing,
        "receivedAt": Date().timeIntervalSince1970 * 1000,
    ]
    if let art = (song.artwork ?? entry.artwork)?.url(width: 640, height: 640) {
        state["albumArt"] = art.absoluteString
    }
    return state
}
