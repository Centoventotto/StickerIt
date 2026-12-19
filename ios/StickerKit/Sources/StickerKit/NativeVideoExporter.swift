import AVFoundation
import CoreGraphics
import CoreVideo
import Foundation

/// Builds a square H.264 + AAC movie of a sticker, for the "Create sticker" editor built into
/// WhatsApp (which keeps the original sound of a video).
public enum NativeVideoExporter {
    public static func export(
        webp: Data,
        sound: Data?,
        to url: URL,
        size: Int = StickerLimits.canvasSize,
        background: CGColor = CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)
    ) async throws {
        let frames = try WebPCodec.decodeFrames(webp)
        let pcm = try sound.map { try OpusSound.decode($0) }
        let animationMs = frames.reduce(0) { $0 + $1.durationMs }
        let audioMs = pcm.map { Int(($0.duration * 1000).rounded()) } ?? 0
        let totalMs = max(animationMs, audioMs, 500)

        try? FileManager.default.removeItem(at: url)
        let writer: AVAssetWriter
        do {
            writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        } catch {
            throw StickerError.videoExportFailed(error.localizedDescription)
        }

        let videoInput = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: size,
            AVVideoHeightKey: size,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: 2_500_000,
                AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                AVVideoAllowFrameReorderingKey: false,
                AVVideoMaxKeyFrameIntervalKey: 30,
            ] as [String: Any],
        ])
        videoInput.expectsMediaDataInRealTime = false
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: videoInput, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: size,
            kCVPixelBufferHeightKey as String: size,
        ])
        guard writer.canAdd(videoInput) else { throw StickerError.videoExportFailed("traccia video") }
        writer.add(videoInput)

        var audioInput: AVAssetWriterInput?
        if pcm != nil {
            let input = AVAssetWriterInput(mediaType: .audio, outputSettings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: PCMAudio.sampleRate,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: 128_000,
            ])
            input.expectsMediaDataInRealTime = false
            if writer.canAdd(input) {
                writer.add(input)
                audioInput = input
            }
        }

        guard writer.startWriting() else {
            throw StickerError.videoExportFailed(writer.error?.localizedDescription ?? "scrittura")
        }
        writer.startSession(atSourceTime: .zero)

        guard let audioFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: PCMAudio.sampleRate, channels: 1, interleaved: true) else {
            throw StickerError.videoExportFailed("formato audio")
        }

        // Feed each track whenever the writer asks for it. Encoders hold back a few frames, so
        // waiting on one track while the other is starved would stall the writer.
        var videoTimeMs = 0
        var frameIndex = 0
        var videoDone = false
        var audioOffset = 0
        var audioDone = audioInput == nil
        let samples = pcm?.samples ?? []
        let chunk = 4_800
        var lastProgress = Date()

        while !videoDone || !audioDone {
            try Task.checkCancellation()
            if writer.status == .failed {
                throw StickerError.videoExportFailed(writer.error?.localizedDescription ?? "scrittura")
            }
            var progressed = false

            if !videoDone && videoInput.isReadyForMoreMediaData {
                if videoTimeMs >= totalMs {
                    videoInput.markAsFinished()
                    videoDone = true
                } else {
                    let frame = frames[frameIndex % frames.count]
                    let buffer = try pixelBuffer(for: frame.image, size: size, background: background, pool: adaptor.pixelBufferPool)
                    guard adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(videoTimeMs), timescale: 1000)) else {
                        throw StickerError.videoExportFailed(writer.error?.localizedDescription ?? "fotogramma")
                    }
                    videoTimeMs += max(1, frame.durationMs)
                    frameIndex += 1
                }
                progressed = true
            }

            if !audioDone, let audioInput, audioInput.isReadyForMoreMediaData {
                if audioOffset >= samples.count {
                    audioInput.markAsFinished()
                    audioDone = true
                } else {
                    let count = min(chunk, samples.count - audioOffset)
                    let buffer = try audioSampleBuffer(samples[audioOffset..<(audioOffset + count)], format: audioFormat, startSample: audioOffset)
                    guard audioInput.append(buffer) else {
                        throw StickerError.videoExportFailed(writer.error?.localizedDescription ?? "audio")
                    }
                    audioOffset += count
                }
                progressed = true
            }

            if progressed {
                lastProgress = Date()
            } else {
                if Date().timeIntervalSince(lastProgress) > 20 {
                    writer.cancelWriting()
                    throw StickerError.videoExportFailed("il codificatore video non risponde")
                }
                try await Task.sleep(nanoseconds: 2_000_000)
            }
        }

        writer.endSession(atSourceTime: CMTime(value: CMTimeValue(totalMs), timescale: 1000))
        await writer.finishWriting()
        guard writer.status == .completed else {
            throw StickerError.videoExportFailed(writer.error?.localizedDescription ?? "chiusura del file")
        }
    }

    private static func pixelBuffer(for image: CGImage, size: Int, background: CGColor, pool: CVPixelBufferPool?) throws -> CVPixelBuffer {
        var buffer: CVPixelBuffer?
        if let pool {
            CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &buffer)
        }
        if buffer == nil {
            let attributes: [String: Any] = [
                kCVPixelBufferCGImageCompatibilityKey as String: true,
                kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
            ]
            CVPixelBufferCreate(kCFAllocatorDefault, size, size, kCVPixelFormatType_32BGRA, attributes as CFDictionary, &buffer)
        }
        guard let buffer else { throw StickerError.videoExportFailed("memoria") }

        CVPixelBufferLockBaseAddress(buffer, [])
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        guard let context = CGContext(
            data: CVPixelBufferGetBaseAddress(buffer),
            width: size,
            height: size,
            bitsPerComponent: 8,
            bytesPerRow: CVPixelBufferGetBytesPerRow(buffer),
            space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        ) else {
            throw StickerError.videoExportFailed("contesto grafico")
        }
        let rect = CGRect(x: 0, y: 0, width: size, height: size)
        context.setFillColor(background)
        context.fill(rect)
        context.interpolationQuality = .high
        context.draw(image, in: rect)
        return buffer
    }

    private static func audioSampleBuffer(_ samples: ArraySlice<Float>, format: AVAudioFormat, startSample: Int) throws -> CMSampleBuffer {
        let count = samples.count
        let byteCount = count * MemoryLayout<Float>.size
        var block: CMBlockBuffer?
        var status = CMBlockBufferCreateWithMemoryBlock(
            allocator: kCFAllocatorDefault,
            memoryBlock: nil,
            blockLength: byteCount,
            blockAllocator: kCFAllocatorDefault,
            customBlockSource: nil,
            offsetToData: 0,
            dataLength: byteCount,
            flags: 0,
            blockBufferOut: &block
        )
        guard status == kCMBlockBufferNoErr, let block else { throw StickerError.videoExportFailed("buffer audio") }
        status = samples.withUnsafeBytes { raw -> OSStatus in
            guard let base = raw.baseAddress else { return -1 }
            return CMBlockBufferReplaceDataBytes(with: base, blockBuffer: block, offsetIntoDestination: 0, dataLength: byteCount)
        }
        guard status == kCMBlockBufferNoErr else { throw StickerError.videoExportFailed("buffer audio") }

        var sampleBuffer: CMSampleBuffer?
        status = CMAudioSampleBufferCreateReadyWithPacketDescriptions(
            allocator: kCFAllocatorDefault,
            dataBuffer: block,
            formatDescription: format.formatDescription,
            sampleCount: count,
            presentationTimeStamp: CMTime(value: CMTimeValue(startSample), timescale: CMTimeScale(PCMAudio.sampleRate)),
            packetDescriptions: nil,
            sampleBufferOut: &sampleBuffer
        )
        guard status == noErr, let sampleBuffer else { throw StickerError.videoExportFailed("campioni audio") }
        return sampleBuffer
    }
}

public enum WAVFile {
    /// 16-bit PCM WAV, playable by AVAudioPlayer, for previewing sticker sounds.
    public static func data(from audio: PCMAudio) -> Data {
        let sampleRate = UInt32(PCMAudio.sampleRate)
        let dataSize = UInt32(audio.samples.count * 2)
        var data = Data()
        data.append(contentsOf: Array("RIFF".utf8))
        data.appendLittleEndian(UInt32(36) + dataSize)
        data.append(contentsOf: Array("WAVE".utf8))
        data.append(contentsOf: Array("fmt ".utf8))
        data.appendLittleEndian(UInt32(16))
        data.appendLittleEndian(UInt16(1)) // PCM
        data.appendLittleEndian(UInt16(1)) // mono
        data.appendLittleEndian(sampleRate)
        data.appendLittleEndian(sampleRate * 2)
        data.appendLittleEndian(UInt16(2))
        data.appendLittleEndian(UInt16(16))
        data.append(contentsOf: Array("data".utf8))
        data.appendLittleEndian(dataSize)
        data.reserveCapacity(data.count + Int(dataSize))
        for sample in audio.samples {
            let clamped = max(-1, min(1, sample))
            data.appendLittleEndian(Int16(clamped * 32_767))
        }
        return data
    }
}
