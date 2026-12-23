import Foundation

@main
enum SpotifyRedirectTests {
    static func main() {
        let target = URL(string: "mntv-proto://spotify-callback")!
        let sample = target.absoluteString
        for suffix in ["", "?error=cancelled", "#result=sample", "/", "/?error=cancelled", "/#result=sample"] {
            precondition(SpotifyRedirect.matches(URL(string: sample + suffix)!, target), "Expected Spotify root callback")
        }
        let wrong = ["other://spotify-callback", "mntv-proto://elsewhere", "mntv-proto://name@spotify-callback",
                     sample + ":99", sample + ":99/", sample + "/another", sample + ".invalid", sample + "/%2F",
                     sample + "//", sample + "/../", sample + "/.", sample + "/other/#result=sample",
                     "mntv-proto://name:pass@spotify-callback/"]
        for url in wrong { precondition(!SpotifyRedirect.matches(URL(string: url)!, target)) }
        let named = URL(string: sample + "/named")!
        precondition(SpotifyRedirect.matches(named, named))
        precondition(!SpotifyRedirect.matches(URL(string: sample + "/named/")!, named))
        precondition(!SpotifyRedirect.matches(URL(string: sample + "/")!, named))
        print("Only the configured Spotify callback accepts authorization results")
    }
}
