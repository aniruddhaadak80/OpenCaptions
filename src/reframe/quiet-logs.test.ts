import { describe, expect, it, vi } from 'vitest'
import { isRuntimeInfoLog, routeRuntimeInfoLogs } from './quiet-logs'

function fakeConsole() {
  const error = vi.fn()
  const debug = vi.fn()
  return { c: { error, debug } as unknown as Console, error, debug }
}

describe('routeRuntimeInfoLogs (#28)', () => {
  it('recognises TFLite / glog INFO lines only', () => {
    expect(isRuntimeInfoLog(['INFO: Created TensorFlow Lite XNNPACK delegate for CPU.'])).toBe(true)
    expect(isRuntimeInfoLog(['I1204 13:05:01.123456 1 gl_context.cc:357] GL version: 3.0'])).toBe(true)
    expect(isRuntimeInfoLog(['ERROR: model failed'])).toBe(false)
    expect(isRuntimeInfoLog(['W1204 13:05:01.123456 warning'])).toBe(false)
    expect(isRuntimeInfoLog(['INFO: x', new Error('boom')])).toBe(false)
    expect(isRuntimeInfoLog([new Error('INFO: boom')])).toBe(false)
  })

  it('sends the XNNPACK INFO line to console.debug and keeps real errors on console.error', () => {
    const { c, error, debug } = fakeConsole()
    const undo = routeRuntimeInfoLogs(c)
    c.error('INFO: Created TensorFlow Lite XNNPACK delegate for CPU.')
    expect(error).not.toHaveBeenCalled()
    expect(debug).toHaveBeenCalledWith('INFO: Created TensorFlow Lite XNNPACK delegate for CPU.')
    const err = new Error('real failure')
    c.error('Reframe failed', err)
    expect(error).toHaveBeenCalledWith('Reframe failed', err)
    undo()
    expect(c.error).toBe(error)
  })

  it('installs once, however many times the detector loads', () => {
    const { c, error, debug } = fakeConsole()
    routeRuntimeInfoLogs(c)
    const wrapped = c.error
    routeRuntimeInfoLogs(c)
    expect(c.error).toBe(wrapped)
    c.error('INFO: again')
    expect(debug).toHaveBeenCalledTimes(1)
    expect(error).not.toHaveBeenCalled()
  })
})
