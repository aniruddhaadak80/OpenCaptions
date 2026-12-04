/**
 * The MediaPipe / TFLite wasm runtime writes informational lines such as
 * "INFO: Created TensorFlow Lite XNNPACK delegate for CPU." to stderr, which the Emscripten glue
 * maps to `console.error`. That paints a red error in DevTools on every face reframe (issue #28).
 *
 * `routeRuntimeInfoLogs` wraps `console.error` once so that only those runtime INFO lines go to
 * `console.debug`; every other error (including MediaPipe warnings and real failures) still goes
 * to `console.error` unchanged.
 */

/** TFLite / glog informational lines: "INFO: …" or glog's "I1204 12:00:00.000000 …". */
const RUNTIME_INFO_RE = /^(?:INFO: |I\d{4} \d{2}:\d{2}:\d{2}\.\d+ )/

export function isRuntimeInfoLog(args: readonly unknown[]): boolean {
  return args.length === 1 && typeof args[0] === 'string' && RUNTIME_INFO_RE.test(args[0])
}

const MARK = Symbol.for('opencaptions.routeRuntimeInfoLogs')
type Marked = typeof console.error & { [MARK]?: true }

/** Idempotent: install the filter on `target` (default the global console). Returns an undo. */
export function routeRuntimeInfoLogs(target: Console = console): () => void {
  if ((target.error as Marked)[MARK]) return () => {}
  const original = target.error
  const filtered: Marked = function (this: unknown, ...args: unknown[]) {
    if (isRuntimeInfoLog(args)) {
      target.debug(...args)
      return
    }
    original.apply(target, args)
  }
  filtered[MARK] = true
  target.error = filtered
  return () => {
    if (target.error === filtered) target.error = original
  }
}
