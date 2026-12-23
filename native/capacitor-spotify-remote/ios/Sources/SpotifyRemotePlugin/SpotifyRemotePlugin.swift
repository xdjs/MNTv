// App Remote bridge for the iOS shell. See src/lib/native/spotifyRemote.ts.

import Foundation
import UIKit
import StoreKit
import Capacitor
import SpotifyiOS

@objc(SpotifyRemotePlugin)
public class SpotifyRemotePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SpotifyRemotePlugin"
    public let jsName = "SpotifyRemote"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "configure", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "isSpotifyInstalled", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "skipNext", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "skipPrevious", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "seek", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getTrackCredit", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openInSpotify", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showGetSpotify", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getRecommended", returnType: CAPPluginReturnPromise),
    ]

    private var appRemote: SPTAppRemote?
    private var session: SpotifyRemoteSession?
    private var lastState: [String: Any]?
    private var artCache: [String: String] = [:]   // album URI → data: URL
    private var canPlayOnDemand: Bool?
    private var redirect: URL?

    override public func load() {
        NotificationCenter.default.addObserver(self, selector: #selector(handleOpenURL(_:)),
                                               name: .capacitorOpenURL, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(appWillResignActive),
                                               name: UIApplication.willResignActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(appDidBecomeActive),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    @objc func configure(_ call: CAPPluginCall) {
        guard let clientId = call.getString("clientId"),
              let redirect = call.getString("redirectUri"),
              let redirectURL = URL(string: redirect) else {
            call.reject("clientId and redirectUri are required")
            return
        }
        DispatchQueue.main.async {
            self.redirect = redirectURL
            if self.appRemote == nil {
                let config = SPTConfiguration(clientID: clientId, redirectURL: redirectURL)
                let remote = SPTAppRemote(configuration: config, logLevel: .info)
                self.session = SpotifyRemoteSession(remote, status: { [weak self] in self?.connectionChanged($0) },
                                                   state: { [weak self] in self?.didChange($0) })
                remote.connectionParameters.accessToken = SpotifyRedirect.saved
                self.appRemote = remote
            }
            let hasToken = self.appRemote?.connectionParameters.accessToken != nil
            // A running Spotify app can reconnect quietly.
            if hasToken { self.session?.enable() }
            call.resolve(["hasToken": hasToken, "installed": self.spotifyInstalled()])
        }
    }

    @objc func isSpotifyInstalled(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["installed": self.spotifyInstalled()]) }
    }

    /// Connected playback stays in MNTV. Otherwise Spotify handles approval and redirects.
    @objc func play(_ call: CAPPluginCall) {
        let uri = call.getString("uri") ?? ""
        DispatchQueue.main.async {
            guard let remote = self.appRemote else { call.reject("not configured"); return }
            if remote.isConnected, let player = remote.playerAPI {
                player.play(uri) { _, error in
                    if let error = error { call.reject(error.localizedDescription) }
                    else { self.session?.refresh(); call.resolve(["switchedApp": false]) }
                }
                return
            }
            guard self.spotifyInstalled() else {
                call.resolve(["switchedApp": false, "notInstalled": true])
                return
            }
            self.session?.authorize(uri) { success in
                call.resolve(["switchedApp": success])
            }
        }
    }

    @objc func pause(_ call: CAPPluginCall) { withPlayer(call) { $0.pause(self.done(call)) } }
    @objc func resume(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let remote = self.appRemote else { call.reject("not configured"); return }
            if remote.isConnected, let player = remote.playerAPI {
                player.resume(self.done(call))
            } else {
                // Spotify suspended in the background: an app switch is the
                // only way to wake it (documented SDK limitation).
                self.session?.authorize("") { ok in call.resolve(["switchedApp": ok]) }
            }
        }
    }
    @objc func skipNext(_ call: CAPPluginCall) { withPlayer(call) { $0.skip(toNext: self.done(call)) } }
    @objc func skipPrevious(_ call: CAPPluginCall) { withPlayer(call) { $0.skip(toPrevious: self.done(call)) } }
    @objc func seek(_ call: CAPPluginCall) {
        let ms = call.getInt("positionMs") ?? 0
        withPlayer(call) { $0.seek(toPosition: ms, callback: self.done(call)) }
    }

    @objc func getTrackCredit(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let uri = call.getString("uri"), let remote = self.appRemote, remote.isConnected,
                  SpotifyTrackCredit.matches(uri, self.lastState),
                  let token = remote.connectionParameters.accessToken, !token.isEmpty,
                  let track = try? await SpotifyTrackCredit.read(uri, token: token),
                  remote.isConnected, SpotifyTrackCredit.matches(uri, self.lastState)
            else { call.resolve(); return }
            call.resolve(track)
        }
    }

    @objc func getState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var out: [String: Any] = [
                "connected": self.appRemote?.isConnected ?? false,
                "installed": self.spotifyInstalled(),
            ]
            if self.appRemote?.isConnected == true, let s = self.lastState { out["state"] = s }
            if let c = self.canPlayOnDemand { out["canPlayOnDemand"] = c }
            call.resolve(out)
        }
    }

    @objc func openInSpotify(_ call: CAPPluginCall) {
        let uri = call.getString("uri") ?? "spotify:"
        DispatchQueue.main.async {
            guard let url = URL(string: uri) else { call.reject("bad uri"); return }
            UIApplication.shared.open(url) { ok in call.resolve(["opened": ok]) }
        }
    }

    /// App Store sheet over MNTV, so the listener never leaves the app.
    @objc func showGetSpotify(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else { call.reject("no view controller"); return }
            let store = SKStoreProductViewController()
            store.loadProduct(withParameters: [SKStoreProductParameterITunesItemIdentifier: SPTAppRemote.spotifyItunesItemIdentifier()]) { _, _ in }
            presenter.present(store, animated: true)
            call.resolve()
        }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.session?.stop()
            call.resolve()
        }
    }

    // MARK: - Redirect from the Spotify app

    @objc private func handleOpenURL(_ note: Notification) {
        guard let obj = note.object as? [String: Any], let url = obj["url"] as? URL,
              let redirect, url.scheme == redirect.scheme, let remote = appRemote else { return }
        guard SpotifyRedirect.matches(url, redirect) else {
            NSLog("[SpotifyRemote] Rejected unexpected callback destination")
            return
        }
        let params = remote.authorizationParameters(from: url)
        let token = params?[SPTAppRemoteAccessTokenKey]
        NSLog(token?.isEmpty == false ? "[SpotifyRemote] Authorization received" : "[SpotifyRemote] Authorization failed")
        session?.returned(token: token)
    }

    @objc private func appWillResignActive() { session?.suspend() }
    @objc private func appDidBecomeActive() {
        DispatchQueue.main.async { self.session?.foreground() }
    }

    private func connectionChanged(_ status: String) {
        if status != "connected" {
            lastState = nil
            canPlayOnDemand = nil
        }
        notifyListeners("connection", data: ["status": status])
        guard status == "connected" else { return }
        appRemote?.userAPI?.fetchCapabilities { result, _ in
            if let caps = result as? SPTAppRemoteUserCapabilities {
                self.canPlayOnDemand = caps.canPlayOnDemand
                self.notifyListeners("capabilities", data: ["canPlayOnDemand": caps.canPlayOnDemand])
            }
        }
    }

    private func didChange(_ state: SPTAppRemotePlayerState) {
        let track = state.track
        let albumUri = track.album.uri
        var payload: [String: Any] = [
            "uri": track.uri,
            "title": track.name,
            "artist": track.artist.name,
            "artistUri": track.artist.uri,
            "album": track.album.name,
            "albumUri": albumUri,
            "durationMs": track.duration,
            "positionMs": state.playbackPosition,
            "isPaused": state.isPaused,
            "isAd": track.isAdvertisement,
            "isEpisode": track.isEpisode,
            "contextTitle": state.contextTitle,
            "canSeek": state.playbackRestrictions.canSeek,
            "canSkipNext": state.playbackRestrictions.canSkipNext,
            "receivedAt": Date().timeIntervalSince1970 * 1000,
        ]
        if let art = artCache[albumUri] { payload["albumArt"] = art }
        lastState = payload
        notifyListeners("playerState", data: payload)

        guard artCache[albumUri] == nil, let images = appRemote?.imageAPI else { return }
        images.fetchImage(forItem: track, with: CGSize(width: 640, height: 640)) { result, _ in
            guard let image = result as? UIImage, let jpeg = image.jpegData(compressionQuality: 0.85) else { return }
            let dataUrl = "data:image/jpeg;base64," + jpeg.base64EncodedString()
            self.artCache[albumUri] = dataUrl
            if var latest = self.lastState, latest["albumUri"] as? String == albumUri {
                latest["albumArt"] = dataUrl
                self.lastState = latest
                self.notifyListeners("playerState", data: latest)
            }
        }
    }

    // MARK: - Recommended content (what Spotify's own home shows)

    /// Spotify's recommended sections for this listener (recently played,
    /// mixes, ...), as the Spotify app reports them. Needs a live connection.
    @objc func getRecommended(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let remote = self.appRemote, remote.isConnected, let content = remote.contentAPI else {
                call.reject("not connected"); return
            }
            content.fetchRecommendedContentItems(forType: SPTAppRemoteContentTypeDefault, flattenContainers: false) { result, error in
                if let error = error { call.reject(error.localizedDescription); return }
                let roots = (result as? [SPTAppRemoteContentItem]) ?? []
                NSLog("[SpotifyRemote] recommended: \(roots.count) root items")
                let group = DispatchGroup()
                var sections: [[String: Any]] = Array(repeating: [:], count: min(roots.count, 12))
                for (i, root) in roots.prefix(12).enumerated() {
                    sections[i] = ["title": root.title ?? "", "uri": root.uri, "items": []]
                    let fill: ([SPTAppRemoteContentItem]) -> Void = { children in
                        let items = children.prefix(12).map { self.describe($0) }
                        sections[i]["items"] = items
                        for (j, child) in children.prefix(12).enumerated() {
                            group.enter()
                            remote.imageAPI?.fetchImage(forItem: child, with: CGSize(width: 300, height: 300)) { img, _ in
                                if let image = img as? UIImage, let jpeg = image.jpegData(compressionQuality: 0.8),
                                   var list = sections[i]["items"] as? [[String: Any]], j < list.count {
                                    list[j]["image"] = "data:image/jpeg;base64," + jpeg.base64EncodedString()
                                    sections[i]["items"] = list
                                }
                                group.leave()
                            }
                        }
                    }
                    if root.isContainer, let children = root.children, !children.isEmpty {
                        fill(children)
                    } else if root.isContainer {
                        group.enter()
                        content.fetchChildren(of: root) { kids, _ in
                            fill((kids as? [SPTAppRemoteContentItem]) ?? [])
                            group.leave()
                        }
                    } else {
                        sections[i]["items"] = [self.describe(root)]
                    }
                }
                group.notify(queue: .main) { call.resolve(["sections": sections]) }
            }
        }
    }

    private func describe(_ item: SPTAppRemoteContentItem) -> [String: Any] {
        return ["title": item.title ?? "", "subtitle": item.subtitle ?? "", "uri": item.uri,
                "playable": item.isPlayable, "container": item.isContainer]
    }

    // MARK: - Helpers

    private func spotifyInstalled() -> Bool {
        guard let url = URL(string: "spotify:") else { return false }
        return UIApplication.shared.canOpenURL(url)
    }

    private func withPlayer(_ call: CAPPluginCall, _ body: @escaping (SPTAppRemotePlayerAPI) -> Void) {
        DispatchQueue.main.async {
            guard let player = self.appRemote?.playerAPI, self.appRemote?.isConnected == true else {
                call.reject("not connected")
                return
            }
            body(player)
        }
    }

    private func done(_ call: CAPPluginCall) -> SPTAppRemoteCallback {
        return { _, error in
            if let error = error { call.reject(error.localizedDescription) } else { self.session?.refresh(); call.resolve() }
        }
    }
}
