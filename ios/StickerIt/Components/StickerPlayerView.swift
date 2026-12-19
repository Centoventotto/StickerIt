import StickerKit
import SwiftUI

/// Large preview of a sticker with its sound, both started together and looped.
struct StickerPlayerView: View {
    let webp: Data
    let sound: Data?

    @State private var anchor = Date()
    @State private var player = SoundPlayer()
    @State private var decoded: PCMAudio?
    @State private var muted = false

    var body: some View {
        StickerTile(corner: Theme.canvasCorner) {
            AnimatedStickerView(data: webp, anchor: anchor)
                .padding(6)
        }
        .overlay(alignment: .bottomTrailing) {
            if sound != nil {
                Button {
                    muted.toggle()
                    restart()
                } label: {
                    Image(systemName: muted ? "speaker.slash.fill" : "speaker.wave.2.fill")
                        .font(.system(size: 15, weight: .semibold))
                        .frame(width: 40, height: 40)
                        .background(.regularMaterial, in: Circle())
                }
                .buttonStyle(.plain)
                .padding(12)
                .accessibilityLabel(muted ? "Attiva l'audio" : "Disattiva l'audio")
            }
        }
        .contentShape(Rectangle())
        .onTapGesture { restart() }
        .accessibilityAction(named: "Riproduci dall'inizio") { restart() }
        .task(id: webp) {
            if let sound {
                let data = sound
                decoded = await Task.detached(priority: .userInitiated) { try? OpusSound.decode(data) }.value
            } else {
                decoded = nil
            }
            restart()
        }
        .onDisappear { player.stop() }
    }

    private func restart() {
        player.stop()
        anchor = .now
        if !muted, let decoded {
            player.play(decoded, loop: true)
        }
    }
}

/// Up to three emoji, typed or picked from common ones. WhatsApp uses them for search.
struct EmojiPicker: View {
    @Binding var emojis: [String]

    private static let suggestions = ["😂", "❤️", "👍", "😮", "😢", "😡", "🔥", "🎉", "🙏", "😎", "🥳", "💀"]

    @State private var text = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                ForEach(0..<StickerLimits.maxEmojis, id: \.self) { index in
                    let value = index < emojis.count ? emojis[index] : nil
                    ZStack {
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .fill(Theme.tileBackground)
                        if let value {
                            Text(value).font(.title2)
                        } else {
                            Image(systemName: "plus")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(.tertiary)
                        }
                    }
                    .frame(width: 44, height: 44)
                    .onTapGesture {
                        if let value { emojis.removeAll { $0 == value } }
                    }
                    .accessibilityLabel(value ?? "Vuoto")
                    .accessibilityHint(value == nil ? "" : "Tocca per togliere")
                }
                TextField("Scrivi emoji", text: $text)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .onChange(of: text) { _, newValue in
                        guard !newValue.isEmpty else { return }
                        add(WhatsAppPackPayload.canonicalEmojis([newValue]))
                        text = ""
                    }
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(Self.suggestions, id: \.self) { emoji in
                        let canonical = WhatsAppPackPayload.canonicalEmojis([emoji]).first ?? emoji
                        let selected = emojis.contains(canonical)
                        Button {
                            if selected {
                                emojis.removeAll { $0 == canonical }
                            } else {
                                add([canonical])
                            }
                        } label: {
                            Text(emoji)
                                .font(.title3)
                                .frame(width: 40, height: 40)
                                .background(
                                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                                        .fill(selected ? Color.accentColor.opacity(0.16) : Theme.tileBackground)
                                )
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(selected ? .isSelected : [])
                    }
                }
            }
        }
    }

    private func add(_ values: [String]) {
        var result = emojis
        for value in values where !result.contains(value) {
            result.append(value)
        }
        emojis = Array(result.suffix(StickerLimits.maxEmojis))
    }
}
