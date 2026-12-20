// Cloudflare Worker "stickerit-proxy": serves the GitHub Pages site of this repository (the docs/
// folder) at https://centoventotto.dev/fun/stickerit/. Route: centoventotto.dev/fun/stickerit*
//
// The pages are read from GitHub at every request, so a push of docs/ updates this address too:
// the Worker has to be uploaded again only when this file changes.

const PREFIX = '/fun/stickerit'
const ORIGIN = new URL('https://centoventotto.github.io/StickerIt/')
const ORIGIN_PATH = ORIGIN.pathname.slice(0, -1) // "/StickerIt"
const FORWARDED_HEADERS = ['accept', 'accept-encoding', 'accept-language', 'if-modified-since', 'if-none-match', 'range']
const ONE_YEAR = 'public, max-age=31536000, immutable'

export default {
  async fetch(request) {
    const url = new URL(request.url)

    // The route also matches /fun/stickeritXYZ: everything outside the folder goes to the main site.
    if (url.pathname !== PREFIX && !url.pathname.startsWith(PREFIX + '/')) return fetch(request)

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Metodo non consentito.', { status: 405, headers: { Allow: 'GET, HEAD' } })
    }

    // The site uses relative paths: without the final slash ./assets/... would point to /fun/assets/...
    if (url.pathname === PREFIX) {
      url.pathname = PREFIX + '/'
      return Response.redirect(url.toString(), 301)
    }

    const target = new URL(ORIGIN_PATH + url.pathname.slice(PREFIX.length) + url.search, ORIGIN)
    const headers = new Headers()
    for (const name of FORWARDED_HEADERS) {
      const value = request.headers.get(name)
      if (value) headers.set(name, value)
    }
    const upstream = await fetch(target, { method: request.method, headers, redirect: 'manual' })
    const response = new Response(upstream.body, upstream)

    // GitHub's own redirects (a folder without the final slash) point to github.io: bring them here.
    const location = response.headers.get('location')
    if (location) {
      const to = new URL(location, target)
      if (to.host === ORIGIN.host && (to.pathname === ORIGIN_PATH || to.pathname.startsWith(ORIGIN_PATH + '/'))) {
        response.headers.set('location', url.origin + PREFIX + to.pathname.slice(ORIGIN_PATH.length) + to.search)
      }
    }

    // Files in assets/ have the content hash in their name: they never change, so browsers keep them.
    if (response.status === 200 && url.pathname.startsWith(PREFIX + '/assets/')) {
      response.headers.set('cache-control', ONE_YEAR)
    }
    return response
  },
}
