import { lazy, type ComponentType } from 'react'

const RELOAD_KEY = 'kanshan-chunk-reload'

export async function loadPage<T>(load: () => Promise<T>, refresh = () => location.reload()) {
  try {
    const page = await load()
    sessionStorage.removeItem(RELOAD_KEY)
    return page
  } catch (error) {
    if (error instanceof TypeError && !sessionStorage.getItem(RELOAD_KEY)) {
      sessionStorage.setItem(RELOAD_KEY, '1')
      refresh()
      return new Promise<never>(() => {})
    }
    throw error
  }
}

export const lazyPage = <T extends ComponentType<any>>(load: () => Promise<{ default: T }>) => lazy<T>(() => loadPage(load))
