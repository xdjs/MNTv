// PROTOTYPE — Spotify App Remote bridge for the MNTV iOS shell.
//
// The web app talks to the Spotify app on the phone through this plugin.
// There is no Spotify login with MNTV: the Spotify app approves MNTV and
// hands back an App Remote token via the mntv-proto:// redirect.
//
// JS surface (see src/lib/native/spotifyRemote.ts):
//   configure, isSpotifyInstalled, play, pause, resume, skipNext,
//   skipPrevious, seek, getState, openInSpotify, showGetSpotify, disconnect
// Events: "playerState", "connection", "capabilities"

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
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openInSpotify", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showGetSpotify", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getRecommended", returnType: CAPPluginReturnPromise),
    ]

    private static let tokenKey = "mntv.spotify.appRemoteToken"

    private var appRemote: SPTAppRemote?
    private let bridgeDelegate = RemoteDelegate()
    private var lastState: [String: Any]?
    private var artCache: [String: String] = [:]   // album URI → data: URL
    private var canPlayOnDemand: Bool?
    private var wantsConnection = false
    private var redirectScheme: String?

    override public func load() {
        bridgeDelegate.plugin = self
        NotificationCenter.default.addObserver(self, selector: #selector(handleOpenURL(_:)),
                                               name: .capacitorOpenURL, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(appWillResignActive),
                                               name: UIApplication.willResignActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(appDidBecomeActive),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    // MARK: - JS methods

    @objc func configure(_ call: CAPPluginCall) {
        guard let clientId = call.getString("clientId"),
              let redirect = call.getString("redirectUri"),
              let redirectURL = URL(string: redirect) else {
            call.reject("clientId and redirectUri are required")
            return
        }
        redirectScheme = redirectURL.scheme
        DispatchQueue.main.async {
            if self.appRemote == nil {
                let config = SPTConfiguration(clientID: clientId, redirectURL: redirectURL)
                let remote = SPTAppRemote(configuration: config, logLevel: .info)
                remote.delegate = self.bridgeDelegate
                if let saved = UserDefaults.standard.string(forKey: Self.tokenKey) {
                    remote.connectionParameters.accessToken = saved
                }
                self.appRemote = remote
            }
            let hasToken = self.appRemote?.connectionParameters.accessToken != nil
            // A saved token lets us try a quiet connect. It only works when
            // the Spotify app is already running; otherwise the first play
            // tap does the app switch.
            if hasToken { self.wantsConnection = true; self.appRemote?.connect() }
            call.resolve(["hasToken": hasToken, "installed": self.spotifyInstalled()])
        }
    }

    @objc func isSpotifyInstalled(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["installed": self.spotifyInstalled()]) }
    }

    /// Plays a Spotify URI. Connected → plays in place. Not connected →
    /// switches to the Spotify app, which approves MNTV (first time) and
    /// starts the song, then returns via the redirect.
    @objc func play(_ call: CAPPluginCall) {
        let uri = call.getString("uri") ?? ""
        DispatchQueue.main.async {
            guard let remote = self.appRemote else { call.reject("not configured"); return }
            if remote.isConnected, let player = remote.playerAPI {
                player.play(uri) { _, error in
                    if let error = error { call.reject(error.localizedDescription) }
                    else { call.resolve(["switchedApp": false]) }
                }
                return
            }
            guard self.spotifyInstalled() else {
                call.resolve(["switchedApp": false, "notInstalled": true])
                return
            }
            self.wantsConnection = true
            remote.authorizeAndPlayURI(uri) { success in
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
                self.wantsConnection = true
                remote.authorizeAndPlayURI("") { ok in call.resolve(["switchedApp": ok]) }
            }
        }
    }
    @objc func skipNext(_ call: CAPPluginCall) { withPlayer(call) { $0.skip(toNext: self.done(call)) } }
    @objc func skipPrevious(_ call: CAPPluginCall) { withPlayer(call) { $0.skip(toPrevious: self.done(call)) } }
    @objc func seek(_ call: CAPPluginCall) {
        let ms = call.getInt("positionMs") ?? 0
        withPlayer(call) { $0.seek(toPosition: ms, callback: self.done(call)) }
    }

    @objc func getState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var out: [String: Any] = [
                "connected": self.appRemote?.isConnected ?? false,
                "installed": self.spotifyInstalled(),
            ]
            if let s = self.lastState { out["state"] = s }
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
            self.wantsConnection = false
            if self.appRemote?.isConnected == true { self.appRemote?.disconnect() }
            call.resolve()
        }
    }

    // MARK: - Redirect from the Spotify app

    @objc private func handleOpenURL(_ note: Notification) {
        guard let obj = note.object as? [String: Any], let url = obj["url"] as? URL,
              url.scheme == redirectScheme, let remote = appRemote else { return }
        let params = remote.authorizationParameters(from: url)
        if let token = params?[SPTAppRemoteAccessTokenKey] {
            UserDefaults.standard.set(token, forKey: Self.tokenKey)
            remote.connectionParameters.accessToken = token
            remote.connect()
        } else if let err = params?[SPTAppRemoteErrorDescriptionKey] {
            emitConnection("authFailed", detail: err)
        }
    }

    // MARK: - Lifecycle (SDK docs: disconnect when inactive, reconnect on return)

    @objc private func appWillResignActive() {
        if appRemote?.isConnected == true { appRemote?.disconnect() }
    }

    @objc private func appDidBecomeActive() {
        guard wantsConnection, let remote = appRemote,
              remote.connectionParameters.accessToken != nil, !remote.isConnected else { return }
        remote.connect()
    }

    // MARK: - Delegate callbacks

    fileprivate func didConnect() {
        guard let remote = appRemote else { return }
        remote.playerAPI?.delegate = bridgeDelegate
        remote.playerAPI?.subscribe(toPlayerState: { _, error in
            if let error = error { NSLog("[SpotifyRemote] subscribe failed: \(error)") }
        })
        remote.playerAPI?.getPlayerState { result, _ in
            if let state = result as? SPTAppRemotePlayerState { self.didChange(state) }
        }
        remote.userAPI?.fetchCapabilities { result, _ in
            if let caps = result as? SPTAppRemoteUserCapabilities {
                self.canPlayOnDemand = caps.canPlayOnDemand
                self.notifyListeners("capabilities", data: ["canPlayOnDemand": caps.canPlayOnDemand])
            }
        }
        emitConnection("connected")
    }

    fileprivate func didFail(_ error: Error?) {
        emitConnection("failed", detail: error?.localizedDescription)
    }

    fileprivate func didDisconnect(_ error: Error?) {
        emitConnection("disconnected", detail: error?.localizedDescription)
    }

    fileprivate func didChange(_ state: SPTAppRemotePlayerState) {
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

    private func emitConnection(_ status: String, detail: String? = nil) {
        var data: [String: Any] = ["status": status]
        if let detail = detail { data["detail"] = detail }
        NSLog("[SpotifyRemote] connection \(status) \(detail ?? "")")
        notifyListeners("connection", data: data)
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
            if let error = error { call.reject(error.localizedDescription) } else { call.resolve() }
        }
    }
}

/// NSObject delegate shim: keeps SDK protocol conformance off the plugin class.
private final class RemoteDelegate: NSObject, SPTAppRemoteDelegate, SPTAppRemotePlayerStateDelegate {
    weak var plugin: SpotifyRemotePlugin?

    func appRemoteDidEstablishConnection(_ appRemote: SPTAppRemote) { plugin?.didConnect() }
    func appRemote(_ appRemote: SPTAppRemote, didFailConnectionAttemptWithError error: Error?) { plugin?.didFail(error) }
    func appRemote(_ appRemote: SPTAppRemote, didDisconnectWithError error: Error?) { plugin?.didDisconnect(error) }
    func playerStateDidChange(_ playerState: SPTAppRemotePlayerState) { plugin?.didChange(playerState) }
}
