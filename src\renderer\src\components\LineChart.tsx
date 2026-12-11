import type { ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import type { TelemetrySample } from '@shared/types'

function readVars(canvas: HTMLCanvasElement): Record<string, string> {
  const style = getComputedStyle(canvas)
  return {
    cpu: style.getPropertyValue('--chart-cpu').trim(),
    ram: style.getPropertyValue('--chart-ram').trim(),
    grid: style.getPropertyValue('--chart-grid').trim(),
    faint: style.getPropertyValue('--text-faint').trim(),
    fillTop: style.getPropertyValue('--chart-fill-top').trim(),
    fillBottom: style.getPropertyValue('--chart-fill-bottom').trim(),
    panel: style.getPropertyValue('--bg-panel').trim()
  }
}

export function LineChart({ samples }: { samples: TelemetrySample[] }): ReactNode {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const context = canvas.getContext('2d')
    if (!context) return

    const draw = (): void => {
      const vars = readVars(canvas)
      const width = Math.max(80, canvas.clientWidth)
      const height = Math.max(80, canvas.clientHeight)
      const dpr = Math.min(2.5, window.devicePixelRatio || 1)
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr)
        canvas.height = Math.round(height * dpr)
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      context.clearRect(0, 0, width, height)

      const pad = { left: 28, right: 8, top: 8, bottom: 20 }
      const plotWidth = width - pad.left - pad.right
      const plotHeight = height - pad.top - pad.bottom

      context.font = '500 8.5px Inter, system-ui, sans-serif'
      context.textBaseline = 'middle'
      context.textAlign = 'right'
      context.strokeStyle = vars.grid
      context.lineWidth = 1

      for (let step = 0; step <= 4; step++) {
        const value = 100 - step * 25
        const y = pad.top + (step / 4) * plotHeight + 0.5
        context.beginPath()
        context.moveTo(pad.left, y)
        context.lineTo(width - pad.right, y)
        context.stroke()
        context.fillStyle = vars.faint
        context.fillText(String(value), pad.left - 7, y)
      }

      context.textAlign = 'center'
      context.textBaseline = 'top'
      const labels = ['-20s', '-10s', 'now']
      labels.forEach((label, index) => {
        const x = pad.left + (index / (labels.length - 1)) * plotWidth
        context.fillStyle = vars.faint
        context.fillText(label, x, height - pad.bottom + 7)
      })

      const series = samples.slice(-20)
      if (series.length < 2) {
        context.fillStyle = vars.faint
        context.textAlign = 'center'
        context.textBaseline = 'middle'
        context.font = '400 10px Inter, system-ui, sans-serif'
        context.fillText('Collecting live samples…', pad.left + plotWidth / 2, pad.top + plotHeight / 2)
        return
      }

      const xFor = (index: number): number => pad.left + (index / (series.length - 1)) * plotWidth
      const yFor = (value: number): number => pad.top + (1 - Math.max(0, Math.min(100, value)) / 100) * plotHeight

      const trace = (getter: (sample: TelemetrySample) => number | null): void => {
        context.beginPath()
        let started = false
        let previousX = 0
        let previousY = 0
        series.forEach((sample, index) => {
          const raw = getter(sample)
          if (raw === null || !Number.isFinite(raw)) return
          const x = xFor(index)
          const y = yFor(raw)
          if (!started) {
            context.moveTo(x, y)
            started = true
          } else {
            const midpoint = (previousX + x) / 2
            context.bezierCurveTo(midpoint, previousY, midpoint, y, x, y)
          }
          previousX = x
          previousY = y
        })
      }

      trace((sample) => sample.cpuPct)
      context.lineTo(xFor(series.length - 1), pad.top + plotHeight)
      context.lineTo(xFor(0), pad.top + plotHeight)
      context.closePath()
      const gradient = context.createLinearGradient(0, pad.top, 0, pad.top + plotHeight)
      gradient.addColorStop(0, vars.fillTop)
      gradient.addColorStop(1, vars.fillBottom)
      context.fillStyle = gradient
      context.fill()

      context.lineWidth = 1.8
      context.lineJoin = 'round'
      context.lineCap = 'round'

      trace((sample) => sample.cpuPct)
      context.strokeStyle = vars.cpu
      context.stroke()

      trace((sample) => sample.ramPct)
      context.strokeStyle = vars.ram
      context.stroke()

      const last = series[series.length - 1]
      const drawDot = (value: number | null, color: string): void => {
        if (value === null || !Number.isFinite(value)) return
        const x = xFor(series.length - 1)
        const y = yFor(value)
        context.beginPath()
        context.arc(x, y, 3.2, 0, Math.PI * 2)
        context.fillStyle = vars.panel
        context.fill()
        context.lineWidth = 1.6
        context.strokeStyle = color
        context.stroke()
      }
      drawDot(last.cpuPct, vars.cpu)
      drawDot(last.ramPct, vars.ram)
    }

    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [samples])

  return <canvas ref={canvasRef} role="img" aria-label="Live CPU and memory usage chart" />
}
