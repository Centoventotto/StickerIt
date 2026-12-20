# StickerIt

StickerIt crea sticker animati **con il suono** per WhatsApp partendo da un video, da un audio, da una foto o da un link di YouTube.

| Versione | Cartella | Come si ottiene |
| --- | --- | --- |
| **iPhone** | `ios/` | App nativa in SwiftUI. GitHub Actions compila una IPA non firmata. |
| **Android** | `android/` | App con l'interfaccia del sito e le parti native (WhatsApp, link di YouTube). GitHub Actions compila l'APK. |
| **Windows** | `windows/` | Programma con la stessa interfaccia, link scaricati con yt-dlp e invio al telefono con un codice QR. GitHub Actions compila `StickerIt.exe`. |
| **Sito** | `web/`, compilato in `docs/` | Lavora tutto nel browser, senza server. Accetta file, non link. GitHub Pages lo pubblica dalla cartella `docs/`. |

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

Scarica i file dall'ultima release: **[Releases → ultima versione](https://github.com/Centoventotto/StickerIt/releases/latest)**.

| File | Per |
| --- | --- |
| `StickerIt.apk` | Android 8.0 o successivo |
| `StickerIt.ipa` | iPhone con iOS 17 o successivo |
| `StickerIt.exe` | Windows 10 o 11 a 64 bit |
| `StickerIt-Sito.zip` | il sito, da pubblicare su un hosting statico |
| `SHA256SUMS.txt` | le somme di controllo dei file |

### Android

1. Sul telefono apri la release e scarica `StickerIt.apk` (oppure copialo dal computer).
2. Apri il file. Android chiede di consentire l'installazione di app da questa fonte (il browser o l'app File): consenti, torna indietro e tocca **Installa**.
3. Se Google Play Protect mostra un avviso perché l'app non viene dal Play Store, scegli di installarla comunque.
4. Apri StickerIt, crea almeno 3 sticker in un pacchetto e tocca **Aggiungi a WhatsApp**.

Per aggiornare basta installare il nuovo APK sopra quello vecchio: i pacchetti restano. Requisiti: Android 8.0 o successivo; per i suoni WhatsApp 2.26.48.10 o successivo.

### iPhone

L'IPA non è firmata: si installa firmandola con il proprio Apple ID tramite un programma di sideload, per esempio [Sideloadly](https://sideloadly.io) (Windows e Mac), [AltStore](https://altstore.io) o [SideStore](https://sidestore.io).

1. Installa Sideloadly e collega l'iPhone al computer con il cavo.
2. Trascina `StickerIt.ipa` in Sideloadly, inserisci il tuo Apple ID e premi **Start**.
3. Sull'iPhone attiva la modalità sviluppatore (**Impostazioni → Privacy e sicurezza → Modalità sviluppatore**, poi riavvia) e autorizza il tuo Apple ID in **Impostazioni → Generali → VPN e gestione dispositivi**.
4. Con un Apple ID gratuito l'app vale 7 giorni: poi va firmata di nuovo (AltStore e SideStore lo fanno da soli).

Requisiti: iOS 17 o successivo; per i suoni WhatsApp 2.26.48.23 o successivo.

### Windows

1. Scarica `StickerIt.exe`. Se il browser avvisa che il file non viene scaricato spesso, scegli di mantenerlo.
2. Mettilo dove preferisci: non serve installarlo. Avvialo con un doppio clic.
3. Il programma non è firmato, quindi la prima volta Windows SmartScreen mostra «Windows ha protetto il PC»: clicca **Ulteriori informazioni → Esegui comunque**.

Requisiti: Windows 10 o 11 a 64 bit con Microsoft Edge WebView2 (già presente in Windows 11 e nei Windows 10 aggiornati; se manca, il programma apre la pagina da cui scaricarlo). Per aggiornare sostituisci il file; per disinstallare cancella `StickerIt.exe` e la cartella `%LOCALAPPDATA%\StickerIt`.

- I pacchetti e le impostazioni stanno in `%LOCALAPPDATA%\StickerIt`.
- **Link**: al primo link il programma scarica dalle pagine ufficiali su GitHub [yt-dlp](https://github.com/yt-dlp/yt-dlp) e [Deno](https://github.com/denoland/deno), che yt-dlp usa per YouTube. Controlla le somme SHA-256 pubblicate con ogni versione e aggiorna yt-dlp una volta al giorno, perché YouTube cambia spesso.
- **Invia al telefono**: il telefono deve essere sulla stessa rete del computer. La prima volta Windows chiede se consentire l'accesso alla rete: consenti le reti private. Il pacchetto resta disponibile finché la finestra è aperta, al massimo 30 minuti.
- Un file aperto con StickerIt (**Apri con**) o trascinato sulla finestra si apre nel programma, anche se è già avviato.

### Sito

Il sito è fatto di file statici e lavora tutto nel browser: i file non vengono caricati da nessuna parte.

1. Scarica `StickerIt-Sito.zip` ed estrailo.
2. Pubblica la cartella `StickerIt-Sito` su un hosting statico con HTTPS: per esempio trascinala su [Netlify Drop](https://app.netlify.com/drop), oppure usa GitHub Pages o Cloudflare Pages.
3. Per provarlo sul computer, apri un terminale nella cartella estratta, esegui `python -m http.server 8080` e apri `http://localhost:8080`. Aprire `index.html` con un doppio clic non funziona: il browser blocca i moduli e i worker letti da file locali.

La stessa build è anche nella cartella `docs/` del repository. Per pubblicarla con GitHub Pages: **Settings → Pages → Build and deployment → Deploy from a branch**, ramo `main`, cartella `/docs`. I percorsi sono relativi, quindi il sito funziona in qualsiasi sottocartella di qualsiasi dominio.

Il sito è online su **[centoventotto.dev/fun/stickerit](https://centoventotto.dev/fun/stickerit/)** e su [centoventotto.github.io/StickerIt](https://centoventotto.github.io/StickerIt/):

- GitHub Pages pubblica `docs/` su `centoventotto.github.io/StickerIt/`.
- Il Worker di Cloudflare `stickerit-proxy` ([`cloudflare/stickerit-proxy.js`](cloudflare/stickerit-proxy.js)), sulla rotta `centoventotto.dev/fun/stickerit*`, legge le pagine da GitHub Pages a ogni richiesta. Un push di `docs/` aggiorna quindi anche centoventotto.dev; il Worker va ricaricato solo se cambia il suo file.
- Le intestazioni di sicurezza di centoventotto.dev vengono da una regola di trasformazione della zona su Cloudflare. Per `/fun/stickerit` una seconda regola sostituisce la Content-Security-Policy con una che consente WebAssembly (`'wasm-unsafe-eval'`), le anteprime `blob:` e i font del sito, senza script inline.

I pacchetti restano salvati nel browser. Funziona con Chrome, Edge, Safari e Firefox aggiornati. I video HEVC dell'iPhone si aprono solo nei browser che li sanno leggere; negli altri casi il sito spiega come esportarli in formato compatibile. I link di YouTube non si possono scaricare da un sito: servono l'app o il programma per Windows.

### Controllare i file scaricati

`SHA256SUMS.txt` contiene l'impronta SHA-256 di ogni file della release. Su Windows, in PowerShell: `Get-FileHash .\StickerIt.exe` e confronta il valore. Su macOS e Linux: `shasum -a 256 -c SHA256SUMS.txt` nella cartella dei file scaricati.

### Versioni in sviluppo

Ogni modifica su `main` viene compilata da GitHub Actions: nella scheda **Actions** i flussi **iOS**, **Android** e **Windows** hanno come artefatti `StickerIt-iOS-…`, `StickerIt-Android-…` e `StickerIt-Windows-…`. Un tag `ios-v…`, `android-v…` o `windows-v…` pubblica anche una release con il solo file di quella piattaforma.

### Firma dell'APK

GitHub Actions firma l'APK con la chiave di release salvata nei secret del repository, così ogni versione aggiorna quella installata. Senza quei secret (per esempio in un fork) l'APK viene firmato con una chiave di debug diversa a ogni compilazione, e per installare una versione nuova bisogna prima disinstallare quella vecchia. Per usare una chiave propria:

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

## Struttura

```
web/        interfaccia e motore degli sticker (React, TypeScript, Vite): sito, app Android e programma Windows
docs/       il sito compilato (npm run build:pages in web/), pubblicato con GitHub Pages: non modificarlo a mano
cloudflare/ Worker che serve il sito di GitHub Pages su centoventotto.dev/fun/stickerit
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
npm run build:pages   # compila il sito in docs/: dopo ogni modifica a web/, così GitHub Pages pubblica la versione nuova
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

## Sicurezza

[SECURITY.md](SECURITY.md) spiega cosa fanno le app (connessioni, programmi eseguiti, permessi), cosa ha controllato la revisione del codice e come segnalare un problema.

## Privacy, note legali e licenze

StickerIt non ha account e non usa cookie, statistiche o pubblicità: video, audio e sticker restano sul dispositivo. L'informativa completa, con le note legali e le licenze, è su [centoventotto.dev/fun/stickerit/privacy.html](https://centoventotto.dev/fun/stickerit/privacy.html) e dentro l'app, in **Privacy e licenze** (su iPhone in **Impostazioni**). Il testo sta in `web/src/ui/legal.tsx` e va aggiornato quando una funzione comincia a mandare dati da qualche parte.

La build dell'interfaccia genera `licenses.txt` con la licenza di StickerIt e i testi completi delle licenze dei pacchetti che finiscono nella build.

## Componenti open source

- **iPhone**: [libwebp](https://chromium.googlesource.com/webm/libwebp) (BSD 3-Clause) tramite [SDWebImage/libwebp-Xcode](https://github.com/SDWebImage/libwebp-Xcode), [Opus](https://opus-codec.org) (BSD 3-Clause) tramite [alta/swift-opus](https://github.com/alta/swift-opus), [YouTubeKit](https://github.com/alexeichhorn/YouTubeKit) (MIT).
- **Interfaccia** (sito, Android, Windows): [React](https://react.dev) (MIT), [Mediabunny](https://mediabunny.dev) (MPL-2.0), [jSquash WebP](https://github.com/jamsinclair/jSquash) (Apache-2.0, con libwebp), [@evan/opus](https://github.com/evanwashere/opus) (MIT, con libopus), [fflate](https://github.com/101arrowz/fflate) (MIT), [idb-keyval](https://github.com/jakearchibald/idb-keyval) (Apache-2.0), [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT), [wasm-feature-detect](https://github.com/GoogleChromeLabs/wasm-feature-detect) (Apache-2.0), [Font Awesome Free](https://fontawesome.com) (icone CC BY 4.0, font OFL 1.1, codice MIT), [Inter](https://rsms.me/inter/) (OFL 1.1).
- **Android**: [AndroidX](https://developer.android.com/jetpack/androidx) (Apache-2.0), [OkHttp](https://square.github.io/okhttp/) (Apache-2.0), [NewPipe Extractor](https://github.com/TeamNewPipe/NewPipeExtractor) (GPL-3.0). Per via di NewPipe Extractor, chi distribuisce l'APK ad altri deve rendere disponibile il codice sorgente dell'app sotto GPL-3.0.
- **Windows**: [WebView2 SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2) (BSD 3-Clause); scaricati al primo uso dei link: [yt-dlp](https://github.com/yt-dlp/yt-dlp) (Unlicense) e [Deno](https://github.com/denoland/deno) (MIT).

Usa contenuti di cui hai i diritti o per uso personale.
