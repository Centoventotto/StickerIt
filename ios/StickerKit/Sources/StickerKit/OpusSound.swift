import CStickerShims
import Foundation

/// Encodes sticker sounds as Opus in an Ogg container (.opus), the format WhatsApp recommends,
/// and decodes them back for previews.
public enum OpusSound {
    public static let sampleRate = 48_000
    /// 20 ms frames.
    public static let frameSize = 960

    /// Encodes mono 48 kHz PCM. The result has contiguous granule positions (no timestamp gaps)
    /// and an end-trimmed final page, like ffmpeg's Ogg muxer.
    public static func encode(_ audio: PCMAudio, bitrate: Int = 48_000) throws -> Data {
        let sampleCount = audio.samples.count
        guard sampleCount > 0 else { throw StickerError.emptyAudio }

        var lookahead: Int32 = 0
        var error: Int32 = 0
        guard let encoder = sk_opus_encoder_create(Int32(sampleRate), 1, Int32(bitrate), 10, &lookahead, &error) else {
            throw StickerError.opusFailure(Int(error))
        }
        defer { sk_opus_encoder_destroy(encoder) }

        let preSkip = Int(max(0, lookahead))
        // Feed enough samples (pre-skip included) for the decoder to output the whole clip.
        let total = ((sampleCount + preSkip + frameSize - 1) / frameSize) * frameSize
        var pcm = audio.samples
        pcm.append(contentsOf: repeatElement(0, count: total - sampleCount))

        var packets: [Data] = []
        packets.reserveCapacity(total / frameSize)
        var buffer = [UInt8](repeating: 0, count: 4_000)
        try pcm.withUnsafeBufferPointer { source in
            guard let base = source.baseAddress else { throw StickerError.emptyAudio }
            var offset = 0
            while offset < total {
                let length = buffer.withUnsafeMutableBufferPointer { output -> Int32 in
                    sk_opus_encode_float(encoder, base + offset, Int32(frameSize), output.baseAddress, Int32(output.count))
                }
                if length < 0 { throw StickerError.opusFailure(Int(length)) }
                packets.append(Data(buffer[0..<Int(length)]))
                offset += frameSize
            }
        }

        var writer = OggOpusWriter(serial: UInt32.random(in: 1...UInt32.max), preSkip: preSkip)
        return writer.makeFile(packets: packets, samplesPerPacket: frameSize, sampleCount: sampleCount)
    }

    /// Decodes an Ogg Opus file to mono 48 kHz PCM, honouring pre-skip and end trimming.
    public static func decode(_ data: Data) throws -> PCMAudio {
        let parsed = try OggOpusReader.read(data)
        var error: Int32 = 0
        guard let decoder = sk_opus_decoder_create(Int32(sampleRate), 1, &error) else {
            throw StickerError.opusFailure(Int(error))
        }
        defer { sk_opus_decoder_destroy(decoder) }

        var output: [Float] = []
        var frame = [Float](repeating: 0, count: 5_760)
        for packet in parsed.packets {
            let decoded = packet.withUnsafeBytes { raw -> Int32 in
                frame.withUnsafeMutableBufferPointer { pcm in
                    sk_opus_decode_float(
                        decoder,
                        raw.bindMemory(to: UInt8.self).baseAddress,
                        Int32(packet.count),
                        pcm.baseAddress,
                        Int32(pcm.count)
                    )
                }
            }
            if decoded < 0 { throw StickerError.opusFailure(Int(decoded)) }
            output.append(contentsOf: frame[0..<Int(decoded)])
        }

        let start = min(output.count, parsed.preSkip)
        var end = output.count
        if let finalGranule = parsed.finalGranule {
            end = min(output.count, max(start, Int(finalGranule)))
        }
        return PCMAudio(samples: Array(output[start..<end]))
    }

    /// Duration in milliseconds as WhatsApp computes it: last granule minus pre-skip, at 48 kHz.
    public static func durationMs(of data: Data) -> Double? {
        guard let parsed = try? OggOpusReader.read(data), let granule = parsed.finalGranule else { return nil }
        let samples = Int64(bitPattern: granule) - Int64(parsed.preSkip)
        guard samples > 0 else { return nil }
        return Double(samples) * 1000 / Double(sampleRate)
    }
}

// MARK: - Ogg writer

struct OggOpusWriter {
    let serial: UInt32
    let preSkip: Int
    private var sequence: UInt32 = 0
    private var output = Data()

    init(serial: UInt32, preSkip: Int) {
        self.serial = serial
        self.preSkip = preSkip
    }

    mutating func makeFile(packets: [Data], samplesPerPacket: Int, sampleCount: Int) -> Data {
        output = Data()
        sequence = 0
        writePage(packets: [Self.opusHead(preSkip: preSkip)], granule: 0, flags: 0x02)
        writePage(packets: [Self.opusTags()], granule: 0, flags: 0x00)

        var page: [Data] = []
        var lacing = 0
        var granule: UInt64 = 0
        for packet in packets {
            let segments = packet.count / 255 + 1
            // About one second of audio per page, and never more than 255 lacing values.
            if !page.isEmpty && (lacing + segments > 255 || page.count >= 50) {
                writePage(packets: page, granule: granule, flags: 0x00)
                page.removeAll(keepingCapacity: true)
                lacing = 0
            }
            page.append(packet)
            lacing += segments
            granule += UInt64(samplesPerPacket)
        }
        let finalGranule = min(granule, UInt64(preSkip + sampleCount))
        writePage(packets: page, granule: finalGranule, flags: 0x04)
        return output
    }

    private mutating func writePage(packets: [Data], granule: UInt64, flags: UInt8) {
        var lacing: [UInt8] = []
        for packet in packets {
            var remaining = packet.count
            while remaining >= 255 {
                lacing.append(255)
                remaining -= 255
            }
            lacing.append(UInt8(remaining))
        }

        var page = Data()
        page.append(contentsOf: Array("OggS".utf8))
        page.append(0) // stream structure version
        page.append(flags)
        page.appendLittleEndian(granule)
        page.appendLittleEndian(serial)
        page.appendLittleEndian(sequence)
        page.appendLittleEndian(UInt32(0)) // checksum, filled below
        page.append(UInt8(lacing.count))
        page.append(contentsOf: lacing)
        for packet in packets { page.append(packet) }

        let checksum = OggCRC.checksum(page)
        page.replaceSubrange(22..<26, with: checksum.littleEndianBytes)
        output.append(page)
        sequence += 1
    }

    static func opusHead(preSkip: Int) -> Data {
        var head = Data("OpusHead".utf8)
        head.append(1) // version
        head.append(1) // channel count
        head.appendLittleEndian(UInt16(clamping: preSkip))
        head.appendLittleEndian(UInt32(48_000)) // original input sample rate
        head.appendLittleEndian(Int16(0)) // output gain
        head.append(0) // channel mapping family
        return head
    }

    static func opusTags() -> Data {
        let vendor = Data("StickerIt (libopus)".utf8)
        var tags = Data("OpusTags".utf8)
        tags.appendLittleEndian(UInt32(vendor.count))
        tags.append(vendor)
        tags.appendLittleEndian(UInt32(0)) // no user comments
        return tags
    }
}

// MARK: - Ogg reader

struct OggOpusReader {
    struct Page {
        var flags: UInt8
        var granule: UInt64
        var sequence: UInt32
        var checksumValid: Bool
        /// Packets completed on this page.
        var completedPackets: Int
    }

    var preSkip: Int
    var channels: Int
    var packets: [Data]
    var pages: [Page]
    /// Granule position of the last page.
    var finalGranule: UInt64?

    static func read(_ data: Data) throws -> OggOpusReader {
        let bytes = [UInt8](data)
        var offset = 0
        var pages: [Page] = []
        var packets: [Data] = []
        var pending = [UInt8]()
        var headerPackets = 0
        var preSkip = 0
        var channels = 1

        while offset + 27 <= bytes.count {
            guard bytes[offset] == 0x4F, bytes[offset + 1] == 0x67, bytes[offset + 2] == 0x67, bytes[offset + 3] == 0x53 else {
                throw StickerError.invalidSound("pagina Ogg non valida")
            }
            let flags = bytes[offset + 5]
            var granule: UInt64 = 0
            for index in 0..<8 { granule |= UInt64(bytes[offset + 6 + index]) << (8 * UInt64(index)) }
            var sequence: UInt32 = 0
            for index in 0..<4 { sequence |= UInt32(bytes[offset + 18 + index]) << (8 * UInt32(index)) }
            var storedChecksum: UInt32 = 0
            for index in 0..<4 { storedChecksum |= UInt32(bytes[offset + 22 + index]) << (8 * UInt32(index)) }
            let segmentCount = Int(bytes[offset + 26])
            let tableStart = offset + 27
            guard tableStart + segmentCount <= bytes.count else { throw StickerError.invalidSound("pagina Ogg troncata") }
            let lacing = Array(bytes[tableStart..<(tableStart + segmentCount)])
            let bodyStart = tableStart + segmentCount
            let bodyLength = lacing.reduce(0) { $0 + Int($1) }
            guard bodyStart + bodyLength <= bytes.count else { throw StickerError.invalidSound("pagina Ogg troncata") }

            var pageBytes = Array(bytes[offset..<(bodyStart + bodyLength)])
            pageBytes[22] = 0; pageBytes[23] = 0; pageBytes[24] = 0; pageBytes[25] = 0
            let checksumValid = OggCRC.checksum(pageBytes) == storedChecksum

            var cursor = bodyStart
            var completed = 0
            for value in lacing {
                pending.append(contentsOf: bytes[cursor..<(cursor + Int(value))])
                cursor += Int(value)
                if value < 255 {
                    if headerPackets == 0 {
                        guard pending.count >= 19, String(decoding: pending[0..<8], as: UTF8.self) == "OpusHead" else {
                            throw StickerError.invalidSound("intestazione OpusHead mancante")
                        }
                        channels = Int(pending[9])
                        preSkip = Int(pending[10]) | (Int(pending[11]) << 8)
                        headerPackets = 1
                    } else if headerPackets == 1 {
                        headerPackets = 2 // OpusTags
                    } else {
                        packets.append(Data(pending))
                        completed += 1
                    }
                    pending.removeAll(keepingCapacity: true)
                }
            }
            pages.append(Page(flags: flags, granule: granule, sequence: sequence, checksumValid: checksumValid, completedPackets: completed))
            offset = bodyStart + bodyLength
        }

        guard headerPackets == 2 else { throw StickerError.invalidSound("intestazioni Opus incomplete") }
        return OggOpusReader(
            preSkip: preSkip,
            channels: channels,
            packets: packets,
            pages: pages,
            finalGranule: pages.last?.granule
        )
    }
}

enum OggCRC {
    static let table: [UInt32] = (0..<256).map { index -> UInt32 in
        var remainder = UInt32(index) << 24
        for _ in 0..<8 {
            remainder = (remainder & 0x8000_0000) != 0 ? (remainder << 1) ^ 0x04C1_1DB7 : (remainder << 1)
        }
        return remainder
    }

    static func checksum<C: Collection>(_ bytes: C) -> UInt32 where C.Element == UInt8 {
        var crc: UInt32 = 0
        for byte in bytes {
            crc = (crc << 8) ^ table[Int(((crc >> 24) & 0xFF) ^ UInt32(byte))]
        }
        return crc
    }
}

extension Data {
    mutating func appendLittleEndian<T: FixedWidthInteger>(_ value: T) {
        for index in 0..<(T.bitWidth / 8) {
            append(UInt8(truncatingIfNeeded: value >> (8 * index)))
        }
    }
}

extension FixedWidthInteger {
    var littleEndianBytes: [UInt8] {
        (0..<(Self.bitWidth / 8)).map { UInt8(truncatingIfNeeded: self >> (8 * $0)) }
    }
}
