import Foundation

@main
enum SpotifyRedirectTests {
    static func main() {
        let target = URL(string: "mntv-proto://spotify-callback")!
        let sample = target.absoluteString
        for suffix in ["", "?error=cancelled", "#result=sample"] {
            precondition(SpotifyRedirect.matches(URL(string: sample + suffix)!, target))
        }
        let wrong = ["other://spotify-callback", "mntv-proto://elsewhere", "mntv-proto://name@spotify-callback",
                     sample + ":99", sample + "/another", sample + ".invalid", sample + "/%2F"]
        for url in wrong { precondition(!SpotifyRedirect.matches(URL(string: url)!, target)) }
        print("Only the configured Spotify callback accepts authorization results")
    }
}
