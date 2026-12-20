// Privacy, legal notes and licences. The same text is shown in the app (Privacy e licenze) and on
// privacy.html, so the two never disagree. Keep it true to what the code does: when a feature
// starts sending data somewhere, this page changes with it.

import { createContext, useContext, type ReactNode } from 'react'

export const legal = {
  owner: 'Centoventotto',
  email: 'devs@centoventotto.dev',
  updated: '20 dicembre 2026',
  year: '2026',
  source: 'https://github.com/Centoventotto/StickerIt',
  license: 'https://github.com/Centoventotto/StickerIt/blob/main/LICENSE',
  page: 'https://centoventotto.dev/fun/stickerit/privacy.html',
}

// MARK: - Links

/** How the page opens a link: in the apps the system browser, so the app page stays where it is. */
const OpenerContext = createContext<((url: string) => void) | null>(null)
export const LinkOpener = OpenerContext.Provider

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  const open = useContext(OpenerContext)
  const mail = href.startsWith('mailto:')
  return (
    <a
      href={href}
      target={mail ? undefined : '_blank'}
      rel={mail ? undefined : 'noopener noreferrer'}
      onClick={
        open
          ? (event) => {
              event.preventDefault()
              open(href)
            }
          : undefined
      }
    >
      {children}
    </a>
  )
}

function Mail() {
  return <ExternalLink href={`mailto:${legal.email}`}>{legal.email}</ExternalLink>
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="legal-section">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

// MARK: - Privacy

export function PrivacyText() {
  return (
    <>
      <Section title="In breve">
        <ul>
          <li>StickerIt non ha account e non usa cookie, statistiche o pubblicità.</li>
          <li>Video, audio, foto e sticker vengono elaborati e salvati sul tuo dispositivo: non arrivano mai a noi.</li>
          <li>
            Gli unici dati personali in gioco sono quelli tecnici che servono per consegnarti il sito, come l'indirizzo IP, e quelli che arrivano
            ad altri servizi quando usi alcune funzioni delle app. Sono descritti qui sotto.
          </li>
        </ul>
      </Section>

      <Section title="Titolare del trattamento">
        <p>
          {legal.owner}, che pubblica StickerIt. Per qualsiasi domanda sui tuoi dati scrivi a <Mail />.
        </p>
      </Section>

      <Section title="Il sito">
        <p>
          StickerIt si trova su centoventotto.dev/fun/stickerit e su centoventotto.github.io/StickerIt. Le pagine sono ospitate da GitHub Pages
          (GitHub, Inc.). Su centoventotto.dev passano anche da Cloudflare (Cloudflare, Inc.), che le consegna e protegge il sito dagli attacchi.
        </p>
        <p>
          A ogni visita questi fornitori ricevono i dati tecnici della richiesta: indirizzo IP, browser e sistema operativo, pagina richiesta,
          data e ora. GitHub registra l'indirizzo IP dei visitatori per motivi di sicurezza. Noi questi dati non li riceviamo: Cloudflare ci
          mostra solo statistiche complessive, come il numero di visite e i paesi di provenienza.
        </p>
        <ul>
          <li>
            <b>Perché</b>: per pubblicare il sito e proteggerlo. La base giuridica è il legittimo interesse (art. 6, paragrafo 1, lettera f del
            GDPR).
          </li>
          <li>
            <b>Per quanto tempo</b>: per il tempo indicato nelle informative di{' '}
            <ExternalLink href="https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement">GitHub</ExternalLink> e di{' '}
            <ExternalLink href="https://www.cloudflare.com/privacypolicy/">Cloudflare</ExternalLink>.
          </li>
          <li>
            <b>Fuori dall'Unione europea</b>: entrambe le società hanno sede negli Stati Uniti. I dati possono essere trasferiti lì con le garanzie
            previste dal GDPR (Data Privacy Framework UE-USA o clausole contrattuali standard).
          </li>
        </ul>
        <p>
          Il sito non usa cookie. Salva nel browser (IndexedDB e localStorage) i tuoi pacchetti, gli sticker e le impostazioni, solo per farti
          ritrovare il lavoro: restano sul tuo dispositivo e non ci vengono inviati. Li cancelli da <b>Impostazioni → Elimina tutti gli sticker</b>{' '}
          o cancellando i dati del sito dal browser. È una memorizzazione tecnica, che non richiede consenso. Font e icone arrivano dal sito
          stesso: nessuna pagina chiama servizi di terzi.
        </p>
      </Section>

      <Section title="Le app per Android, iPhone e Windows">
        <p>
          Funzionano senza account e non si collegano a server nostri: pacchetti, sticker e impostazioni restano nell'app, sul dispositivo. Alcune
          funzioni, solo quando le usi, si collegano ad altri servizi:
        </p>
        <ul>
          <li>
            <b>Aggiungere un pacchetto a WhatsApp</b>: l'app passa gli sticker a WhatsApp sul tuo telefono. Da lì vale{' '}
            <ExternalLink href="https://www.whatsapp.com/legal/privacy-policy-eea">l'informativa di WhatsApp</ExternalLink>.
          </li>
          <li>
            <b>Creare uno sticker da un link</b>: l'app si collega direttamente al sito del link (per esempio YouTube o SoundCloud) per leggere e
            scaricare il video o l'audio, come farebbe un browser. Quel sito riceve il tuo indirizzo IP e il link, e tratta i dati secondo la sua
            informativa.
          </li>
          <li>
            <b>iPhone</b>: se la lettura di un video di YouTube sul telefono non riesce e in Impostazioni è attivo <b>Server di riserva</b> (lo è
            all'inizio), l'app si collega al servizio gratuito di YouTubeKit, gestito dall'autore della libreria, che riceve il link del video e il
            tuo indirizzo IP. Puoi disattivarlo in Impostazioni.
          </li>
          <li>
            <b>Windows</b>: la prima volta che crei uno sticker da un link il programma scarica yt-dlp e Deno da GitHub, e poi controlla una volta al
            giorno se c'è una versione nuova di yt-dlp. GitHub riceve il tuo indirizzo IP.
          </li>
          <li>
            <b>Invia al telefono</b> (Windows) e i codici QR: il pacchetto passa direttamente tra i tuoi dispositivi sulla rete locale, senza
            passare da internet.
          </li>
        </ul>
      </Section>

      <Section title="Per quanto tempo">
        <p>
          Noi non conserviamo dati personali. Quello che StickerIt salva sul tuo dispositivo resta lì finché non lo cancelli o disinstalli l'app.
        </p>
      </Section>

      <Section title="I tuoi diritti">
        <p>
          Puoi chiedere di accedere ai tuoi dati, correggerli o cancellarli, limitarne il trattamento od opporti (articoli da 15 a 21 del GDPR)
          scrivendo a <Mail />. Noi questi dati non li riceviamo: per quelli registrati da GitHub e Cloudflare ti indichiamo a chi rivolgerti. Puoi
          anche proporre reclamo al <ExternalLink href="https://www.garanteprivacy.it">Garante per la protezione dei dati personali</ExternalLink>.
        </p>
      </Section>

      <Section title="Modifiche">
        <p>Se StickerIt cambia il modo in cui tratta i dati, questa informativa viene aggiornata. Ultimo aggiornamento: {legal.updated}.</p>
      </Section>
    </>
  )
}

// MARK: - Legal notes

export function LegalNotesText() {
  return (
    <>
      <Section title="Chi pubblica StickerIt">
        <p>
          StickerIt è un progetto gratuito e open source di {legal.owner}, senza scopo di lucro: non vende nulla e non mostra pubblicità.
          Contatti: <Mail />.
        </p>
      </Section>

      <Section title="Marchi">
        <p>
          StickerIt non è affiliato a WhatsApp LLC, Meta Platforms, Google LLC, YouTube o SoundCloud, né da loro sponsorizzato o approvato.
          WhatsApp è un marchio di WhatsApp LLC e YouTube è un marchio di Google LLC. Gli altri marchi citati appartengono ai rispettivi
          proprietari e servono solo a indicare con cosa funziona StickerIt.
        </p>
      </Section>

      <Section title="I contenuti che usi">
        <p>
          Video, audio e immagini li scegli tu, e sei tu a rispondere di come li usi. Usa solo contenuti che hai creato tu o che hai il diritto di
          usare e condividere, rispetta le condizioni dei siti da cui provengono e i diritti delle persone che compaiono.
        </p>
      </Section>

      <Section title="Nessuna garanzia">
        <p>
          StickerIt è fornito così com'è, senza garanzie di alcun tipo, nei limiti consentiti dalla legge. Vedi anche la licenza, nella sezione
          Licenze.
        </p>
      </Section>
    </>
  )
}

// MARK: - Licences

export function LicenseNotice() {
  return (
    <Section title={`StickerIt © ${legal.year} ${legal.owner}`}>
      <p>
        Questo programma è software libero: puoi ridistribuirlo e modificarlo secondo i termini della GNU General Public License, versione 3,
        pubblicata dalla Free Software Foundation.
      </p>
      <p>
        È distribuito nella speranza che sia utile, ma <b>senza alcuna garanzia</b>, neppure la garanzia implicita di commerciabilità o di
        idoneità per un fine particolare. Per i dettagli leggi la{' '}
        <ExternalLink href={legal.license}>GNU General Public License</ExternalLink>.
      </p>
      <p>
        Codice sorgente: <ExternalLink href={legal.source}>github.com/Centoventotto/StickerIt</ExternalLink>.
      </p>
    </Section>
  )
}

export type LegalPlatform = 'interface' | 'android' | 'windows' | 'iphone'

interface Component {
  name: string
  license: string
  url: string
}

const components: Record<LegalPlatform, { title: string; items: Component[] }> = {
  interface: {
    title: "Componenti dell'interfaccia (sito, Android e Windows)",
    items: [
      { name: 'React', license: 'MIT', url: 'https://react.dev' },
      { name: 'Mediabunny', license: 'MPL-2.0', url: 'https://mediabunny.dev' },
      { name: 'jSquash WebP, con libwebp', license: 'Apache-2.0 e BSD 3-Clause', url: 'https://github.com/jamsinclair/jSquash' },
      { name: '@evan/opus, con libopus', license: 'MIT e BSD 3-Clause', url: 'https://github.com/evanwashere/opus' },
      { name: 'fflate', license: 'MIT', url: 'https://github.com/101arrowz/fflate' },
      { name: 'idb-keyval', license: 'Apache-2.0', url: 'https://github.com/jakearchibald/idb-keyval' },
      { name: 'qrcode-generator', license: 'MIT', url: 'https://github.com/kazuhikoarase/qrcode-generator' },
      { name: 'wasm-feature-detect', license: 'Apache-2.0', url: 'https://github.com/GoogleChromeLabs/wasm-feature-detect' },
      { name: 'Font Awesome Free', license: 'icone CC BY 4.0, font OFL 1.1, codice MIT', url: 'https://fontawesome.com' },
      { name: 'Inter', license: 'OFL 1.1', url: 'https://rsms.me/inter/' },
    ],
  },
  android: {
    title: "Componenti dell'app per Android",
    items: [
      { name: 'AndroidX', license: 'Apache-2.0', url: 'https://developer.android.com/jetpack/androidx' },
      { name: 'Kotlin', license: 'Apache-2.0', url: 'https://kotlinlang.org' },
      { name: 'OkHttp e Okio', license: 'Apache-2.0', url: 'https://square.github.io/okhttp/' },
      { name: 'NewPipe Extractor, con jsoup e Rhino', license: 'GPL-3.0, MIT e MPL-2.0', url: 'https://github.com/TeamNewPipe/NewPipeExtractor' },
    ],
  },
  windows: {
    title: 'Componenti del programma per Windows',
    items: [
      { name: '.NET', license: 'MIT', url: 'https://github.com/dotnet/runtime' },
      { name: 'WebView2 SDK', license: 'BSD 3-Clause', url: 'https://www.nuget.org/packages/Microsoft.Web.WebView2' },
      { name: 'yt-dlp, scaricato al primo uso dei link', license: 'Unlicense', url: 'https://github.com/yt-dlp/yt-dlp' },
      { name: 'Deno, scaricato al primo uso dei link', license: 'MIT', url: 'https://github.com/denoland/deno' },
    ],
  },
  iphone: {
    title: "Componenti dell'app per iPhone",
    items: [
      { name: 'libwebp', license: 'BSD 3-Clause', url: 'https://chromium.googlesource.com/webm/libwebp' },
      { name: 'Opus', license: 'BSD 3-Clause', url: 'https://opus-codec.org' },
      { name: 'YouTubeKit', license: 'MIT', url: 'https://github.com/alexeichhorn/YouTubeKit' },
    ],
  },
}

export function ComponentList({ platforms }: { platforms: LegalPlatform[] }) {
  return (
    <>
      {platforms.map((platform) => (
        <Section key={platform} title={components[platform].title}>
          <ul className="legal-components">
            {components[platform].items.map((item) => (
              <li key={item.name}>
                <ExternalLink href={item.url}>{item.name}</ExternalLink> <span className="muted">· {item.license}</span>
              </li>
            ))}
          </ul>
        </Section>
      ))}
    </>
  )
}
