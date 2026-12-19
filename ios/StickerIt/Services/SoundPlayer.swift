import AVFoundation
import Observation
import StickerKit

/// Plays sticker sounds and editor previews. Opus is decoded with the app's own decoder, so the
/// user hears exactly what WhatsApp will receive.
@MainActor
@Observable
final class SoundPlayer: NSObject, AVAudioPlayerDelegate {
    private(set) var isPlaying = false
    private(set) var startedAt: Date?
    private(set) var duration: Double = 0
    private var player: AVAudioPlayer?
    private var token = UUID()

    static func configureSession() {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [.mixWithOthers])
    }

    /// Plays decoded PCM audio. Returns once playback has started.
    func play(_ audio: PCMAudio, loop: Bool = false) {
        play(wav: WAVFile.data(from: audio), loop: loop)
    }

    func play(wav: Data, loop: Bool = false) {
        stop()
        do {
            try AVAudioSession.sharedInstance().setActive(true)
            let player = try AVAudioPlayer(data: wav)
            player.numberOfLoops = loop ? -1 : 0
            player.delegate = self
            player.prepareToPlay()
            player.play()
            self.player = player
            duration = player.duration
            startedAt = .now
            isPlaying = true
            token = UUID()
        } catch {
            isPlaying = false
        }
    }

    /// Decodes and plays an Ogg Opus sticker sound.
    func playOpus(_ data: Data, loop: Bool = false) async {
        let decoded = await Task.detached(priority: .userInitiated) { try? OpusSound.decode(data) }.value
        guard let decoded else { return }
        play(decoded, loop: loop)
    }

    var currentTime: Double {
        player?.currentTime ?? 0
    }

    func stop() {
        player?.stop()
        player = nil
        isPlaying = false
        startedAt = nil
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in
            if self.player === player {
                self.isPlaying = false
                self.startedAt = nil
            }
        }
    }
}
