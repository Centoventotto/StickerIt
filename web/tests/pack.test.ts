// .stickerit files come from anywhere: the decoder keeps only what a pack can hold.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Limits } from '../src/engine/limits.ts'
import { decodePackFile, packFormatName, packFormatVersion } from '../src/engine/pack.ts'

const sticker = (index: number) => ({
  image: 'UklGRg==',
  sound: index % 2 === 0 ? 'T2dnUw==' : undefined,
  emojis: ['😀', '🎉', '🔥', '👍', 'x'.repeat(40)],
  title: 't'.repeat(1000),
  accessibility_text: 'a'.repeat(1000),
})

test('a pack file never yields more than a pack can hold', () => {
  const text = JSON.stringify({
    format: packFormatName,
    version: packFormatVersion,
    name: 'n'.repeat(1000),
    publisher: 'p'.repeat(1000),
    stickers: [null, 42, { image: '' }, ...Array.from({ length: 80 }, (_, index) => sticker(index))],
  })
  const pack = decodePackFile(text)
  assert.equal(pack.stickers.length, Limits.maxStickersPerPack)
  assert.equal(pack.name.length, Limits.maxTextLength)
  assert.equal(pack.publisher.length, Limits.maxTextLength)
  for (const entry of pack.stickers) {
    assert.ok(entry.emojis.length <= Limits.maxEmojis)
    assert.ok((entry.title ?? '').length <= Limits.maxTextLength)
    assert.ok((entry.accessibilityText ?? '').length <= Limits.maxTextLength)
  }
  assert.deepEqual([...pack.stickers[0].image], [...Buffer.from('RIFF')])
})

test('broken base64 skips that sticker instead of failing the whole pack', () => {
  const text = JSON.stringify({
    format: packFormatName,
    version: packFormatVersion,
    name: 'n',
    tray: 'javascript:alert(1)',
    stickers: [{ image: '!!! not base64' }, { image: 'UklGRg==', sound: '%%%' }, { image: 'UklGRg==' }],
  })
  const pack = decodePackFile(text)
  assert.equal(pack.stickers.length, 1)
  assert.equal(pack.stickers[0].sound, null)
  assert.equal(pack.tray, null)
  assert.throws(
    () => decodePackFile(JSON.stringify({ format: packFormatName, version: packFormatVersion, stickers: [{ image: '!!!' }] })),
    /non contiene sticker/,
  )
})

test('files that are not packs are refused', () => {
  assert.throws(() => decodePackFile('not json'), /non è un pacchetto/)
  assert.throws(() => decodePackFile(JSON.stringify({ format: 'other', version: 1, stickers: [] })), /non è un pacchetto/)
  assert.throws(() => decodePackFile(JSON.stringify({ format: packFormatName, version: packFormatVersion + 1, stickers: [] })), /più recente/)
  assert.throws(() => decodePackFile(JSON.stringify({ format: packFormatName, version: packFormatVersion, stickers: [{ image: '' }] })), /non contiene sticker/)
})
