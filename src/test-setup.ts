import '@testing-library/jest-dom/vitest'
import { afterEach, vi } from 'vitest'

// Components start some imports after first paint (the landing's caption fonts, lazy sections).
// Let every pending dynamic import settle before a test ends, so none resolves after the test
// environment is torn down (vitest reports that as an EnvironmentTeardownError and exits 1).
afterEach(async () => {
  await vi.dynamicImportSettled()
})
