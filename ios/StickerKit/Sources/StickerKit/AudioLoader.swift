import AVFoundation
import Foundation

/// Mono Float32 PCM at 48 kHz, the rate Opus works at.
public struct PCMAudio: Sendable {
    public static let sampleRate: Double = 48_000

    public var samples: [Float]

    public init(samples: [Float]) {
        self.samples = samples
    }

    public var duration: Double {
        Double(samples.count) / Self.sampleRate
    }
}

/// Peak envelope of a whole audio track, used to draw the timeline.
public struct Waveform: Sendable, Equatable {
    public var peaks: [Float]
    public var bucketsPerSecond: Double
    public var duration: Double

    public init(peaks: [Float], bucketsPerSecond: Double, duration: Double) {
        self.peaks = peaks
        self.bucketsPerSecond = bucketsPerSecond
        self.duration = duration
    }

    public static let empty = Waveform(peaks: [], bucketsPerSecond: 1, duration: 0)

    /// Peak (0...1) of the bucket covering `time`.
    public func peak(at time: Double) -> Float {
        guard !peaks.isEmpty else { return 0 }
        let index = Int(time * bucketsPerSecond)
        guard index >= 0, index < peaks.count else { return 0 }
        return peaks[index]
    }
}

public enum AudioLoader {
    private static func readerSettings(sampleRate: Double) -> [String: Any] {
        [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: sampleRate,
            AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 32,
            AVLinearPCMIsFloatKey: true,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false,
        ]
    }

    /// Whether the file has at least one audio track.
    public static func hasAudio(url: URL) async -> Bool {
        let asset = AVURLAsset(url: url)
        let tracks = (try? await asset.loadTracks(withMediaType: .audio)) ?? []
        return !tracks.isEmpty
    }

    /// Duration of the file in seconds.
    public static func duration(url: URL) async throws -> Double {
        let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let duration = try await asset.load(.duration)
        let seconds = duration.seconds
        return seconds.isFinite ? max(0, seconds) : 0
    }

    /// Reads `duration` seconds from `start`, mixed down to mono 48 kHz Float32.
    public static func load(url: URL, start: Double, duration: Double) async throws -> PCMAudio {
        let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let tracks: [AVAssetTrack]
        do {
            tracks = try await asset.loadTracks(withMediaType: .audio)
        } catch {
            throw StickerError.unreadableMedia(error.localizedDescription)
        }
        guard !tracks.isEmpty else { throw StickerError.noAudioTrack }

        let reader: AVAssetReader
        do {
            reader = try AVAssetReader(asset: asset)
        } catch {
            throw StickerError.unreadableMedia(error.localizedDescription)
        }
        let output = AVAssetReaderAudioMixOutput(audioTracks: tracks, audioSettings: readerSettings(sampleRate: PCMAudio.sampleRate))
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { throw StickerError.unreadableMedia("audio") }
        reader.add(output)

        let timescale = CMTimeScale(PCMAudio.sampleRate)
        reader.timeRange = CMTimeRange(
            start: CMTime(seconds: max(0, start), preferredTimescale: timescale),
            duration: CMTime(seconds: max(0.01, duration), preferredTimescale: timescale)
        )
        guard reader.startReading() else {
            throw StickerError.unreadableMedia(reader.error?.localizedDescription ?? "audio")
        }

        let expected = Int((duration * PCMAudio.sampleRate).rounded())
        var samples: [Float] = []
        samples.reserveCapacity(expected + 4_096)
        while let buffer = output.copyNextSampleBuffer() {
            appendSamples(of: buffer, to: &samples)
        }
        if reader.status == .failed {
            throw StickerError.unreadableMedia(reader.error?.localizedDescription ?? "audio")
        }
        if samples.count > expected {
            samples.removeLast(samples.count - expected)
        }
        return PCMAudio(samples: samples)
    }

    /// Peak envelope of the whole file, read at a low rate so that long files stay cheap.
    public static func waveform(url: URL, bucketsPerSecond: Double = 50) async throws -> Waveform {
        let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let tracks = try await asset.loadTracks(withMediaType: .audio)
        let totalDuration = try await asset.load(.duration).seconds
        guard !tracks.isEmpty else { throw StickerError.noAudioTrack }

        let rate: Double = 8_000
        let reader = try AVAssetReader(asset: asset)
        let output = AVAssetReaderAudioMixOutput(audioTracks: tracks, audioSettings: readerSettings(sampleRate: rate))
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { throw StickerError.unreadableMedia("audio") }
        reader.add(output)
        guard reader.startReading() else {
            throw StickerError.unreadableMedia(reader.error?.localizedDescription ?? "audio")
        }

        let samplesPerBucket = max(1, Int(rate / bucketsPerSecond))
        var peaks: [Float] = []
        if totalDuration.isFinite {
            peaks.reserveCapacity(Int(totalDuration * bucketsPerSecond) + 16)
        }
        var currentPeak: Float = 0
        var inBucket = 0
        var chunk: [Float] = []
        while let buffer = output.copyNextSampleBuffer() {
            chunk.removeAll(keepingCapacity: true)
            appendSamples(of: buffer, to: &chunk)
            for sample in chunk {
                let magnitude = abs(sample)
                if magnitude > currentPeak { currentPeak = magnitude }
                inBucket += 1
                if inBucket == samplesPerBucket {
                    peaks.append(currentPeak)
                    currentPeak = 0
                    inBucket = 0
                }
            }
            if Task.isCancelled {
                reader.cancelReading()
                throw StickerError.cancelled
            }
        }
        if inBucket > 0 { peaks.append(currentPeak) }

        // Normalise so that quiet tracks still draw a readable waveform.
        let maxPeak = peaks.max() ?? 0
        if maxPeak > 0.0001 {
            let scale = 1 / maxPeak
            peaks = peaks.map { min(1, $0 * scale) }
        }
        let duration = totalDuration.isFinite && totalDuration > 0 ? totalDuration : Double(peaks.count) / bucketsPerSecond
        return Waveform(peaks: peaks, bucketsPerSecond: bucketsPerSecond, duration: duration)
    }

    private static func appendSamples(of buffer: CMSampleBuffer, to samples: inout [Float]) {
        guard let block = CMSampleBufferGetDataBuffer(buffer) else { return }
        let length = CMBlockBufferGetDataLength(block)
        let count = length / MemoryLayout<Float>.size
        guard count > 0 else { return }
        let start = samples.count
        samples.append(contentsOf: repeatElement(0, count: count))
        samples.withUnsafeMutableBytes { raw in
            guard let base = raw.baseAddress else { return }
            _ = CMBlockBufferCopyDataBytes(
                block,
                atOffset: 0,
                dataLength: count * MemoryLayout<Float>.size,
                destination: base.advanced(by: start * MemoryLayout<Float>.size)
            )
        }
    }
}
