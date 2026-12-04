import { Fragment, type ReactNode } from 'react'
import { parseMarkdown, safeLink, type Inline, type LinkResolver } from './markdown'

const plain = (nodes: Inline[]): string => nodes.map((n) => (n.t === 'text' || n.t === 'code' ? n.v : plain(n.c))).join('')

function renderInline(nodes: Inline[], resolve: LinkResolver): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text':
        return <Fragment key={i}>{n.v}</Fragment>
      case 'code':
        return (
          <code key={i} className="rounded-md bg-raised px-1.5 py-0.5 font-mono text-[0.85em] text-fg">
            {n.v}
          </code>
        )
      case 'strong':
        return (
          <strong key={i} className="font-semibold text-fg">
            {renderInline(n.c, resolve)}
          </strong>
        )
      case 'em':
        return <em key={i}>{renderInline(n.c, resolve)}</em>
      case 'link': {
        const r = resolve(n.href)
        if (!r) return <Fragment key={i}>{renderInline(n.c, resolve)}</Fragment>
        return (
          <a
            key={i}
            href={r.href}
            {...(r.external ? { target: '_blank', rel: 'noreferrer' } : {})}
            className="text-fg underline decoration-sun decoration-2 underline-offset-4 hover:decoration-fg"
          >
            {renderInline(n.c, resolve)}
          </a>
        )
      }
    }
  })
}

/** Renders parsed Markdown with the site's type styles. */
export function MarkdownView({ source, resolveLink = safeLink }: { source: string; resolveLink?: LinkResolver }) {
  const blocks = parseMarkdown(source)
  const r = (c: Inline[]) => renderInline(c, resolveLink)
  return (
    <div className="oc-prose space-y-4 leading-relaxed text-muted" data-testid="markdown">
      {blocks.map((b, i) => {
        switch (b.t) {
          case 'h': {
            const cls = {
              2: 'mt-12 scroll-mt-24 font-display text-[clamp(1.6rem,3.2vw,2.2rem)] font-bold leading-[1.1] tracking-[-0.03em] text-fg',
              3: 'mt-8 scroll-mt-24 font-display text-xl font-semibold text-fg',
              4: 'mt-6 scroll-mt-24 font-semibold text-fg',
            }[b.level]
            const Tag = `h${b.level}` as 'h2' | 'h3' | 'h4'
            return (
              <Tag key={i} id={b.id} className={cls}>
                {r(b.c)}
              </Tag>
            )
          }
          case 'p':
            return <p key={i}>{r(b.c)}</p>
          case 'ul':
            return (
              <ul key={i} className="list-disc space-y-2 pl-6 marker:text-sun">
                {b.items.map((it, k) => (
                  <li key={k}>{r(it)}</li>
                ))}
              </ul>
            )
          case 'ol':
            return (
              <ol key={i} className="list-decimal space-y-2 pl-6 marker:text-muted">
                {b.items.map((it, k) => (
                  <li key={k}>{r(it)}</li>
                ))}
              </ol>
            )
          case 'quote':
            return (
              <blockquote key={i} className="border-l-4 border-sun pl-4 italic">
                {r(b.c)}
              </blockquote>
            )
          case 'table':
            return (
              <div key={i} className="oc-scroll overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface" tabIndex={0} role="region" aria-label={b.head.map(plain).join(', ')}>
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-xs uppercase tracking-wider">
                      {b.head.map((c, k) => (
                        <th key={k} scope="col" className="px-4 py-3 font-semibold text-fg">
                          {r(c)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, k) => (
                      <tr key={k} className="border-b border-line last:border-0">
                        {row.map((c, j) => (
                          <td key={j} className="px-4 py-3 align-top">
                            {r(c)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
        }
      })}
    </div>
  )
}
