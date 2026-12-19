// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "StickerKit",
    platforms: [
        .iOS(.v17),
        .macOS(.v14),
    ],
    products: [
        .library(name: "StickerKit", targets: ["StickerKit"]),
    ],
    dependencies: [
        // libwebp (BSD): animated WebP encoder, demuxer and decoder.
        .package(url: "https://github.com/SDWebImage/libwebp-Xcode.git", from: "1.6.0"),
        // libopus (BSD), built from source by this package.
        .package(url: "https://github.com/alta/swift-opus.git", from: "0.0.2"),
    ],
    targets: [
        // Non-variadic wrappers around opus_encoder_ctl, which Swift cannot call.
        .target(
            name: "CStickerShims",
            dependencies: [
                .product(name: "Copus", package: "swift-opus"),
            ]
        ),
        .target(
            name: "StickerKit",
            dependencies: [
                "CStickerShims",
                .product(name: "libwebp", package: "libwebp-Xcode"),
            ]
        ),
        .testTarget(
            name: "StickerKitTests",
            dependencies: ["StickerKit"]
        ),
    ]
)
