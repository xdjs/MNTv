import Foundation

@main
enum AppleCatalogArtworkTests {
    static func main() {
        func artwork(_ url: String, _ id: String = "123") -> String? {
            let json = """
            {"data":[{"id":"\(id)","type":"songs","attributes":{"artwork":{"url":"\(url)"}}}]}
            """
            return AppleCatalogArtwork.url(Data(json.utf8), id: "123")
        }
        let valid = "https://is1-ssl.mzstatic.com/image/thumb/Music/cover/{w}x{h}bb.{f}"
        precondition(artwork(valid) == "https://is1-ssl.mzstatic.com/image/thumb/Music/cover/600x600bb.jpg")
        precondition(artwork(valid, "124") == nil)
        for bad in ["file:///private/track", "musickit://123", "http://a.mzstatic.com/a", "https://unrelated.test/x",
                    "https://a.mzstatic.com@unrelated.test/x", "https://a.mzstatic.com/{token}"] {
            precondition(artwork(bad) == nil)
        }
        precondition(AppleCatalogArtwork.url(Data("{}".utf8), id: "1") == nil)
        print("Apple covers match the active catalog song with renderable public artwork")
    }
}
