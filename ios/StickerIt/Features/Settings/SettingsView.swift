import StickerKit
import SwiftUI

struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @AppStorage(SettingsKey.publisher) private var publisher = SettingsDefault.publisher
    @AppStorage(SettingsKey.normalizeAudio) private var normalizeAudio = SettingsDefault.normalizeAudio
    @AppStorage(SettingsKey.youTubeFallback) private var youTubeFallback = SettingsDefault.youTubeFallback
    @AppStorage(SettingsKey.defaultShape) private var defaultShape = SettingsDefault.defaultShape
    @AppStorage(SettingsKey.defaultOutline) private var defaultOutline = SettingsDefault.defaultOutline

    private var version: String {
        let short = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0"
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1"
        return "\(short) (\(build))"
    }

    var body: some View {
        Form {
            Section {
                TextField("Autore", text: $publisher)
                    .textInputAutocapitalization(.words)
            } header: {
                Text("Autore dei nuovi pacchetti")
            } footer: {
                Text("Compare in WhatsApp sotto il nome del pacchetto.")
            }

            Section {
                Picker("Forma", selection: $defaultShape) {
                    ForEach(StickerShape.allCases, id: \.self) { shape in
                        Text(shape.title).tag(shape.rawValue)
                    }
                }
                Toggle("Bordo bianco", isOn: $defaultOutline)
                Toggle("Volume uniforme", isOn: $normalizeAudio)
            } header: {
                Text("Nuovi sticker")
            } footer: {
                Text("Il volume uniforme porta tutti i suoni allo stesso livello, come consiglia WhatsApp.")
            }

            Section {
                Toggle("Server di riserva", isOn: $youTubeFallback)
            } header: {
                Text("YouTube")
            } footer: {
                Text("Se la lettura del video sull'iPhone non riesce, StickerIt chiede gli indirizzi dei file al servizio gratuito di YouTubeKit. Il download resta sul tuo iPhone.")
            }

            Section {
                NavigationLink {
                    HelpView()
                } label: {
                    Label("Come si usano", systemImage: "questionmark.circle")
                }
                NavigationLink {
                    LegalView()
                } label: {
                    Label("Privacy e note legali", systemImage: "hand.raised")
                }
                NavigationLink {
                    LicensesView()
                } label: {
                    Label("Licenze", systemImage: "doc.text")
                }
                LabeledContent("Versione", value: version)
            }
        }
        .navigationTitle("Impostazioni")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Fine") { dismiss() }
            }
        }
    }
}

struct HelpView: View {
    var body: some View {
        List {
            HelpSection(
                title: "Creare uno sticker",
                symbol: "wand.and.stars",
                steps: [
                    "Tocca Nuovo sticker e scegli un video, un audio (MP3, M4A, WAV), una foto o un link di YouTube.",
                    "Scorri l'onda sonora per scegliere la parte da usare, fino a 10 secondi.",
                    "Con Forma, Testo, Audio e Immagine sistemi l'aspetto. Trascina e pizzica l'anteprima per inquadrare.",
                    "Tocca Avanti, aggiungi qualche emoji e salva lo sticker in un pacchetto.",
                ]
            )
            HelpSection(
                title: "Aggiungerlo a WhatsApp",
                symbol: "arrow.up.forward.app",
                steps: [
                    "Un pacchetto deve avere da 3 a 30 sticker.",
                    "Apri il pacchetto e tocca Aggiungi a WhatsApp, poi conferma in WhatsApp.",
                    "Dopo una modifica, invia di nuovo il pacchetto per aggiornarlo.",
                ]
            )
            HelpSection(
                title: "I suoni",
                symbol: "speaker.wave.2",
                steps: [
                    "I suoni funzionano con WhatsApp \(StickerLimits.minimumWhatsAppVersionForSounds) o successivo su iPhone e 2.26.48.10 su Android.",
                    "Chi riceve lo sticker lo vede muto: tocca lo sticker per sentirlo.",
                    "WhatsApp Web e Desktop per ora non riproducono i suoni degli sticker.",
                ]
            )
            HelpSection(
                title: "Un solo sticker, senza pacchetto",
                symbol: "square.and.arrow.down",
                steps: [
                    "Salva lo sticker come video nelle Foto.",
                    "In una chat di WhatsApp apri gli sticker e tocca Crea sticker.",
                    "Scegli il video e attiva il suono con il pulsante delle onde. WhatsApp può accorciare l'audio a pochi secondi.",
                ]
            )
            HelpSection(
                title: "Spostare i pacchetti",
                symbol: "arrow.left.arrow.right",
                steps: [
                    "Dal menu del pacchetto scegli Esporta pacchetto: ottieni un file .stickerit.",
                    "Il file si apre con StickerIt su iPhone, con il programma per Windows e con il sito.",
                ]
            )
        }
        .listStyle(.insetGrouped)
        .navigationTitle("Come si usano")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct HelpSection: View {
    let title: String
    let symbol: String
    let steps: [String]

    var body: some View {
        Section {
            ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text("\(index + 1)")
                        .font(.subheadline.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(Color.accentColor)
                        .frame(width: 18, alignment: .leading)
                    Text(step)
                        .font(.subheadline)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.vertical, 2)
            }
        } header: {
            Label(title, systemImage: symbol)
        }
    }
}

struct LicensesView: View {
    private struct Component {
        let name: String
        let license: String
        let note: String
    }

    private let components: [Component] = [
        Component(name: "libwebp", license: "BSD 3-Clause, Google", note: "Codifica e decodifica degli sticker animati WebP."),
        Component(name: "Opus", license: "BSD 3-Clause, Xiph.Org e altri", note: "Codifica dei suoni nel formato richiesto da WhatsApp."),
        Component(name: "YouTubeKit", license: "MIT, Alexander Eichhorn", note: "Lettura dei video di YouTube sul dispositivo."),
    ]

    var body: some View {
        List {
            Section {
                Text("Questo programma è software libero: puoi ridistribuirlo e modificarlo secondo i termini della GNU General Public License, versione 3, pubblicata dalla Free Software Foundation.")
                Text("È distribuito nella speranza che sia utile, ma **senza alcuna garanzia**, neppure la garanzia implicita di commerciabilità o di idoneità per un fine particolare. Per i dettagli leggi la licenza.")
                Link("GNU General Public License, versione 3", destination: LegalLinks.license)
                Link("Codice sorgente", destination: LegalLinks.source)
            } header: {
                Text("StickerIt © 2026 Centoventotto")
            }
            .font(.subheadline)

            Section {
                ForEach(components, id: \.name) { component in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(component.name)
                            .font(.headline)
                        Text(component.license)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        Text(component.note)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 4)
                }
            } header: {
                Text("Componenti open source")
            }
        }
        .navigationTitle("Licenze")
        .navigationBarTitleDisplayMode(.inline)
    }
}

enum LegalLinks {
    static let page = URL(string: "https://centoventotto.dev/fun/stickerit/privacy.html")!
    static let source = URL(string: "https://github.com/Centoventotto/StickerIt")!
    static let license = URL(string: "https://github.com/Centoventotto/StickerIt/blob/main/LICENSE")!
    static let mail = URL(string: "mailto:devs@centoventotto.dev")!
    static let whatsApp = URL(string: "https://www.whatsapp.com/legal/privacy-policy-eea")!
    static let garante = URL(string: "https://www.garanteprivacy.it")!
}

/// Privacy and legal notes for the iPhone app. The full text, the same as the site and the other
/// apps, is on the privacy page: keep the two in step.
struct LegalView: View {
    var body: some View {
        List {
            Section {
                Text("StickerIt non ha account e non usa cookie, statistiche o pubblicità.")
                Text("Video, audio, foto e sticker vengono elaborati e salvati sull'iPhone: non arrivano mai a noi.")
            } header: {
                Text("In breve")
            }

            Section {
                Text("**WhatsApp**: quando aggiungi un pacchetto, l'app passa gli sticker a WhatsApp sull'iPhone. Da lì vale l'informativa di WhatsApp.")
                Link("Informativa di WhatsApp", destination: LegalLinks.whatsApp)
                Text("**Video da YouTube**: l'app si collega direttamente a YouTube per leggere e scaricare il video, come farebbe un browser. YouTube riceve il tuo indirizzo IP e il link.")
                Text("**Server di riserva**: se la lettura sull'iPhone non riesce e in Impostazioni è attivo Server di riserva (lo è all'inizio), l'app si collega al servizio gratuito di YouTubeKit, gestito dall'autore della libreria, che riceve il link del video e il tuo indirizzo IP. Puoi disattivarlo in Impostazioni.")
                Text("**Codici QR del programma per Windows**: il pacchetto passa direttamente dal computer all'iPhone sulla rete locale, senza passare da internet.")
            } header: {
                Text("Quando l'app si collega a internet")
            } footer: {
                Text("Solo quando usi queste funzioni.")
            }

            Section {
                Text("Titolare del trattamento: Centoventotto. Noi non conserviamo dati personali: quello che StickerIt salva resta sull'iPhone finché non lo cancelli o elimini l'app.")
                Text("Puoi chiedere di accedere ai tuoi dati, correggerli o cancellarli, limitarne il trattamento od opporti (articoli da 15 a 21 del GDPR), e puoi proporre reclamo al Garante per la protezione dei dati personali.")
                Link("devs@centoventotto.dev", destination: LegalLinks.mail)
                Link("Garante per la protezione dei dati personali", destination: LegalLinks.garante)
            } header: {
                Text("Titolare e diritti")
            }

            Section {
                Text("StickerIt è un progetto gratuito e open source di Centoventotto, senza scopo di lucro: non vende nulla e non mostra pubblicità.")
                Text("Non è affiliato a WhatsApp LLC, Meta Platforms, Google LLC o YouTube, né da loro sponsorizzato o approvato. WhatsApp è un marchio di WhatsApp LLC e YouTube è un marchio di Google LLC.")
                Text("Video, audio e immagini li scegli tu, e sei tu a rispondere di come li usi. Usa solo contenuti che hai creato tu o che hai il diritto di usare e condividere, rispetta le condizioni dei siti da cui provengono e i diritti delle persone che compaiono.")
                Text("StickerIt è fornito così com'è, senza garanzie di alcun tipo, nei limiti consentiti dalla legge.")
            } header: {
                Text("Note legali")
            }

            Section {
                Link("Informativa completa", destination: LegalLinks.page)
            } footer: {
                Text("Ultimo aggiornamento: 20 dicembre 2026.")
            }
        }
        .font(.subheadline)
        .navigationTitle("Privacy e note legali")
        .navigationBarTitleDisplayMode(.inline)
    }
}
