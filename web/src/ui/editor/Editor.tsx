import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { type ComposedSticker, type ComposeProgress, composeSticker } from '../../engine/composer.ts'
import { acceptedFileTypes, disposeMedia, type OpenedMedia, openMedia, type Waveform } from '../../engine/media.ts'
import { opusCodec, webpEncoder } from '../../engine/tools.ts'
import { type CropSpec, defaultCrop, type ImageMotion, maxZoom, type WaveformStyle } from '../../engine/types.ts'
import { pickFiles } from '../../platform/files.ts'
import { useSettings } from '../../store/settings.ts'
import { ConfirmDialog, errorMessage, Icon, Progress, Segmented, Slider, SwitchRow, useToast } from '../controls.tsx'
import { Format } from '../format.ts'
import { ResultDialog } from '../ResultDialog.tsx'
import {
  captionPositionTitles,
  CaptionPositionGlyph,
  captionStyleTitles,
  motionIcons,
  motionTitles,
  ShapeGlyph,
  shapeTitles,
  WaveformSwatch,
  waveformStyleTitles,
} from '../shapes.tsx'
import {
  clampSelection,
  type EditorState,
  type EditorTab,
  hasSeparateVideo,
  initialState,
  maxCaptionLength,
  maxDuration,
  recipe,
  renderStyle,
  sources,
  suggestedStart,
  timelineDuration,
  titleFor,
  type VisualKind,
} from './model.ts'
import { audioContext, PlayheadClock } from './playback.ts'
import { Preview } from './Preview.tsx'
import { Timeline } from './Timeline.tsx'

const touchScreen = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

const tabs: { id: EditorTab; label: string; icon: string }[] = [
  { id: 'trim', label: 'Taglio', icon: 'scissors' },
  { id: 'visual', label: 'Immagine', icon: 'image' },
  { id: 'shape', label: 'Forma', icon: 'crop-simple' },
  { id: 'text', label: 'Testo', icon: 'font' },
  { id: 'sound', label: 'Suono', icon: 'volume-high' },
]

const stageTitles: Record<ComposeProgress['stage'], string> = {
  sound: 'Preparo il suono',
  frames: 'Disegno i fotogrammi',
  compression: 'Comprimo l\'animazione per WhatsApp',
}

export function Editor({
  media,
  targetPackId,
  onClose,
  onSaved,
}: {
  media: OpenedMedia
  targetPackId: string | null
  onClose: () => void
  onSaved: (packId: string) => void
}) {
  const settings = useSettings()
  const toast = useToast()
  const [state, setState] = useState<EditorState>(() => initialState(media, settings))
  const [tab, setTab] = useState<EditorTab>(media.kind === 'image' ? 'shape' : 'trim')
  const [waveform, setWaveform] = useState<Waveform | null>(null)
  const [analyzing, setAnalyzing] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [progress, setProgress] = useState<ComposeProgress | null>(null)
  const [composed, setComposed] = useState<ComposedSticker | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  const [dirty, setDirty] = useState(false)
  const clock = useMemo(() => new PlayheadClock(), [])
  const abort = useRef<AbortController | null>(null)
  const opened = useRef(new Set<OpenedMedia>([media]))

  useEffect(() => {
    const all = opened.current
    return () => {
      for (const item of all) disposeMedia(item)
    }
  }, [])

  const update = useCallback((change: Partial<EditorState> | ((current: EditorState) => Partial<EditorState>)) => {
    setDirty(true)
    setState((current) => ({ ...current, ...(typeof change === 'function' ? change(current) : change) }))
  }, [])

  const style = useMemo(() => renderStyle(state), [state])
  const total = timelineDuration(state)
  const longest = maxDuration(state)

  // Waveform of the sound file.
  const audioMedia = state.audioMedia
  useEffect(() => {
    setWaveform(null)
    const audio = audioMedia?.audio
    if (!audio) {
      setAnalyzing(null)
      return
    }
    const controller = new AbortController()
    setAnalyzing(0)
    audio
      .analyze((fraction) => setAnalyzing(fraction), controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setWaveform(result)
        setAnalyzing(null)
        if (audioMedia.kind === 'audio') {
          setState((current) => {
            if (current.audioMedia !== audioMedia || current.start !== 0) return current
            return { ...current, ...clampSelection(current, suggestedStart(result, current.duration), current.duration) }
          })
        }
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setAnalyzing(null)
        console.warn(error)
      })
    return () => controller.abort()
  }, [audioMedia])

  const setStart = useCallback(
    (start: number) => {
      setPlaying(false)
      update((current) => clampSelection(current, start, current.duration))
    },
    [update],
  )

  const setDuration = (duration: number) => {
    setPlaying(false)
    update((current) => clampSelection(current, current.start, duration))
  }

  const togglePlay = useCallback(() => {
    if (!sources(state)) return
    void audioContext().resume()
    setPlaying((value) => !value)
  }, [state])

  const open = async (accept: string, purpose: string): Promise<OpenedMedia | null> => {
    const [file] = await pickFiles(accept)
    if (!file) return null
    setBusy(`Apro ${purpose}…`)
    try {
      const item = await openMedia(file)
      opened.current.add(item)
      return item
    } catch (error) {
      toast(errorMessage(error), 'error')
      return null
    } finally {
      setBusy(null)
    }
  }

  const chooseVideo = async () => {
    const item = await open('video/*,.mov,.mp4,.m4v,.webm,.mkv', 'il video')
    if (!item) return
    if (!item.video) {
      toast('Il file scelto non contiene un video.', 'error')
      return
    }
    setPlaying(false)
    update((current) => {
      const next: EditorState = { ...current, videoMedia: item, visualKind: 'video', visualStart: 0, crop: defaultCrop() }
      if (!current.audioMedia && item.audio) next.audioMedia = item
      return { ...next, ...clampSelection(next, next.start, next.duration) }
    })
  }

  const choosePicture = async () => {
    const item = await open('image/*', 'la foto')
    if (!item?.picture) return
    setPlaying(false)
    update({ pictureMedia: item, visualKind: 'image', crop: defaultCrop() })
  }

  const chooseAudio = async () => {
    const item = await open('audio/*,video/*,' + acceptedFileTypes, 'l\'audio')
    if (!item) return
    if (!item.audio) {
      toast('Il file scelto non contiene audio.', 'error')
      return
    }
    setPlaying(false)
    update((current) => {
      const next: EditorState = { ...current, audioMedia: item, includeSound: true, start: 0 }
      if (current.visualKind === 'video' && current.videoMedia && current.videoMedia !== item) next.visualStart = current.audioMedia === current.videoMedia ? current.start : current.visualStart
      return { ...next, ...clampSelection(next, 0, next.duration) }
    })
  }

  const useVideoSound = () => {
    const video = state.videoMedia
    if (!video?.audio) return
    setPlaying(false)
    update((current) => {
      const next: EditorState = { ...current, audioMedia: video, includeSound: true, start: current.visualStart }
      return { ...next, ...clampSelection(next, next.start, next.duration) }
    })
  }

  const selectVisual = (kind: VisualKind) => {
    if (kind === 'video' && !state.videoMedia) return void chooseVideo()
    if (kind === 'image' && !state.pictureMedia) return void choosePicture()
    if (kind === 'waveform' && !state.audioMedia) {
      toast('Per l\'onda sonora serve un audio: aggiungilo nella scheda Suono.', 'info')
      return
    }
    setPlaying(false)
    update((current) => {
      const next: EditorState = { ...current, visualKind: kind, crop: defaultCrop() }
      return { ...next, ...clampSelection(next, next.start, next.duration) }
    })
  }

  const compose = async () => {
    const stickerSources = sources(state)
    if (!stickerSources) return
    setPlaying(false)
    const controller = new AbortController()
    abort.current = controller
    setProgress({ stage: 'sound', fraction: 0 })
    try {
      const [opus, encoder] = [await opusCodec(), webpEncoder()]
      const result = await composeSticker(stickerSources, recipe(state), { opus, encoder }, setProgress, controller.signal)
      if (!controller.signal.aborted) setComposed(result)
    } catch (error) {
      if (!controller.signal.aborted) toast(errorMessage(error), 'error')
    } finally {
      setProgress(null)
      abort.current = null
    }
  }

  const requestClose = () => {
    if (dirty) setConfirmClose(true)
    else onClose()
  }

  // Keyboard: space plays, arrows move the selection, Ctrl+Enter creates.
  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => undefined)
  keyHandler.current = (event: KeyboardEvent) => {
    if (composed || progress || confirmClose || busy) return
    const target = event.target as HTMLElement
    const typing = target.closest('input, textarea, select, [contenteditable="true"]')
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault()
      void compose()
      return
    }
    if (typing) return
    if (event.key === ' ' && !target.closest('button')) {
      event.preventDefault()
      togglePlay()
    } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && total !== null && !target.closest('input[type="range"]')) {
      event.preventDefault()
      const step = event.shiftKey ? 1 : 0.1
      setStart(state.start + (event.key === 'ArrowLeft' ? -step : step))
    } else if (event.key === 'Escape' && !document.querySelector('.overlay')) {
      requestClose()
    }
  }
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandler.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  const canPan = state.visualKind === 'video' || state.visualKind === 'image'
  const separateVideo = hasSeparateVideo(state)

  const trimPanel = (
    <>
      <section className="inspector-section">
        <h3>Durata</h3>
        <Slider
          label={total === null ? 'Durata dell\'animazione' : 'Lunghezza del tratto'}
          value={Math.min(state.duration, longest)}
          min={Math.min(0.5, longest)}
          max={longest}
          step={0.1}
          format={Format.seconds}
          onChange={setDuration}
        />
        <span className="field-hint">WhatsApp accetta sticker fino a 10 secondi. I tratti brevi pesano meno e restano più nitidi.</span>
      </section>
      {total !== null ? (
        <section className="inspector-section">
          <h3>Inizio</h3>
          <div className="button-row" style={{ alignItems: 'center' }}>
            <div className="stepper">
              <button type="button" aria-label="Indietro di un decimo" onClick={() => setStart(state.start - 0.1)}>
                <Icon name="minus" />
              </button>
              <span>{Format.clock(state.start)}</span>
              <button type="button" aria-label="Avanti di un decimo" onClick={() => setStart(state.start + 0.1)}>
                <Icon name="plus" />
              </button>
            </div>
            {waveform ? (
              <button type="button" className="btn" onClick={() => setStart(suggestedStart({ ...waveform, duration: Math.max(waveform.duration, 21) }, state.duration))}>
                <Icon name="bolt" />
                Parte più forte
              </button>
            ) : null}
          </div>
          {touchScreen ? (
            <span className="field-hint">Trascina l'onda per scegliere il momento; tocca la barra sotto per saltare in un altro punto del file.</span>
          ) : (
            <span className="field-hint">
              Trascina l'onda qui sotto per scegliere il momento. Con <span className="kbd">←</span> <span className="kbd">→</span> sposti di un decimo, con
              Maiusc di un secondo.
            </span>
          )}
        </section>
      ) : (
        <div className="notice">
          <Icon name="circle-info" />
          <span>Aggiungi un audio nella scheda Suono per creare uno sticker con il suono.</span>
        </div>
      )}
    </>
  )

  const visualPanel = (
    <>
      <section className="inspector-section">
        <h3>Immagine dello sticker</h3>
        <Segmented<VisualKind>
          label="Immagine dello sticker"
          value={state.visualKind}
          onChange={selectVisual}
          options={[
            { value: 'video', label: 'Video', icon: <Icon name="film" /> },
            { value: 'image', label: 'Foto', icon: <Icon name="image" /> },
            { value: 'waveform', label: 'Onda', icon: <Icon name="wave-square" />, disabled: !state.audioMedia },
          ]}
        />
        {state.visualKind === 'video' && state.videoMedia ? (
          <div className="source-card">
            <Icon name="film" />
            <span className="source-name">{state.videoMedia.name}</span>
            <button type="button" className="btn btn-ghost" onClick={chooseVideo}>
              Cambia
            </button>
          </div>
        ) : null}
        {state.visualKind === 'image' && state.pictureMedia ? (
          <div className="source-card">
            <Icon name="image" />
            <span className="source-name">{state.pictureMedia.name}</span>
            <button type="button" className="btn btn-ghost" onClick={choosePicture}>
              Cambia
            </button>
          </div>
        ) : null}
      </section>
      {separateVideo && state.videoMedia?.video ? (
        <section className="inspector-section">
          <Slider
            label="Inizio del video"
            value={Math.min(state.visualStart, Math.max(0, state.videoMedia.video.duration - 0.1))}
            min={0}
            max={Math.max(0.1, state.videoMedia.video.duration - 0.1)}
            step={0.1}
            format={Format.clock}
            onChange={(value) => {
              setPlaying(false)
              update({ visualStart: value })
            }}
          />
          <span className="field-hint">Il video è un file diverso dal suono: scegli da che punto farlo partire.</span>
        </section>
      ) : null}
      {state.visualKind === 'image' ? (
        <section className="inspector-section">
          <h3>Movimento</h3>
          <Segmented<ImageMotion>
            label="Movimento"
            value={state.motion}
            onChange={(motion) => update({ motion })}
            tall
            options={(Object.keys(motionTitles) as ImageMotion[]).map((motion) => ({
              value: motion,
              label: motionTitles[motion],
              icon: <Icon name={motionIcons[motion]} />,
            }))}
          />
          <span className="field-hint">
            {state.motion === 'pulse' ? 'La foto si ingrandisce seguendo il volume del suono.' : 'Una foto ferma diventa animata con un movimento leggero.'}
          </span>
        </section>
      ) : null}
      {state.visualKind === 'waveform' ? (
        <section className="inspector-section">
          <h3>Colori</h3>
          <Segmented<WaveformStyle>
            label="Colori dell'onda"
            value={state.waveformStyle}
            onChange={(waveformStyle) => update({ waveformStyle })}
            tall
            options={(Object.keys(waveformStyleTitles) as WaveformStyle[]).map((value) => ({
              value,
              label: waveformStyleTitles[value],
              icon: <WaveformSwatch style={value} />,
            }))}
          />
          <span className="field-hint">Le barre si muovono con il suono dello sticker.</span>
        </section>
      ) : null}
    </>
  )

  const shapePanel = (
    <>
      <section className="inspector-section">
        <h3>Forma</h3>
        <Segmented
          label="Forma"
          value={state.shape}
          onChange={(shape) => update({ shape })}
          tall
          options={(['square', 'rounded', 'circle'] as const).map((shape) => ({ value: shape, label: shapeTitles[shape], icon: <ShapeGlyph shape={shape} /> }))}
        />
        <SwitchRow label="Bordo bianco" description="Il contorno classico degli sticker." checked={state.outline} onChange={(outline) => update({ outline })} />
      </section>
      {canPan ? (
        <section className="inspector-section">
          <h3>Inquadratura</h3>
          <Slider
            label="Zoom"
            value={state.crop.zoom}
            min={1}
            max={maxZoom}
            step={0.01}
            format={Format.zoom}
            onChange={(zoom) => update((current) => ({ crop: { ...current.crop, zoom } as CropSpec }))}
          />
          <div className="button-row">
            <button type="button" className="btn" onClick={() => update({ crop: defaultCrop() })}>
              <Icon name="arrows-to-dot" />
              Centra
            </button>
          </div>
          <span className="field-hint">
            {touchScreen
              ? 'Trascina l\'anteprima per spostare l\'inquadratura e allarga due dita per lo zoom. Doppio tocco per centrare.'
              : 'Trascina l\'anteprima per spostare l\'inquadratura; usa la rotella o due dita per lo zoom. Doppio clic per centrare.'}
          </span>
        </section>
      ) : null}
    </>
  )

  const textPanel = (
    <>
      <section className="inspector-section">
        <h3>Didascalia</h3>
        <div className="field">
          <textarea
            className="textarea"
            rows={2}
            maxLength={maxCaptionLength}
            placeholder="Scrivi un testo da mostrare sullo sticker"
            aria-label="Didascalia"
            value={state.captionText}
            onChange={(event) => update({ captionText: event.target.value })}
          />
          <span className="field-hint numeric" style={{ textAlign: 'right' }}>
            {state.captionText.length}/{maxCaptionLength}
          </span>
        </div>
      </section>
      <section className="inspector-section">
        <h3>Posizione</h3>
        <Segmented
          label="Posizione del testo"
          value={state.captionPosition}
          onChange={(captionPosition) => update({ captionPosition })}
          options={(['top', 'middle', 'bottom'] as const).map((position) => ({
            value: position,
            label: captionPositionTitles[position],
            icon: <CaptionPositionGlyph position={position} />,
          }))}
        />
      </section>
      <section className="inspector-section">
        <h3>Stile</h3>
        <Segmented
          label="Stile del testo"
          value={state.captionStyle}
          onChange={(captionStyle) => update({ captionStyle })}
          options={(['white', 'yellow', 'label'] as const).map((value) => ({ value, label: captionStyleTitles[value] }))}
        />
        {state.captionText ? (
          <div className="button-row">
            <button type="button" className="btn btn-ghost btn-danger" onClick={() => update({ captionText: '' })}>
              <Icon name="trash-can" />
              Rimuovi il testo
            </button>
          </div>
        ) : null}
      </section>
    </>
  )

  const soundPanel = state.audioMedia ? (
    <>
      <section className="inspector-section">
        <h3>Suono</h3>
        <div className="source-card">
          <Icon name={state.audioMedia.kind === 'video' ? 'film' : 'music'} />
          <span className="source-name">{state.audioMedia.name}</span>
          <button type="button" className="btn btn-ghost" onClick={chooseAudio}>
            Cambia
          </button>
        </div>
        {separateVideo && state.videoMedia?.audio ? (
          <div className="button-row">
            <button type="button" className="btn" onClick={useVideoSound}>
              <Icon name="film" />
              Usa il suono del video
            </button>
          </div>
        ) : null}
        <SwitchRow
          label="Includi il suono"
          description="Senza suono lo sticker resta animato."
          checked={state.includeSound}
          onChange={(includeSound) => {
            setPlaying(false)
            update({ includeSound })
          }}
        />
      </section>
      <section className="inspector-section">
        <h3>Volume</h3>
        <SwitchRow
          label="Uniforma il volume"
          description="Stesso livello degli altri sticker (−16 LUFS), senza distorsioni."
          checked={state.normalize}
          disabled={!state.includeSound}
          onChange={(normalize) => {
            setPlaying(false)
            update({ normalize })
          }}
        />
        <Slider
          label={state.normalize ? 'Regolazione' : 'Guadagno'}
          value={state.gainDB}
          min={-12}
          max={12}
          step={1}
          format={Format.decibels}
          disabled={!state.includeSound}
          onChange={(gainDB) => {
            setPlaying(false)
            update({ gainDB })
          }}
        />
        <span className="field-hint">Il suono viene salvato in Opus mono, come chiede WhatsApp (massimo 10 secondi e 256 KB).</span>
      </section>
    </>
  ) : (
    <section className="inspector-section">
      <h3>Suono</h3>
      <div className="notice">
        <Icon name="volume-xmark" />
        <span>Questo sticker non ha ancora un suono.</span>
      </div>
      <div className="button-row">
        <button type="button" className="btn" onClick={chooseAudio}>
          <Icon name="music" />
          Aggiungi un audio…
        </button>
      </div>
      <span className="field-hint">Puoi usare un MP3, un audio registrato o il suono di un altro video.</span>
    </section>
  )

  const panels: Record<EditorTab, React.ReactNode> = {
    trim: trimPanel,
    visual: visualPanel,
    shape: shapePanel,
    text: textPanel,
    sound: soundPanel,
  }

  const ready = sources(state) !== null

  return (
    <div className="editor" role="dialog" aria-modal="true" aria-label="Editor dello sticker">
      <header className="editor-top">
        <button type="button" className="btn btn-ghost" onClick={requestClose}>
          <Icon name="xmark" />
          Annulla
        </button>
        <div className="editor-title">
          <strong>Nuovo sticker</strong>
          <span>{titleFor(state)}</span>
        </div>
        <button type="button" className="btn btn-primary" onClick={compose} disabled={!ready || progress !== null} title="Ctrl+Invio">
          Crea sticker
        </button>
      </header>

      <section className="stage">
        <Preview
          state={state}
          style={style}
          playing={playing}
          clock={clock}
          onStop={() => setPlaying(false)}
          onCrop={(crop) => update({ crop })}
          onError={(message) => toast(message, 'error')}
        />
        <div className="transport">
          <button type="button" className="play-btn" onClick={togglePlay} disabled={!ready} aria-label={playing ? 'Ferma' : 'Riproduci'} title="Spazio">
            <Icon name={playing ? 'stop' : 'play'} />
          </button>
          <PlayTime clock={clock} duration={state.duration} />
        </div>
      </section>

      {total !== null ? (
        <Timeline
          waveform={waveform}
          analyzing={analyzing}
          total={total}
          start={state.start}
          duration={state.duration}
          clock={clock}
          onStartChange={setStart}
          silent={!state.audioMedia}
        />
      ) : null}

      <aside className="inspector">
        <div className="inspector-tabs" role="tablist" aria-label="Strumenti">
          {tabs.map((item) => (
            <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}>
              <Icon name={item.icon} />
              {item.label}
            </button>
          ))}
        </div>
        <div className="inspector-body" role="tabpanel">
          {panels[tab]}
        </div>
      </aside>

      {progress ? (
        <div className="overlay">
          <div className="busy-card" role="alertdialog" aria-label="Creazione dello sticker">
            <strong>Creo lo sticker</strong>
            <span className="muted">{stageTitles[progress.stage]}…</span>
            <Progress value={progress.fraction} />
            <div className="button-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => abort.current?.abort()}>
                Annulla
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {busy ? (
        <div className="overlay">
          <div className="busy-card">
            <div className="button-row" style={{ alignItems: 'center' }}>
              <span className="spinner" />
              <span>{busy}</span>
            </div>
          </div>
        </div>
      ) : null}

      {composed ? (
        <ResultDialog
          composed={composed}
          title={titleFor(state)}
          targetPackId={targetPackId}
          onBack={() => setComposed(null)}
          onSaved={(packId) => {
            setComposed(null)
            onSaved(packId)
          }}
        />
      ) : null}

      {confirmClose ? (
        <ConfirmDialog
          title="Uscire dall'editor?"
          message="Lo sticker non è stato creato: le modifiche andranno perse."
          confirmLabel="Esci senza salvare"
          danger
          onConfirm={onClose}
          onClose={() => setConfirmClose(false)}
        />
      ) : null}
    </div>
  )
}

function PlayTime({ clock, duration }: { clock: PlayheadClock; duration: number }) {
  const [time, setTime] = useState<number | null>(clock.time)
  useEffect(() => clock.subscribe(setTime), [clock])
  return (
    <span className="transport-time">
      {Format.seconds(time ?? 0)} / {Format.seconds(duration)}
    </span>
  )
}
