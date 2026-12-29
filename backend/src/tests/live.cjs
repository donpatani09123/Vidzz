// Run against a local development server with Playwright and Chrome installed.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.CALL_TEST_URL || 'http://localhost:4000/'
const click = (page, selector) => page.locator(selector).first().click()
const end = '[data-end]'
const idle = page => page.locator('#live-call').waitFor({ state: 'detached' })
const remote = '[data-remote]'
async function login(browser, phone, signup = false, next = false) {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true })
  page.setDefaultTimeout(10000)
  page.on('pageerror', e => console.error(e.message))

  await page.addInitScript(configured => {
    const Original = window.RTCPeerConnection
    window.RTCPeerConnection = class extends Original {
      constructor(options) {
        super(configured ? options : { ...options, iceServers: [] }) // deterministic, local ICE only
        window.peer = this
      }
    }
  }, !!process.env.TEST_CONFIGURED_ICE)
  await page.goto((next ? process.env.NEXT_TEST_URL : base) + (signup ? '#signup' : '#login'))
  if (signup) await page.fill('#nm', 'Test member')
  await page.fill(next ? 'input[type=tel]' : '#ph', phone)
  const request = page.waitForResponse(r => r.url().endsWith('/otp/request') && r.request().method() === 'POST')
  await page.getByRole('button', { name: 'Send OTP' }).click()
  const code = (await (await request).json()).devOtp
  await page.fill('input.otp', code)
  await page.getByRole('button', { name: /Verify.*continue/i }).click()
  await page.waitForFunction(() => sessionStorage.getItem('vibzz_session'))
  if (process.env.MOBILE_TEST) {
    const token = await page.evaluate(() => JSON.parse(sessionStorage.getItem('vibzz_session')).token)
    await page.goto(base + 'calls#match')
    await page.evaluate(token => window.startCalls(token),token)
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('Connected'))
  }
  return page
}
async function media(p, video) {
  await p.waitForFunction(({ remote, video }) => {
    const el = document.querySelector(remote)
    const picture = document.querySelector('[data-picture]')
    const bounds = picture.getBoundingClientRect()
    return document.querySelector('#live-call h2')?.innerText.startsWith('Connected') &&
      el?.srcObject?.getAudioTracks()[0]?.readyState === 'live' &&
      !el.paused && !el.muted && (video
        ? picture.videoWidth > 40 && !picture.paused && bounds.width > 200 &&
          bounds.height > 100 && bounds.left >= 0 && bounds.right <= innerWidth
        : !el.srcObject.getVideoTracks().length)
  }, { remote, video }, { timeout: 35000 })
  await p.evaluate(selector => {
    const ctx = new AudioContext()
    const src = ctx.createMediaStreamSource(document.querySelector(selector).srcObject)
    const analyser = ctx.createAnalyser()
    src.connect(analyser)
    window.testAudio = () => {
      const samples = new Float32Array(analyser.fftSize)
      analyser.getFloatTimeDomainData(samples)
      return samples.some(x => Math.abs(x) > .001)
    }
    window.audioCtx = ctx
    window.oldTracks = window.peer.getSenders().map(s => s.track)
  }, remote)
  await p.waitForFunction(() => window.testAudio())
}
async function check(a, b, video) {
  await Promise.all([media(a, video), media(b, video)])
  if (video) {
    await a.evaluate(() => document.querySelector('[data-picture]').pause())
    await a.waitForFunction(() => window.testAudio())
    await a.waitForFunction(() => {
      const player = document.querySelector('[data-picture]')
      return !player.paused && player.videoWidth > 40 && player.currentTime > .1
    }, null, {timeout: 10000})
    console.log('PASS remote picture recovers after playback pauses')
  }
  for (const [p,other] of [[a,b],[b,a]]) {
    await click(p, '[data-mute]')
    await other.waitForTimeout(350)
    await other.waitForFunction(() => !window.testAudio())
    await click(p, '[data-mute]')
    await other.waitForFunction(() => window.testAudio())
    if (video) {
      for (const off of [true,false]) {
        await click(p, '[data-camera]')
        await other.waitForFunction(({remote,off}) => {
          const canvas = document.createElement('canvas')
          const ctx = canvas.getContext('2d')
          ctx.drawImage(document.querySelector('[data-picture]'),0,0,30,20)
          return ctx.getImageData(0,0,30,20).data.some((v,i) => i%4!==3 && v>30) !== off
        }, {remote, off})
        await other.waitForFunction(() => window.testAudio())
      }
    }
  }
  await click(b, end)
  for (const p of [a,b]) {
    await idle(p)
    assert.ok(await p.evaluate(() => !window.oldTracks || window.oldTracks.every(t => t.readyState === 'ended')))
    await p.evaluate(() => window.audioCtx.close())
  }
}
;(async () => {
  const fs = require('node:fs')
  const temp = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'vibzz-'))
  const camera = temp + '/test.y4m'
  const frames = [Buffer.from('YUV4MPEG2 W320 H240 F24:1 Ip A1:1 C420jpeg\n')]
  for (let i=0; i<24; i++) frames.push(Buffer.from('FRAME\n'),
    Buffer.alloc(320*240,100+i*4),Buffer.alloc(320*120,128))
  fs.writeFileSync(camera, Buffer.concat(frames))
  const browser = await chromium.launch({ channel: 'chrome', args: [
    '--use-file-for-fake-video-capture=' + camera, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'
  ] })
  try {
    const a = await login(browser, '9111111111', false, !!process.env.NEXT_TEST_URL)
    const b = await login(browser, '9876501234', true)
    const star = await login(browser, '9333333333')
    const match = p => p.getByRole('button', { name: 'Find a friend' }).click()
    await match(a)
    await a.waitForTimeout(2700)
    assert.match(await a.innerText('#live-call h2'), /Waiting/)
    await click(a, end)
    await match(a)
    await a.waitForSelector('#live-call')
    await match(b)
    await check(a,b,false)
    console.log('PASS random wait, cancel, two-way audio, mute, end')
    for (const p of [a,b]) await p.evaluate(() => { location.hash = window.startCalls ? 'stars' : 'app-vip' })
    if (process.env.MOBILE_TEST) {
      await b.getByRole('button', {name:/Audio call/i}).first().click()
      await b.locator('#status').getByText('Premium membership required').waitFor()
    } else {
      await click(b, '[data-a=vip]')
      await b.getByText('Upgrade to Premium', {exact:false}).first().waitFor()
    }
    assert.equal(await star.locator('#live-call').count(),0)
    const dial = video => a.getByRole('button',{ name: video ? /Video Call/i : /Audio Call/i }).first().click()
    for (const stop of [star,a]) {
      await dial(false)
      await star.waitForSelector('[data-accept]')
      await click(stop, end)
      await Promise.all([idle(a),idle(star)])
    }
    console.log('PASS free member gate, incoming, decline, cancel')
    for (const video of [false,true]) {
      await dial(video)
      await click(star,'[data-accept]')
      await check(a,star,video)
      console.log('PASS celebrity two-way ' + (video ? 'video and audio, camera toggle' : 'audio'))
    }
    await star.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Denied','NotAllowedError') }
    })
    await dial(true)
    await click(star,'[data-accept]')
    await Promise.all([idle(a),idle(star)])
    console.log('PASS permission failure closes both sides')
    await star.close()
    await a.waitForTimeout(300)
    if (process.env.MOBILE_TEST) {
      assert.ok(await a.getByRole('button', {name:/Audio call/i}).first().isDisabled())
    } else {
      await dial(false)
      await idle(a)
      assert.match(await a.innerText('body'),/offline|unavailable/i)
    }
    console.log('PASS offline creator')
  } catch (e) {
    for (const c of browser.contexts()) for (const p of c.pages())
      console.log(await p.evaluate(async()=>window.peer && [...(await window.peer.getStats()).values()].filter(v=>v.type==='inbound-rtp').map(v=>[v.kind,v.packetsReceived,v.totalAudioEnergy,v.framesDecoded])),await p.evaluate(()=>Array.from(document.querySelectorAll('audio,video'),v=>[v.currentTime,v.paused,v.muted,v.videoWidth,v.srcObject?.getTracks().map(t=>t.readyState)])),p.url(), (await p.innerText('body')).slice(-180))
    throw e
  } finally { await browser.close(); fs.unlinkSync(camera); fs.rmdirSync(temp) }
})()
