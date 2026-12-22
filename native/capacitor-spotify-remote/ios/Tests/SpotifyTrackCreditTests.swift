import Foundation

// Offline checks, runnable with swiftc alongside SpotifyTrackCredit.swift.
@main
enum SpotifyTrackCreditTests {
    static func main() throws {
        let id = String(repeating: "B", count: 22)
        let uri = "spotify:track:" + id
        let state: [String: Any] = ["uri": uri, "isAd": false, "isEpisode": false]
        precondition(SpotifyTrackCredit.matches(uri, state))
        precondition(!SpotifyTrackCredit.matches(uri, nil))
        for invalid in ["spotify:track:../../whatever", "spotify:episode:" + id,
                        "spotify:track:" + id + "?", "spotify:track:" + id + "\n"] {
            var other = state
            other["uri"] = invalid
            precondition(!SpotifyTrackCredit.matches(invalid, other))
            precondition(!SpotifyTrackCredit.matches(invalid, state))
        }
        for key in ["isAd", "isEpisode"] {
            var other = state
            other[key] = true
            precondition(!SpotifyTrackCredit.matches(uri, other))
        }
        let artist = ["id": "artist", "name": "Name", "private": "ignored"]
        let json: [String: Any] = ["id": id, "name": "Name", "type": "track",
            "album": ["name": "Debut"], "artists": [artist], "accessToken": "ignored"]
        let data = try JSONSerialization.data(withJSONObject: json)
        let reply = try SpotifyTrackCredit.fields(data, uri)
        precondition(reply?["name"] as? String == "Name")
        let copy = try JSONSerialization.data(withJSONObject: reply ?? [:])
        precondition(!String(decoding: copy, as: UTF8.self).contains("ignored"))
        let wrong = try SpotifyTrackCredit.fields(data, uri + "a")
        precondition(wrong == nil)
        print("Spotify track identity and response checks passed")
    }
}
