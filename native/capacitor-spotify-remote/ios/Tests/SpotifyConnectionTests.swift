import Foundation

@main
enum SpotifyConnectionTests {
    static func main() {
        var connection = SpotifyConnection()
        precondition(!connection.begin(active: true, connected: false))
        connection.authorize()
        let redirect = connection.generation
        precondition(!connection.begin(active: true, connected: false), "Ignore an old token on foreground")
        precondition(connection.returned(success: true))
        precondition(!connection.returned(success: true), "Consume a callback only once")
        precondition(!connection.begin(active: false, connected: false))
        precondition(connection.begin(active: true, connected: false))
        precondition(connection.generation != redirect)
        precondition(!connection.begin(active: true, connected: false), "No double connect")
        precondition(connection.lost(active: true) != nil)
        precondition(connection.begin(active: true, connected: false))
        precondition(connection.lost(active: true) != nil)
        precondition(connection.begin(active: true, connected: false))
        precondition(connection.lost(active: true) == nil, "Bound retries while foregrounded")
        precondition(!connection.begin(active: true, connected: false))
        connection.suspend()
        precondition(connection.begin(active: true, connected: false))
        connection.established()
        precondition(!connection.begin(active: true, connected: true))
        precondition(connection.lost(active: false) == nil)
        connection.authorize()
        connection.suspend()
        precondition(connection.returned(success: true), "Keep pending redirect across the app switch")
        precondition(connection.begin(active: true, connected: false))
        connection.authorize()
        precondition(connection.returned(success: false))
        precondition(!connection.begin(active: true, connected: false), "No saved-token retry after denial")
        connection.authorize()
        connection.stop()
        precondition(!connection.returned(success: true), "Ignore late approval after disconnect")
        precondition(!connection.begin(active: true, connected: false))
        print("Spotify activation order, callback, single connection, retry and disconnect checks passed")
    }
}
