import { create } from 'zustand'
import type { TelemetrySample } from '@shared/types'

const CHART_SAMPLES = 20

interface TelemetryStore {
  latest: TelemetrySample | null
  samples: TelemetrySample[]
  paused: boolean
  ingest: (sample: TelemetrySample) => void
  setSamples: (samples: TelemetrySample[]) => void
  setPausedState: (paused: boolean) => void
  reset: () => void
}

export const useTelemetryStore = create<TelemetryStore>((set) => ({
  latest: null,
  samples: [],
  paused: false,
  ingest: (sample) =>
    set((state) => ({
      latest: sample,
      samples: [...state.samples, sample].slice(-CHART_SAMPLES)
    })),
  setSamples: (samples) =>
    set({
      samples: samples.slice(-CHART_SAMPLES),
      latest: samples[samples.length - 1] ?? null
    }),
  setPausedState: (paused) => set({ paused }),
  reset: () => set({ latest: null, samples: [] })
}))

let started = false

export async function startTelemetry(): Promise<void> {
  if (started) return
  started = true
  try {
    const history = await window.vex.system.history(CHART_SAMPLES)
    if (Array.isArray(history) && history.length > 0) {
      useTelemetryStore.getState().setSamples(history)
    } else {
      const latest = await window.vex.system.latest()
      if (latest) useTelemetryStore.getState().ingest(latest)
    }
  } catch (error) {
    console.warn('telemetry history failed', error)
  }
  try {
    const info = await window.vex.system.info()
    useTelemetryStore.getState().setPausedState(info.monitorPaused)
  } catch (error) {
    console.warn('telemetry info failed', error)
  }
  window.vex.system.onTelemetry((sample) => {
    useTelemetryStore.getState().ingest(sample)
  })
}

export async function setMonitoringPaused(paused: boolean): Promise<void> {
  const latest = await window.vex.system.setPaused(paused)
  useTelemetryStore.getState().setPausedState(paused)
  if (latest) useTelemetryStore.getState().ingest(latest)
}
