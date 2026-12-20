# StickerIt

StickerIt crea sticker animati **con il suono** per WhatsApp partendo da un video, da un audio, da una foto o da un link di YouTube.

| Versione | Cartella | Come si ottiene |
| --- | --- | --- |
| **iPhone** | `ios/` | App nativa in SwiftUI. GitHub Actions compila una IPA non firmata. |
| **Android** | `android/` | App con l'interfaccia del sito e le parti native (WhatsApp, link di YouTube). GitHub Actions compila l'APK. |
| **Windows** | `windows/` | Programma con la stessa interfaccia, link scaricati con yt-dlp e invio al telefono con un codice QR. GitHub Actions compila `StickerIt.exe`. |
| **Sito** | `web/` | Lavora tutto nel browser, senza server. Accetta file, non link. |

## Cosa fa

- Importa video (MP4, MOV dell'iPhone, WebM), audio (MP3, M4A, WAV, OGG), foto e link di YouTube, Short compresi (app e programma per Windows).
- Scegli fino a 10 secondi scorrendo l'onda sonora, oppure parti dal punto più forte. L'anteprima mostra lo sticker finito.
- Inquadratura con trascinamento e zoom, forme (quadrato, arrotondato, cerchio; su iPhone anche il soggetto ritagliato), bordo bianco e testo.
- Un audio senza immagine diventa un'onda sonora animata. Puoi usare una foto come copertina o un altro video come immagine.
- Volume uniforme (normalizzazione EBU R128), come consiglia WhatsApp.
- Pacchetti da 3 a 30 sticker, aggiunti a WhatsApp con il metodo ufficiale su iPhone e Android.
- Esportazione come file `.stickerit` per spostare i pacchetti tra iPhone, Android, PC e sito, come video MP4 per l'editor di sticker di WhatsApp e come archivio ZIP con i file WebP e Opus.

## Regole di WhatsApp rispettate

Dalla documentazione ufficiale ([WhatsApp/stickers](https://github.com/WhatsApp/stickers)):

| Elemento | Limite |
| --- | --- |
| Sticker animato | WebP 512 × 512, al massimo 500 KB, fotogrammi da almeno 8 ms, durata fino a 10 s |
| Suono | Opus in contenitore Ogg, mono, volume normalizzato, al massimo 256 KB e 10 s, senza buchi nei timestamp |
| Icona del pacchetto | PNG 96 × 96, al massimo 50 KB |
| Pacchetto | da 3 a 30 sticker, tutti animati o tutti fermi, fino a 3 emoji per sticker |

I suoni funzionano con WhatsApp 2.26.48.23 o successivo su iPhone e 2.26.48.10 su Android. Se un suono non è valido WhatsApp rifiuta l'intero pacchetto, per questo StickerIt controlla ogni file prima dell'invio.

## Come arrivano gli sticker su WhatsApp

WhatsApp accetta pacchetti di altre app solo sul telefono.

- **iPhone e Android**: tasto **Aggiungi a WhatsApp** (anche WhatsApp Business). Su Android il tasto mostra se il pacchetto è già in WhatsApp o se va aggiornato dopo una modifica.
- **Windows**: **Invia al telefono** mostra un codice QR. Il telefono, sulla stessa rete Wi-Fi, lo inquadra e apre il pacchetto nell'app StickerIt.
- **Sito e Windows**: il file `.stickerit` si apre con l'app sul telefono. Senza app si può esportare il video MP4 e trasformarlo in sticker dall'editor di WhatsApp.

## Installare

### iPhone

1. Apri la scheda **Actions**, scegli l'ultima esecuzione riuscita del flusso **iOS** e scarica l'artefatto `StickerIt-iOS-…` (contiene `StickerIt.ipa`). Le versioni pubblicate con un tag `ios-v…` si trovano anche in **Releases**.
2. Installa l'IPA con uno strumento di sideload che la firma con il tuo Apple ID, per esempio Sideloadly, AltStore o SideStore (oppure TrollStore se il dispositivo lo supporta).

Requisiti: iOS 17 o successivo.

### Android

1. In **Actions** scegli l'ultima esecuzione riuscita del flusso **Android** e scarica l'artefatto `StickerIt-Android-…` (contiene `StickerIt.apk`). Con un tag `android-v…` l'APK finisce anche in **Releases**.
2. Apri l'APK sul telefono e consenti l'installazione da questa fonte.

Requisiti: Android 8.0 o successivo, Android System WebView aggiornato.

**Firma dell'APK.** Senza chiave, ogni compilazione è firmata con una chiave di debug diversa: per installare una versione nuova bisogna prima disinstallare quella vecchia, e i pacchetti salvati nell'app si perdono. Per firmare sempre con la stessa chiave crea un keystore una volta sola:

```sh
keytool -genkeypair -v -keystore stickerit.jks -alias stickerit -keyalg RSA -keysize 4096 -validity 10000
```

e aggiungi in **Settings → Secrets and variables → Actions** questi secret:

| Secret | Valore |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | il file `stickerit.jks` in base64 |
| `ANDROID_KEYSTORE_PASSWORD` | la password del keystore |
| `ANDROID_KEY_ALIAS` | `stickerit` |
| `ANDROID_KEY_PASSWORD` | la password della chiave |

Conserva una copia del keystore: senza, le versioni future non possono aggiornare l'app installata.

### Windows

1. In **Actions** scegli l'ultima esecuzione riuscita del flusso **Windows** e scarica l'artefatto `StickerIt-Windows-…` (contiene `StickerIt.exe`). Con un tag `windows-v…` il programma finisce anche in **Releases**.
2. Avvia `StickerIt.exe`: non serve installarlo. Il programma non è firmato, quindi la prima volta Windows SmartScreen può chiedere conferma (**Ulteriori informazioni → Esegui comunque**).

Requisiti: Windows 10 o 11 a 64 bit con Microsoft Edge WebView2 (già presente in Windows 11 e nei Windows 10 aggiornati; se manca, il programma apre la pagina da cui scaricarlo).

- I dati stanno in `%LOCALAPPDATA%\StickerIt`.
- **Link**: al primo link il programma scarica dalle pagine ufficiali su GitHub [yt-dlp](https://github.com/yt-dlp/yt-dlp) e [Deno](https://github.com/denoland/deno), che yt-dlp usa per YouTube. Controlla le somme SHA-256 pubblicate con ogni versione e aggiorna yt-dlp una volta al giorno, perché YouTube cambia spesso.
- **Invia al telefono**: il telefono deve essere sulla stessa rete del computer. La prima volta Windows chiede se consentire l'accesso alla rete: consenti le reti private. Il pacchetto resta disponibile finché la finestra è aperta, al massimo 30 minuti.
- Un file aperto con StickerIt (**Apri con**) o trascinato sulla finestra si apre nel programma, anche se è già avviato.

### Sito

Il sito è fatto di file statici e lavora tutto nel browser: i file non vengono caricati da nessuna parte.

```sh
cd web
npm ci
npm run build   # crea web/dist
```

Il contenuto di `web/dist` si può pubblicare su qualsiasi hosting statico con HTTPS (GitHub Pages, Cloudflare Pages, Netlify). I pacchetti restano salvati nel browser. Funziona con Chrome, Edge, Safari e Firefox aggiornati. I video HEVC dell'iPhone si aprono solo nei browser che li sanno leggere; negli altri casi il sito spiega come esportarli in formato compatibile. I link di YouTube non si possono scaricare da un sito: servono l'app o il programma per Windows.

## Struttura

```
web/        interfaccia e motore degli sticker (React, TypeScript, Vite): sito, app Android e programma Windows
android/    app Android in Kotlin: WebView con l'interfaccia, ContentProvider per WhatsApp, link con NewPipe Extractor
windows/    programma Windows (.NET 11, WinForms e WebView2): link con yt-dlp, invio al telefono
ios/
  StickerKit/   motore degli sticker per iPhone (Swift Package): WebP con libwebp, Opus/Ogg con libopus,
                normalizzazione, ritaglio, testi, validazione, esportazione video, test
  StickerIt/    app SwiftUI
  Config/       Info.plist
  project.yml   progetto XcodeGen
.github/workflows/
  ios.yml       test del motore e IPA
  android.yml   test dell'interfaccia e APK
  windows.yml   StickerIt.exe
```

Sito, app Android e programma Windows usano la stessa interfaccia. L'app per iPhone si scambia i pacchetti con le altre versioni tramite il formato `.stickerit`.

## Compilare in locale

**Sito** (Node.js 24 o successivo):

```sh
cd web
npm ci
npm run dev     # anteprima su http://localhost:5173
npm test        # test del motore
```

**Android** (JDK 17 o successivo e Android SDK):

```sh
cd web && npm ci && npm run build:android && cd ..
cd android
./gradlew assembleDebug
```

Per una build di release firmata imposta `STICKERIT_KEYSTORE`, `STICKERIT_KEYSTORE_PASSWORD`, `STICKERIT_KEY_ALIAS` e `STICKERIT_KEY_PASSWORD`, poi `./gradlew assembleRelease`.

**Windows** (.NET SDK 11):

```sh
cd web && npm ci && npm run build:desktop && cd ..
cd windows/StickerIt.Desktop
dotnet run                                  # prova
dotnet publish -c Release -r win-x64        # un solo StickerIt.exe
```

Con la variabile `STICKERIT_DEVTOOLS_PORT` (per esempio `9333`) il programma apre gli strumenti di sviluppo su quella porta; con `STICKERIT_DATA_DIR` usa un'altra cartella per i dati.

**iPhone** (macOS):

```sh
brew install xcodegen
cd ios
xcodegen generate
open StickerIt.xcodeproj
```

Per i test del motore: `cd ios/StickerKit && swift test`.

## Il formato .stickerit

È un file JSON (tipo `application/vnd.stickerit+json`) con nome, autore, icona e sticker: immagini WebP e suoni Opus in base64. Lo usano tutte le versioni di StickerIt per scambiarsi i pacchetti.

## Componenti open source

- **iPhone**: [libwebp](https://chromium.googlesource.com/webm/libwebp) (BSD 3-Clause) tramite [SDWebImage/libwebp-Xcode](https://github.com/SDWebImage/libwebp-Xcode), [Opus](https://opus-codec.org) (BSD 3-Clause) tramite [alta/swift-opus](https://github.com/alta/swift-opus), [YouTubeKit](https://github.com/alexeichhorn/YouTubeKit) (MIT).
- **Interfaccia** (sito, Android, Windows): [React](https://react.dev) (MIT), [Mediabunny](https://mediabunny.dev) (MPL-2.0), [jSquash WebP](https://github.com/jamsinclair/jSquash) (Apache-2.0, con libwebp), [@evan/opus](https://github.com/evanwashere/opus) (MIT, con libopus), [fflate](https://github.com/101arrowz/fflate) (MIT), [idb-keyval](https://github.com/jakearchibald/idb-keyval) (Apache-2.0), [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT), [Font Awesome Free](https://fontawesome.com) (icone CC BY 4.0, font OFL 1.1, codice MIT), [Inter](https://rsms.me/inter/) (OFL 1.1).
- **Android**: [AndroidX](https://developer.android.com/jetpack/androidx) (Apache-2.0), [OkHttp](https://square.github.io/okhttp/) (Apache-2.0), [NewPipe Extractor](https://github.com/TeamNewPipe/NewPipeExtractor) (GPL-3.0). Per via di NewPipe Extractor, chi distribuisce l'APK ad altri deve rendere disponibile il codice sorgente dell'app sotto GPL-3.0.
- **Windows**: [WebView2 SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2) (BSD 3-Clause); scaricati al primo uso dei link: [yt-dlp](https://github.com/yt-dlp/yt-dlp) (Unlicense) e [Deno](https://github.com/denoland/deno) (MIT).

Usa contenuti di cui hai i diritti o per uso personale.
