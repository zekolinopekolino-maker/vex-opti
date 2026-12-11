const expression = process.argv[2] || 'document.title'

async function main() {
  const targets = await fetch('http://127.0.0.1:9222/json/list').then((response) => response.json())
  const target = targets.find((entry) => entry.type === 'page')
  if (!target) throw new Error('No page target found.')
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  const pending = new Map()
  let nextId = 1
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) reject(new Error(message.error.message))
      else resolve(message.result)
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
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  console.log(JSON.stringify(result.result.value ?? result.result.description ?? null, null, 2))
  socket.close()
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
