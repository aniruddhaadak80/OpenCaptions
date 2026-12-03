import { render, screen } from '@testing-library/react'
import { describe, it, expect, beforeAll } from 'vitest'
import { App } from './App'

beforeAll(() => {
  // jsdom lacks these browser APIs used by the canvas previews.
  globalThis.IntersectionObserver ??= class {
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
  it('renders the landing hero with a drop zone and sample button', () => {
    render(<App />)
    expect(screen.getAllByText(/Captions/).length).toBeGreaterThan(0)
    expect(screen.getByTestId('dropzone')).toBeInTheDocument()
    expect(screen.getByTestId('open-sample')).toBeInTheDocument()
  })
})
