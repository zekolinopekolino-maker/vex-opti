/// <reference types="vite/client" />

import type { VexApi } from '@shared/api'

declare global {
  interface Window {
    vex: VexApi
  }
}

export {}
