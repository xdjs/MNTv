import Foundation
import MusicKit

/// Queue artwork may be local to MusicKit. Request the web image for
/// this catalog song only, using Apple's authenticated catalog client.
enum AppleCatalogArtwork {
    static func fetch(_ id: String) async -> String? {
        guard !id.isEmpty, id != "0", id.allSatisfy({ $0.isASCII && $0.isNumber }),
              let store = try? await MusicDataRequest.currentCountryCode.lowercased(),
              store.count == 2, store.allSatisfy({ $0.isASCII && $0.isLetter }),
              let endpoint = URL(string: "https://api.music.apple.com/v1/catalog/\(store)/songs/\(id)"),
              let data = try? await MusicDataRequest(urlRequest: URLRequest(url: endpoint)).response().data
        else { return nil }
        return url(data, id: id)
    }

    static func url(_ data: Data, id: String) -> String? {
        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let rows = json["data"] as? [[String: Any]], rows.count == 1,
              let item = rows.first, item["id"] as? String == id, item["type"] as? String == "songs",
              let attributes = item["attributes"] as? [String: Any],
              let artwork = attributes["artwork"] as? [String: Any],
              let template = artwork["url"] as? String else { return nil }
        let image = template.replacingOccurrences(of: "{w}", with: "600")
            .replacingOccurrences(of: "{h}", with: "600").replacingOccurrences(of: "{f}", with: "jpg")
        guard !image.contains("{"), let url = URL(string: image),
              url.scheme == "https", url.host?.lowercased().hasSuffix(".mzstatic.com") == true,
              url.user == nil, url.password == nil else { return nil }
        return url.absoluteString
    }
}
