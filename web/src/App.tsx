import { strToU8, zipSync } from 'fflate'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import { mediaKind, type OpenedMedia } from './engine/media.ts'
import { packFileExtension, safeFileName } from './engine/pack.ts'
import { opusCodec } from './engine/tools.ts'
import { exportStickerVideo } from './engine/video-export.ts'
import { deliverFile, pickFiles } from './platform/files.ts'
import { host, type IncomingItems, onIncoming, setBackHandler } from './platform/host.ts'
import { library, type StoredPack } from './store/library.ts'
import { getSettings, updateSettings } from './store/settings.ts'
import { useStickerURL } from './ui/common.tsx'
import { ConfirmDialog, errorMessage, hasOpenLayer, Icon, pressEscape, useToast } from './ui/controls.tsx'
import { HelpDialog, LegalDialog, PackDialog, PhoneDialog, SettingsDialog, TaskDialog } from './ui/dialogs.tsx'
import { Editor } from './ui/editor/Editor.tsx'
import { ErrorBoundary } from './ui/ErrorBoundary.tsx'
import { Format } from './ui/format.ts'
import { NewStickerDialog } from './ui/NewStickerDialog.tsx'
import { PackView } from './ui/PackView.tsx'
import { BrandMark } from './ui/shapes.tsx'

type Modal =
  | { kind: 'new-sticker'; file?: File | null; link?: string | null }
  | { kind: 'pack'; pack: StoredPack | null }
  | { kind: 'delete-pack'; pack: StoredPack }
  | { kind: 'settings' }
  | { kind: 'help' }
  | { kind: 'legal' }
  | { kind: 'phone'; pack: StoredPack }
  | null

interface Task {
  title: string
  message: string
  progress: number | null
}

function PackListItem({ pack, current, onSelect }: { pack: StoredPack; current: boolean; onSelect: () => void }) {
  const trayID = pack.trayStickerId ?? pack.stickers[0]?.id ?? null
  const thumb = useStickerURL(trayID, 'thumb')
  return (
    <li>
      <button type="button" className="pack-item" aria-current={current} onClick={onSelect}>
        <span className="pack-thumb">{thumb ? <img src={thumb} alt="" /> : <Icon name="note-sticky" regular />}</span>
        <span className="pack-item-text">
          <span className="pack-item-name">{pack.name}</span>
          <span className="pack-item-meta">{Format.stickerCount(pack.stickers.length)}</span>
        </span>
      </button>
    </li>
  )
}

export function App() {
  const snapshot = useSyncExternalStore(library.subscribe, library.getSnapshot)
  const toast = useToast()
  const [selectedId, setSelectedId] = useState<string | null>(() => getSettings().lastPackId)
  const [modal, setModal] = useState<Modal>(null)
  const [editor, setEditor] = useState<{ media: OpenedMedia; packId: string | null } | null>(null)
  const [task, setTask] = useState<Task | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [dropping, setDropping] = useState(false)
  const dragDepth = useRef(0)

  useEffect(() => {
    void library.load()
  }, [])

  // The Android back button closes what is on top; with nothing open the app goes to the background.
  const backState = useRef({ editor: false, sidebar: false, busy: false })
  backState.current = { editor: editor !== null, sidebar: sidebarOpen, busy: task !== null }
  useEffect(() => {
    setBackHandler(() => {
      const state = backState.current
      if (hasOpenLayer() || state.editor) {
        pressEscape()
        return true
      }
      if (state.sidebar) {
        setSidebarOpen(false)
        return true
      }
      return state.busy
    })
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && backState.current.sidebar && !hasOpenLayer()) setSidebarOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      setBackHandler(null)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  const packs = snapshot.packs
  const selected = packs.find((pack) => pack.id === selectedId) ?? packs[0] ?? null

  const selectPack = (id: string) => {
    setSelectedId(id)
    updateSettings({ lastPackId: id })
    setSidebarOpen(false)
  }

  const newSticker = (file?: File | null, link?: string | null) => setModal({ kind: 'new-sticker', file: file ?? null, link: link ?? null })

  const importPack = async (file?: File) => {
    const chosen = file ?? (await pickFiles(`.${packFileExtension},application/json,application/vnd.stickerit+json`))[0]
    if (!chosen) return
    setTask({ title: 'Importo il pacchetto', message: chosen.name, progress: null })
    try {
      const result = await library.importPackFile(chosen)
      selectPack(result.packId)
      toast(
        result.skipped > 0
          ? `Importati ${result.imported} sticker; ${result.skipped} non rispettavano i requisiti di WhatsApp.`
          : `Importati ${Format.stickerCount(result.imported)}.`,
        'success',
      )
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setTask(null)
    }
  }

  const exportPack = async (pack: StoredPack) => {
    try {
      const blob = await library.exportPackFile(pack.id)
      await deliverFile(blob, `${safeFileName(pack.name)}.${packFileExtension}`, pack.name)
    } catch (error) {
      toast(errorMessage(error), 'error')
    }
  }

  const exportZip = async (pack: StoredPack) => {
    try {
      await deliverFile(await library.exportZip(pack.id), `${safeFileName(pack.name)}.zip`, pack.name)
    } catch (error) {
      toast(errorMessage(error), 'error')
    }
  }

  const exportVideos = async (pack: StoredPack) => {
    if (pack.stickers.length === 0) return
    const opus = await opusCodec()
    const files: Record<string, Uint8Array> = {}
    try {
      for (const [index, sticker] of pack.stickers.entries()) {
        setTask({ title: 'Creo i video per WhatsApp', message: `Sticker ${index + 1} di ${pack.stickers.length}`, progress: index / pack.stickers.length })
        const stored = await library.files(sticker.id)
        const video = await exportStickerVideo(stored.image, stored.sound, opus)
        files[`${String(index + 1).padStart(2, '0')}.mp4`] = new Uint8Array(await video.arrayBuffer())
      }
      setTask(null)
      if (pack.stickers.length === 1) {
        await deliverFile(new Blob([Object.values(files)[0] as BlobPart], { type: 'video/mp4' }), `${safeFileName(pack.name)}.mp4`, pack.name)
      } else {
        files['LEGGIMI.txt'] = strToU8(
          'Manda questi video sul telefono. In WhatsApp apri una chat, tocca l\'icona degli sticker, poi "Crea sticker", scegli un video e attiva il suono.\r\n',
        )
        const zipped = zipSync(files, { level: 0 })
        await deliverFile(new Blob([zipped as BlobPart], { type: 'application/zip' }), `${safeFileName(pack.name)} - video.zip`, pack.name)
      }
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setTask(null)
    }
  }

  // Files and links opened with the app ("Open with", "Share", the QR code of the Windows program).
  const incoming = useRef<(items: IncomingItems) => void>(() => undefined)
  incoming.current = (items) => {
    if (editor) {
      toast('Chiudi l\'editor per aprire il nuovo file.', 'info')
      return
    }
    void (async () => {
      for (const entry of items.files) {
        try {
          const file = await host.fetchFile(entry.url, entry.name)
          if (file.name.toLowerCase().endsWith(`.${packFileExtension}`)) await importPack(file)
          else if (mediaKind(file)) newSticker(file)
          else toast(`"${file.name}" non è un video, un audio, una foto o un pacchetto StickerIt.`, 'error')
        } catch (error) {
          toast(errorMessage(error), 'error')
        }
      }
      const link = items.links[0]
      if (link) newSticker(null, link)
    })()
  }
  useEffect(() => {
    const stop = onIncoming((items) => incoming.current(items))
    host.ready()
    return stop
  }, [])

  // Files dropped anywhere: media opens the editor, .stickerit files are imported.
  const onDrop = (event: React.DragEvent) => {
    event.preventDefault()
    dragDepth.current = 0
    setDropping(false)
    if (editor || modal) return
    const file = event.dataTransfer.files[0]
    if (!file) return
    if (file.name.toLowerCase().endsWith(`.${packFileExtension}`)) void importPack(file)
    else if (mediaKind(file)) newSticker(file)
    else toast(`"${file.name}" non è un video, un audio, una foto o un pacchetto StickerIt.`, 'error')
  }

  const sidebar = (
    <aside className={`sidebar${sidebarOpen ? ' open' : ''}`} aria-label="Pacchetti">
      <div className="sidebar-head">
        <span className="brand">
          <BrandMark />
          StickerIt
        </span>
      </div>
      <div className="sidebar-new">
        <button type="button" className="btn btn-primary btn-block btn-large" onClick={() => newSticker()}>
          <Icon name="plus" />
          Nuovo sticker
        </button>
      </div>
      <div className="sidebar-section">
        <span>Pacchetti</span>
        <button type="button" className="icon-btn" title="Nuovo pacchetto" aria-label="Nuovo pacchetto" onClick={() => setModal({ kind: 'pack', pack: null })}>
          <Icon name="folder-plus" />
        </button>
      </div>
      {packs.length === 0 ? (
        <p className="sidebar-empty">{snapshot.status === 'loading' ? 'Caricamento…' : 'Nessun pacchetto.'}</p>
      ) : (
        <ul className="pack-list">
          {packs.map((pack) => (
            <PackListItem key={pack.id} pack={pack} current={pack.id === selected?.id} onSelect={() => selectPack(pack.id)} />
          ))}
        </ul>
      )}
      <div className="sidebar-foot">
        <button type="button" className="btn btn-ghost" onClick={() => void importPack()}>
          <Icon name="file-import" />
          Importa pacchetto
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setModal({ kind: 'settings' })}>
          <Icon name="gear" />
          Impostazioni
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setModal({ kind: 'help' })}>
          <Icon name="circle-question" regular />
          Come funziona
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setModal({ kind: 'legal' })}>
          <Icon name="scale-balanced" />
          Privacy e licenze
        </button>
      </div>
    </aside>
  )

  return (
    <div
      className="app"
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        dragDepth.current++
        setDropping(true)
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDropping(false)
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
    >
      {sidebar}
      {sidebarOpen ? <div className="sidebar-scrim" onClick={() => setSidebarOpen(false)} /> : null}

      <main className="main">
        <div className="mobile-bar">
          <button type="button" className="icon-btn" aria-label="Pacchetti" onClick={() => setSidebarOpen(true)}>
            <Icon name="bars" />
          </button>
          <span className="brand">
            <BrandMark size={22} />
            StickerIt
          </span>
          <button type="button" className="btn btn-primary" onClick={() => newSticker()}>
            <Icon name="plus" />
            Nuovo
          </button>
        </div>

        {snapshot.error ? (
          <div className="notice notice-warning" style={{ margin: '16px 32px 0' }}>
            <Icon name="triangle-exclamation" />
            <span>{snapshot.error}</span>
          </div>
        ) : null}

        {selected ? (
          <PackView
            key={selected.id}
            pack={selected}
            actions={{
              onAddSticker: () => newSticker(),
              onRename: () => setModal({ kind: 'pack', pack: selected }),
              onDelete: () => setModal({ kind: 'delete-pack', pack: selected }),
              onSendToPhone: () => setModal({ kind: 'phone', pack: selected }),
              onExportPack: () => void exportPack(selected),
              onExportZip: () => void exportZip(selected),
              onExportVideos: () => void exportVideos(selected),
            }}
          />
        ) : snapshot.status !== 'loading' ? (
          <div className="empty">
            <BrandMark size={96} />
            <h1>Sticker con il suono per WhatsApp</h1>
            <p>Trasforma un video, una canzone o una foto in uno sticker animato con il suono. Tutto avviene sul tuo dispositivo.</p>
            <div className="empty-actions">
              <button type="button" className="btn btn-primary btn-large" onClick={() => newSticker()}>
                <Icon name="plus" />
                Crea il primo sticker
              </button>
              <button type="button" className="btn btn-large" onClick={() => void importPack()}>
                <Icon name="file-import" />
                Importa un pacchetto
              </button>
            </div>
            <div className="steps">
              <div className="step">
                <span className="step-number">1</span>
                <b>Scegli il contenuto</b>
                <span>
                  {host.kind === 'android'
                    ? 'Un video, un audio o una foto del telefono, o un link di YouTube.'
                    : 'Un video, un audio o una foto, anche trascinandoli qui.'}
                </span>
              </div>
              <div className="step">
                <span className="step-number">2</span>
                <b>Taglia e personalizza</b>
                <span>Il momento giusto, la forma, un testo. Fino a 10 secondi.</span>
              </div>
              <div className="step">
                <span className="step-number">3</span>
                <b>Mandalo su WhatsApp</b>
                <span>
                  {host.kind === 'android'
                    ? 'Tocca Aggiungi a WhatsApp: gli sticker arrivano con i suoni.'
                    : 'Con l\'app StickerIt su iPhone e Android, o con un video MP4.'}
                </span>
              </div>
            </div>
          </div>
        ) : null}
      </main>

      {dropping && !editor && !modal ? (
        <div className="overlay" style={{ pointerEvents: 'none' }}>
          <div className="busy-card" style={{ textAlign: 'center', justifyItems: 'center' }}>
            <Icon name="arrow-up-from-bracket" />
            <strong>Rilascia per creare uno sticker</strong>
            <span className="muted">Video, audio, foto o pacchetto .stickerit</span>
          </div>
        </div>
      ) : null}

      {modal?.kind === 'new-sticker' ? (
        <NewStickerDialog
          initialFile={modal.file}
          initialLink={modal.link}
          onClose={() => setModal(null)}
          onOpen={(media) => {
            setModal(null)
            setEditor({ media, packId: selected?.id ?? null })
          }}
        />
      ) : null}
      {modal?.kind === 'pack' ? <PackDialog pack={modal.pack} onClose={() => setModal(null)} onSaved={(pack) => selectPack(pack.id)} /> : null}
      {modal?.kind === 'delete-pack' ? (
        <ConfirmDialog
          title={`Eliminare "${modal.pack.name}"?`}
          message={`Verranno eliminati ${Format.stickerCount(modal.pack.stickers.length)} salvati qui. Se il pacchetto è già su WhatsApp, resterà sul telefono.`}
          confirmLabel="Elimina pacchetto"
          danger
          onConfirm={() => {
            const pack = modal.pack
            void library.deletePack(pack.id)
            toast(`"${pack.name}" eliminato.`, 'info')
          }}
          onClose={() => setModal(null)}
        />
      ) : null}
      {modal?.kind === 'settings' ? <SettingsDialog onClose={() => setModal(null)} /> : null}
      {modal?.kind === 'help' ? <HelpDialog onClose={() => setModal(null)} onLegal={() => setModal({ kind: 'legal' })} /> : null}
      {modal?.kind === 'legal' ? <LegalDialog onClose={() => setModal(null)} /> : null}
      {modal?.kind === 'phone' ? <PhoneDialog pack={modal.pack} onClose={() => setModal(null)} /> : null}

      {editor ? (
        <ErrorBoundary
          onError={(error) => {
            setEditor(null)
            toast(`L'editor si è chiuso per un errore imprevisto: ${errorMessage(error)}`, 'error')
          }}
        >
          <Editor
            media={editor.media}
            targetPackId={editor.packId}
            onClose={() => setEditor(null)}
            onSaved={(packId) => {
              setEditor(null)
              selectPack(packId)
              toast('Sticker salvato.', 'success')
            }}
          />
        </ErrorBoundary>
      ) : null}

      {task ? <TaskDialog title={task.title} message={task.message} progress={task.progress} /> : null}
    </div>
  )
}
