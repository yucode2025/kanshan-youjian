import { useEffect } from 'react'

export function usePageTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} · 看山有见` : '看山有见'
  }, [title])
}
