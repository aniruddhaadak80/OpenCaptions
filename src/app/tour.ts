/** localStorage key that records the editor tour was finished or skipped. */
export const TOUR_KEY = 'oc:tour'
/** Window event that starts the tour again (command palette: "Take the editor tour"). */
export const REPLAY_EVENT = 'oc:tour-replay'

/** Show the editor tour again from the first step, even after it was dismissed. */
export function replayTour(): void {
  try {
    localStorage.removeItem(TOUR_KEY)
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(REPLAY_EVENT))
}
