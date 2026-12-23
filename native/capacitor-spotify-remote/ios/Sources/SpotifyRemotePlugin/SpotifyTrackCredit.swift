import Foundation

/// Confine the App Remote credential to one Spotify host. Decode only
/// public recording fields. A missing or expired grant leaves playback alone.
enum SpotifyTrackCredit {
    private struct Track: Codable {
        struct Artist: Codable { let id: String; let name: String }
        struct Album: Codable { let name: String }
        let id: String
        let type: String
        let name: String
        let artists: [Artist]
        let album: Album
    }

    static func matches(_ uri: String, _ state: [String: Any]?) -> Bool {
        guard state?["isAd"] as? Bool == false, state?["isEpisode"] as? Bool == false,
              state?["uri"] as? String == uri, uri.hasPrefix("spotify:track:") else { return false }
        let id = uri.dropFirst("spotify:track:".count)
        return id.utf8.count == 22 && id.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) }
    }

    static func fields(_ data: Data, _ uri: String) throws -> [String: Any]? {
        let row = try JSONDecoder().decode(Track.self, from: data)
        guard row.type == "track", uri == "spotify:track:" + row.id, !row.artists.isEmpty else { return nil }
        return try JSONSerialization.jsonObject(with: JSONEncoder().encode(row)) as? [String: Any]
    }

    static func read(_ uri: String, token: String) async throws -> [String: Any]? {
        guard let url = URL(string: "https://api.spotify.com/v1/tracks/" + uri.suffix(22)) else { return nil }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 3)
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        let session = URLSession(configuration: .ephemeral)
        defer { session.invalidateAndCancel() }
        let (data, response) = try await session.data(for: request, delegate: NoRedirect())
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { return ["unavailable": true] }
        return try fields(data, uri)
    }

    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask,
                        willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest,
                        completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }
}
