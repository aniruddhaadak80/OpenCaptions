import { act, render, screen } from '@testing-library/react'
import { describe, it, expect, beforeAll, vi } from 'vitest'
import { App } from './App'

beforeAll(() => {
  // jsdom lacks these browser APIs used by the canvas previews.
  globalThis.IntersectionObserver ??= class {
    readonly root = null
    readonly rootMargin = '0px'
    readonly thresholds: readonly number[] = [0]
    // Same signature as the real constructor; the stub never fires the callback.
    readonly callback: IntersectionObserverCallback
    readonly options?: IntersectionObserverInit
    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      this.callback = callback
      this.options = options
    }
    observe() {}
    disconnect() {}
    unobserve() {}
    takeRecords() {
      return []
    }
  } as unknown as typeof IntersectionObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
})

describe('App', () => {
  it('renders the landing hero with a drop zone and sample button', async () => {
    const { unmount } = render(<App />)
    expect(screen.getAllByText(/Captions/).length).toBeGreaterThan(0)
    expect(screen.getByTestId('dropzone')).toBeInTheDocument()
    expect(screen.getByTestId('open-sample')).toBeInTheDocument()
    // Unmount inside the test (globals are off, so there is no auto cleanup) and let React's
    // scheduler drain, so no render work runs after jsdom is torn down.
    // The landing loads its caption fonts with import() after first paint: wait for it here so
    // it cannot resolve after jsdom is torn down (EnvironmentTeardownError, #54).
    await act(() => vi.dynamicImportSettled())
    unmount()
    await act(() => new Promise((r) => setTimeout(r, 0)))
  })
})
