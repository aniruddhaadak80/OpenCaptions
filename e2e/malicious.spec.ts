import { expect, test, type Page } from '@playwright/test'
import { skipTour } from './helpers'

/**
 * Security audit (docs/SECURITY_AUDIT.md): hostile files, URLs and storage must load as plain
 * data. Any script execution sets window.__pwned or opens a dialog; prototype pollution shows up
 * on a fresh object; a crash shows up as a page error.
 */
test.setTimeout(120_000)

function watch(page: Page) {
  const errors: string[] = []
  const dialogs: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => {
    dialogs.push(d.message())
    void d.dismiss()
  })
  return { errors, dialogs }
}

async function expectClean(page: Page, w: ReturnType<typeof watch>) {
  const state = await page.evaluate(() => ({
    pwned: (window as unknown as { __pwned?: unknown }).__pwned ?? null,
    polluted: ({} as Record<string, unknown>).polluted ?? null,
    injected: document.querySelectorAll('[onerror],[onload],[onmouseover],iframe[src^="javascript"]').length,
  }))
  expect(state).toEqual({ pwned: null, polluted: null, injected: 0 })
  expect(w.dialogs).toEqual([])
  expect(w.errors).toEqual([])
}

test.beforeEach(async ({ page }) => {
  await skipTour(page)
})

test('hostile SRT and JSON caption files import as plain text', async ({ page }) => {
  const w = watch(page)
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()

  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/malicious/xss.srt')
  const transcript = page.getByTestId('transcript')
  await expect(transcript).toContainText('Hello')
  await expect(transcript).toContainText('<script>alert(1)</script>')
  await expectClean(page, w)

  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/malicious/pollute.json')
  await expect(transcript).toContainText('there')
  await expectClean(page, w)
})

test('hostile overlay URL parameters fall back to safe defaults', async ({ page }) => {
  const w = watch(page)
  const q = new URLSearchParams({
    style: '<script>window.__pwned=1</script>',
    lang: '"><img src=x onerror=alert(1)>',
    room: '../../etc',
    ws: 'javascript:alert(1)',
    token: '<svg onload=alert(1)>',
    bg: 'url(javascript:alert(1))',
    pos: '1e308',
    scale: 'Infinity',
  })
  await page.goto(`./live/overlay/?${q}`)
  await expect(page.locator('canvas').first()).toBeAttached()
  await expectClean(page, w)
})

test('hostile localStorage and IndexedDB records do not break the app', async ({ page }) => {
  const w = watch(page)
  await page.addInitScript(() => {
    localStorage.setItem('oc:brand-kit', '{"__proto__":{"polluted":"yes"},"textColor":"red;background:url(javascript:alert(1))","positionY":1e308}')
    localStorage.setItem('oc:brand-kits', '[{"id":"__proto__","name":"<img src=x onerror=alert(1)>","brand":{"__proto__":{"polluted":1}}}]')
    localStorage.setItem('oc:live', '{"port":"javascript:alert(1)","styleId":"<script>","positionY":"x"}')
    localStorage.setItem('oc:fav-styles', '{"__proto__":{"polluted":1}}')
  })
  await page.goto('./')
  // A forged project index and project, as another page on the same origin could write them.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('opencaptions')
        open.onupgradeneeded = () => open.result.createObjectStore('kv')
        open.onsuccess = () => {
          const tx = open.result.transaction('kv', 'readwrite')
          const kv = tx.objectStore('kv')
          kv.put([{ id: '../evil', name: '<img src=x onerror=alert(1)>', updatedAt: 'x' }, { id: 'p-evil', name: '<script>alert(1)</script>', updatedAt: 1, duration: 1e308, styleId: 'x', words: -1 }], 'projects')
          kv.put({ id: 'p-evil', name: '<script>alert(1)</script>', words: [{ id: '__proto__', text: '<img src=x onerror=alert(1)>', start: 0, end: 1e308 }], meta: JSON.parse('{"__proto__":{"polluted":1}}') }, 'project:p-evil')
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        }
        open.onerror = () => reject(open.error)
      }),
  )
  await page.reload()
  await expect(page.getByTestId('dropzone')).toBeVisible()
  await expectClean(page, w)
  await page.goto('./live/')
  await expect(page.locator('main')).toBeVisible()
  await expectClean(page, w)
})
