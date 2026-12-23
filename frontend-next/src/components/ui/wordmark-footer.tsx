"use client"

import * as React from "react"
import { Plus } from "lucide-react"

export type FooterColumn = { title: string; links: { label: string; href: string }[] }

export interface WordmarkFooterProps extends React.HTMLAttributes<HTMLElement> {
  name: string
  logoSrc?: string
  legalName?: string
  year: number
  description?: string
  email?: string
  status?: string
  navLabel?: string
  columns: FooterColumn[]
  credit?: { label: string; href: string }
}

export function WordmarkFooter({
  name,
  logoSrc,
  legalName,
  year,
  description,
  email,
  status,
  navLabel = "Footer",
  columns,
  credit,
  className,
  ...props
}: WordmarkFooterProps) {
  return (
    <footer className={`cw-footer ${className ?? ""}`} {...props}>
      <div className="cw-footer-top">
        <div className="cw-footer-brand-col">
          <div className="cw-footer-logo-row">
            {logoSrc ? (
              <img src={logoSrc} alt={name} className="cw-footer-logo" />
            ) : (
              <span className="cw-footer-wordmark-sm">{name}</span>
            )}
          </div>
          {description && <p className="cw-footer-desc">{description}</p>}
          {status && (
            <p className="cw-footer-status">
              <span className="cw-footer-dot" aria-hidden="true" />
              {status}
            </p>
          )}
        </div>

        <nav aria-label={navLabel} className="cw-footer-nav-desktop">
          {columns.map((col) => (
            <div key={col.title}>
              <p className="cw-footer-col-title">{col.title}</p>
              <ul className="cw-footer-col-list">
                {col.links.map((l) => (
                  <li key={l.label}>
                    <a href={l.href} className="cw-footer-link">
                      {l.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <nav aria-label={navLabel} className="cw-footer-nav-mobile">
          {columns.map((col) => (
            <details key={col.title} className="cw-footer-details">
              <summary className="cw-footer-summary">
                <span>{col.title}</span>
                <Plus className="cw-footer-plus" size={16} strokeWidth={1.75} aria-hidden="true" />
              </summary>
              <ul className="cw-footer-mobile-list">
                {col.links.map((l) => (
                  <li key={l.label}>
                    <a href={l.href} className="cw-footer-mobile-link">
                      {l.label}
                    </a>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </nav>
      </div>

      <div className="cw-footer-meta">
        <p className="cw-footer-copy">
          © {year} {legalName ?? name}
        </p>
        {email && (
          <a href={`mailto:${email}`} className="cw-footer-meta-link">
            {email}
          </a>
        )}
        {credit && (
          <a href={credit.href} className="cw-footer-meta-link cw-footer-credit">
            {credit.label}
          </a>
        )}
      </div>

      <p aria-hidden="true" className="cw-footer-giant">
        {name}
      </p>
    </footer>
  )
}

export default WordmarkFooter
