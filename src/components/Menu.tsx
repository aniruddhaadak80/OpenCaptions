import { useEffect, useId, useRef, useState, type KeyboardEvent as RKeyboardEvent, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { cx } from '../lib/cx'

export interface MenuOption<T extends string> {
  value: T
  label: ReactNode
  /** Plain-text name for type-ahead and the accessible name. */
  text: string
  hint?: ReactNode
  icon?: ReactNode
  lang?: string
  dir?: 'ltr' | 'rtl'
}

/**
 * Single-choice popover menu (WAI-ARIA menu button with menuitemradio items).
 * Drawn with theme tokens, so it is readable in every theme, unlike a native <select>
 * whose option list is painted by the OS.
 */
export function ChoiceMenu<T extends string>({
  label,
  value,
  options,
  onChange,
  trigger,
  testId,
  triggerClassName,
  title,
  width = 'w-56',
}: {
  label: string
  value: T
  options: MenuOption<T>[]
  onChange: (v: T) => void
  trigger: ReactNode
  testId?: string
  triggerClassName?: string
  title?: string
  width?: string
}) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()

  const items = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])]
  const focusAt = (i: number) => {
    const all = items()
    if (!all.length) return
    all[(i + all.length) % all.length].focus()
  }

  useEffect(() => {
    if (!open) return
    // Focus the checked item first, like a native select.
    const i = Math.max(0, options.findIndex((o) => o.value === value))
    requestAnimationFrame(() => focusAt(i))
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (!list.current?.contains(t) && !btn.current?.contains(t)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const close = (refocus = true) => {
    setOpen(false)
    if (refocus) btn.current?.focus()
  }

  const onKey = (e: RKeyboardEvent) => {
    const all = items()
    const i = all.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'ArrowDown') focusAt(i + 1)
    else if (e.key === 'ArrowUp') focusAt(i - 1)
    else if (e.key === 'Home') focusAt(0)
    else if (e.key === 'End') focusAt(all.length - 1)
    else if (e.key === 'Escape') close()
    else if (e.key === 'Tab') return close(false)
    else if (e.key.length === 1) {
      const k = e.key.toLowerCase()
      const j = options.findIndex((o, n) => n > i && o.text.toLowerCase().startsWith(k))
      const first = j >= 0 ? j : options.findIndex((o) => o.text.toLowerCase().startsWith(k))
      if (first >= 0) focusAt(first)
      else return
    } else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="relative">
      <button
        ref={btn}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={label}
        title={title ?? label}
        data-testid={testId}
        data-value={value}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setOpen(true)
          }
        }}
        className={cx(
          'inline-flex h-9 items-center justify-center gap-1.5 rounded-full text-muted transition-colors hover:bg-raised hover:text-fg aria-expanded:bg-raised aria-expanded:text-fg',
          triggerClassName ?? 'size-9',
        )}
      >
        {trigger}
      </button>
      {open && (
        <div
          ref={list}
          id={id}
          role="menu"
          aria-label={label}
          onKeyDown={onKey}
          data-testid={testId ? `${testId}-menu` : undefined}
          className={cx(
            'oc-scroll absolute end-0 top-full z-[70] mt-2 max-h-[min(70vh,32rem)] origin-top-right animate-pop overflow-y-auto rounded-2xl border border-line bg-surface p-1.5 text-fg shadow-[var(--shadow-lg)] rtl:origin-top-left',
            width,
          )}
        >
          {options.map((o) => {
            const checked = o.value === value
            return (
              <button
                key={o.value}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                tabIndex={-1}
                lang={o.lang}
                dir={o.dir}
                data-value={o.value}
                onClick={() => {
                  onChange(o.value)
                  close()
                }}
                className={cx(
                  'flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-start text-sm outline-none transition-colors',
                  'hover:bg-raised focus-visible:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2',
                  checked ? 'font-semibold text-fg' : 'text-fg',
                )}
              >
                {o.icon}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{o.label}</span>
                  {o.hint && <span className="block truncate text-xs font-normal text-muted">{o.hint}</span>}
                </span>
                <Check className={cx('size-4 shrink-0', checked ? 'text-fg' : 'invisible')} aria-hidden />
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
