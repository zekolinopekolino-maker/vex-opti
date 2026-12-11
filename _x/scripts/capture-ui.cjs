const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const label = process.argv[2] || ''
const name = process.argv[3] || 'home'

async function main() {
  const targets = await fetch('http://127.0.0.1:9222/json/list').then((response) => response.json())
  const target = targets.find((entry) => entry.type === 'page')
  if (!target) throw new Error('No page target found on port 9222.')

  const socket = new WebSocket(target.webSocketDebuggerUrl)
  const pending = new Map()
  const events = []
  let nextId = 1

  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) reject(new Error(message.error.message))
      else resolve(message.result)
      return
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails
      events.push({ kind: 'exception', text: details.exception?.description || details.text })
    }
    if (message.method === 'Log.entryAdded' && message.params.entry.level !== 'info') {
      events.push({ kind: `log:${message.params.entry.level}`, text: message.params.entry.text })
    }
    if (
      message.method === 'Runtime.consoleAPICalled' &&
      (message.params.type === 'error' || message.params.type === 'warning')
    ) {
      events.push({
        kind: `console:${message.params.type}`,
        text: message.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' ')
      })
    }
  })

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params }))
    })

  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve)
    socket.addEventListener('error', reject)
  })

  await send('Runtime.enable')
  await send('Log.enable')
  await send('Page.enable')

  if (label) {
    const result = await send('Runtime.evaluate', {
      expression: `(() => {
        if (${JSON.stringify(label)} === 'Account') {
          const button = document.querySelector('.user-card')
          if (button) { button.click(); return true }
        }
        if (${JSON.stringify(label)} === 'Settings') {
          const button = document.querySelector('button[aria-label="Open Settings"]')
          if (button) { button.click(); return true }
        }
        const buttons = [...document.querySelectorAll('.nav-item')]
        const button = buttons.find((entry) => entry.textContent.trim().startsWith(${JSON.stringify(label)}))
        if (button) { button.click(); return true }
        return false
      })()`,
      returnByValue: true
    })
    if (!result.result.value) {
      events.push({ kind: 'capture', text: `Navigation target not found: ${label}` })
    }
    await new Promise((resolve) => setTimeout(resolve, 1400))
  } else {
    await new Promise((resolve) => setTimeout(resolve, 600))
  }

  const metrics = await send('Runtime.evaluate', {
    expression: `JSON.stringify({ width: window.innerWidth, height: window.innerHeight, page: document.querySelector('.page-title')?.textContent || null, scrollHeight: document.querySelector('#page-scroll')?.scrollHeight || 0, body: document.body.innerText.slice(0, 600) })`,
    returnByValue: true
  })

  const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false })
  const directory = join(__dirname, '..', 'screenshots')
  mkdirSync(directory, { recursive: true })
  const path = join(directory, `${name}.png`)
  writeFileSync(path, Buffer.from(shot.data, 'base64'))
  console.log(JSON.stringify({ path, metrics: JSON.parse(metrics.result.value), events }, null, 2))
  socket.close()
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
