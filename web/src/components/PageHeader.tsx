import type { ReactNode } from 'react'

interface PageHeaderProps {
  title: string
  subtitle?: ReactNode
  meta?: ReactNode
  children?: ReactNode
}

export function PageHeader({ title, subtitle, meta, children }: PageHeaderProps) {
  return (
    <header className="page__head">
      <h1 className="title">{title}</h1>
      {subtitle && <p className="lede">{subtitle}</p>}
      {meta && <p className="meta">{meta}</p>}
      {children}
    </header>
  )
}
