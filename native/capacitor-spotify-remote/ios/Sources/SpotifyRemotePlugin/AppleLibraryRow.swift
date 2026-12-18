import Foundation
import MediaPlayer
import UIKit

/// Only used if MusicKit supplies no recent containers. Read existing permission
/// without prompting. Keep listening dates and library identifiers on the phone.
enum AppleLibraryRow {
    static func load() -> [String: Any]? {
        guard MPMediaLibrary.authorizationStatus() == .authorized,
              let songs = MPMediaQuery.songs().items else { return nil }
        var played: [(Date, MPMediaItem)] = []
        var added: [(Date, MPMediaItem)] = []
        for song in songs where song.mediaType.contains(.music) {
            guard (UInt64(song.playbackStoreID) ?? 0) > 0,
                  song.title?.isEmpty == false, song.artist?.isEmpty == false else { continue }
            if let when = song.lastPlayedDate {
                played.append((when, song))
            } else if played.isEmpty {
                added.append((song.dateAdded, song))
            }
        }

        let recent = !played.isEmpty
        let ordered = (recent ? played : added).sorted { $0.0 > $1.0 }
        var seen = Set<String>()
        var items: [[String: Any]] = []
        for (_, song) in ordered {
            let id = song.playbackStoreID
            guard seen.insert(id).inserted,
                  let title = song.title, let artist = song.artist else { continue }
            var row: [String: Any] = [
                "title": title, "subtitle": artist, "uri": "apple:song:\(id)",
                "playable": true, "container": false
            ]
            if let art = song.artwork?.image(at: CGSize(width: 240, height: 240)),
               let jpeg = art.jpegData(compressionQuality: 0.8) {
                row["image"] = "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
            }
            items.append(row)
            if items.count == 12 { break }
        }
        guard !items.isEmpty, MPMediaLibrary.authorizationStatus() == .authorized else { return nil }
        return [
            "title": recent ? "Recently played" : "Recently added",
            "uri": recent ? "apple:library:recent" : "apple:library:added",
            "items": items
        ]
    }
}
