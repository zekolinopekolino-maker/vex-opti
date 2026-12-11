import { create } from 'zustand'
import type { ToastInput } from '@shared/types'

export interface ToastItem extends ToastInput {
  id: number
}

interface ToastStore {
  toasts: ToastItem[]
  push: (toast: ToastInput) => number
  dismiss: (id: number) => void
  clear: () => void
}

let nextId = 1

export const useToastStore = create<ToastStore>((set) => ({
  toasts: [],
  push: (toast) => {
    const id = nextId++
    set((state) => ({
      toasts: [...state.toasts.slice(-3), { ...toast, id }]
    }))
    window.setTimeout(() => {
      useToastStore.getState().dismiss(id)
    }, 4600)
    return id
  },
  dismiss: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((toast) => toast.id !== id)
    })),
  clear: () => set({ toasts: [] })
}))

export function notify(toast: ToastInput): number {
  return useToastStore.getState().push(toast)
}

export function notifyError(title: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  notify({
    title,
    description: message
      .replace(/^Error invoking remote method '[^']+':\s*/, '')
      .replace(/^Error:\s*/, ''),
    tone: 'danger'
  })
}
