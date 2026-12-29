// Deliver WebRTC signaling over same-origin requests on the hosted preview.
window.io = (_, options) => {
  const handlers = new Map()
  const pending = []
  let running = false, timer, closed = false, cursor = 0, directory = ''
  const fire = (event, data) => handlers.get(event)?.(data)
  const socket = {
    connected: false,
    on(event, fn) { handlers.set(event, fn) },
    emit(event, data, ack) { pending.push({event,data,ack}); pump() },
    removeAllListeners() { handlers.clear(); return socket },
    disconnect() {
      closed = true
      clearTimeout(timer)
      socket.connected = false
      navigator.sendBeacon('/api/relay', JSON.stringify({ token: options.auth.token, cursor,
        commands: [{event:'leave'}, {event:'offline'}] }))
    },
    connect() { closed = false; pump() }
  }
  async function pump() {
    if (running || closed) return
    running = true
    clearTimeout(timer)
    const commands = pending.splice(0, 24)
    try {
      const res = await fetch('/api/relay', {method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({token:options.auth.token, cursor, commands}),keepalive:true,signal:AbortSignal.timeout?.(16000)})
      if (closed) return
      if (res.status === 401) {
        sessionStorage.removeItem('vibzz_session')
        location.replace('/#login')
        location.reload()
        return
      }
      if (!res.ok) throw Error('Calling unavailable')
      const result = await res.json()
      if (!socket.connected) { socket.connected = true; fire('connect') }
      const names = JSON.stringify(result.stars)
      if (names !== directory) { directory = names; fire('directory', result.stars) }
      for (const item of result.events) {
        if (item.seq <= cursor) continue
        cursor = item.seq
        fire(item.event, item.data)
      }
    } catch (e) {
      if (socket.connected) fire('disconnect')
      socket.connected = false
      fire('connect_error', e)
    } finally {
      for (const item of commands) item.ack?.()
      running = false
      if (!closed) timer = setTimeout(pump, pending.length ? 0 : document.querySelector('#live-call') ? 650 : 2000)
    }
  }
  queueMicrotask(pump)
  return socket
}
