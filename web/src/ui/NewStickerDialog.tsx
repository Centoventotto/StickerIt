import { useEffect, useState } from 'react'

import { acceptedFileTypes, mediaKind, type OpenedMedia, openMedia } from '../engine/media.ts'
import { pickFiles } from '../platform/files.ts'
import { Dialog, errorMessage, Icon } from './controls.tsx'

export function NewStickerDialog({
  onOpen,
  onClose,
  initialFile,
}: {
  onOpen: (media: OpenedMedia) => void
  onClose: () => void
  initialFile?: File | null
}) {
  const [dragging, setDragging] = useState(false)
  const [opening, setOpening] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile])

  const choose = async (accept: string) => {
    const [file] = await pickFiles(accept)
    if (file) await openFile(file)
  }

  const busy = opening !== null

  return (
    <Dialog title="Nuovo sticker" onClose={onClose} width={600}>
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

      {error ? (
        <div className="notice notice-error" role="alert">
          <Icon name="circle-exclamation" />
          <span>{error}</span>
        </div>
      ) : null}
    </Dialog>
  )
}
