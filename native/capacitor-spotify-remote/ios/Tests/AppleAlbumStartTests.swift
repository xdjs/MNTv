import Foundation

@main
enum AppleAlbumStartTests {
    static func main() {
        let tracks = [("4", "A"), ("6", "B"), ("9", "A")]
        let keys = tracks.map { AppleAlbumStart(id: $0.0, isrc: $0.1) }
        precondition(AppleAlbumStart(id: "9", isrc: "A").position(in: keys) == 2)
        precondition(AppleAlbumStart(id: "5", isrc: "B").position(in: keys) == 1)
        precondition(AppleAlbumStart(id: "5", isrc: "A").position(in: keys) == nil)
        precondition(AppleAlbumStart(id: "5", isrc: nil).position(in: keys) == nil)
        precondition(AppleAlbumStart(id: "5", isrc: "").position(in: []) == nil)
        print("Album position checks passed for exact, alternate, ambiguous and absent credits")
    }
}
