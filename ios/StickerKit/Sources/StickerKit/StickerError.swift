import Foundation

public enum StickerError: Error, LocalizedError, Equatable {
    case noAudioTrack
    case noVideoTrack
    case unreadableMedia(String)
    case emptyAudio
    case opusFailure(Int)
    case webpFailure(String)
    case stickerTooLarge(Int)
    case soundTooLarge(Int)
    case soundTooLong(Double)
    case invalidSound(String)
    case invalidImage(String)
    case imageExportFailed
    case videoExportFailed(String)
    case cancelled

    public var errorDescription: String? {
        switch self {
        case .noAudioTrack:
            return "Il file non contiene una traccia audio."
        case .noVideoTrack:
            return "Il file non contiene una traccia video."
        case .unreadableMedia(let detail):
            return "Impossibile leggere il file (\(detail))."
        case .emptyAudio:
            return "Il tratto selezionato non contiene audio."
        case .opusFailure(let code):
            return "La codifica del suono non è riuscita (errore \(code))."
        case .webpFailure(let detail):
            return "La creazione dell'immagine animata non è riuscita (\(detail))."
        case .stickerTooLarge(let bytes):
            return "Lo sticker pesa \(bytes / 1024) KB anche alla qualità minima. Accorcia il tratto o usa meno movimento."
        case .soundTooLarge(let bytes):
            return "Il suono pesa \(bytes / 1024) KB, oltre il limite di 256 KB di WhatsApp."
        case .soundTooLong(let seconds):
            return String(format: "Il suono dura %.1f secondi, oltre il limite di 10 secondi di WhatsApp.", seconds)
        case .invalidSound(let detail):
            return "Il suono non rispetta i requisiti di WhatsApp (\(detail))."
        case .invalidImage(let detail):
            return "L'immagine non rispetta i requisiti di WhatsApp (\(detail))."
        case .imageExportFailed:
            return "Impossibile creare l'immagine."
        case .videoExportFailed(let detail):
            return "Impossibile creare il video (\(detail))."
        case .cancelled:
            return "Operazione annullata."
        }
    }
}
