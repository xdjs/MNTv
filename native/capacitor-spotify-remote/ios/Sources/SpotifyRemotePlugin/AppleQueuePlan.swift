import MusicKit

/// Build an album queue before starting, so even an immediate Next stays
/// in the album. Artist radio and artist picks can follow after playback starts.
struct AppleQueuePlan {
    typealias Queue = ApplicationMusicPlayer.Queue
    let queue: Queue
    var follow: Song?
    var artistOnly = false

    static func make(kind: String, id: String, then: String, from: String, cached: Any?) async throws -> Self? {
        if let album = cached as? Album { return Self(queue: [album]) }
        if let playlist = cached as? Playlist { return Self(queue: [playlist]) }
        if let station = cached as? Station { return Self(queue: [station]) }
        let key = MusicItemID(id)
        if kind == "album" {
            let result = try await MusicCatalogResourceRequest<Album>(matching: \.id, equalTo: key).response()
            return result.items.first.map { Self(queue: [$0]) }
        }
        if kind == "playlist" {
            let result = try await MusicCatalogResourceRequest<Playlist>(matching: \.id, equalTo: key).response()
            return result.items.first.map { Self(queue: [$0]) }
        }
        guard kind == "song", !id.isEmpty, id.allSatisfy(\.isNumber) else { return nil }
        var tracks = [Track]()
        if then == "album", !from.isEmpty {
            var album = MusicCatalogResourceRequest<Album>(matching: \.id, equalTo: MusicItemID(from))
            album.properties = [.tracks]
            if let record = try? await album.response().items.first {
                tracks = await allTracks(record)
                if let selected = tracks.first(where: { $0.id == key }) {
                    if #available(iOS 16.4, *) { return Self(queue: Queue(album: record, startingAt: selected)) }
                    return Self(queue: Queue(for: tracks, startingAt: selected))
                }
            }
        }
        try Task.checkCancellation()
        var request = MusicCatalogResourceRequest<Song>(matching: \.id, equalTo: key)
        if then == "album" && from.isEmpty { request.properties = [.albums] }
        guard let song = try await request.response().items.first, song.id == key else { return nil }
        guard then == "album" else { return Self(queue: [song], follow: song, artistOnly: then == "artist") }
        if tracks.isEmpty, let record = song.albums?.first { tracks = await allTracks(record) }
        let keyForSong = AppleAlbumStart(id: id, isrc: song.isrc)
        let keys = tracks.map { AppleAlbumStart(id: $0.id.rawValue, isrc: $0.isrc) }
        guard let index = keyForSong.position(in: keys) else { return Self(queue: [song]) }
        // Keep the exact requested song ID even when the compilation's ID differs.
        tracks[index] = .song(song)
        return Self(queue: Queue(for: tracks, startingAt: tracks[index]))
    }

    private static func allTracks(_ record: Album) async -> [Track] {
        var page = record.tracks
        if page == nil { page = try? await record.with([.tracks]).tracks }
        var tracks = Array(page ?? [])
        while let current = page, current.hasNextBatch, !Task.isCancelled {
            page = try? await current.nextBatch()
            if let next = page { tracks.append(contentsOf: next) }
        }
        return tracks
    }

    func appendFollowUp(to queue: Queue) async {
        guard let follow, !Task.isCancelled else { return }
        if !artistOnly, let station = try? await follow.with([.station]).station, !Task.isCancelled {
            do {
                try await queue.insert(station, position: .tail)
                return
            } catch { /* A station may be unavailable. Try the artist. */ }
        }
        guard !Task.isCancelled, let artist = try? await follow.with([.artists]).artists?.first,
              let songs = try? await artist.with([.topSongs]).topSongs, !Task.isCancelled else { return }
        let others = songs.filter { $0.id != follow.id }.prefix(25)
        if !others.isEmpty { try? await queue.insert(others, position: .tail) }
    }
}
