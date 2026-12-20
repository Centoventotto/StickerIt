import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// The CSP that centoventotto.dev sends as a header, also written in the pages as <meta> for the copies
// served without it: GitHub Pages and the site from the zip. Not in the Android and Windows builds,
// where an older WebView without 'wasm-unsafe-eval' would refuse the WebAssembly encoders.
// frame-ancestors is ignored in <meta>: src/main.tsx refuses to run inside another site's frame.
const webContentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const contentSecurityPolicy = (): Plugin => ({
  name: 'stickerit-csp',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: webContentSecurityPolicy }, injectTo: 'head-prepend' },
  ],
})

// GitHub Pages runs the docs/ folder through Jekyll, which skips files whose name starts with
// "_" (Rollup can make chunks like that): an empty .nojekyll serves the folder as it is.
const noJekyll = (): Plugin => ({
  name: 'stickerit-nojekyll',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: '.nojekyll', source: '' })
  },
})

// licenses.txt: StickerIt's licence and the full licence text of every package that ends up in the
// build, the encoder worker included. The bundler drops the comments that carried them, and the
// MIT, BSD and Apache licences ask for the text to travel with the code.
const bundledPackages = new Set<string>()
const here = import.meta.dirname

/** Adds the package folder of every module that comes from node_modules. */
function collect(ids: Iterable<string>) {
  for (const id of ids) {
    const match = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)/.exec(id.replace(/^\0/, ''))
    if (match) bundledPackages.add(match[1])
  }
}

const collectPackages = (): Plugin => ({
  name: 'stickerit-collect-packages',
  apply: 'build',
  generateBundle() {
    collect(this.getModuleIds())
  },
})

/** Licences of code compiled into a package's WebAssembly that the package itself doesn't ship. */
const embeddedLicenses: Record<string, { name: string; file: string }[]> = {
  '@jsquash/webp': [{ name: 'libwebp (nel codificatore WebAssembly)', file: 'node_modules/@jsquash/webp/codec/LICENSE.codec.md' }],
  '@evan/opus': [{ name: 'libopus (nel codificatore WebAssembly)', file: 'licenses/libopus.txt' }],
}

const mitText = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`

function licenseText(root: string, pkg: { license?: string; main?: string }): string {
  const file = readdirSync(root).find((name) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(name))
  if (file) return readFileSync(join(root, file), 'utf8').trim()
  // No licence file (qrcode-generator): the MIT text with the copyright line from the source.
  if (pkg.license === 'MIT' && pkg.main) {
    const copyright = /Copyright \(c\)[^\n]*/.exec(readFileSync(join(root, pkg.main), 'utf8'))?.[0]
    if (copyright) return `MIT License\n\n${copyright.trim()}\n\n${mitText}`
  }
  throw new Error(`Licenza non trovata per ${root}`)
}

const thirdPartyLicenses = (): Plugin => ({
  name: 'stickerit-licenses',
  apply: 'build',
  generateBundle() {
    collect(this.getModuleIds())
    const rule = '='.repeat(78)
    const sections = new Map<string, string>()
    for (const root of bundledPackages) {
      const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
      const parts = [`${pkg.name} ${pkg.version} (${pkg.license})`, licenseText(root, pkg)]
      for (const extra of embeddedLicenses[pkg.name] ?? []) parts.push(`--- ${extra.name}\n\n${readFileSync(join(here, extra.file), 'utf8').trim()}`)
      sections.set(pkg.name, parts.join('\n\n'))
    }
    const names = [...sections.keys()].sort()
    const source = [
      'StickerIt',
      'Copyright (C) 2026 Centoventotto',
      '',
      'Questo programma è software libero: puoi ridistribuirlo e modificarlo secondo i termini della GNU General Public License,',
      'versione 3, pubblicata dalla Free Software Foundation. È distribuito senza alcuna garanzia. Codice sorgente:',
      'https://github.com/Centoventotto/StickerIt',
      '',
      `Componenti di terze parti inclusi in questa build: ${names.join(', ')}.`,
      '',
      ...names.flatMap((name) => [rule, sections.get(name)!, '']),
      rule,
      'StickerIt: GNU General Public License, versione 3',
      '',
      readFileSync(join(here, '..', 'LICENSE'), 'utf8').trim(),
      '',
    ].join('\n')
    this.emitFile({ type: 'asset', fileName: 'licenses.txt', source })
  },
})

// The same build runs everywhere: the page asks the program around it what it can do
// (src/platform/host.ts). `--mode android`, `--mode desktop` and `--mode pages` only change
// where it goes. Paths are relative (base './'), so the site works in any folder of any domain.
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    thirdPartyLicenses(),
    ...(mode === 'android' || mode === 'desktop' ? [] : [contentSecurityPolicy()]),
    ...(mode === 'pages' ? [noJekyll()] : []),
  ],
  base: './',
  worker: {
    format: 'es',
    plugins: () => [collectPackages()],
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1500,
    // Two pages: the app and privacy.html (privacy, legal notes and licences).
    rolldownOptions: {
      input: { index: 'index.html', privacy: 'privacy.html' },
    },
  },
  optimizeDeps: {
    exclude: ['@jsquash/webp', '@evan/opus'],
  },
}))
