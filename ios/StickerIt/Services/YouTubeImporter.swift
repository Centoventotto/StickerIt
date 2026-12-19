import Foundation
import YouTubeKit

enum YouTubeImportError: LocalizedError {
    case invalidLink
    case noAudio
    case noVideo
    case unavailable(String)
    case failed(String)

    var errorDescription: String? {
        switch self {
        case .invalidLink:
            return "Il link non sembra un video di YouTube. Copia il link dal tasto Condividi di YouTube."
        case .noAudio:
            return "Non ho trovato l'audio di questo video."
        case .noVideo:
            return "Non ho trovato una versione del video compatibile con l'iPhone. Puoi usare solo l'audio con la copertina."
        case .unavailable(let reason):
            return reason
        case .failed(let detail):
            return "YouTube non ha risposto come previsto (\(detail)). Riprova tra poco: se continua, prova ad attivare il server di riserva nelle impostazioni."
        }
    }
}

/// Downloads the audio (and optionally the video) of a YouTube link directly on the iPhone.
enum YouTubeImporter {
    enum Visual: String, CaseIterable, Identifiable {
        case video
        case cover

        var id: String { rawValue }

        var title: String {
            switch self {
            case .video: return "Video"
            case .cover: return "Copertina"
            }
        }
    }

    struct Progress: Sendable {
        var message: String
        var fraction: Double?
    }

    /// Video id from any common YouTube link (watch, youtu.be, shorts, embed, live, music).
    static func videoID(from text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let isID: (String) -> Bool = { candidate in
            candidate.count == 11 && candidate.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
        }
        if isID(trimmed) { return trimmed }

        // Accept a link pasted together with other text.
        let token = trimmed.split(whereSeparator: { $0.isWhitespace }).first { $0.contains("youtu") }.map(String.init) ?? trimmed
        let withScheme = token.contains("://") ? token : "https://" + token
        guard let components = URLComponents(string: withScheme), let host = components.host?.lowercased() else { return nil }
        let path = components.path.split(separator: "/").map(String.init)

        if host == "youtu.be" || host.hasSuffix(".youtu.be") {
            return path.first.flatMap { isID($0) ? $0 : nil }
        }
        guard host == "youtube.com" || host.hasSuffix(".youtube.com") || host == "youtube-nocookie.com" || host.hasSuffix(".youtube-nocookie.com") else {
            return nil
        }
        if let value = components.queryItems?.first(where: { $0.name == "v" })?.value, isID(value) {
            return value
        }
        if path.count >= 2, ["shorts", "embed", "live", "v", "e"].contains(path[0]), isID(path[1]) {
            return path[1]
        }
        return nil
    }

    static func load(
        link: String,
        visual: Visual,
        allowRemoteFallback: Bool,
        progress: @escaping @Sendable (Progress) -> Void
    ) async throws -> ImportedMedia {
        guard let id = videoID(from: link) else { throw YouTubeImportError.invalidLink }

        progress(Progress(message: "Lettura del video", fraction: nil))
        let methods: [YouTube.ExtractionMethod] = allowRemoteFallback ? [.local, .remote] : [.local]
        let youtube = YouTube(videoID: id, methods: methods)

        let streams: [YouTubeKit.Stream]
        do {
            streams = try await youtube.streams
        } catch let error as YouTubeKitError {
            throw mapped(error)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw YouTubeImportError.failed(error.localizedDescription)
        }
        try Task.checkCancellation()

        let metadata = try? await youtube.metadata
        let title = metadata?.title

        // Audio: AAC in MP4, around 128 kbps.
        let audioCandidates = streams.filterAudioOnly()
            .filter { $0.fileExtension == .m4a && $0.audioCodec == .mp4a }
            .sorted { ($0.bitrate ?? 0) < ($1.bitrate ?? 0) }
        let audioStream = audioCandidates.first(where: { ($0.bitrate ?? 0) >= 96_000 }) ?? audioCandidates.last
            ?? streams.filter { $0.isProgressive && $0.isNativelyPlayable && $0.fileExtension == .mp4 }.first

        // Video: H.264, small enough for a 512 x 512 sticker.
        var videoStream: YouTubeKit.Stream?
        if visual == .video {
            let candidates = streams.filterVideoOnly()
                .filter { $0.videoCodec == .avc1 && $0.fileExtension == .mp4 }
            videoStream = pickVideo(candidates)
            if videoStream == nil {
                videoStream = streams.filter { $0.isProgressive && $0.videoCodec == .avc1 && $0.fileExtension == .mp4 }
                    .sorted { ($0.videoResolution ?? 0) < ($1.videoResolution ?? 0) }
                    .last
            }
            guard videoStream != nil else { throw YouTubeImportError.noVideo }
        }
        guard let audioStream else { throw YouTubeImportError.noAudio }

        let base = MediaStorage.importsDirectory.appendingPathComponent("youtube-\(id)-\(UUID().uuidString.prefix(8))")
        let audioURL = base.appendingPathExtension("m4a")
        let videoURL = base.appendingPathExtension("mp4")
        let coverURL = base.appendingPathExtension("jpg")

        let audioLength = contentLength(of: audioStream)
        let videoLength = videoStream.flatMap(contentLength(of:))
        let totalBytes = Double((audioLength ?? 0) + (videoLength ?? 0))
        let tracker = ProgressTracker(total: totalBytes, report: { fraction in
            progress(Progress(message: "Download", fraction: fraction))
        })

        progress(Progress(message: "Download", fraction: 0))
        try await audioStream.waitUntilAvailable()
        try await withThrowingTaskGroup(of: Void.self) { group in
            group.addTask {
                try await ChunkedDownloader.download(
                    audioStream.url, to: audioURL, expectedLength: audioLength, maxBytes: 300 * 1024 * 1024,
                    progress: { tracker.update(part: 0, fraction: $0, weight: Double(audioLength ?? 0)) }
                )
            }
            if let videoStream {
                group.addTask {
                    try await videoStream.waitUntilAvailable()
                    try await ChunkedDownloader.download(
                        videoStream.url, to: videoURL, expectedLength: videoLength, maxBytes: 600 * 1024 * 1024,
                        progress: { tracker.update(part: 1, fraction: $0, weight: Double(videoLength ?? 0)) }
                    )
                }
            }
            try await group.waitForAll()
        }

        var imageURL: URL?
        if visual == .cover {
            progress(Progress(message: "Copertina", fraction: nil))
            for candidate in coverCandidates(id: id, metadataURL: metadata?.thumbnail?.url) {
                if (try? await ChunkedDownloader.downloadSmall(candidate, to: coverURL)) != nil {
                    imageURL = coverURL
                    break
                }
            }
        }

        return ImportedMedia(
            audioURL: audioURL,
            videoURL: videoStream == nil ? nil : videoURL,
            imageURL: imageURL,
            title: title
        )
    }

    private static func pickVideo(_ candidates: [YouTubeKit.Stream]) -> YouTubeKit.Stream? {
        let sorted = candidates.sorted { ($0.videoResolution ?? 0) < ($1.videoResolution ?? 0) }
        // 480p gives a sharp 512 x 512 crop; take less when the file would be very large.
        for resolution in [480, 360, 720, 240] {
            if let stream = sorted.first(where: { $0.videoResolution == resolution }) {
                if let length = contentLength(of: stream), length > 250 * 1024 * 1024, resolution > 240 { continue }
                return stream
            }
        }
        return sorted.first { ($0.videoResolution ?? 0) <= 720 } ?? sorted.first
    }

    private static func contentLength(of stream: YouTubeKit.Stream) -> Int64? {
        URLComponents(url: stream.url, resolvingAgainstBaseURL: false)?
            .queryItems?.first { $0.name == "clen" }?.value.flatMap(Int64.init)
    }

    private static func coverCandidates(id: String, metadataURL: URL?) -> [URL] {
        var urls: [URL] = []
        for name in ["maxresdefault", "sddefault", "hqdefault"] {
            if let url = URL(string: "https://i.ytimg.com/vi/\(id)/\(name).jpg") { urls.append(url) }
        }
        if let metadataURL { urls.insert(metadataURL, at: 1) }
        return urls
    }

    private static func mapped(_ error: YouTubeKitError) -> YouTubeImportError {
        switch error {
        case .videoUnavailable, .recordingUnavailable:
            return .unavailable("Il video non è disponibile o è stato rimosso.")
        case .videoAgeRestricted:
            return .unavailable("Il video ha limiti di età: YouTube non lo fa scaricare senza accesso.")
        case .videoPrivate:
            return .unavailable("Il video è privato.")
        case .membersOnly:
            return .unavailable("Il video è riservato agli abbonati del canale.")
        case .videoRegionBlocked:
            return .unavailable("Il video non è disponibile nel tuo paese.")
        case .liveStreamError:
            return .unavailable("Le dirette non si possono usare: aspetta che diventino un video normale.")
        default:
            return .failed(error.rawValue)
        }
    }
}

/// Combines the progress of parallel downloads into one value.
private final class ProgressTracker: @unchecked Sendable {
    private let lock = NSLock()
    private var parts: [Int: Double] = [:]
    private let total: Double
    private let report: @Sendable (Double) -> Void

    init(total: Double, report: @escaping @Sendable (Double) -> Void) {
        self.total = total
        self.report = report
    }

    func update(part: Int, fraction: Double, weight: Double) {
        lock.lock()
        parts[part] = total > 0 ? fraction * weight : fraction
        let done = parts.values.reduce(0, +)
        let value = total > 0 ? done / total : done / Double(max(1, parts.count))
        lock.unlock()
        report(min(1, value))
    }
}
