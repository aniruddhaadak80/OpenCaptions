import type { Page } from '@playwright/test'

/** Mark the first-run tour as seen so it never overlays the editor. The tour itself is covered in qa.spec.ts. */
export const skipTour = (page: Page) => page.addInitScript(() => localStorage.setItem('oc:tour', 'done'))

/** Pick a UI language from the header language menu (en, bn, hi). */
export async function setLanguage(page: Page, id: string) {
  await page.getByTestId('language-menu').filter({ visible: true }).first().click()
  await page.getByTestId('language-menu-menu').locator(`[data-value="${id}"]`).click()
}

/** Pick a theme (system, dark, light, midnight, sunset, ocean, contrast) from the header theme menu. */
export async function setThemeFromMenu(page: Page, id: string) {
  await page.getByTestId('theme-toggle').filter({ visible: true }).first().click()
  await page.getByTestId('theme-toggle-menu').locator(`[data-value="${id}"]`).click()
}
