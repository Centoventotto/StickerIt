# Sicurezza

## Seconda revisione del 20/12/2026 (versione 1.0.4)

Fatta con Claude dopo aver tolto il download dai link, che era la parte più esposta: StickerIt ora lavora solo sui file scelti da chi lo usa. Oltre alla lettura del codice questa volta ci sono state prove dal vivo.

### Prove fatte

- **Pacchetti `.stickerit` costruiti apposta**, importati nel sito in un browser vero: HTML e script in nome, autore, titoli, emoji e testi alternativi; chiavi `__proto__` e `constructor`; immagini che non sono WebP (SVG con script, HTML, intestazioni WebP false); suoni falsi; base64 non valido; 40 sticker; JSON annidato 200.000 volte; file da 65 MB; tipi sbagliati in ogni campo. Nessuno script è stato eseguito, nessun prototipo è stato modificato, i limiti hanno tenuto (30 sticker, 64 MB) e i file non validi sono stati scartati.
- **CSP**: uno script inserito nella pagina e le richieste verso altri siti vengono bloccati; il sito crea gli sticker anche con la CSP attiva.
- **Worker di centoventotto.dev**: percorsi con `../`, `%2e%2e`, `%2f`, `%5c`, doppie barre, `.git/config`, metodi diversi da GET e HEAD. Nessuna richiesta esce dalla cartella di StickerIt.
- **Intestazioni** di centoventotto.dev/fun/stickerit: CSP, HSTS, `X-Frame-Options`, `nosniff`, `Referrer-Policy` e `Permissions-Policy` presenti.
- **Indirizzi della rete locale** accettati dalle app per i codici QR: 18 casi, compresi indirizzi con zeri iniziali, segni, nomi che contengono un IP e cifre non latine.
- **Codice nativo**: provider letto da WhatsApp, comandi che la pagina manda alle app, salvataggio e condivisione, istanza unica e server di "Invia al telefono" del programma per Windows, flussi di GitHub Actions.
- `npm audit` e `dotnet list package --vulnerable --include-transitive`: nessuna vulnerabilità nota.

### Problemi trovati e corretti

| Gravità | Dove | Problema | Correzione |
| --- | --- | --- | --- |
| Bassa | Android, iPhone | Il controllo della rete locale accettava indirizzi con zeri iniziali: `010.8.8.8` passava come 10.x, ma il sistema lo può leggere in ottale come 8.8.8.8, un indirizzo pubblico. Su Android l'indirizzo veniva controllato con `android.net.Uri` e scaricato con OkHttp, due lettori che sui telefoni senza gli aggiornamenti di sicurezza del 2018 possono leggere un host diverso. Serviva comunque la conferma della persona, e il pacchetto scaricato viene controllato come ogni altro. | Solo numeri decimali senza zeri iniziali. Su Android l'indirizzo viene letto una volta sola, da OkHttp, e quello controllato è quello scaricato. |
| Bassa | iPhone | Il pacchetto dal codice QR seguiva i reindirizzamenti, a differenza di Android. | Reindirizzamenti rifiutati anche su iPhone. |
| Bassa | Sito su GitHub Pages e sito dello zip | GitHub Pages non permette di inviare intestazioni: la copia su github.io non aveva CSP e poteva essere mostrata dentro un altro sito, che poteva coprirla e far cliccare con l'inganno (clickjacking). | La CSP è scritta anche nelle pagine (`<meta>`); dentro la cornice di un altro sito la pagina mostra solo un pulsante per aprirsi in una scheda. |
| Bassa | Sito e app che lo usano | Un solo sticker, o l'icona del pacchetto, con il base64 rovinato bloccava tutto il pacchetto con un messaggio tecnico in inglese. | Si scarta solo quello sticker; test automatico in `web/tests/pack.test.ts`. |

### Rischi rimasti

- **Rete locale.** "Invia al telefono" usa HTTP sulla rete Wi-Fi: chi è sulla stessa rete può vedere il codice nel QR e scaricare il pacchetto, o provare a sostituirlo. Il codice cambia a ogni invio e scade dopo 30 minuti, il telefono chiede conferma e controlla ogni sticker. Su reti pubbliche è meglio spostare i pacchetti come file.
- **Provider di WhatsApp su Android.** È protetto dal permesso `com.whatsapp.sticker.READ`, come nell'esempio ufficiale di WhatsApp. Se WhatsApp non è installato, un'altra app potrebbe dichiarare quel permesso e leggere gli sticker; non contengono altro.
- **Versioni vecchie.** Le release fino alla 1.0.3 contengono ancora il download dai link; la 1.0.4 non lo ha più.

## Prima revisione del 20/12/2026 (fino alla versione 1.0.3)

Revisione manuale del codice di tutte le versioni (iPhone, Android, Windows, sito) e dei flussi di GitHub Actions, fatta con Claude, l'assistente AI di Anthropic, su richiesta del proprietario del repository. Si è concentrata sui punti in cui StickerIt riceve dati dall'esterno o esegue programmi.

Non è un audit indipendente né una garanzia di assenza di difetti: una revisione, fatta da una persona o da un'AI, può non vedere qualcosa. Il codice è leggibile in questo repository, e i file della release si possono controllare con `SHA256SUMS.txt`.

### Cosa è stato controllato

- **Pacchetti `.stickerit`** da file o da link: lettura del JSON, limiti, controllo di ogni sticker prima dell'importazione (sito, Android, Windows, iPhone).
- **Link `stickerit://import`** che le app aprono da un sito o dal codice QR del programma per Windows.
- **Android**: ponte tra la pagina e l'app, file ricevuti da altre app ("Condividi", "Apri con"), provider letto da WhatsApp, file serviti alla pagina, salvataggio e condivisione.
- **Windows**: richieste della pagina al programma, download e avvio di yt-dlp e Deno, server sulla rete locale di "Invia al telefono", istanza unica e file aperti con il programma.
- **Sito**: uso di HTML non controllato, connessioni verso l'esterno.
- **GitHub Actions**: permessi, uso dei secret, azioni di terze parti.
- **Dipendenze e storico git**: vulnerabilità note e segreti finiti per errore nei commit.

### Problemi trovati e corretti

| Gravità | Dove | Problema | Correzione |
| --- | --- | --- | --- |
| Media | iPhone, Android | Un link `stickerit://import?url=…` aperto da qualsiasi sito importava un pacchetto da qualsiasi indirizzo senza chiedere nulla. Su iPhone il download non aveva limiti di dimensione e restava tutto in memoria. | Solo indirizzi della rete locale (IP privati e nomi `.local`), conferma esplicita prima di scaricare, limite di 64 MB, su Android nessun reindirizzamento. |
| Bassa | Android | Un'altra app poteva chiedere a StickerIt di "aprire" un file privato di StickerIt stesso (percorso `file://` nella sua cartella dati o un URI dei suoi provider). Il file finiva solo nell'interfaccia, senza uscire dall'app. | Questi file vengono rifiutati. I file ricevuti hanno un limite di 2 GB. |
| Bassa | Sito e app che lo usano | I pacchetti importati non avevano un limite di dimensione, venivano decodificati tutti gli sticker anche oltre i 30 di un pacchetto, e titoli e testi non avevano un limite di lunghezza. | Limite di 64 MB, al massimo 30 sticker decodificati, testi a 128 caratteri, al massimo 3 emoji. Test automatici in `web/tests/pack.test.ts`. |
| Bassa | Windows | Il server di "Invia al telefono" accettava un numero illimitato di connessioni contemporanee dalla rete locale. | Al massimo 16 connessioni; 15 secondi per ricevere la richiesta. |
| Bassa | Windows | I frame interni della pagina non erano limitati all'app (la pagina non ne usa). Le copertine dei link si scaricavano anche via HTTP. | I frame possono mostrare solo l'app; copertine solo via HTTPS. |
| Bassa | GitHub Actions | Le azioni di terze parti (`softprops/action-gh-release`, `gradle/actions/setup-gradle`) erano indicate con un tag che può cambiare. | Fissate a un commit preciso. |

### Controlli automatici

- `npm audit`: nessuna vulnerabilità nota nelle dipendenze del sito.
- `dotnet list package --vulnerable --include-transitive`: nessun pacchetto vulnerabile nel programma per Windows.
- Storico git: nessuna chiave privata, password, token o webhook nei commit; il keystore Android e le sue password non sono nel repository.
- Le dipendenze Android (AndroidX, OkHttp, NewPipe Extractor) e iPhone (libwebp, Opus, YouTubeKit) sono alle ultime versioni disponibili al momento della revisione, ma non sono state analizzate con uno strumento automatico.

## Cosa fanno le app

**Connessioni.** Nessuna versione ha statistiche d'uso, pubblicità o account, e i contenuti non vengono caricati su server di StickerIt (non ne esistono). Dalla versione 1.0.4 StickerIt non scarica più video da link: lavora solo sui file scelti da chi lo usa. Le app non si collegano a internet; l'unica connessione è questa:

- **Android e iPhone**: il computer della rete locale da cui si importa un pacchetto con il codice QR, dopo la conferma.

Il sito viene scaricato da GitHub Pages (e da Cloudflare per centoventotto.dev) come qualsiasi pagina web, poi lavora tutto nel browser.

**Programmi eseguiti.** Nessuna versione avvia altri programmi. I link http, https e `mailto:` si aprono nel browser o nel programma di posta predefinito, gli altri vengono ignorati.

**Rete locale.** Il programma per Windows apre un piccolo server HTTP (porta 8787 o un'altra libera) solo mentre la finestra **Invia al telefono** è aperta, per al massimo 30 minuti. Senza il codice casuale contenuto nel QR non restituisce niente.

**Permessi.**

- **Android**: solo `INTERNET`. Il provider esportato è leggibile solo con il permesso `com.whatsapp.sticker.READ`, come nell'esempio ufficiale di WhatsApp.
- **iPhone**: aggiunta di video alle Foto (solo quando si salva un video) e rete locale (per ricevere i pacchetti dal programma per Windows).
- **Windows**: nessuna installazione, nessuna modifica al registro, nessun privilegio di amministratore.

**Dati salvati.**

- **Pacchetti e impostazioni**: nell'app (Android, iPhone), nel browser (sito) o in `%LOCALAPPDATA%\StickerIt` (Windows).
- **Keystore Android**: resta fuori dal repository, nei secret di GitHub Actions.

## Rischi noti e accettati

- **Ponte JavaScript su Android.** Su Android il ponte tra pagina e app (`addJavascriptInterface`) è visibile a ogni frame della WebView. Accettato perché la WebView carica solo le pagine contenute nell'app: non ci sono frame e la navigazione verso altri siti si apre nel browser.
- **Traffico HTTP su Android.** Android permette il traffico HTTP non cifrato perché il programma per Windows serve i pacchetti in HTTP sulla rete locale. Il codice accetta HTTP solo verso indirizzi della rete locale e dopo conferma; tutto il resto passa in HTTPS.
- **File non firmati.** `StickerIt.exe` e `StickerIt.ipa` non sono firmati da un certificato di sviluppatore: Windows SmartScreen avvisa al primo avvio e l'IPA va firmata con il proprio Apple ID.
- **Strumenti di sviluppo.** Con la variabile d'ambiente `STICKERIT_DEVTOOLS_PORT` il programma per Windows apre gli strumenti di sviluppo su quella porta di `localhost`. Senza la variabile restano spenti.
- **Componenti esterni.** I componenti di terze parti (WebView2, Android System WebView, librerie elencate nel README) non sono stati rivisti: sono usati alle versioni ufficiali più recenti.

## Limiti di questa revisione

- Le prove dal vivo della seconda revisione riguardano il sito, il Worker e la logica dei controlli: non è un test di penetrazione completo delle app su telefono.
- Le app per Android e iPhone sono state provate in simulazione e in compilazione, non su un telefono vero con WhatsApp. Il programma per Windows e il sito sono stati provati sul PC.
- Per distribuire StickerIt a molte persone conviene una verifica indipendente e la firma dei file con un certificato di sviluppatore.

## Segnalare un problema

Se trovi un problema di sicurezza segnalalo in privato dalla scheda **Security → Report a vulnerability** del repository ([apri una segnalazione](https://github.com/Centoventotto/StickerIt/security/advisories/new)), senza pubblicarne i dettagli in una issue aperta, così può essere corretto prima. La segnalazione la vede solo il proprietario del repository (Centoventotto).
