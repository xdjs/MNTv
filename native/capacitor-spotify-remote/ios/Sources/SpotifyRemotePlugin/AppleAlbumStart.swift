/// A compilation may file the same recording under a different song ID.
/// Never jump from a name match into a different version of the song.
struct AppleAlbumStart {
    let id: String
    let isrc: String?

    func position(in tracks: [Self]) -> Int? {
        if let exact = tracks.firstIndex(where: { $0.id == id }) { return exact }
        guard let isrc, !isrc.isEmpty else { return nil }
        let matches = tracks.indices.filter { tracks[$0].isrc == isrc }
        return matches.count == 1 ? matches.first : nil
    }
}
