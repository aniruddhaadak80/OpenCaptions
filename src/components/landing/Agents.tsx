import { useState } from 'react'
import { ArrowUpRight, Bot, Check, Copy, Terminal } from 'lucide-react'
import { useT } from '../../i18n'
import { cx } from '../../lib/cx'
import { REPO_URL } from '../TopControls'
import { SectionHeading } from './Section'

type Tab = 'cli' | 'mcp'

/** Commands from docs/CLI.md and docs/MCP.md. Plain strings, rendered as text (never as HTML). */
const SNIPPETS: Record<Tab, { lines: { kind?: 'c' | 'k'; text: string }[] }> = {
  cli: {
    lines: [
      { kind: 'c', text: '# Build once from a clone (Node 20.18+, ffmpeg on PATH)' },
      { kind: 'k', text: 'npm ci && npm run build:cli && npm link ./packages/cli' },
      { kind: 'c', text: '# Caption, reframe to 9:16 and cut silences, fillers and bad takes' },
      { kind: 'k', text: 'opencaptions caption talk.mp4 --style hormozi --aspect 9:16 --cut-all' },
      { kind: 'c', text: '# Bengali subtitles as SRT' },
      { kind: 'k', text: 'opencaptions transcribe talk.mp4 --language bn --format srt' },
    ],
  },
  mcp: {
    lines: [
      { text: '{' },
      { text: '  "mcpServers": {' },
      { text: '    "opencaptions": {' },
      { text: '      "command": "node",' },
      { kind: 'k', text: '      "args": ["/path/to/OpenCaptions/packages/cli/dist/mcp.mjs"]' },
      { text: '    }' },
      { text: '  }' },
      { text: '}' },
    ],
  },
}

export function Agents() {
  const t = useT()
  const [tab, setTab] = useState<Tab>('cli')
  const [copied, setCopied] = useState(false)
  const code = SNIPPETS[tab].lines
  const copy = async () => {
    const text = code
      .filter((l) => l.kind !== 'c')
      .map((l) => l.text)
      .join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      /* clipboard blocked: the text is still selectable */
    }
  }
  const tools = ['transcribe', 'caption', 'cut', 'export', 'styles', 'clips']
  return (
    <section id="agents" className="oc-section scroll-mt-20" aria-labelledby="agents-title">
      <div className="grid items-center gap-10 lg:grid-cols-[0.95fr_1.05fr]">
        <div>
          <SectionHeading id="agents-title" kicker={t('agents.kicker')} title={t('agents.title')} lede={t('agents.lede')} />
          <ul className="oc-reveal -mt-2 flex flex-wrap gap-2" aria-label={t('agents.tools')}>
            {tools.map((x) => (
              <li key={x} className="rounded-full border border-line bg-surface px-3 py-1 font-mono text-[12px] text-fg">
                {x}
              </li>
            ))}
          </ul>
          <div className="oc-reveal mt-7 flex flex-wrap gap-3">
            <a
              href={`${REPO_URL}/blob/main/docs/CLI.md`}
              target="_blank"
              rel="noreferrer"
              className="group inline-flex h-11 items-center gap-2 rounded-full bg-fg px-5 text-sm font-semibold text-bg transition-transform hover:scale-[1.03] active:scale-[0.97]"
            >
              <Terminal className="size-4" aria-hidden /> {t('agents.cliDocs')}
              <ArrowUpRight className="size-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden />
            </a>
            <a
              href={`${REPO_URL}/blob/main/docs/MCP.md`}
              target="_blank"
              rel="noreferrer"
              className="group inline-flex h-11 items-center gap-2 rounded-full border border-line-strong px-5 text-sm font-semibold text-fg transition-colors hover:bg-raised"
            >
              <Bot className="size-4" aria-hidden /> {t('agents.mcpDocs')}
              <ArrowUpRight className="size-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden />
            </a>
          </div>
        </div>
        {/* The code panel stays dark in every theme, like a terminal. */}
        <div className="oc-reveal overflow-hidden rounded-[var(--radius-card)] border border-white/10 bg-[#0b0b12] shadow-[var(--shadow-lg)]" data-testid="agents-code">
          <div className="flex items-center gap-1 border-b border-white/10 px-3 py-2">
            <div role="tablist" aria-label={t('agents.title')} className="flex gap-1">
              {(['cli', 'mcp'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  id={`agents-tab-${k}`}
                  aria-selected={tab === k}
                  aria-controls="agents-panel"
                  onClick={() => setTab(k)}
                  className={cx(
                    'rounded-lg px-3 py-1.5 font-mono text-xs font-medium transition-colors',
                    tab === k ? 'bg-white/12 text-white' : 'text-white/70 hover:text-white',
                  )}
                >
                  {k === 'cli' ? t('agents.tab.cli') : t('agents.tab.mcp')}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={copy}
              data-testid="agents-copy"
              className="ms-auto inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white"
            >
              {copied ? <Check className="size-3.5 text-[#86efac]" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
              <span aria-live="polite">{copied ? t('agents.copied') : t('agents.copy')}</span>
            </button>
          </div>
          <pre
            id="agents-panel"
            role="tabpanel"
            aria-labelledby={`agents-tab-${tab}`}
            tabIndex={0}
            dir="ltr"
            className="oc-code oc-scroll overflow-x-auto px-5 py-4"
          >
            <code>
              {code.map((l, i) => (
                <span key={`${tab}-${i}`} className={cx('block whitespace-pre', l.kind)}>
                  {l.kind === 'k' && !l.text.startsWith(' ') ? <span className="c select-none">$ </span> : null}
                  {l.text}
                </span>
              ))}
            </code>
          </pre>
        </div>
      </div>
    </section>
  )
}
