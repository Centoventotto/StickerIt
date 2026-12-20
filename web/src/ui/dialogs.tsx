import qrcode from 'qrcode-generator'
import { useEffect, useMemo, useState } from 'react'

import { Limits } from '../engine/limits.ts'
import { host, type PhoneShare } from '../platform/host.ts'
import { library, type StoredPack } from '../store/library.ts'
import { type ThemePreference, updateSettings, useSettings } from '../store/settings.ts'
import { ConfirmDialog, Dialog, errorMessage, Icon, Progress, Segmented, SwitchRow, useToast } from './controls.tsx'
import { Format } from './format.ts'
import { ComponentList, type LegalPlatform, LegalNotesText, LicenseNotice, LinkOpener, PrivacyText } from './legal.tsx'
import { ShapeGlyph, shapeTitles } from './shapes.tsx'

// MARK: - Pack name

export function PackDialog({
  pack,
  onClose,
  onSaved,
}: {
  pack: StoredPack | null
  onClose: () => void
  onSaved: (pack: StoredPack) => void
}) {
  const settings = useSettings()
  const [name, setName] = useState(pack?.name ?? '')
  const [publisher, setPublisher] = useState(pack?.publisher ?? (settings.publisher || ''))
  const save = () => {
    if (!name.trim()) return
    if (pack) {
      library.renamePack(pack.id, name, publisher)
      onSaved(library.pack(pack.id)!)
    } else {
      onSaved(library.createPack(name, publisher || 'StickerIt'))
      if (publisher.trim() && !settings.publisher) updateSettings({ publisher: publisher.trim() })
    }
    onClose()
  }
  return (
    <Dialog
      title={pack ? 'Rinomina il pacchetto' : 'Nuovo pacchetto'}
      onClose={onClose}
      width={440}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Annulla
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={!name.trim()}>
            {pack ? 'Salva' : 'Crea pacchetto'}
          </button>
        </>
      }
    >
      <form
        style={{ display: 'grid', gap: 14 }}
        onSubmit={(event) => {
          event.preventDefault()
          save()
        }}
      >
        <label className="field">
          <span className="field-label">Nome</span>
          <input className="input" value={name} maxLength={Limits.maxTextLength} placeholder="Per esempio: Meme di classe" onChange={(event) => setName(event.target.value)} data-autofocus />
        </label>
        <label className="field">
          <span className="field-label">Autore</span>
          <input className="input" value={publisher} maxLength={Limits.maxTextLength} placeholder="Il tuo nome" onChange={(event) => setPublisher(event.target.value)} />
          <span className="field-hint">WhatsApp mostra nome e autore sotto il pacchetto.</span>
        </label>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

// MARK: - Settings

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const settings = useSettings()
  const toast = useToast()
  const [usage, setUsage] = useState<number | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  useEffect(() => {
    void library.storageEstimate().then(setUsage)
  }, [])

  return (
    <Dialog title="Impostazioni" onClose={onClose} width={520}>
      <section className="inspector-section">
        <h3>Pacchetti</h3>
        <label className="field">
          <span className="field-label">Autore predefinito</span>
          <input
            className="input"
            value={settings.publisher}
            maxLength={Limits.maxTextLength}
            placeholder="Il tuo nome"
            onChange={(event) => updateSettings({ publisher: event.target.value })}
          />
        </label>
      </section>
      <section className="inspector-section">
        <h3>Nuovi sticker</h3>
        <span className="field-label">Forma predefinita</span>
        <Segmented
          label="Forma predefinita"
          value={settings.defaultShape}
          onChange={(defaultShape) => updateSettings({ defaultShape })}
          options={(['square', 'rounded', 'circle'] as const).map((shape) => ({ value: shape, label: shapeTitles[shape], icon: <ShapeGlyph shape={shape} /> }))}
        />
        <SwitchRow label="Bordo bianco" checked={settings.defaultOutline} onChange={(defaultOutline) => updateSettings({ defaultOutline })} />
        <SwitchRow
          label="Uniforma il volume"
          description="Porta ogni suono allo stesso livello, come consiglia WhatsApp."
          checked={settings.normalizeAudio}
          onChange={(normalizeAudio) => updateSettings({ normalizeAudio })}
        />
      </section>
      <section className="inspector-section">
        <h3>Aspetto</h3>
        <Segmented<ThemePreference>
          label="Tema"
          value={settings.theme}
          onChange={(theme) => updateSettings({ theme })}
          options={[
            { value: 'system', label: 'Sistema', icon: <Icon name="circle-half-stroke" /> },
            { value: 'light', label: 'Chiaro', icon: <Icon name="sun" /> },
            { value: 'dark', label: 'Scuro', icon: <Icon name="moon" /> },
          ]}
        />
      </section>
      <section className="inspector-section">
        <h3>Dati</h3>
        <p className="muted" style={{ fontSize: 13.5 }}>
          Gli sticker restano su questo computer, nel browser{usage !== null ? ` (${Format.bytes(usage)} usati)` : ''}. Niente viene caricato su server.
        </p>
        <div className="button-row">
          <button type="button" className="btn btn-danger" onClick={() => setConfirmClear(true)}>
            <Icon name="trash-can" />
            Elimina tutti gli sticker
          </button>
        </div>
      </section>
      {confirmClear ? (
        <ConfirmDialog
          title="Eliminare tutti gli sticker?"
          message="Tutti i pacchetti e gli sticker salvati qui verranno eliminati. Quelli già aggiunti a WhatsApp restano sul telefono."
          confirmLabel="Elimina tutto"
          danger
          onConfirm={() => {
            void library.clearAll().then(() => toast('Libreria svuotata.', 'success'))
          }}
          onClose={() => setConfirmClear(false)}
        />
      ) : null}
    </Dialog>
  )
}

// MARK: - Help

export function HelpDialog({ onClose, onLegal }: { onClose: () => void; onLegal: () => void }) {
  return (
    <Dialog title="Come funziona" onClose={onClose} width={640}>
      <section className="help-section">
        <h3>
          <Icon name="wand-magic" />
          Creare uno sticker
        </h3>
        <ol className="steps-list">
          <li>
            Scegli un <b>video</b>, un <b>audio</b> (anche una canzone) o una <b>foto</b>.
          </li>
          <li>
            Trascina l'onda sonora per scegliere il momento: fino a <b>10 secondi</b>.
          </li>
          <li>Scegli forma, inquadratura e un testo, poi premi Crea sticker e salvalo in un pacchetto.</li>
        </ol>
      </section>
      <section className="help-section">
        <h3>
          <Icon name="mobile-screen" />
          Su iPhone e Android
        </h3>
        <p>
          Con l'app StickerIt i pacchetti vanno su WhatsApp con i suoni: crea gli sticker direttamente sul telefono, oppure apri un pacchetto{' '}
          <span className="code">.stickerit</span> ricevuto da un amico, dal sito o con il codice QR del programma per Windows, e tocca Aggiungi a WhatsApp.
        </p>
      </section>
      <section className="help-section">
        <h3>
          <Icon name="film" />
          Senza app
        </h3>
        <p>
          Scarica il video MP4 dello sticker e mandalo sul telefono. In WhatsApp apri una chat, tocca l'icona degli sticker, poi Crea sticker, scegli il video e
          attiva il suono.
        </p>
      </section>
      <section className="help-section">
        <h3>
          <Icon name="list-check" />
          Requisiti di WhatsApp
        </h3>
        <table className="rules-table">
          <tbody>
            <tr>
              <td>Sticker per pacchetto</td>
              <td>da 3 a 30</td>
            </tr>
            <tr>
              <td>Immagine</td>
              <td>WebP animato 512 × 512, al massimo 500 KB</td>
            </tr>
            <tr>
              <td>Suono</td>
              <td>Opus mono, al massimo 10 secondi e 256 KB</td>
            </tr>
            <tr>
              <td>Emoji</td>
              <td>fino a 3 per sticker</td>
            </tr>
            <tr>
              <td>Versione di WhatsApp</td>
              <td>2.26.48 o successiva per i suoni</td>
            </tr>
          </tbody>
        </table>
        <p className="faint" style={{ fontSize: 12.5 }}>
          StickerIt controlla ogni sticker prima di salvarlo: se uno solo non rispetta le regole, WhatsApp rifiuta l'intero pacchetto. Su WhatsApp Web e Desktop
          i suoni degli sticker non sono ancora disponibili.
        </p>
      </section>
      <section className="help-section">
        <h3>
          <Icon name="shield-halved" />
          Privacy
        </h3>
        <p>Video, audio e sticker vengono elaborati sul tuo dispositivo. Usa solo contenuti che hai il diritto di condividere.</p>
        <div className="button-row">
          <button type="button" className="btn" onClick={onLegal}>
            <Icon name="scale-balanced" />
            Privacy, note legali e licenze
          </button>
        </div>
      </section>
    </Dialog>
  )
}

// MARK: - Privacy, legal notes and licences

type LegalTab = 'privacy' | 'notes' | 'licenses'

const legalTabs: { value: LegalTab; label: string }[] = [
  { value: 'privacy', label: 'Privacy' },
  { value: 'notes', label: 'Note legali' },
  { value: 'licenses', label: 'Licenze' },
]

/** The components inside this build: the interface, plus the program around it. */
const legalPlatforms: LegalPlatform[] = host.kind === 'android' ? ['interface', 'android'] : host.kind === 'windows' ? ['interface', 'windows'] : ['interface']

export function LegalDialog({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<LegalTab>('privacy')
  const [version, setVersion] = useState<string | null>(null)
  const [texts, setTexts] = useState<string | null>(null)
  const [textsError, setTextsError] = useState<string | null>(null)

  useEffect(() => {
    if (host.kind === 'web') return
    void host
      .info()
      .then((info) => setVersion(info.version))
      .catch(() => undefined)
  }, [])

  const showTexts = () => {
    setTextsError(null)
    fetch('./licenses.txt')
      .then((response) => {
        if (!response.ok) throw new Error(`Testi delle licenze non disponibili (${response.status}).`)
        return response.text()
      })
      .then(setTexts)
      .catch((error) => setTextsError(errorMessage(error)))
  }

  return (
    <Dialog title="Privacy, note legali e licenze" onClose={onClose} width={640}>
      <Segmented value={tab} options={legalTabs} onChange={setTab} label="Sezione" />
      <LinkOpener value={host.kind === 'web' ? null : (url) => void host.openExternal(url)}>
        <div className="legal">
          {tab === 'privacy' ? <PrivacyText /> : null}
          {tab === 'notes' ? <LegalNotesText /> : null}
          {tab === 'licenses' ? (
            <>
              <LicenseNotice />
              {version ? <p className="muted">Versione {version}</p> : null}
              <ComponentList platforms={legalPlatforms} />
              <section className="legal-section">
                <h3>Testi completi delle licenze</h3>
                {texts === null ? (
                  <div className="button-row">
                    <button type="button" className="btn" onClick={showTexts}>
                      <Icon name="file-lines" regular />
                      Mostra i testi delle licenze
                    </button>
                  </div>
                ) : (
                  <pre className="license-texts">{texts}</pre>
                )}
                {textsError ? (
                  <div className="notice notice-error">
                    <Icon name="circle-exclamation" />
                    <span>{textsError}</span>
                  </div>
                ) : null}
              </section>
            </>
          ) : null}
        </div>
      </LinkOpener>
    </Dialog>
  )
}

// MARK: - Send to a phone (Windows program)

export function PhoneDialog({ pack, onClose }: { pack: StoredPack; onClose: () => void }) {
  const [share, setShare] = useState<PhoneShare | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    library
      .exportPackFile(pack.id)
      .then((blob) => host.sharePack(blob, pack.name))
      .then((result) => alive && setShare(result))
      .catch((caught) => alive && setError(errorMessage(caught)))
    return () => {
      alive = false
      void host.stopSharing().catch(() => undefined)
    }
  }, [pack.id, pack.name])

  const svg = useMemo(() => {
    if (!share) return ''
    const code = qrcode(0, 'M')
    code.addData(share.pageURL)
    code.make()
    return code.createSvgTag({ cellSize: 4, margin: 0, scalable: true })
  }, [share])

  return (
    <Dialog title="Invia al telefono" onClose={onClose} width={600}>
      {error ? (
        <div className="notice notice-error">
          <Icon name="circle-exclamation" />
          <span>{error}</span>
        </div>
      ) : (
        <div className="qr-layout">
          <div className="qr-code" aria-label="Codice QR del pacchetto">
            {share ? <div dangerouslySetInnerHTML={{ __html: svg }} style={{ width: '100%', height: '100%' }} /> : <Progress value={null} />}
          </div>
          <ol className="steps-list">
            <li>
              Collega il telefono alla <b>stessa rete Wi-Fi</b> di questo computer.
            </li>
            <li>
              Inquadra il codice con la <b>fotocamera</b> e apri il link.
            </li>
            <li>
              Tocca <b>Apri in StickerIt</b>, poi <b>Aggiungi a WhatsApp</b>. Serve l'app StickerIt per iPhone o Android.
            </li>
          </ol>
        </div>
      )}
      {share ? (
        <p className="faint" style={{ fontSize: 12.5 }}>
          Il pacchetto resta disponibile finché questa finestra è aperta. Se Windows chiede il permesso di usare la rete, consenti l'accesso alle reti
          private. Indirizzo del file: <span className="code">{share.downloadURL}</span>
        </p>
      ) : null}
    </Dialog>
  )
}

// MARK: - Long tasks

export function TaskDialog({ title, message, progress, onCancel }: { title: string; message: string; progress: number | null; onCancel?: () => void }) {
  return (
    <div className="overlay">
      <div className="busy-card" role="alertdialog" aria-label={title}>
        <strong>{title}</strong>
        <span className="muted">{message}</span>
        <Progress value={progress} />
        {onCancel ? (
          <div className="button-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={onCancel}>
              Annulla
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
