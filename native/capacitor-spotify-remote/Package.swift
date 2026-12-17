// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "CapacitorSpotifyRemote",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "CapacitorSpotifyRemote", targets: ["SpotifyRemotePlugin"])
    ],
    dependencies: [
        .package(name: "capacitor-ios", path: "../../ios/App/CapApp-SPM/symlinks/capacitor-ios"),
        .package(url: "https://github.com/spotify/ios-sdk.git", from: "5.0.1")
    ],
    targets: [
        .target(
            name: "SpotifyRemotePlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-ios"),
                .product(name: "SpotifyiOS", package: "ios-sdk")
            ],
            path: "ios/Sources/SpotifyRemotePlugin"
        )
    ]
)
