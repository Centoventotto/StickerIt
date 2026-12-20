import '@fortawesome/fontawesome-free/css/fontawesome.min.css'
import '@fortawesome/fontawesome-free/css/solid.min.css'
import '@fortawesome/fontawesome-free/css/regular.min.css'
import '@fortawesome/fontawesome-free/css/brands.min.css'
import '@fontsource/inter/latin-800.css'
import '@fontsource/inter/latin-ext-800.css'
import './styles/app.css'

import { createRoot } from 'react-dom/client'

import { App } from './App.tsx'
import { captionFontFamily, captionFontWeight } from './engine/render.ts'
import { applyTheme } from './store/settings.ts'
import { ToastProvider } from './ui/controls.tsx'
import { ErrorBoundary } from './ui/ErrorBoundary.tsx'

applyTheme()

// GitHub Pages cannot forbid framing (frame-ancestors only works as a header): inside another site's
// frame the page could be covered and clicked by trickery, so it only offers to open itself.
const framed = (() => {
  try {
    return window.top !== window.self
  } catch {
    return true
  }
})()

// The caption font must be ready before the first sticker is drawn.
void document.fonts?.load(`${captionFontWeight} 48px ${captionFontFamily}`, 'Aa').catch(() => undefined)

createRoot(document.getElementById('root')!).render(
  framed ? (
    <main className="framed">
      <a className="btn btn-primary btn-large" href={location.href} target="_top" rel="noopener">
        Apri StickerIt
      </a>
    </main>
  ) : (
    <ErrorBoundary>
      <ToastProvider>
        <App />
      </ToastProvider>
    </ErrorBoundary>
  ),
)
