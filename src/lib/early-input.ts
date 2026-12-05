/**
 * The app starts after the first paint (src/main.tsx), so for a moment the prerendered landing is
 * on screen without React. A button pressed in that moment would do nothing: React only sees
 * events once its root exists. The entry records the last such press, and the app presses it
 * again once it has hydrated. (A file picked in that moment stays on its <input>; the landing
 * picks it up when it mounts.)
 */
type Early = { target: HTMLButtonElement | null; stop: () => void }

declare global {
  interface Window {
    __ocEarly?: Early
  }
}

/** Entry: start recording presses on plain buttons; `onInput` runs on the first one. */
export function recordEarlyInput(onInput: () => void): void {
  const early: Early = { target: null, stop: () => undefined }
  const onClick = (e: Event) => {
    const el = e.target instanceof Element ? e.target.closest('button') : null
    if (el instanceof HTMLButtonElement && el.type === 'button' && !el.disabled) early.target = el
    onInput()
  }
  const onFirst = () => onInput()
  document.addEventListener('click', onClick, true)
  for (const ev of ['pointerdown', 'keydown', 'touchstart', 'dragenter', 'change'] as const) document.addEventListener(ev, onFirst, { capture: true, passive: true })
  early.stop = () => {
    document.removeEventListener('click', onClick, true)
    for (const ev of ['pointerdown', 'keydown', 'touchstart', 'dragenter', 'change'] as const) document.removeEventListener(ev, onFirst, true)
  }
  window.__ocEarly = early
}

/** Boot: React is about to own the page; from here on it sees every event itself. */
export function stopEarlyInput(): void {
  window.__ocEarly?.stop()
}

/** App, once hydrated: press the button that was pressed before React was listening. */
export function replayEarlyInput(): void {
  const early = window.__ocEarly
  if (!early) return
  early.stop()
  const el = early.target
  early.target = null
  if (el?.isConnected && !el.disabled) el.click()
}
