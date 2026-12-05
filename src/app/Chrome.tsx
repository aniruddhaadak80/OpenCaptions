import { CommandPalette } from '../components/CommandPalette'
import { PwaToast } from '../components/PwaToast'
import { Toaster } from '../components/Toaster'

/** Global overlays (command palette, toasts, update prompt): never part of the prerendered page. */
export default function Chrome() {
  return (
    <>
      <CommandPalette />
      <Toaster />
      <PwaToast />
    </>
  )
}
