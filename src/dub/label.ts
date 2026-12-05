/**
 * The always-on "AI dubbed" disclosure: a small pill in the top-right corner, drawn the same way
 * in the preview and in exported frames (worker-safe: canvas 2D only).
 */
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** Pill geometry for a W×H frame (exposed for tests). */
export function aiLabelBox(W: number, H: number, textWidth: number): { x: number; y: number; w: number; h: number; font: number } {
  const s = Math.min(W, H)
  const font = Math.max(10, Math.round(s * 0.028))
  const padX = Math.round(font * 0.6)
  const h = Math.round(font * 1.7)
  const margin = Math.round(s * 0.035)
  const w = Math.round(textWidth + padX * 2 + font * 0.9)
  // Top-right: clear of the editor's size badge and of the captions.
  return { x: W - margin - w, y: margin, w, h, font }
}

export function drawAiLabel(ctx: Ctx, text: string, W: number, H: number): void {
  if (!text) return
  ctx.save()
  const probe = aiLabelBox(W, H, 0)
  ctx.font = `600 ${probe.font}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`
  const box = aiLabelBox(W, H, ctx.measureText(text).width)
  // Near-black pill + white text: contrast well above 4.5:1 on any video.
  ctx.globalAlpha = 0.78
  ctx.fillStyle = '#0b0b0f'
  const r = box.h / 2
  ctx.beginPath()
  ctx.moveTo(box.x + r, box.y)
  ctx.arcTo(box.x + box.w, box.y, box.x + box.w, box.y + box.h, r)
  ctx.arcTo(box.x + box.w, box.y + box.h, box.x, box.y + box.h, r)
  ctx.arcTo(box.x, box.y + box.h, box.x, box.y, r)
  ctx.arcTo(box.x, box.y, box.x + box.w, box.y, r)
  ctx.closePath()
  ctx.fill()
  ctx.globalAlpha = 1
  // Small speaker dot.
  ctx.fillStyle = '#ffb020'
  ctx.beginPath()
  ctx.arc(box.x + box.font * 0.75, box.y + box.h / 2, box.font * 0.22, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText(text, box.x + box.font * 1.25, box.y + box.h / 2 + 0.5)
  ctx.restore()
}
