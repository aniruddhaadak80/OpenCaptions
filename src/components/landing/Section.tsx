import type { ReactNode } from 'react'
import { cx } from '../../lib/cx'

/** Kicker, title and lede for a landing section. Kept prerender-friendly: plain markup, no state. */
export function SectionHeading({
  id,
  kicker,
  title,
  lede,
  center,
  reveal = true,
  children,
}: {
  id: string
  kicker?: string
  title: string
  lede?: string
  center?: boolean
  /** Scroll reveal (landing). Guide pages are reading pages and render their headings static. */
  reveal?: boolean
  children?: ReactNode
}) {
  return (
    <div className={cx(reveal && 'oc-reveal', 'mb-10 max-w-2xl', center && 'mx-auto text-center')}>
      {kicker && <p className={cx('oc-kicker mb-4', center && 'justify-center')}>{kicker}</p>}
      <h2 id={id} className="font-display text-display font-bold text-balance">
        {title}
      </h2>
      {lede && <p className="mt-4 text-pretty text-base leading-relaxed text-muted sm:text-lg">{lede}</p>}
      {children}
    </div>
  )
}

/** Caption line whose words pop in one after another (CSS only, off with reduced motion). */
export function WordPop({ text, className, highlight }: { text: string; className?: string; highlight?: number }) {
  const words = text.split(/\s+/).filter(Boolean)
  return (
    <span className={cx('oc-word-pop', className)}>
      {words.map((w, i) => (
        <span key={i}>
          <span className={cx('oc-word', i === highlight && 'text-sun')} style={{ ['--i' as string]: i }}>
            {w}
          </span>
          {i < words.length - 1 ? ' ' : ''}
        </span>
      ))}
    </span>
  )
}
