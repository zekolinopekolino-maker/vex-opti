import type { ReactNode } from 'react'
import { PAGE_META } from '@shared/constants'
import type { PageId } from '@shared/types'

export function PageHeader({
  page,
  title,
  subtitle,
  actions
}: {
  page: PageId
  title: string
  subtitle: string
  actions?: ReactNode
}): ReactNode {
  return (
    <div className="page-header">
      <div>
        <div className="page-crumb">
          <span>VEX OPTI</span>
          <span>/</span>
          <span>{PAGE_META[page].crumb}</span>
        </div>
        <h1 className="page-title">{title}</h1>
        <div className="page-sub">{subtitle}</div>
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </div>
  )
}
