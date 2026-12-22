// PROTOTYPE — native Apple Music bridge for the MNTV iOS shell.
//
// Music plays in the Apple Music app (the system player), the way Spotify
// songs play in Spotify: it keeps going when MNTV closes, and MNTV follows
// whatever is playing.
//
// Two layers, so the basics work even before the MusicKit app service is
// enabled for this app ID:
//   - Playback, controls and "now playing" use MPMusicPlayerController
//     (needs only the listener's permission).
//   - "Recently played" and Apple's picks use MusicKit's personal requests,
//     which also need the MusicKit service on the app ID.
//
// JS surface (see src/lib/native/appleMusic.ts):
//   getStatus, authorize, play, pause, resume, skipNext, skipPrevious,
//   seek, getState, getRecommended
// Events: "playerState"

import Foundation
import UIKit
import StoreKit
import MediaPlayer
import MusicKit
import Capacitor

@objc(AppleMusicPlugin)
public class AppleMusicPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AppleMusicPlugin"
    public let jsName = "AppleMusic"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authorize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "skipNext", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "skipPrevious", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "seek", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getRecommended", returnType: CAPPluginReturnPromise),
    ]

    private let player = MPMusicPlayerController.systemMusicPlayer
    private var observing = false
    private var playRequest = 0                           // the latest queue asked for; main thread only
    private var hadItem = false
    private var artCache: [String: String] = [:]          // store id → art URL / data URL
    private var containers: [String: Any] = [:]           // "apple:album:…" → MusicKit item, for play()

    override public func load() {
        NotificationCenter.default.addObserver(self, selector: #selector(appDidBecomeActive),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
        if MusicAuthorization.currentStatus == .authorized { startObserving() }
    }

    // MARK: - Permission and account

    @objc func getStatus(_ call: CAPPluginCall) {
        let status = Self.statusName(MusicAuthorization.currentStatus)
        guard MusicAuthorization.currentStatus == .authorized else {
            call.resolve(["status": status, "canPlay": false])
            return
        }
        Self.accountInfo { canPlay, storefront in
            var out: [String: Any] = ["status": status, "canPlay": canPlay]
            if let storefront { out["storefront"] = storefront }
            call.resolve(out)
        }
    }

    @objc func authorize(_ call: CAPPluginCall) {
        Task {
            let result = await MusicAuthorization.request()
            if result == .authorized { DispatchQueue.main.async { self.startObserving() } }
            guard result == .authorized else {
                call.resolve(["status": Self.statusName(result), "canPlay": false])
                return
            }
            Self.accountInfo { canPlay, storefront in
                var out: [String: Any] = ["status": "authorized", "canPlay": canPlay]
                if let storefront { out["storefront"] = storefront }
                call.resolve(out)
            }
        }
    }

    /// Whether this account can play the catalog (an Apple Music subscription),
    /// and its storefront country code. StoreKit, so no developer token needed.
    private static func accountInfo(_ done: @escaping (Bool, String?) -> Void) {
        let controller = SKCloudServiceController()
        controller.requestCapabilities { caps, _ in
            let canPlay = caps.contains(.musicCatalogPlayback)
            controller.requestStorefrontCountryCode { code, _ in
                done(canPlay, code?.lowercased())
            }
        }
    }

    private static func statusName(_ s: MusicAuthorization.Status) -> String {
        switch s {
        case .authorized: return "authorized"
        case .denied: return "denied"
        case .restricted: return "restricted"
        case .notDetermined: return "notDetermined"
        @unknown default: return "unknown"
        }
    }

    // MARK: - Playback

    /// uri: apple:song:<id>, or a container from getRecommended
    /// (apple:album:<id>, apple:playlist:<id>, apple:station:<id>).
    @objc func play(_ call: CAPPluginCall) {
        guard let uri = call.getString("uri") else { call.reject("uri required"); return }
        let parts = uri.split(separator: ":").map(String.init)
        guard parts.count == 3, parts[0] == "apple" else { call.reject("not an Apple Music uri"); return }
        let (kind, id) = (parts[1], parts[2])
        let then = call.getString("then") ?? "similar"
        let from = call.getString("album") ?? ""

        if kind == "song" {
            DispatchQueue.main.async {
                self.playRequest += 1
                let request = self.playRequest
                self.player.setQueue(with: MPMusicPlayerStoreQueueDescriptor(storeIDs: [id]))
                self.player.prepareToPlay { error in
                    DispatchQueue.main.async {
                        // A newer pick replaced this one: it reports for itself.
                        guard request == self.playRequest else { call.resolve(); return }
                        guard let error else {
                            self.player.play()
                            call.resolve()
                            self.continueAfter(id, request, then, from)
                            return
                        }
                        // The player often reports a loading error for a song that then
                        // plays. Believe it only if the song is not there a moment later.
                        self.player.play()
                        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                            if request != self.playRequest || self.player.nowPlayingItem?.playbackStoreID == id {
                                call.resolve()
                                if request == self.playRequest { self.continueAfter(id, request, then, from) }
                            } else {
                                call.reject("Apple Music couldn't play this song: \(error.localizedDescription)")
                            }
                        }
                    }
                }
            }
            return
        }
        // Any other queue replaces a picked song and what would have followed it.
        DispatchQueue.main.async { self.playRequest += 1 }

        // Albums, playlists and stations go through MusicKit's system player.
        Task {
            do {
                let queuePlayer = SystemMusicPlayer.shared
                if let album = containers[uri] as? Album { queuePlayer.queue = [album] }
                else if let playlist = containers[uri] as? Playlist { queuePlayer.queue = [playlist] }
                else if let station = containers[uri] as? Station { queuePlayer.queue = [station] }
                else if kind == "album",
                        let album = try await MusicCatalogResourceRequest<Album>(matching: \.id, equalTo: MusicItemID(id)).response().items.first {
                    queuePlayer.queue = [album]
                } else if kind == "playlist",
                          let playlist = try await MusicCatalogResourceRequest<Playlist>(matching: \.id, equalTo: MusicItemID(id)).response().items.first {
                    queuePlayer.queue = [playlist]
                } else {
                    call.reject("Couldn't find that in Apple Music")
                    return
                }
                try await queuePlayer.play()
                call.resolve()
            } catch {
                call.reject("Apple Music couldn't play this: \(error.localizedDescription)")
            }
        }
    }

    /// A song picked on its own is followed by more music, the way Apple Music's autoplay
    /// does. `then` says what: "artist" (picked on an artist's page) more by that artist,
    /// "album" the rest of its album (`from`, the album it was picked on, when the page named
    /// one), otherwise its station, or more by the artist without one.
    private func continueAfter(_ id: String, _ request: Int, _ then: String, _ from: String) {
        Task {
            do {
                var songRequest = MusicCatalogResourceRequest<Song>(matching: \.id, equalTo: MusicItemID(id))
                songRequest.properties = [.station, .artists, .albums]
                guard let song = try await songRequest.response().items.first else { return }
                guard await MainActor.run(body: { request == self.playRequest }) else { return }
                var more: [String] = []
                if then == "album" {
                    // The album the listener picked it from, when the page named one: Apple
                    // files a song under one album, often not the compilation it was picked on,
                    // and the song has another ID there, so it is found by title too.
                    var album = from.isEmpty ? nil : try await MusicCatalogResourceRequest<Album>(
                        matching: \.id, equalTo: MusicItemID(from)).response().items.first
                    if album == nil { album = song.albums?.first }
                    let tracks = Array(try await album?.with([.tracks]).tracks ?? [])
                    let at = tracks.firstIndex { $0.id.rawValue == id }
                        ?? tracks.firstIndex { $0.title.caseInsensitiveCompare(song.title) == .orderedSame }
                    if let at { more = tracks[(at + 1)...].map { $0.id.rawValue } }
                } else if then != "artist", let station = song.station {
                    do {
                        try await SystemMusicPlayer.shared.queue.insert(station, position: .tail)
                        return
                    } catch {}
                }
                if more.isEmpty, then != "album", let artist = try await song.artists?.first?.with([.topSongs]) {
                    more = Array((artist.topSongs ?? []).map { $0.id.rawValue }.filter { $0 != id }.prefix(25))
                }
                guard !more.isEmpty else { return }
                let ids = more
                await MainActor.run {
                    guard request == self.playRequest else { return }
                    self.player.append(MPMusicPlayerStoreQueueDescriptor(storeIDs: ids))
                }
            } catch {}
        }
    }

    @objc func pause(_ call: CAPPluginCall) { DispatchQueue.main.async { self.player.pause(); call.resolve() } }
    @objc func resume(_ call: CAPPluginCall) { DispatchQueue.main.async { self.player.play(); call.resolve() } }
    @objc func skipNext(_ call: CAPPluginCall) { DispatchQueue.main.async { self.player.skipToNextItem(); call.resolve() } }
    @objc func skipPrevious(_ call: CAPPluginCall) { DispatchQueue.main.async { self.player.skipToPreviousItem(); call.resolve() } }

    @objc func seek(_ call: CAPPluginCall) {
        let ms = call.getDouble("positionMs") ?? 0
        DispatchQueue.main.async {
            self.player.currentPlaybackTime = ms / 1000
            call.resolve()
            self.emitState()
        }
    }

    @objc func getState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var out: [String: Any] = ["status": Self.statusName(MusicAuthorization.currentStatus)]
            if let state = self.currentState() { out["state"] = state }
            call.resolve(out)
        }
    }

    // MARK: - Now playing

    private func startObserving() {
        guard !observing else { return }
        observing = true
        player.beginGeneratingPlaybackNotifications()
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(playerChanged),
                           name: .MPMusicPlayerControllerNowPlayingItemDidChange, object: player)
        center.addObserver(self, selector: #selector(playerChanged),
                           name: .MPMusicPlayerControllerPlaybackStateDidChange, object: player)
        emitState()
    }

    @objc private func playerChanged() { emitState() }

    @objc private func appDidBecomeActive() {
        // The system player doesn't notify while MNTV is in the background.
        if MusicAuthorization.currentStatus == .authorized { startObserving(); emitState() }
    }

    private func emitState() {
        DispatchQueue.main.async {
            guard let state = self.currentState() else {
                // A cleared queue must retire the last song in both Home and Listen.
                // An empty player on startup has no previous credit to retire.
                guard self.hadItem else { return }
                self.hadItem = false
                self.notifyListeners("playerState", data: [
                    "id": "", "uri": "", "title": "", "artist": "", "album": "",
                    "durationMs": 0, "positionMs": 0, "isPaused": true,
                    "receivedAt": Date().timeIntervalSince1970 * 1000
                ])
                return
            }
            self.hadItem = true
            self.notifyListeners("playerState", data: state)
            // Art for catalog songs often isn't on the media item: look it up once.
            if state["albumArt"] == nil, let id = state["id"] as? String,
               !id.isEmpty, id != "0", self.artCache[id] == nil {
                self.lookUpArt(id)
            }
        }
    }

    private func currentState() -> [String: Any]? {
        guard let item = player.nowPlayingItem else { return nil }
        let id = item.playbackStoreID
        var state: [String: Any] = [
            "id": id,
            "uri": id.isEmpty || id == "0" ? "" : "apple:song:\(id)",
            "title": item.title ?? "",
            "artist": item.artist ?? "",
            "album": item.albumTitle ?? "",
            "durationMs": item.playbackDuration * 1000,
            "positionMs": player.currentPlaybackTime.isFinite ? player.currentPlaybackTime * 1000 : 0,
            "isPaused": player.playbackState != .playing,
            "receivedAt": Date().timeIntervalSince1970 * 1000,
        ]
        if let art = artCache[id] {
            state["albumArt"] = art
        } else if let image = item.artwork?.image(at: CGSize(width: 300, height: 300)),
                  let jpeg = image.jpegData(compressionQuality: 0.8) {
            let dataUrl = "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
            artCache[id] = dataUrl
            state["albumArt"] = dataUrl
        }
        return state
    }

    private func lookUpArt(_ id: String) {
        artCache[id] = ""   // one attempt per song
        Task {
            guard let song = try? await MusicCatalogResourceRequest<Song>(matching: \.id, equalTo: MusicItemID(id)).response().items.first,
                  let url = song.artwork?.url(width: 300, height: 300) else { return }
            DispatchQueue.main.async {
                self.artCache[id] = url.absoluteString
                self.emitState()
            }
        }
    }

    // MARK: - Home rows

    /// The listener's recent songs, heavy rotation and recent albums, then
    /// Apple's personal recommendations, shaped like the Spotify plugin's
    /// sections so home renders both the same way.
    /// Prefer Apple’s personalized rows. Use local songs if no recent containers are available.
    @objc func getRecommended(_ call: CAPPluginCall) {
        guard MusicAuthorization.currentStatus == .authorized else {
            call.resolve(["sections": []])
            return
        }
        Task {
            var sections: [[String: Any]] = []
            var errors: [String] = []
            do {
                var recentSongs = MusicRecentlyPlayedRequest<Song>()
                recentSongs.limit = 20
                var seen = Set<String>()
                let mapped: [[String: Any]] = try await recentSongs.response().items.compactMap { song in
                    // Only catalog songs: an uploaded or matched library song has no catalog ID to look up or play.
                    let id = song.id.rawValue
                    guard !id.isEmpty, id.allSatisfy(\.isNumber), seen.insert(id).inserted else { return nil }
                    var out = self.entry(title: song.title, subtitle: song.artistName, uri: "apple:song:\(id)", art: song.artwork)
                    out["container"] = false
                    return out
                }
                if !mapped.isEmpty { sections.append(["title": "Recently played songs", "uri": "apple:recent-songs", "items": mapped]) }
            } catch {
                print("[AppleMusic] recent songs failed:", error)
                errors.append("recentSongs: \(error)")
            }
            do {
                let url = URL(string: "https://api.music.apple.com/v1/me/history/heavy-rotation?limit=10")!
                let data = try await MusicDataRequest(urlRequest: URLRequest(url: url)).response().data
                let mapped = Self.heavyRotation(data)
                if !mapped.isEmpty { sections.append(["title": "On heavy rotation", "uri": "apple:heavy-rotation", "items": mapped]) }
            } catch {
                print("[AppleMusic] heavy rotation failed:", error)
                errors.append("heavy: \(error)")
            }
            do {
                var recent = MusicRecentlyPlayedContainerRequest()
                recent.limit = 12
                let items = try await recent.response().items
                let mapped = items.compactMap { self.describe($0) }
                if !mapped.isEmpty { sections.append(["title": "Recently played albums", "uri": "apple:recent", "items": mapped]) }
            } catch {
                print("[AppleMusic] recently played failed:", error)
                errors.append("recent: \(error)")
            }
            if sections.isEmpty, let row = await Task.detached(priority: .utility, operation: {
                AppleLibraryRow.load()
            }).value {
                sections.append(row)
            }
            do {
                let recs = try await MusicPersonalRecommendationsRequest().response().recommendations
                for rec in recs.prefix(8) {
                    let mapped = rec.items.prefix(12).compactMap { self.describe($0) }
                    guard !mapped.isEmpty else { continue }
                    sections.append(["title": rec.title ?? "For you", "uri": "apple:rec:\(rec.id.rawValue)", "items": mapped])
                }
            } catch {
                print("[AppleMusic] recommendations failed:", error)
                errors.append("recs: \(error)")
            }
            call.resolve(["sections": sections, "errors": errors])
        }
    }

    /// Apple's heavy rotation: the catalog albums and playlists the listener plays most.
    /// Library playlists and stations are left out: `play` finds these two by catalog ID.
    static func heavyRotation(_ data: Data) -> [[String: Any]] {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let rows = root["data"] as? [[String: Any]] else { return [] }
        return rows.compactMap { row in
            guard let id = row["id"] as? String, let type = row["type"] as? String,
                  let attributes = row["attributes"] as? [String: Any],
                  let name = attributes["name"] as? String else { return nil }
            let album = type == "albums" && !id.isEmpty && id.allSatisfy(\.isNumber)
            guard album || (type == "playlists" && id.hasPrefix("pl.")) else { return nil }
            var out: [String: Any] = [
                "title": name,
                "subtitle": (attributes[album ? "artistName" : "curatorName"] as? String) ?? (album ? "" : "Playlist"),
                "uri": "apple:\(album ? "album" : "playlist"):\(id)", "playable": true, "container": true,
            ]
            if let template = (attributes["artwork"] as? [String: Any])?["url"] as? String {
                out["image"] = template.replacingOccurrences(of: "{w}", with: "300")
                    .replacingOccurrences(of: "{h}", with: "300").replacingOccurrences(of: "{f}", with: "jpg")
            }
            return out
        }
    }

    private func describe(_ item: RecentlyPlayedMusicItem) -> [String: Any]? {
        switch item {
        case .album(let a): return describeAlbum(a)
        case .playlist(let p): return describePlaylist(p)
        case .station(let s): return describeStation(s)
        @unknown default: return nil
        }
    }

    private func describe(_ item: MusicPersonalRecommendation.Item) -> [String: Any]? {
        switch item {
        case .album(let a): return describeAlbum(a)
        case .playlist(let p): return describePlaylist(p)
        case .station(let s): return describeStation(s)
        @unknown default: return nil
        }
    }

    private func describeAlbum(_ a: Album) -> [String: Any] {
        let uri = "apple:album:\(a.id.rawValue)"
        containers[uri] = a
        return entry(title: a.title, subtitle: a.artistName, uri: uri, art: a.artwork)
    }

    private func describePlaylist(_ p: Playlist) -> [String: Any] {
        let uri = "apple:playlist:\(p.id.rawValue)"
        containers[uri] = p
        return entry(title: p.name, subtitle: p.curatorName ?? "Playlist", uri: uri, art: p.artwork)
    }

    private func describeStation(_ s: Station) -> [String: Any] {
        let uri = "apple:station:\(s.id.rawValue)"
        containers[uri] = s
        return entry(title: s.name, subtitle: "Station", uri: uri, art: s.artwork)
    }

    private func entry(title: String, subtitle: String, uri: String, art: Artwork?) -> [String: Any] {
        var out: [String: Any] = ["title": title, "subtitle": subtitle, "uri": uri, "playable": true, "container": true]
        if let url = art?.url(width: 300, height: 300) { out["image"] = url.absoluteString }
        return out
    }
}
