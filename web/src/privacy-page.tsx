// privacy.html: the same privacy, legal notes and licences as the app's dialog, on a page of its
// own, so they can be linked (README, iPhone app) and read before opening the app.

import './styles/app.css'

import { createRoot } from 'react-dom/client'

import { applyTheme } from './store/settings.ts'
import { ComponentList, legal, LegalNotesText, LicenseNotice, PrivacyText } from './ui/legal.tsx'

function PrivacyPage() {
  return (
    <main>
      <a className="legal-back" href="./">
        ← Torna a StickerIt
      </a>
      <h1>Privacy, note legali e licenze</h1>
      <div className="legal">
        <h2>Informativa sulla privacy</h2>
        <PrivacyText />
      </div>
      <div className="legal">
        <h2>Note legali</h2>
        <LegalNotesText />
      </div>
      <div className="legal">
        <h2>Licenze</h2>
        <LicenseNotice />
        <ComponentList platforms={['interface', 'android', 'windows', 'iphone']} />
        <section className="legal-section">
          <h3>Testi completi delle licenze</h3>
          <p>
            I testi delle licenze di StickerIt e dei componenti inclusi nell'interfaccia sono in <a href="./licenses.txt">licenses.txt</a>.
            Quelli dei componenti delle app sono nei rispettivi progetti, ai link qui sopra. Codice sorgente:{' '}
            <a href={legal.source}>github.com/Centoventotto/StickerIt</a>.
          </p>
        </section>
      </div>
    </main>
  )
}

applyTheme()
createRoot(document.getElementById('root')!).render(<PrivacyPage />)
