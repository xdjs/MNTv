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

        if kind == "song" {
            DispatchQueue.main.async {
                self.player.setQueue(with: MPMusicPlayerStoreQueueDescriptor(storeIDs: [id]))
                self.player.prepareToPlay { error in
                    if let error { call.reject("Apple Music couldn't play this song: \(error.localizedDescription)"); return }
                    self.player.play()
                    call.resolve()
                }
            }
            return
        }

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

    /// "Recently played" plus Apple's personal recommendations, shaped like
    /// the Spotify plugin's sections so home renders both the same way.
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
                var recent = MusicRecentlyPlayedContainerRequest()
                recent.limit = 12
                let items = try await recent.response().items
                let mapped = items.compactMap { self.describe($0) }
                if !mapped.isEmpty { sections.append(["title": "Recently played", "uri": "apple:recent", "items": mapped]) }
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
