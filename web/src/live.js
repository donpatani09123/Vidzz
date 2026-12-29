// Both web entry points use the same signaling protocol and media lifecycle.
export function createCalls(io, origin, notify, onDirectory) {
  let socket, token, active, available = true, context
  async function api(path, body, bearer) {
    const response = await fetch(origin + '/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json',
        ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}) },
      body: JSON.stringify(body)
    })
    const data = await response.json()
    if (!response.ok) throw Error(data.error || 'Request failed')
    return data
  }
  let googleScript
  async function googleButton(container, onSuccess) {
    const unavailable = message => {
      container.textContent = message
      container.setAttribute('role', 'status')
    }
    try {
      const response = await fetch(origin + '/api/auth/google/config')
      const { clientId } = await response.json()
      if (!clientId) return unavailable('Google sign-in is awaiting setup')
      googleScript ||= new Promise((resolve, reject) => {
        const script = document.createElement('script')
        script.src = 'https://accounts.google.com/gsi/client'
        script.onload = resolve
        script.onerror = reject
        document.head.append(script)
      })
      await googleScript
      if (!container.isConnected) return
      const identity = window.google.accounts.id
      identity.initialize({ client_id: clientId, callback: async ({ credential }) => {
        try {
          const result = await api('auth/google', { credential })
          if (container.isConnected) onSuccess({ token: result.accessToken, name: result.profile.fullName,
            phone: '', role: 'user', premium: result.user.tier === 'PREMIUM_VIP' })
        } catch (e) { notify(e.message) }
      } })
      container.replaceChildren()
      identity.renderButton(container, { theme: 'outline', size: 'large', text: 'continue_with',
        width: Math.min(380, container.clientWidth) })
    } catch {
      googleScript = null
      unavailable('Google sign-in is temporarily unavailable')
    }
  }
  async function verify(phoneNumber, code, role, name) {
    const result = await api('auth/otp/verify', { phoneNumber, code,
      role: role === 'celebrity' ? 'CELEBRITY' : 'NORMAL' })
    if (role === 'celebrity' && result.user.role === 'CELEBRITY' && name) {
      await fetch(origin + '/api/users/profile', { method: 'PUT', headers: {
        Authorization: 'Bearer ' + result.accessToken, 'Content-Type': 'application/json'
      }, body: JSON.stringify({ fullName: name }) })
    }
    return { serverRole: result.user.role, displayName: result.profile?.fullName,
      token: result.accessToken, premium: result.user.tier === 'PREMIUM_VIP' }
  }
  function unlock() {
    if (!window.AudioContext) return
    context ||= new AudioContext()
    context.resume().catch(() => {})
  }
  function ring() {
    if (context?.state !== 'running') return
    const tone = context.createOscillator(), gain = context.createGain()
    gain.gain.value = .07
    tone.connect(gain).connect(context.destination)
    tone.start()
    tone.stop(context.currentTime + .32)
  }
  function cleanup(reason) {
    const a = active
    if (a) {
      active = null
      clearInterval(a.ring)
      clearTimeout(a.loss)
      clearInterval(a.clock)
      clearInterval(a.videoCheck)
      if (a.picture) a.picture.srcObject = null
      a.pc?.close()
      a.stream?.getTracks().forEach(t => t.stop())
      a.remote.srcObject = a.local.srcObject = null
      a.box.remove()
    }
    if (reason) notify(reason)
  }
  function leave(reason) {
    if (socket?.connected && active) socket.emit('leave', active.id)
    cleanup(reason)
  }
  function panel(type, label, name = '') {
    const box = document.createElement('div')
    box.id = 'live-call'
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-modal', 'true')
    box.style.cssText = 'position:fixed;inset:0;background:#0c1019f7;z-index:2147483640;display:grid;place-items:center;color:white;padding:16px;overflow:auto;text-align:center'
    box.innerHTML = `<style>
      #live-call{grid-template-columns:minmax(0,1fr)}
      #live-call section{width:100%;max-width:720px;min-width:0;margin:auto}
      #live-call [data-stage]{height:54vh;height:54dvh;background:#080a11;border-radius:18px;overflow:hidden}
      #live-call [data-picture]{display:block;width:100%;height:100%}
      #live-call [data-video-hint]{position:absolute;top:12px;left:12px;padding:6px 10px;border-radius:10px;background:#151722dd;font-size:13px}
      #live-call button{font:600 15px system-ui;border:0;border-radius:24px;padding:12px 18px;background:#364058;color:white;margin:5px;cursor:pointer}
      #live-call button[data-end]{background:#bd324b}
      #live-call button[data-accept]{background:#147956}
      #live-call [hidden]{display:none!important}
      #live-call h2{font:600 24px system-ui;margin:14px}
      #live-call video{background:#080a11;object-fit:contain;border-radius:18px}
    </style><section><small></small><h2 aria-live="polite"></h2>
    <audio autoplay data-remote></audio>
    <div style="position:relative" hidden data-stage>
      <video data-picture muted autoplay playsinline webkit-playsinline></video>
      <span data-video-hint>Waiting for video…</span>
      <video muted autoplay playsinline style="position:absolute;bottom:10px;right:10px;width:26%;height:34%;object-fit:cover;transform:scaleX(-1)"></video>
    </div>
    <button hidden data-play>Enable sound</button>
    <button hidden data-retry>Resume video</button>
    <button hidden data-accept>Accept</button>
    <button hidden data-mute>Mute</button><button hidden data-camera>Camera off</button>
    <button hidden data-flip>Flip camera</button><button data-end>Cancel</button></section>`
    document.body.append(box)
    const get = key => box.querySelector('[data-' + key + ']')
    const [picture, local] = box.querySelectorAll('video')
    const remote = get('remote')
    picture.muted = local.muted = true
    picture.playsInline = local.playsInline = true
    const a = active = { box, get, remote, local, picture, type, status: box.querySelector('h2'),
      title: box.querySelector('small'), pending: [], signals: Promise.resolve() }
    get('retry').onclick = () => {
      if (a.videoTrack) attachPicture(a)
      if (a.stream) local.play().catch(() => {})
    }
    a.title.textContent = (type === 'video' ? 'Video' : 'Audio') + ' · ' + (name || 'Random friend')
    a.status.textContent = label
    get('end').onclick = () => leave()
    get('play').onclick = () => play(a)
    return a
  }
  function play(a) {
    a.remote.play().then(() => { a.get('play').hidden = true })
      .catch(() => { a.get('play').hidden = false })
  }
  // Keep audio playing independently if a mobile browser suspends inline video.
  function attachPicture(a) {
    const track = a.videoTrack
    if (active !== a || !track || track.readyState !== 'live') return
    a.picture.srcObject = new MediaStream([track])
    a.picture.play().catch(() => {
      if (active === a) a.get('retry').hidden = false
    })
  }
  function monitorPicture(a) {
    const picture = a.picture
    const hint = a.get('video-hint')
    const retry = a.get('retry')
    let previous = -1
    let stalled = 0
    a.videoCheck = setInterval(() => {
      if (document.hidden) return
      const frames = picture.getVideoPlaybackQuality?.().totalVideoFrames
      const progress = frames || picture.currentTime
      if (picture.videoWidth && !picture.paused && progress !== previous) {
        previous = progress
        stalled = 0
        hint.hidden = retry.hidden = true
        return
      }
      if (++stalled < 4) return
      hint.textContent = a.videoTrack ? 'Video paused' : 'Waiting for video…'
      hint.hidden = false
      retry.hidden = !a.videoTrack
      if (stalled === 4) attachPicture(a)
    }, 1000)
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !active?.stream) return
    if (active.remote.srcObject) play(active)
    if (active.videoTrack) {
      attachPicture(active)
      active.local.play().catch(() => {})
    }
  })
  function watch(a, track) {
    track.onended = () => {
      if (a === active && a.stream.getTracks().includes(track)) leave('Media device disconnected')
    }
  }
  async function flip(a) {
    const old = a.stream.getVideoTracks()[0]
    const facing = old.getSettings().facingMode === 'environment' ? 'user' : 'environment'
    let next
    a.get('flip').disabled = true
    try {
      const capture = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: facing } } })
      next = capture.getVideoTracks()[0]
      if (a !== active) return next.stop()
      next.enabled = old.enabled
      await a.pc.getSenders().find(s => s.track === old).replaceTrack(next)
      if (a !== active) return next.stop()
      a.stream.removeTrack(old)
      old.stop()
      a.stream.addTrack(next)
      watch(a, next)
      a.local.style.transform = facing === 'user' ? 'scaleX(-1)' : 'none'
    } catch {
      next?.stop()
      a.get('flip').textContent = 'Other camera unavailable'
    } finally { a.get('flip').disabled = false }
  }
  async function negotiate(a, data) {
    const video = data.type === 'video'
    if (!navigator.mediaDevices?.getUserMedia) throw Error('Secure context required')
    const pc = a.pc = new RTCPeerConnection({ iceServers: data.iceServers })
    const send = payload => {
      if (active === a && socket.connected) socket.emit('signal', { id: a.id, ...payload })
    }
    pc.onicecandidate = e => { if (e.candidate) send({ candidate: e.candidate }) }

    // Wait for received packets, not merely a negotiated transceiver.
    async function confirmMedia() {
      if (a !== active || a.confirming) return
      a.confirming = true
      try {
        while (active === a && socket.connected) {
          const stats = [...(await pc.getStats()).values()]
          const receivedKind = kind => stats.some(r => r.type === 'inbound-rtp' &&
            (r.kind || r.mediaType) === kind && r.packetsReceived > 0 &&
            (kind !== 'video' || r.framesDecoded === undefined || r.framesDecoded > 0))
          if (receivedKind('audio') && (!video || receivedKind('video'))) {
            if (active === a) socket.emit('media', a.id)
            return
          }
          await new Promise(resolve => setTimeout(resolve, 150))
        }
      } catch {
        if (active === a) leave('Could not confirm incoming media')
      }
    }
    pc.ontrack = ({ track }) => {
      if (a !== active) return
      if (track.kind === 'audio') {
        a.remote.srcObject = new MediaStream([track])
        play(a)
        track.onunmute = () => { if (active === a) play(a) }
      } else if (video && track.kind === 'video') {
        a.videoTrack = track
        attachPicture(a)
        track.onunmute = () => {
          if (a.picture.paused || !a.picture.videoWidth) attachPicture(a)
        }
      }
      confirmMedia()
    }
    pc.onconnectionstatechange = () => {
      if (a !== active) return
      if (pc.connectionState === 'failed') return leave('Connection failed. Try another network.')
      if (pc.connectionState === 'disconnected') {
        a.status.textContent = 'Reconnecting…'
        clearTimeout(a.loss)
        a.loss = setTimeout(() => { if (active === a) leave('Connection lost') }, 10000)
      } else if (pc.connectionState === 'connected') clearTimeout(a.loss)
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true,
      video: video ? { facingMode: { ideal: 'user' }, width: { ideal: 640 },
        height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } } : false })
    if (active !== a) return stream.getTracks().forEach(t => t.stop())
    a.stream = stream
    if (stream.getTracks().some(t => t.readyState === 'ended')) throw Error('Device unavailable')
    for (const track of stream.getTracks()) {
      watch(a, track)
      pc.addTrack(track, stream)
    }
    const toggle = (key, track, on, off) => {
      const button = a.get(key)
      button.hidden = false
      button.onclick = () => {
        track = key === 'camera' ? stream.getVideoTracks()[0] : track
        track.enabled = !track.enabled
        button.textContent = track.enabled ? on : off
      }
    }
    toggle('mute', stream.getAudioTracks()[0], 'Mute', 'Unmute')
    if (video) {
      a.get('stage').hidden = a.get('flip').hidden = false
      monitorPicture(a)
      a.local.srcObject = stream
      a.local.play().catch(() => {})
      toggle('camera', stream.getVideoTracks()[0], 'Camera off', 'Camera on')
      a.get('flip').onclick = () => flip(a)
    }
    a.status.textContent = 'Connecting…'
    if (data.offerer) {
      await pc.setLocalDescription(await pc.createOffer())
      send({ description: pc.localDescription })
    }
  }
  async function signal(a, data) {
    if (a !== active) return
    const pc = a.pc
    if (data.description) {
      await pc.setRemoteDescription(data.description)
      for (const ice of a.pending.splice(0)) await pc.addIceCandidate(ice)
      if (data.description.type === 'offer') {
        await pc.setLocalDescription(await pc.createAnswer())
        if (a === active) socket.emit('signal', { id: a.id, description: pc.localDescription })
      }
    } else if (data.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate)
      else a.pending.push(data.candidate)
    }
  }
  function bind(session) {
    const next = session && ['user', 'celebrity'].includes(session.role) ? session.token : null
    if (token === next) return
    cleanup()
    socket?.removeAllListeners().disconnect()
    token = next
    if (!token) return
    socket = io(origin + '/live', { auth: { token } })
    socket.on('connect', () => socket.emit('available', available))
    socket.on('directory', onDirectory)
    socket.on('connect_error', e => notify(e.message))
    socket.on('disconnect', () => cleanup('Calling disconnected'))
    socket.on('failed', reason => cleanup(reason))
    socket.on('finished', data => {
      if (active && active.id === data.id) cleanup(data.reason)
    })
    socket.on('ringing', data => {
      if (!active) return
      active.id = data.id
      active.status.textContent = 'Ringing…'
    })
    socket.on('incoming', data => {
      if (active) return
      const a = panel(data.type, 'Incoming call', data.name)
      a.id = data.id
      a.get('end').textContent = 'Decline'
      a.get('accept').hidden = false
      ring()
      a.ring = setInterval(ring, 2000)
      a.get('accept').onclick = () => {
        unlock()
        clearInterval(a.ring)
        a.get('accept').hidden = true
        socket.emit('accept', a.id)
      }
    })
    socket.on('start', data => {
      const a = active
      if (!a || (a.id && a.id !== data.id)) return
      a.id = data.id
      a.status.textContent = 'Requesting media…'
      a.get('end').textContent = 'End call'
      a.signals = negotiate(a, data).catch(e => {
        if (active === a) leave('Could not start microphone or camera. Check permissions. ' + e.name)
      })
    })
    socket.on('signal', data => {
      const a = active
      if (a?.id !== data.id) return
      a.signals = a.signals.then(() => signal(a, data)).catch(() => {
        if (active === a) leave('Could not connect media')
      })
    })
    socket.on('connected', ({ id }) => {
      const a = active
      if (a?.id !== id) return
      const start = Date.now()
      a.status.textContent = 'Connected'
      a.clock = setInterval(() => {
        if (a.pc.connectionState === 'connected')
          a.status.textContent = 'Connected · ' + new Date(Date.now() - start).toISOString().slice(14, 19)
      }, 1000)
    })
  }
  function dial(mode, creator) {
    if (active) return
    if (!socket?.connected) return notify('Calling unavailable. Check connection or sign in again.')
    if (!navigator.mediaDevices?.getUserMedia) return notify('Open on HTTPS or localhost to use calls')
    if (creator && !creator.id && !creator.phone) return notify('Creator unavailable')
    unlock()
    const type = mode === 'Video' ? 'video' : 'audio'
    panel(type, creator ? 'Calling…' : 'Waiting for a friend…', creator?.name)
    socket.emit('dial', { type, creatorId: creator?.id, phone: creator?.phone })
  }
  window.addEventListener('pagehide', () => { leave(); socket?.disconnect() })
  window.addEventListener('pageshow', () => { if (token) socket?.connect() })
  document.addEventListener('click', unlock, { once: true })
  return { bind, dial, unlock, api, verify, googleButton, availability(value) {
    available = value
    if (socket?.connected) socket.emit('available', value)
  } }
}
