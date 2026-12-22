import Foundation
import UIKit
import SpotifyiOS

/// Keep app switches separate from foreground reconnection.
final class SpotifyRemoteSession: NSObject, SPTAppRemoteDelegate {
    private let remote: SPTAppRemote
    private let status: (String) -> Void
    private let state: (SPTAppRemotePlayerState) -> Void
    private var connection = SpotifyConnection()
    private var active: Bool { UIApplication.shared.applicationState == .active }
    private var observer: SpotifyPlayerObserver?

    init(_ remote: SPTAppRemote, status: @escaping (String) -> Void,
         state: @escaping (SPTAppRemotePlayerState) -> Void) {
        self.remote = remote
        self.status = status
        self.state = state
        super.init()
        remote.delegate = self
    }
    func enable() { connection.enable(); connect() }

    func authorize(_ uri: String, completion: @escaping (Bool) -> Void) {
        guard !connection.awaitingRedirect else { completion(true); return }
        if connection.connecting { remote.disconnect() }
        connection.authorize()
        remote.authorizeAndPlayURI(uri) { [weak self] success in
            if !success { self?.returned(token: nil) }
            completion(success)
        }
    }

    func returned(token: String?) {
        guard connection.returned(success: token?.isEmpty == false) else { return }
        guard let token, !token.isEmpty else { status("authFailed"); return }
        remote.connectionParameters.accessToken = token
        SpotifyRedirect.saved = token
        connect()
    }

    func suspend() {
        let open = remote.isConnected || connection.connecting
        connection.suspend()
        observer = nil
        if open { remote.disconnect() }
        if !connection.awaitingRedirect { status("disconnected") }
    }

    func stop() { suspend(); connection.stop() }
    func foreground() {
        guard connection.awaitingRedirect else { connect(); return }
        later(2) { link in
            let saved = SpotifyRedirect.saved
            guard link.connection.timeout(hasSession: saved != nil) else { link.status("authFailed"); return }
            link.remote.connectionParameters.accessToken = saved
            link.connect()
        }
    }

    func refresh() { observer?.refresh() }
    private func connect() {
        guard remote.connectionParameters.accessToken != nil,
              connection.begin(active: active, connected: remote.isConnected) else { return }
        remote.connect()
        later(5) { link in
            guard link.connection.connecting else { return }
            link.remote.disconnect()
            link.lost()
        }
    }

    private func later(_ seconds: Double, _ action: @escaping (SpotifyRemoteSession) -> Void) {
        let current = connection.generation
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
            guard let self, self.active, self.connection.generation == current else { return }
            action(self)
        }
    }

    func appRemoteDidEstablishConnection(_ appRemote: SPTAppRemote) {
        guard active, connection.wanted, !connection.awaitingRedirect else { remote.disconnect(); return }
        connection.established()
        observer = SpotifyPlayerObserver(remote, receive: state)
        status("connected")
        later(4) { if $0.observer?.received == false { $0.remote.disconnect() } }
    }

    func appRemote(_ appRemote: SPTAppRemote, didFailConnectionAttemptWithError error: Error?) { lost() }
    func appRemote(_ appRemote: SPTAppRemote, didDisconnectWithError error: Error?) { lost() }

    private func lost() {
        guard !remote.isConnected, observer != nil || connection.connecting else { return }
        observer = nil
        if let delay = connection.lost(active: active) {
            status("disconnected")
            later(delay) { $0.connect() }
        } else { status("failed") }
    }
}
