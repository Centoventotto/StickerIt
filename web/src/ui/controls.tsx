import {
  createContext,
  type CSSProperties,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'

// MARK: - Icon

export function Icon({ name, brand = false, regular = false, spin = false, className = '' }: { name: string; brand?: boolean; regular?: boolean; spin?: boolean; className?: string }) {
  const style = brand ? 'fa-brands' : regular ? 'fa-regular' : 'fa-solid'
  return <i className={`${style} fa-${name}${spin ? ' fa-spin' : ''} ${className}`.trim()} aria-hidden="true" />
}

// MARK: - Segmented control

export interface SegmentOption<T extends string> {
  value: T
  label: string
  icon?: ReactNode
  disabled?: boolean
  title?: string
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  tall = false,
}: {
  value: T
  options: SegmentOption<T>[]
  onChange: (value: T) => void
  label: string
  tall?: boolean
}) {
  return (
    <div className={`segmented${tall ? ' tall' : ''}`} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          disabled={option.disabled}
          title={option.title}
          onClick={() => onChange(option.value)}
        >
          {option.icon}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  )
}

// MARK: - Switch

export function SwitchRow({
  label,
  description,
  checked,
  onChange,
  disabled = false,
}: {
  label: string
  description?: ReactNode
  checked: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
}) {
  const id = useId()
  return (
    <div className="switch-row">
      <div>
        <label htmlFor={id}>{label}</label>
        {description ? <span className="field-hint">{description}</span> : null}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        className="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      />
    </div>
  )
}

// MARK: - Slider

export function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format,
  disabled = false,
  onCommit,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  onChange: (value: number) => void
  format: (value: number) => string
  disabled?: boolean
  onCommit?: () => void
}) {
  const id = useId()
  const fill = `${((value - min) / (max - min)) * 100}%`
  return (
    <div className="slider-row">
      <div className="slider-head">
        <label htmlFor={id} className="field-label">
          {label}
        </label>
        <span className="slider-value">{format(value)}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={{ '--fill': fill } as CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
        onPointerUp={onCommit}
        onKeyUp={onCommit}
      />
    </div>
  )
}

// MARK: - Layers

/**
 * Dialogs and menus that close with Escape (and with the Android back button). Only the topmost
 * one reacts, so Escape in a confirmation closes the confirmation and not the dialog below it.
 */
const layers: symbol[] = []

function useLayer(active: boolean): () => boolean {
  const id = useRef(Symbol('layer'))
  useEffect(() => {
    if (!active) return
    const layer = id.current
    layers.push(layer)
    return () => {
      const index = layers.lastIndexOf(layer)
      if (index >= 0) layers.splice(index, 1)
    }
  }, [active])
  return () => layers[layers.length - 1] === id.current
}

/** Whether a dialog or a menu is open. */
export const hasOpenLayer = () => layers.length > 0

/** Closes the topmost dialog, menu or editor, as the Escape key does. */
export function pressEscape() {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
}

// MARK: - Dialog

export function Dialog({
  title,
  onClose,
  children,
  footer,
  width = 480,
  closeOnBackdrop = true,
  labelledBy,
}: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: number
  closeOnBackdrop?: boolean
  labelledBy?: string
}) {
  const panel = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const close = useRef(onClose)
  close.current = onClose
  const isTop = useLayer(true)

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const node = panel.current
    const focusable = node?.querySelector<HTMLElement>('[data-autofocus], input, textarea, select, button:not(.dialog-close)')
    ;(focusable ?? node)?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (!isTop()) return
      if (event.key === 'Escape') {
        event.stopImmediatePropagation()
        close.current()
      }
      if (event.key === 'Tab' && node) {
        const items = Array.from(node.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea, select, a[href], [tabindex]:not([tabindex="-1"])'))
        if (items.length === 0) return
        const first = items[0]
        const last = items[items.length - 1]
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      previous?.focus?.()
    }
  }, [])

  return createPortal(
    <div
      className="overlay"
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={panel}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy ?? titleId}
        tabIndex={-1}
        style={{ '--dialog-width': `${width}px` } as CSSProperties}
      >
        <div className="dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-btn dialog-close" onClick={onClose} aria-label="Chiudi">
            <Icon name="xmark" />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        {footer ? <div className="dialog-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  )
}

// MARK: - Menu

export interface MenuItem {
  label: string
  icon?: string
  brand?: boolean
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
  separatorBefore?: boolean
}

export function MenuButton({
  label,
  items,
  children,
  className = 'btn',
  align = 'end',
}: {
  label: string
  items: MenuItem[]
  children: ReactNode
  className?: string
  align?: 'start' | 'end'
}) {
  const [open, setOpen] = useState(false)
  const isTop = useLayer(open)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!open || !button.current || !menu.current) return
    const rect = button.current.getBoundingClientRect()
    const width = menu.current.offsetWidth
    const height = menu.current.offsetHeight
    let left = align === 'end' ? rect.right - width : rect.left
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8))
    let top = rect.bottom + 4
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 4)
    setPosition({ top, left })
  }, [open, align])

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isTop()) {
        event.stopImmediatePropagation()
        setOpen(false)
        button.current?.focus()
      }
    }
    const onScroll = () => setOpen(false)
    document.addEventListener('pointerdown', onPointer, true)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', onScroll)
    return () => {
      document.removeEventListener('pointerdown', onPointer, true)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [open])

  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => {
          setPosition(null)
          setOpen((value) => !value)
        }}
      >
        {children}
      </button>
      {open
        ? createPortal(
            <div
              ref={menu}
              className="menu"
              role="menu"
              style={position ? { top: position.top, left: position.left } : { top: -9999, left: -9999 }}
            >
              {items.map((item, index) => (
                <div key={`${item.label}-${index}`}>
                  {item.separatorBefore ? <hr /> : null}
                  <button
                    type="button"
                    role="menuitem"
                    className={item.danger ? 'danger' : undefined}
                    disabled={item.disabled}
                    onClick={() => {
                      setOpen(false)
                      item.onSelect()
                    }}
                  >
                    {item.icon ? <Icon name={item.icon} brand={item.brand} /> : <span style={{ width: 16 }} />}
                    {item.label}
                  </button>
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  )
}

// MARK: - Toasts

type ToastKind = 'info' | 'success' | 'error'

interface Toast {
  id: number
  kind: ToastKind
  message: string
}

const ToastContext = createContext<(message: string, kind?: ToastKind) => void>(() => undefined)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const counter = useRef(0)
  const show = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = ++counter.current
    setToasts((list) => [...list.slice(-2), { id, kind, message }])
    setTimeout(() => setToasts((list) => list.filter((toast) => toast.id !== id)), kind === 'error' ? 7000 : 4000)
  }, [])
  return (
    <ToastContext.Provider value={show}>
      {children}
      {createPortal(
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((toast) => (
            <div key={toast.id} className={`toast ${toast.kind}`}>
              <Icon name={toast.kind === 'success' ? 'circle-check' : toast.kind === 'error' ? 'circle-exclamation' : 'circle-info'} />
              <span>{toast.message}</span>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  )
}

export function useToast() {
  return useContext(ToastContext)
}

export function errorMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === 'AbortError') return 'Operazione annullata.'
  if (error instanceof Error && error.message) return error.message
  return 'Si è verificato un errore imprevisto.'
}

// MARK: - Confirm and prompt

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger = false,
  onConfirm,
  onClose,
}: {
  title: string
  message: ReactNode
  confirmLabel: string
  danger?: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <Dialog
      title={title}
      onClose={onClose}
      width={420}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Annulla
          </button>
          <button
            type="button"
            className={danger ? 'btn btn-primary' : 'btn btn-primary'}
            style={danger ? { background: 'var(--danger)', color: '#fff' } : undefined}
            data-autofocus
            onClick={() => {
              onConfirm()
              onClose()
            }}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="muted">{message}</p>
    </Dialog>
  )
}

export function Progress({ value }: { value: number | null }) {
  return (
    <div className={`progress${value === null ? ' indeterminate' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value === null ? undefined : Math.round(value * 100)}>
      <div style={{ width: `${Math.round((value ?? 0) * 100)}%` }} />
    </div>
  )
}
