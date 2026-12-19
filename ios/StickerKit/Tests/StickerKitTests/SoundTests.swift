import XCTest
@testable import StickerKit

final class SoundTests: XCTestCase {
    func testOggOpusFileMeetsWhatsAppRules() throws {
        let audio = TestSupport.tone(seconds: 2.5)
        let data = try OpusSound.encode(audio)
        TestSupport.save(data, as: "tone.opus")

        XCTAssertLessThanOrEqual(data.count, StickerLimits.recommendedSoundBytes)
        let durationMs = try StickerValidator.validateSound(data)
        XCTAssertEqual(durationMs, 2500, accuracy: 1)

        let parsed = try OggOpusReader.read(data)
        XCTAssertEqual(parsed.channels, 1)
        XCTAssertGreaterThan(parsed.preSkip, 0)
        XCTAssertTrue(parsed.pages.allSatisfy(\.checksumValid))
        XCTAssertEqual(parsed.pages.first?.flags, 0x02, "first page starts the stream")
        XCTAssertEqual(parsed.pages.last?.flags, 0x04, "last page ends the stream")

        // No timestamp gaps: every audio page ends exactly where its packets end.
        var samples: UInt64 = 0
        for (index, page) in parsed.pages.enumerated() where index >= 2 {
            samples += UInt64(page.completedPackets * OpusSound.frameSize)
            if index < parsed.pages.count - 1 {
                XCTAssertEqual(page.granule, samples, "page \(index)")
            } else {
                XCTAssertEqual(page.granule, UInt64(parsed.preSkip + audio.samples.count))
                XCTAssertLessThanOrEqual(page.granule, samples)
            }
        }
        for (index, page) in parsed.pages.enumerated() {
            XCTAssertEqual(page.sequence, UInt32(index))
        }
    }

    func testDecodeRoundTrip() throws {
        let audio = TestSupport.tone(seconds: 1.2)
        let decoded = try OpusSound.decode(try OpusSound.encode(audio))
        XCTAssertEqual(decoded.samples.count, audio.samples.count)

        func rms(_ values: ArraySlice<Float>) -> Float {
            (values.reduce(0) { $0 + $1 * $1 } / Float(values.count)).squareRoot()
        }
        let middle = audio.samples.count / 4..<(audio.samples.count * 3 / 4)
        XCTAssertEqual(rms(decoded.samples[middle]), rms(audio.samples[middle]), accuracy: 0.05)
    }

    func testTenSecondsStaysUnderLimits() throws {
        let data = try OpusSound.encode(TestSupport.tone(seconds: 10, frequency: 220))
        XCTAssertLessThanOrEqual(data.count, StickerLimits.maxSoundBytes)
        XCTAssertLessThanOrEqual(try StickerValidator.validateSound(data), 10_000)
    }

    func testLoudnessOfReferenceSine() {
        // A 997 Hz sine at -20 dBFS measures about -23 LUFS on a single channel.
        let count = Int(PCMAudio.sampleRate * 3)
        let samples = (0..<count).map { Float(0.1 * sin(2 * Double.pi * 997 * Double($0) / PCMAudio.sampleRate)) }
        let loudness = AudioProcessor.integratedLoudness(samples, sampleRate: PCMAudio.sampleRate)
        XCTAssertNotNil(loudness)
        XCTAssertEqual(loudness ?? 0, -23.0, accuracy: 0.5)
    }

    func testNormalisationReachesTarget() {
        let quiet = TestSupport.tone(seconds: 2, frequency: 997, amplitude: 0.02)
        let processed = AudioProcessor.process(quiet, options: AudioProcessingOptions(targetLUFS: -16))
        let loudness = AudioProcessor.integratedLoudness(processed.samples, sampleRate: PCMAudio.sampleRate) ?? 0
        XCTAssertEqual(loudness, -16, accuracy: 1)
        XCTAssertLessThanOrEqual(processed.samples.map { abs($0) }.max() ?? 0, Float(pow(10, -1.0 / 20)) + 0.0001)
    }

    func testLimiterKeepsPeaksUnderCeiling() {
        var loud = TestSupport.tone(seconds: 1, amplitude: 0.95).samples
        AudioProcessor.limit(&loud, ceiling: 0.5, sampleRate: PCMAudio.sampleRate)
        XCTAssertLessThanOrEqual(loud.map { abs($0) }.max() ?? 0, 0.5001)
    }
}
