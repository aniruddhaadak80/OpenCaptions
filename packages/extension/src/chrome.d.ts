/**
 * The small slice of the Chrome extension API this extension uses. Written by hand instead of
 * pulling in @types/chrome so the package adds no dependency; extend it as the code needs more.
 */
declare namespace chrome {
  namespace runtime {
    const id: string
    const lastError: { message?: string } | undefined
    interface MessageSender {
      id?: string
      url?: string
      tab?: { id?: number; url?: string }
      frameId?: number
      documentId?: string
      origin?: string
    }
    function getURL(path: string): string
    function getManifest(): Record<string, unknown>
    function sendMessage<T = unknown>(message: unknown): Promise<T>
    function getContexts(filter: { contextTypes?: string[]; documentUrls?: string[] }): Promise<{ documentUrl?: string }[]>
    const onMessage: {
      addListener(
        cb: (message: unknown, sender: MessageSender, sendResponse: (response?: unknown) => void) => boolean | void,
      ): void
      removeListener(cb: (...args: never[]) => unknown): void
    }
  }
  namespace tabs {
    interface Tab {
      id?: number
      url?: string
      title?: string
    }
    function query(q: { active?: boolean; currentWindow?: boolean }): Promise<Tab[]>
    function sendMessage<T = unknown>(tabId: number, message: unknown, options?: { frameId?: number }): Promise<T>
    function create(p: { url: string }): Promise<Tab>
    const onRemoved: { addListener(cb: (tabId: number) => void): void }
    const onUpdated: { addListener(cb: (tabId: number, info: { status?: string; url?: string }) => void): void }
  }
  namespace tabCapture {
    function getMediaStreamId(opts: { targetTabId?: number; consumerTabId?: number }): Promise<string>
  }
  namespace offscreen {
    function createDocument(p: { url: string; reasons: string[]; justification: string }): Promise<void>
    function closeDocument(): Promise<void>
  }
  namespace scripting {
    function executeScript(p: { target: { tabId: number; frameIds?: number[] }; files: string[] }): Promise<unknown[]>
  }
  namespace storage {
    interface Area {
      get(keys?: string | string[] | null): Promise<Record<string, unknown>>
      set(items: Record<string, unknown>): Promise<void>
      remove(keys: string | string[]): Promise<void>
    }
    const local: Area
    const session: Area
  }
  namespace action {
    function setBadgeText(p: { text: string; tabId?: number }): Promise<void>
    function setBadgeBackgroundColor(p: { color: string; tabId?: number }): Promise<void>
  }
  namespace i18n {
    function getMessage(name: string, substitutions?: string | string[]): string
    function getUILanguage(): string
  }
}
