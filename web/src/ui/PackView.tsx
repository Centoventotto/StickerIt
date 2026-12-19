import { useCallback, useState } from 'react'

import { Limits } from '../engine/limits.ts'
import { safeFileName } from '../engine/pack.ts'
import { opusCodec } from '../engine/tools.ts'
import { exportStickerVideo } from '../engine/video-export.ts'
import { isDesktop } from '../platform/desktop.ts'
import { saveBlob } from '../platform/files.ts'
import { library, packIsReady, packSoundCount, type StoredPack, type StoredSticker } from '../store/library.ts'
import { EmojiPicker, useStickerURL } from './common.tsx'
import { ConfirmDialog, Dialog, errorMessage, Icon, MenuButton, useToast } from './controls.tsx'
import { Format } from './format.ts'
import { useStickerPlayer } from './ResultDialog.tsx'

export interface PackActions {
  onAddSticker: () => void
  onRename: () => void
  onDelete: () => void
  onSendToPhone: () => void
  onExportPack: () => void
  onExportZip: () => void
  onExportVideos: () => void
}

function StickerTile({ sticker, isTray, onOpen }: { sticker: StoredSticker; isTray: boolean; onOpen: () => void }) {
  const url = useStickerURL(sticker.id, 'image')
  return (
    <button type="button" className="sticker-tile checker" onClick={onOpen} title={sticker.title ?? 'Sticker'}>
      {url ? <img src={url} alt={sticker.title ?? 'Sticker'} loading="lazy" draggable={false} /> : null}
      {isTray ? (
        <span className="tile-chip tile-tray" title="Icona del pacchetto">
          <Icon name="star" />
        </span>
      ) : null}
      <span className="tile-meta">
        <span className="tile-chip">{sticker.emojis.length ? sticker.emojis.join(' ') : Format.seconds(sticker.durationMs / 1000)}</span>
        {sticker.soundBytes > 0 ? (
          <span className="tile-chip" title="Con suono">
            <Icon name="volume-high" />
          </span>
        ) : null}
      </span>
    </button>
  )
}

export function PackView({ pack, actions }: { pack: StoredPack; actions: PackActions }) {
  const [openSticker, setOpenSticker] = useState<string | null>(null)
  const ready = packIsReady(pack)
  const missing = Math.max(0, Limits.minStickersPerPack - pack.stickers.length)
  const sounds = packSoundCount(pack)
  const empty = pack.stickers.length === 0
  const sticker = pack.stickers.find((item) => item.id === openSticker) ?? null

  return (
    <div className="pack-view">
      <header className="pack-header">
        <div className="pack-title">
          <h1 title={pack.name}>{pack.name}</h1>
          <div className="pack-meta">
            <span>{pack.publisher || 'Autore non indicato'}</span>
            <span className="sep">·</span>
            <span>
              {pack.stickers.length} di {Limits.maxStickersPerPack} sticker
            </span>
            {sounds > 0 ? (
              <>
                <span className="sep">·</span>
                <span>{sounds === 1 ? '1 con suono' : `${sounds} con suono`}</span>
              </>
            ) : null}
            {ready ? (
              <span className="badge badge-success badge-dot">Pronto per WhatsApp</span>
            ) : (
              <span className="badge badge-warning badge-dot">{missing === 1 ? 'Manca 1 sticker per WhatsApp' : `Mancano ${missing} sticker per WhatsApp`}</span>
            )}
          </div>
        </div>
        <div className="pack-actions">
          <button type="button" className="btn btn-primary" onClick={actions.onAddSticker} disabled={pack.stickers.length >= Limits.maxStickersPerPack}>
            <Icon name="plus" />
            Nuovo sticker
          </button>
          <MenuButton
            label="Altre azioni"
            className="btn"
            items={[
              { label: 'Rinomina', icon: 'pen', onSelect: actions.onRename },
              { label: 'Esporta per iPhone (.stickerit)', icon: 'file-export', onSelect: actions.onExportPack, disabled: empty },
              { label: 'Scarica i video MP4', icon: 'film', onSelect: actions.onExportVideos, disabled: empty },
              { label: 'Archivio WebP e Opus (ZIP)', icon: 'box-archive', onSelect: actions.onExportZip, disabled: empty },
              { label: 'Elimina pacchetto', icon: 'trash-can', onSelect: actions.onDelete, danger: true, separatorBefore: true },
            ]}
          >
            <Icon name="ellipsis" />
          </MenuButton>
        </div>
      </header>

      {!empty ? (
        <div className="send-panel">
          <button type="button" className="send-card" onClick={isDesktop ? actions.onSendToPhone : actions.onExportPack}>
            <span className="send-icon">
              <Icon name="apple" brand />
            </span>
            <strong>{isDesktop ? 'Invia all\'iPhone' : 'Per iPhone'}</strong>
            <span>
              {isDesktop
                ? 'Inquadra un codice QR e il pacchetto si apre nell\'app StickerIt, pronto per WhatsApp.'
                : 'Scarica il pacchetto .stickerit e aprilo con l\'app StickerIt per aggiungerlo a WhatsApp.'}
            </span>
          </button>
          <button type="button" className="send-card" onClick={actions.onExportVideos}>
            <span className="send-icon">
              <Icon name="android" brand />
            </span>
            <strong>Per Android</strong>
            <span>Scarica i video MP4 e trasformali in sticker con il suono dall'editor di WhatsApp.</span>
          </button>
          <button type="button" className="send-card" onClick={actions.onExportZip}>
            <span className="send-icon">
              <Icon name="box-archive" />
            </span>
            <strong>File WebP e Opus</strong>
            <span>Un archivio ZIP con gli sticker e i suoni nel formato di WhatsApp, per altre app.</span>
          </button>
        </div>
      ) : null}

      <div className="grid-head">
        <h2>Sticker</h2>
        {!empty ? <span className="faint" style={{ fontSize: 12.5 }}>Clicca uno sticker per ascoltarlo e modificarlo</span> : null}
      </div>
      <ul className="sticker-grid">
        {pack.stickers.map((item) => (
          <li key={item.id}>
            <StickerTile sticker={item} isTray={pack.trayStickerId === item.id} onOpen={() => setOpenSticker(item.id)} />
          </li>
        ))}
        {pack.stickers.length < Limits.maxStickersPerPack ? (
          <li>
            <button type="button" className="add-tile" onClick={actions.onAddSticker}>
              <Icon name="plus" />
              Nuovo sticker
            </button>
          </li>
        ) : null}
      </ul>

      {sticker ? <StickerDialog pack={pack} sticker={sticker} onClose={() => setOpenSticker(null)} /> : null}
    </div>
  )
}

function StickerDialog({ pack, sticker, onClose }: { pack: StoredPack; sticker: StoredSticker; onClose: () => void }) {
  const toast = useToast()
  const url = useStickerURL(sticker.id, 'image')
  const [working, setWorking] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const loadSound = useCallback(async () => (await library.files(sticker.id)).sound, [sticker.id])
  const player = useStickerPlayer(loadSound)
  const others = library.packs.filter((item) => item.id !== pack.id)
  const name = safeFileName(sticker.title ?? 'sticker')

  const files = () => library.files(sticker.id)

  const playSound = async () => {
    try {
      if (player.playing) player.stop()
      else await player.play()
    } catch (error) {
      toast(errorMessage(error), 'error')
    }
  }

  const run = async (label: string, task: () => Promise<void>) => {
    setWorking(label)
    try {
      await task()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setWorking(null)
    }
  }

  return (
    <Dialog title={sticker.title ?? 'Sticker'} onClose={onClose} width={680}>
      <div className="result-layout">
        <div className="result-preview">
          <div className="sticker-stage checker">{url ? <img key={player.restartKey} src={url} alt={sticker.title ?? 'Sticker'} /> : null}</div>
          {sticker.soundBytes > 0 ? (
            <button type="button" className="btn" onClick={playSound}>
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
              <dd>{Format.seconds(sticker.durationMs / 1000)}</dd>
            </div>
            <div>
              <dt>Fotogrammi</dt>
              <dd>{sticker.frameCount}</dd>
            </div>
            <div>
              <dt>Immagine</dt>
              <dd>{Format.bytes(sticker.imageBytes)}</dd>
            </div>
            <div>
              <dt>Suono</dt>
              <dd>{sticker.soundBytes ? Format.bytes(sticker.soundBytes) : '—'}</dd>
            </div>
          </dl>
        </div>
        <div style={{ display: 'grid', gap: 18, alignContent: 'start' }}>
          <EmojiPicker value={sticker.emojis} onChange={(emojis) => library.setEmojis(pack.id, sticker.id, emojis)} />
          <div className="list-actions">
            <button
              type="button"
              className="btn"
              disabled={working !== null}
              onClick={() =>
                run('video', async () => {
                  const loaded = await files()
                  const blob = await exportStickerVideo(loaded.image, loaded.sound, await opusCodec())
                  await saveBlob(blob, `${name}.mp4`)
                })
              }
            >
              {working === 'video' ? <span className="spinner" /> : <Icon name="film" />}
              Video MP4 per WhatsApp
            </button>
            <button
              type="button"
              className="btn"
              disabled={working !== null}
              onClick={() => run('webp', async () => void (await saveBlob(new Blob([(await files()).image as BlobPart], { type: 'image/webp' }), `${name}.webp`)))}
            >
              <Icon name="image" />
              Immagine WebP
            </button>
            {sticker.soundBytes > 0 ? (
              <button
                type="button"
                className="btn"
                disabled={working !== null}
                onClick={() =>
                  run('opus', async () => {
                    const loaded = await files()
                    if (loaded.sound) await saveBlob(new Blob([loaded.sound as BlobPart], { type: 'audio/ogg' }), `${name}.opus`)
                  })
                }
              >
                <Icon name="music" />
                Suono Opus
              </button>
            ) : null}
            <button type="button" className="btn" disabled={pack.trayStickerId === sticker.id} onClick={() => library.setTray(pack.id, sticker.id)}>
              <Icon name="star" />
              {pack.trayStickerId === sticker.id ? 'È l\'icona del pacchetto' : 'Usa come icona del pacchetto'}
            </button>
            {others.length > 0 ? (
              <MenuButton
                label="Sposta in un altro pacchetto"
                className="btn"
                align="start"
                items={others.map((target) => ({
                  label: `${target.name} (${target.stickers.length})`,
                  icon: 'folder',
                  disabled: target.stickers.length >= Limits.maxStickersPerPack,
                  onSelect: () => {
                    try {
                      library.moveSticker(sticker.id, pack.id, target.id)
                      toast(`Spostato in "${target.name}".`, 'success')
                      onClose()
                    } catch (error) {
                      toast(errorMessage(error), 'error')
                    }
                  },
                }))}
              >
                <Icon name="arrow-right-arrow-left" />
                Sposta in un altro pacchetto
              </MenuButton>
            ) : null}
            <button type="button" className="btn btn-danger" onClick={() => setConfirmDelete(true)}>
              <Icon name="trash-can" />
              Elimina sticker
            </button>
          </div>
        </div>
      </div>
      {confirmDelete ? (
        <ConfirmDialog
          title="Eliminare lo sticker?"
          message="Lo sticker verrà tolto dal pacchetto. Se il pacchetto è già su WhatsApp, rimarrà lì finché non lo aggiorni."
          confirmLabel="Elimina"
          danger
          onConfirm={() => {
            void library.deleteSticker(pack.id, sticker.id)
            onClose()
          }}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}
    </Dialog>
  )
}
