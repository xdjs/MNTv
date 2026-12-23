import Foundation

enum SpotifyRedirect {
    /// Compare the registered destination before asking the SDK for the result.
    /// Credentials and return parameters never go to the web view or logs.
    static func matches(_ url: URL, _ target: URL) -> Bool {
        guard let actual = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let expected = URLComponents(url: target, resolvingAgainstBaseURL: false) else { return false }
        // Spotify on iOS can add a single slash to a callback registered without a path.
        let pathMatches = actual.percentEncodedPath == expected.percentEncodedPath ||
            (expected.percentEncodedPath.isEmpty && actual.percentEncodedPath == "/")
        return actual.scheme == expected.scheme && actual.percentEncodedHost == expected.percentEncodedHost &&
            pathMatches && actual.port == expected.port &&
            actual.user == nil && actual.password == nil
    }

    private static let key = "mntv.spotify.appRemoteToken"

    static var saved: String? {
        get {
            guard let value = UserDefaults.standard.string(forKey: key), !value.isEmpty else { return nil }
            return value
        }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }
}
