# StickerIt

StickerIt crea sticker animati **con il suono** per WhatsApp partendo da un video, da un audio o da un link di YouTube.

- **iPhone**: app nativa in SwiftUI (cartella `ios/`).
- **Windows**: programma desktop (in arrivo, cartella `windows/`).
- **Sito**: versione web che lavora tutta nel browser (in arrivo, cartella `web/`).

## Cosa fa

- Importa video dalla libreria o da File (MP4, MOV), audio (MP3, M4A, WAV), foto e link di YouTube (Short compresi).
- Scegli fino a 10 secondi scorrendo l'onda sonora; l'anteprima mostra lo sticker finito.
- Inquadratura con trascinamento e zoom, forme (quadrato, arrotondato, cerchio, soggetto ritagliato), bordo bianco e testo.
- Un audio senza immagine diventa un'onda sonora animata; puoi usare una foto come copertina o un altro video come immagine.
- Volume uniforme (normalizzazione EBU R128) come consiglia WhatsApp.
- Pacchetti da 3 a 30 sticker, inviati a WhatsApp con il metodo ufficiale.
- Esportazione come video per l'editor di sticker di WhatsApp e come file `.stickerit` per spostare i pacchetti tra iPhone, PC e sito.

## Regole di WhatsApp rispettate

Dalla documentazione ufficiale ([WhatsApp/stickers](https://github.com/WhatsApp/stickers)):

| Elemento | Limite |
| --- | --- |
| Sticker animato | WebP 512 × 512, al massimo 500 KB, fotogrammi da almeno 8 ms, durata fino a 10 s |
| Suono | Opus in contenitore Ogg, mono, volume normalizzato, al massimo 256 KB e 10 s, senza buchi nei timestamp |
| Icona del pacchetto | PNG 96 × 96, al massimo 50 KB |
| Pacchetto | da 3 a 30 sticker, tutti animati o tutti fermi |

I suoni funzionano con WhatsApp 2.26.48.23 o successivo su iPhone e 2.26.48.10 su Android. Se un suono non è valido WhatsApp rifiuta l'intero pacchetto, per questo StickerIt controlla ogni file prima dell'invio.

## Installare l'app per iPhone

L'app viene compilata da GitHub Actions come **IPA non firmata**:

1. Apri la scheda **Actions**, scegli l'ultima esecuzione riuscita del flusso **iOS** e scarica l'artefatto `StickerIt-iOS-…` (contiene `StickerIt.ipa`). Le versioni pubblicate con un tag `ios-v…` si trovano anche in **Releases**.
2. Installa l'IPA con uno strumento di sideload che la firma con il tuo Apple ID, per esempio Sideloadly, AltStore o SideStore (oppure TrollStore se il dispositivo lo supporta).

Requisiti: iOS 17 o successivo.

## Struttura

```
ios/
  StickerKit/   motore degli sticker (Swift Package): WebP con libwebp, Opus/Ogg con libopus,
                normalizzazione, ritaglio, testi, validazione, esportazione video, test
  StickerIt/    app SwiftUI
  Config/       Info.plist
  project.yml   progetto XcodeGen
.github/workflows/ios.yml   test del motore e compilazione dell'IPA
```

## Compilare in locale (macOS)

```sh
brew install xcodegen
cd ios
xcodegen generate
open StickerIt.xcodeproj
```

Per i test del motore: `cd ios/StickerKit && swift test`.

## Il formato .stickerit

È un file JSON con nome, autore, icona e sticker (immagini WebP e suoni Opus in base64). Lo usano tutte le versioni di StickerIt per scambiarsi i pacchetti.

## Componenti open source

- [libwebp](https://chromium.googlesource.com/webm/libwebp) (BSD 3-Clause) tramite [SDWebImage/libwebp-Xcode](https://github.com/SDWebImage/libwebp-Xcode)
- [Opus](https://opus-codec.org) (BSD 3-Clause) tramite [alta/swift-opus](https://github.com/alta/swift-opus)
- [YouTubeKit](https://github.com/alexeichhorn/YouTubeKit) (MIT)

Usa contenuti di cui hai i diritti o per uso personale.
