import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import type { ComposedSticker } from '../engine/composer.ts'
import { Limits } from '../engine/limits.ts'
import { safeFileName } from '../engine/pack.ts'
import { opusCodec } from '../engine/tools.ts'
import { exportStickerVideo } from '../engine/video-export.ts'
import { deliverFile, prefersSharing } from '../platform/files.ts'
import { library } from '../store/library.ts'
import { getSettings, updateSettings } from '../store/settings.ts'
import { EmojiPicker } from './common.tsx'
import { Dialog, errorMessage, Icon, useToast } from './controls.tsx'
import { audioContext, playSamples } from './editor/playback.ts'
import { Format } from './format.ts'

const newPackValue = '__new__'

/** Plays a sticker like WhatsApp does: the animation restarts together with the sound. */
export function useStickerPlayer(sound: Uint8Array | null | (() => Promise<Uint8Array | null>)) {
  const [playing, setPlaying] = useState(false)
  const [restartKey, setRestartKey] = useState(0)
  const node = useRef<AudioBufferSourceNode | null>(null)
  const samples = useRef<Float32Array | null>(null)

  const stop = () => {
    try {
      node.current?.stop()
    } catch {
      // already stopped
    }
    node.current = null
    setPlaying(false)
  }

  useEffect(() => {
    samples.current = null
    return stop
  }, [sound])

  const play = async () => {
    stop()
    void audioContext().resume()
    if (!samples.current) {
      const bytes = typeof sound === 'function' ? await sound() : sound
      if (!bytes) return
      samples.current = (await opusCodec()).decode(bytes)
    }
    const played = playSamples(samples.current)
    node.current = played.source
    played.source.onended = () => {
      if (node.current === played.source) setPlaying(false)
    }
    setRestartKey((value) => value + 1)
    setPlaying(true)
  }

  return { playing, play, stop, restartKey }
}

export function ResultDialog({
  composed,
  title,
  targetPackId,
  onBack,
  onSaved,
}: {
  composed: ComposedSticker
  title: string
  targetPackId: string | null
  onBack: () => void
  onSaved: (packId: string) => void
}) {
  const toast = useToast()
  const snapshot = useSyncExternalStore(library.subscribe, library.getSnapshot)
  const available = snapshot.packs.filter((pack) => pack.stickers.length < Limits.maxStickersPerPack)
  const [emojis, setEmojis] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [packChoice, setPackChoice] = useState<string>(() => {
    const settings = getSettings()
    const candidates = [targetPackId, settings.lastPackId]
    for (const id of candidates) {
      const pack = library.pack(id)
      if (pack && pack.stickers.length < Limits.maxStickersPerPack) return pack.id
    }
    return available[0]?.id ?? newPackValue
  })
  const [newPackName, setNewPackName] = useState(snapshot.packs.length === 0 ? 'I miei sticker' : '')
  const url = useMemo(() => URL.createObjectURL(new Blob([composed.webp as BlobPart], { type: 'image/webp' })), [composed])
  useEffect(() => () => URL.revokeObjectURL(url), [url])
  const player = useStickerPlayer(composed.sound)

  useEffect(() => {
    if (composed.sound) void player.play().catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composed])

  const save = async () => {
    setSaving(true)
    try {
      let packId = packChoice
      if (packChoice === newPackValue) {
        const pack = library.createPack(newPackName.trim() || 'Nuovo pacchetto', getSettings().publisher || 'StickerIt')
        packId = pack.id
      }
      await library.addSticker(packId, composed, emojis, title)
      updateSettings({ lastPackId: packId })
      player.stop()
      onSaved(packId)
    } catch (error) {
      toast(errorMessage(error), 'error')
      setSaving(false)
    }
  }

  const exportVideo = async () => {
    setExporting(true)
    try {
      const blob = await exportStickerVideo(composed.webp, composed.sound, await opusCodec())
      await deliverFile(blob, `${safeFileName(title)}.mp4`, title)
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setExporting(false)
    }
  }

  return (
    <Dialog
      title="Sticker pronto"
      onClose={onBack}
      width={720}
      closeOnBackdrop={false}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={exportVideo} disabled={exporting}>
            {exporting ? <span className="spinner" /> : <Icon name="film" />}
            {prefersSharing ? 'Condividi video MP4' : 'Scarica video MP4'}
          </button>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onBack}>
            <Icon name="arrow-left" />
            Modifica
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={save}
            disabled={saving || (packChoice === newPackValue && !newPackName.trim())}
          >
            {saving ? <span className="spinner" /> : <Icon name="check" />}
            Salva nel pacchetto
          </button>
        </>
      }
    >
      <div className="result-layout">
        <div className="result-preview">
          <div className="sticker-stage checker">
            <img key={player.restartKey} src={url} alt="Sticker creato" />
          </div>
          {composed.sound ? (
            <button type="button" className="btn" onClick={() => (player.playing ? player.stop() : void player.play())}>
              <Icon name={player.playing ? 'stop' : 'volume-high'} />
              {player.playing ? 'Ferma' : 'Riproduci con il suono'}
            </button>
          ) : (
            <div className="notice">
              <Icon name="volume-xmark" />
              <span>Sticker senza suono.</span>
            </div>
          )}
          <dl className="stats">
            <div>
              <dt>Durata</dt>
              <dd>{Format.seconds(composed.durationMs / 1000)}</dd>
            </div>
            <div>
              <dt>Fotogrammi</dt>
              <dd>{composed.frameCount}</dd>
            </div>
            <div>
              <dt>Immagine</dt>
              <dd>{Format.bytes(composed.webp.length)}</dd>
            </div>
            <div>
              <dt>Suono</dt>
              <dd>{composed.sound ? Format.bytes(composed.sound.length) : '—'}</dd>
            </div>
          </dl>
        </div>
        <div style={{ display: 'grid', gap: 18, alignContent: 'start' }}>
          <EmojiPicker value={emojis} onChange={setEmojis} />
          <div className="field">
            <label className="field-label" htmlFor="result-pack">
              Pacchetto
            </label>
            <select id="result-pack" className="select" value={packChoice} onChange={(event) => setPackChoice(event.target.value)}>
              {snapshot.packs.map((pack) => (
                <option key={pack.id} value={pack.id} disabled={pack.stickers.length >= Limits.maxStickersPerPack}>
                  {pack.name} ({pack.stickers.length} di {Limits.maxStickersPerPack})
                </option>
              ))}
              <option value={newPackValue}>Nuovo pacchetto…</option>
            </select>
            {packChoice === newPackValue ? (
              <input
                className="input"
                placeholder="Nome del nuovo pacchetto"
                aria-label="Nome del nuovo pacchetto"
                maxLength={Limits.maxTextLength}
                value={newPackName}
                onChange={(event) => setNewPackName(event.target.value)}
              />
            ) : null}
            <span className="field-hint">Un pacchetto WhatsApp contiene da 3 a 30 sticker.</span>
          </div>
        </div>
      </div>
    </Dialog>
  )
}
