import AVFoundation
import XCTest
@testable import StickerKit

final class StickerTests: XCTestCase {
    func testAnimatedWebPRoundTrip() throws {
        let frames = TestSupport.movingFrames(count: 12, durationMs: 80)
        let data = try WebPCodec.encodeAnimation(frames, quality: 75)
        TestSupport.save(data, as: "moving.webp")
        let info = try StickerValidator.validateAnimatedSticker(data)
        XCTAssertEqual(info.width, 512)
        XCTAssertEqual(info.height, 512)
        XCTAssertGreaterThan(info.frameCount, 1)
        XCTAssertEqual(info.totalDurationMs, 960)

        let decoded = try WebPCodec.decodeFrames(data)
        XCTAssertEqual(decoded.reduce(0) { $0 + $1.durationMs }, 960)
        XCTAssertEqual(decoded.first?.image.width, 512)
    }

    func testFittingLowersQualityOrFrameRate() throws {
        let frames = TestSupport.movingFrames(count: 30, durationMs: 100)
        let fitted = try WebPCodec.encodeAnimationFitting(frames, maxBytes: 40 * 1024, initialQuality: 90)
        XCTAssertLessThanOrEqual(fitted.data.count, 40 * 1024)
        let info = try WebPCodec.info(of: fitted.data)
        XCTAssertEqual(info.totalDurationMs, 3000)
    }

    func testCropKeepsSourceCoveringTheSquare() {
        let size = CGSize(width: 1920, height: 1080)
        let crop = CropSpec(centerX: 0.0, centerY: 0.9, zoom: 1).clamped(sourceSize: size)
        let rect = crop.drawRect(sourceSize: size, in: CGRect(x: 0, y: 0, width: 512, height: 512))
        XCTAssertLessThanOrEqual(rect.minX, 0.001)
        XCTAssertGreaterThanOrEqual(rect.maxX, 511.999)
        XCTAssertLessThanOrEqual(rect.minY, 0.001)
        XCTAssertGreaterThanOrEqual(rect.maxY, 511.999)
        XCTAssertEqual(rect.height, 512, accuracy: 0.001)
    }

    func testCaptionRenders() throws {
        let image = CaptionRenderer.render(Caption(text: "Ciao a tutti quanti", position: .bottom, style: .white), size: 512)
        XCTAssertNotNil(image)
        if let image { TestSupport.save(try ImageFiles.pngData(image), as: "caption.png") }
    }

    func testEmojiCanonicalisation() {
        XCTAssertEqual(WhatsAppPackPayload.canonicalEmojis(["😂", "❤️", "abc", "👍🏽", "🔥"]).count, 3)
        XCTAssertEqual(WhatsAppPackPayload.canonicalEmojis(["❤️"]), ["❤"])
        XCTAssertEqual(WhatsAppPackPayload.canonicalEmojis(["ciao"]), [])
    }

    // MARK: - Full pipeline

    private func makeSourceVideo() async throws -> URL {
        let frames = TestSupport.movingFrames(count: 30, durationMs: 100)
        let webp = try WebPCodec.encodeAnimation(frames, quality: 80)
        let sound = try OpusSound.encode(TestSupport.tone(seconds: 3, frequency: 330))
        let url = TestSupport.outputDirectory.appendingPathComponent("source.mp4")
        try await NativeVideoExporter.export(webp: webp, sound: sound, to: url)
        return url
    }

    func testComposeFromVideoWithItsOwnSound() async throws {
        let video = try await makeSourceVideo()
        let asset = AVURLAsset(url: video)
        let audioTracks = try await asset.loadTracks(withMediaType: .audio)
        let videoTracks = try await asset.loadTracks(withMediaType: .video)
        XCTAssertEqual(audioTracks.count, 1)
        XCTAssertEqual(videoTracks.count, 1)
        let sourceDuration = try await asset.load(.duration).seconds
        XCTAssertEqual(sourceDuration, 3, accuracy: 0.1)

        var recipe = StickerRecipe(start: 0.5, duration: 2)
        recipe.style.caption = Caption(text: "Prova")
        let sticker = try await StickerComposer.compose(sources: StickerSources(audio: video, visual: .video(video)), recipe: recipe)
        TestSupport.save(sticker.webp, as: "from-video.webp")
        if let sound = sticker.sound { TestSupport.save(sound, as: "from-video.opus") }

        XCTAssertNotNil(sticker.sound)
        XCTAssertEqual(sticker.durationMs, 2000)
        let info = try StickerValidator.validateAnimatedSticker(sticker.webp)
        XCTAssertEqual(info.totalDurationMs, 2000)
        let soundMs = try StickerValidator.validateSound(try XCTUnwrap(sticker.sound))
        XCTAssertEqual(soundMs, 2000, accuracy: 25)
        XCTAssertFalse(sticker.thumbnailPNG.isEmpty)
    }

    func testComposeFromPictureAndSoundFile() async throws {
        let pictureURL = TestSupport.outputDirectory.appendingPathComponent("picture.png")
        try ImageFiles.pngData(TestSupport.testPicture()).write(to: pictureURL)
        let soundURL = TestSupport.outputDirectory.appendingPathComponent("music.wav")
        try WAVFile.data(from: TestSupport.tone(seconds: 6, frequency: 262)).write(to: soundURL)

        for motion in ImageMotion.allCases {
            var recipe = StickerRecipe(start: 1, duration: 4)
            recipe.motion = motion
            recipe.style.shape = .circle
            let sticker = try await StickerComposer.compose(sources: StickerSources(audio: soundURL, visual: .image(pictureURL)), recipe: recipe)
            TestSupport.save(sticker.webp, as: "picture-\(motion.rawValue).webp")
            XCTAssertTrue(try StickerValidator.validateAnimatedSticker(sticker.webp).isAnimated, motion.rawValue)
            XCTAssertEqual(try StickerValidator.validateSound(try XCTUnwrap(sticker.sound)), 4000, accuracy: 25)
        }
    }

    func testComposeWaveformForSoundOnly() async throws {
        let soundURL = TestSupport.outputDirectory.appendingPathComponent("voice.wav")
        try WAVFile.data(from: TestSupport.tone(seconds: 12, frequency: 180)).write(to: soundURL)
        // Longer than allowed: clamped to 10 seconds.
        let recipe = StickerRecipe(start: 0, duration: 14)
        let sticker = try await StickerComposer.compose(sources: StickerSources(audio: soundURL, visual: .waveform(.coral)), recipe: recipe)
        TestSupport.save(sticker.webp, as: "waveform.webp")
        XCTAssertEqual(sticker.durationMs, 10_000)
        XCTAssertLessThanOrEqual(sticker.webp.count, StickerLimits.maxAnimatedStickerBytes)
        XCTAssertLessThanOrEqual(try StickerValidator.validateSound(try XCTUnwrap(sticker.sound)), 10_000)
    }

    func testWhatsAppPayloadAndPackFile() async throws {
        let frames = TestSupport.movingFrames(count: 10, durationMs: 100)
        let webp = try WebPCodec.encodeAnimation(frames, quality: 70)
        let sound = try OpusSound.encode(TestSupport.tone(seconds: 1))
        let tray = try WhatsAppPackPayload.trayPNG(from: try WebPCodec.firstFrame(webp))
        let stickers = (0..<3).map { _ in WhatsAppSticker(webp: webp, sound: sound, emojis: ["😂"], accessibilityText: nil) }

        let payload = try WhatsAppPackPayload.make(
            identifier: WhatsAppPackPayload.identifier(for: UUID()),
            name: "Prova",
            publisher: "StickerIt",
            trayPNG: tray,
            stickers: stickers
        )
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: payload) as? [String: Any])
        XCTAssertEqual(json["animated_sticker_pack"] as? Bool, true)
        let items = try XCTUnwrap(json["stickers"] as? [[String: Any]])
        XCTAssertEqual(items.count, 3)
        XCTAssertNotNil(items[0]["sound_data"] as? String)
        XCTAssertNotNil(items[0]["image_data"] as? String)

        XCTAssertThrowsError(try WhatsAppPackPayload.make(identifier: "x", name: "a", publisher: "b", trayPNG: tray, stickers: Array(stickers.prefix(2))))

        let file = StickerPackFile(
            name: "Prova",
            publisher: "StickerIt",
            tray: tray,
            stickers: stickers.map { StickerPackFile.Sticker(image: $0.webp, sound: $0.sound, emojis: $0.emojis, accessibilityText: nil, title: "uno") }
        )
        let encoded = try file.encoded()
        TestSupport.save(encoded, as: "pack.stickerit")
        let decoded = try StickerPackFile.decode(encoded)
        XCTAssertEqual(decoded.stickers.count, 3)
        XCTAssertEqual(decoded.stickers[0].sound, sound)
    }

    func testNativeVideoExport() async throws {
        let frames = TestSupport.movingFrames(count: 20, durationMs: 100)
        let webp = try WebPCodec.encodeAnimation(frames, quality: 70)
        let sound = try OpusSound.encode(TestSupport.tone(seconds: 2))
        let url = TestSupport.outputDirectory.appendingPathComponent("native.mp4")
        try await NativeVideoExporter.export(webp: webp, sound: sound, to: url)
        let asset = AVURLAsset(url: url)
        let exportedDuration = try await asset.load(.duration).seconds
        XCTAssertEqual(exportedDuration, 2, accuracy: 0.1)
        let tracks = try await asset.loadTracks(withMediaType: .video)
        let size = try await XCTUnwrap(tracks.first).load(.naturalSize)
        XCTAssertEqual(size.width, 512)
        XCTAssertEqual(size.height, 512)
    }
}
