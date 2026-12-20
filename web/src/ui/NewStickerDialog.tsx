import { useEffect, useRef, useState } from 'react'

import { acceptedFileTypes, mediaKind, type OpenedMedia, openMedia } from '../engine/media.ts'
import { host, type LinkDownloadStatus } from '../platform/host.ts'
import { pickFiles } from '../platform/files.ts'
import { Dialog, errorMessage, Icon, Progress, Segmented } from './controls.tsx'

type LinkMode = 'video' | 'audio'

export function NewStickerDialog({
  onOpen,
  onClose,
  initialFile,
  initialLink,
}: {
  onOpen: (media: OpenedMedia) => void
  onClose: () => void
  initialFile?: File | null
  initialLink?: string | null
}) {
  const [dragging, setDragging] = useState(false)
  const [opening, setOpening] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [link, setLink] = useState(initialLink ?? '')
  const [linkMode, setLinkMode] = useState<LinkMode>('video')
  const [download, setDownload] = useState<{ id: string; status: LinkDownloadStatus | null } | null>(null)
  const cancelled = useRef(false)

  const openFile = async (file: File) => {
    setError(null)
    if (!mediaKind(file)) {
      setError(`"${file.name}" non è un video, un audio o una foto.`)
      return
    }
    setOpening(file.name)
    try {
      const media = await openMedia(file)
      onOpen(media)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setOpening(null)
    }
  }

  useEffect(() => {
    if (initialFile) void openFile(initialFile)
    else if (initialLink && host.canDownloadLinks) void startDownload(initialLink)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile, initialLink])

  const choose = async (accept: string) => {
    const [file] = await pickFiles(accept)
    if (file) await openFile(file)
  }

  const startDownload = async (value = link) => {
    const url = value.trim()
    if (!/^https?:\/\//i.test(url)) {
      setError('Incolla un link completo, che inizia con https://')
      return
    }
    setError(null)
    cancelled.current = false
    try {
      const { id } = await host.startLinkDownload(url, linkMode)
      setDownload({ id, status: null })
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 500))
        if (cancelled.current) return
        const status = await host.linkStatus(id)
        setDownload({ id, status })
        if (status.state === 'error') throw new Error(status.message)
        if (status.state === 'cancelled') return
        if (status.state === 'done') {
          const files = await Promise.all(status.files.map((file) => host.fetchFile(file.url, file.name)))
          const opened = await Promise.all(files.map((file) => openMedia(file)))
          const video = opened.find((item) => item.video)
          const audio = opened.find((item) => item.audio)
          const picture = opened.find((item) => item.picture)
          const title = status.title?.trim() || opened[0]?.name || 'Video'
          if (video) {
            onOpen({ ...video, name: title, audio: video.audio ?? audio?.audio ?? null })
          } else if (audio) {
            onOpen({ ...audio, name: title, kind: 'audio', picture: picture?.picture ?? null })
          } else {
            throw new Error('Il download non contiene audio o video utilizzabili.')
          }
          return
        }
      }
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setDownload(null)
    }
  }

  const cancelDownload = () => {
    cancelled.current = true
    if (download) void host.cancelLinkDownload(download.id).catch(() => undefined)
    setDownload(null)
  }

  const busy = opening !== null || download !== null

  return (
    <Dialog title="Nuovo sticker" onClose={busy ? cancelDownload : onClose} width={600}>
      <div
        className={`dropzone${dragging ? ' dragging' : ''}`}
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          const file = event.dataTransfer.files[0]
          if (file && !busy) void openFile(file)
        }}
      >
        <div className="dropzone-icon">{opening ? <span className="spinner" /> : <Icon name="arrow-up-from-bracket" />}</div>
        {opening ? (
          <>
            <strong>Apro il file…</strong>
            <span className="muted">{opening}</span>
          </>
        ) : (
          <>
            <strong>Trascina qui un video, un audio o una foto</strong>
            <span className="muted">oppure</span>
            <button type="button" className="btn btn-primary" onClick={() => choose(acceptedFileTypes)} disabled={busy} data-autofocus>
              Scegli un file
            </button>
            <span className="formats">MP4, MOV, WEBM, MP3, M4A, WAV, OGG, JPG, PNG, WEBP</span>
          </>
        )}
      </div>

      <div className="source-options">
        <button type="button" className="source-option" onClick={() => choose('video/*,.mov,.mp4,.m4v,.webm,.mkv')} disabled={busy}>
          <Icon name="film" />
          <strong>Da un video</strong>
          <span>Immagini e suono del video</span>
        </button>
        <button type="button" className="source-option" onClick={() => choose('audio/*,.mp3,.m4a,.wav,.ogg,.opus,.flac,.aac')} disabled={busy}>
          <Icon name="music" />
          <strong>Da un audio</strong>
          <span>Canzone o vocale, con foto o onda</span>
        </button>
        <button type="button" className="source-option" onClick={() => choose('image/*')} disabled={busy}>
          <Icon name="image" />
          <strong>Da una foto</strong>
          <span>Animata, con o senza suono</span>
        </button>
      </div>

      {host.canDownloadLinks ? (
        <>
          <div className="divider-label">oppure da un link</div>
          <div className="field">
            <div className="link-row">
              <input
                className="input"
                type="url"
                inputMode="url"
                placeholder={host.linkPlaceholder}
                aria-label="Link del video"
                value={link}
                disabled={busy}
                onChange={(event) => setLink(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && link.trim() && !busy) void startDownload()
                }}
              />
              <button type="button" className="btn" onClick={() => void startDownload()} disabled={!link.trim() || busy}>
                <Icon name="download" />
                Scarica
              </button>
            </div>
            <Segmented<LinkMode>
              label="Cosa scaricare"
              value={linkMode}
              onChange={setLinkMode}
              options={[
                { value: 'video', label: 'Video con suono', icon: <Icon name="film" /> },
                { value: 'audio', label: 'Solo audio e copertina', icon: <Icon name="music" /> },
              ]}
            />
          </div>
          {download ? (
            <div className="field">
              <div className="slider-head">
                <span className="muted">{download.status?.message || 'Preparo il download…'}</span>
                <button type="button" className="link-btn" onClick={cancelDownload}>
                  Annulla
                </button>
              </div>
              <Progress value={download.status?.progress ?? null} />
            </div>
          ) : null}
        </>
      ) : (
        <div className="notice">
          <Icon name="link" />
          <span>I link di YouTube si usano dalle app per iPhone e Android e dal programma per Windows. Qui puoi caricare i file dal computer o dal telefono.</span>
        </div>
      )}

      {error ? (
        <div className="notice notice-error" role="alert">
          <Icon name="circle-exclamation" />
          <span>{error}</span>
        </div>
      ) : null}
    </Dialog>
  )
}
