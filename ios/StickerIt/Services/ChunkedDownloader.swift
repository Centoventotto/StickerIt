import Foundation

enum DownloadError: LocalizedError {
    case badResponse(Int)
    case tooLarge(Int64)
    case empty

    var errorDescription: String? {
        switch self {
        case .badResponse(let status):
            return "Il server ha risposto con un errore (\(status)). Riprova tra poco."
        case .tooLarge(let bytes):
            let size = ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file)
            return "Il file è troppo grande da scaricare (\(size)). Scegli un video più corto."
        case .empty:
            return "Il download non ha restituito dati."
        }
    }
}

/// Downloads a file in pieces of a few megabytes. Video servers slow down long single requests,
/// while short range requests arrive at full speed.
enum ChunkedDownloader {
    static let chunkSize: Int64 = 8 * 1024 * 1024

    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.default
        configuration.timeoutIntervalForRequest = 30
        configuration.waitsForConnectivity = false
        configuration.httpMaximumConnectionsPerHost = 4
        return URLSession(configuration: configuration)
    }()

    /// Downloads `url` to `destination`. `expectedLength` comes from the stream's `clen`
    /// parameter when known.
    static func download(
        _ url: URL,
        to destination: URL,
        expectedLength: Int64?,
        maxBytes: Int64,
        progress: @escaping @Sendable (Double) -> Void
    ) async throws {
        if let expectedLength, expectedLength > maxBytes { throw DownloadError.tooLarge(expectedLength) }

        FileManager.default.createFile(atPath: destination.path, contents: nil)
        let handle = try FileHandle(forWritingTo: destination)
        defer { try? handle.close() }

        var offset: Int64 = 0
        var total = expectedLength
        while total == nil || offset < total! {
            try Task.checkCancellation()
            var end = offset + chunkSize - 1
            if let total { end = min(end, total - 1) }

            let (data, response) = try await fetch(url, range: offset...end)
            if total == nil {
                total = response.totalLength ?? (response.statusCode == 200 ? Int64(data.count) : nil)
                if let total, total > maxBytes { throw DownloadError.tooLarge(total) }
            }
            if data.isEmpty { break }
            try handle.write(contentsOf: data)
            offset += Int64(data.count)
            if let total, total > 0 { progress(min(1, Double(offset) / Double(total))) }
            // A server that ignores ranges sends the whole file at once.
            if response.statusCode == 200 { break }
            if total == nil && Int64(data.count) < chunkSize { break }
        }
        guard offset > 0 else { throw DownloadError.empty }
        progress(1)
    }

    private struct ChunkResponse {
        var statusCode: Int
        var totalLength: Int64?
    }

    private static func fetch(_ url: URL, range: ClosedRange<Int64>) async throws -> (Data, ChunkResponse) {
        var lastError: Error = DownloadError.empty
        for attempt in 0..<4 {
            if attempt > 0 {
                try await Task.sleep(nanoseconds: UInt64(attempt) * 700_000_000)
            }
            var request = URLRequest(url: url)
            request.setValue("bytes=\(range.lowerBound)-\(range.upperBound)", forHTTPHeaderField: "Range")
            do {
                let (data, response) = try await session.data(for: request)
                guard let http = response as? HTTPURLResponse else { throw DownloadError.badResponse(0) }
                guard http.statusCode == 200 || http.statusCode == 206 else {
                    lastError = DownloadError.badResponse(http.statusCode)
                    // Expired or forbidden links do not recover by retrying.
                    if http.statusCode == 403 || http.statusCode == 404 || http.statusCode == 410 { throw lastError }
                    continue
                }
                var total: Int64?
                if let contentRange = http.value(forHTTPHeaderField: "Content-Range"),
                   let slash = contentRange.lastIndex(of: "/") {
                    total = Int64(contentRange[contentRange.index(after: slash)...])
                }
                return (data, ChunkResponse(statusCode: http.statusCode, totalLength: total))
            } catch let error as DownloadError {
                throw error
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                if (error as? URLError)?.code == .cancelled { throw CancellationError() }
                lastError = error
            }
        }
        throw lastError
    }

    /// Simple download for small files such as cover pictures.
    static func downloadSmall(_ url: URL, to destination: URL) async throws {
        let (data, response) = try await session.data(from: url)
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw DownloadError.badResponse(http.statusCode)
        }
        guard !data.isEmpty else { throw DownloadError.empty }
        try data.write(to: destination, options: .atomic)
    }
}
