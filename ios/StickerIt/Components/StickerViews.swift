import StickerKit
import SwiftUI
import UIKit

/// Loads small PNG previews from disk once and keeps them in memory.
final class ThumbnailCache: @unchecked Sendable {
    static let shared = ThumbnailCache()
    private let cache = NSCache<NSURL, UIImage>()

    init() {
        cache.countLimit = 300
    }

    func cached(_ url: URL) -> UIImage? {
        cache.object(forKey: url as NSURL)
    }

    func image(for url: URL) async -> UIImage? {
        if let image = cached(url) { return image }
        let image = await Task.detached(priority: .utility) { () -> UIImage? in
            guard let data = try? Data(contentsOf: url), let image = UIImage(data: data) else { return nil }
            return image.preparingForDisplay() ?? image
        }.value
        if let image { cache.setObject(image, forKey: url as NSURL) }
        return image
    }

    func remove(_ url: URL) {
        cache.removeObject(forKey: url as NSURL)
    }
}

/// Still preview of a saved sticker.
struct StickerThumbnail: View {
    let url: URL
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            if let image = image ?? ThumbnailCache.shared.cached(url) {
                Image(uiImage: image)
                    .resizable()
                    .interpolation(.high)
                    .scaledToFit()
            } else {
                Color.clear
            }
        }
        .task(id: url) {
            image = await ThumbnailCache.shared.image(for: url)
        }
    }
}

/// Plays an animated WebP sticker. `anchor` lets the sound and the animation start together.
struct AnimatedStickerView: View {
    let data: Data
    var anchor: Date
    var isAnimating: Bool = true

    @State private var frames: [DecodedFrame] = []
    @State private var ends: [Int] = []

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !isAnimating || frames.count < 2)) { timeline in
            if let image = frame(at: timeline.date) {
                Image(decorative: image, scale: 1)
                    .resizable()
                    .interpolation(.high)
                    .scaledToFit()
            } else {
                Color.clear
            }
        }
        .aspectRatio(1, contentMode: .fit)
        .task(id: data) {
            let source = data
            let decoded = await Task.detached(priority: .userInitiated) {
                (try? WebPCodec.decodeFrames(source)) ?? []
            }.value
            var total = 0
            var cumulative: [Int] = []
            for frame in decoded {
                total += max(1, frame.durationMs)
                cumulative.append(total)
            }
            ends = cumulative
            frames = decoded
        }
    }

    private func frame(at date: Date) -> CGImage? {
        guard !frames.isEmpty, let total = ends.last, total > 0 else { return nil }
        guard isAnimating else { return frames[0].image }
        let elapsed = Int(max(0, date.timeIntervalSince(anchor)) * 1000) % total
        let index = ends.firstIndex(where: { elapsed < $0 }) ?? frames.count - 1
        return frames[index].image
    }
}

/// Grey rounded tile that holds a sticker preview.
struct StickerTile<Content: View>: View {
    var corner: CGFloat = Theme.tileCorner
    @ViewBuilder var content: Content

    var body: some View {
        RoundedRectangle(cornerRadius: corner, style: .continuous)
            .fill(Theme.tileBackground)
            .overlay {
                content.padding(8)
            }
            .aspectRatio(1, contentMode: .fit)
    }
}

/// Activity sheet for files.
struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

struct SharedFile: Identifiable {
    let id = UUID()
    let url: URL
}

/// Blocks the screen while something long is running.
struct BusyOverlay: View {
    let title: String
    var detail: String?
    var fraction: Double?
    var onCancel: (() -> Void)?

    var body: some View {
        ZStack {
            Color.black.opacity(0.28).ignoresSafeArea()
            VStack(spacing: 14) {
                if let fraction {
                    ProgressView(value: fraction)
                        .progressViewStyle(.linear)
                        .frame(width: 180)
                } else {
                    ProgressView()
                        .controlSize(.large)
                }
                VStack(spacing: 4) {
                    Text(title)
                        .font(.headline)
                    if let detail {
                        Text(detail)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .monospacedDigit()
                    }
                }
                .multilineTextAlignment(.center)
                if let onCancel {
                    Button("Annulla", role: .cancel, action: onCancel)
                        .buttonStyle(.bordered)
                }
            }
            .padding(.horizontal, 28)
            .padding(.vertical, 24)
            .frame(minWidth: 240)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        .transition(.opacity)
    }
}
