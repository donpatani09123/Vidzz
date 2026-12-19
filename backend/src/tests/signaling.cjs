// Run from repository root after compiling backend. No external services required.
const assert = require('node:assert/strict')
const { io } = require('../../../web/node_modules/socket.io-client')
process.env.PORT = '0'
process.env.HOST = '127.0.0.1'
process.env.NODE_ENV = 'test'
const { server, io: gateway } = require('../../dist/index')
const { config } = require('../../dist/config')
const { AuthService } = require('../../dist/services/auth.service')
const clients = []
const event = (s, name) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Error('Missing ' + name)), 4000)
  s.once(name, message => { clearTimeout(timer); resolve(message) })
})
async function connect(phone) {
  const code = AuthService.requestOtp(phone).devOtp
  const token = AuthService.verifyOtp(phone, code).accessToken
  const s = io('http://127.0.0.1:' + server.address().port + '/live', { auth: { token }, forceNew: true })
  clients.push(s)
  await event(s, 'connect')
  return s
}
server.on('listening', async () => {
  try {
    const a = await connect('9111111111'), b = await connect('+19876543211')
    const star = await connect('9333333333'), second = await connect('9333333333')
    const free = await connect('9876543210')
    const dial = s => s.emit('dial', { type: 'audio', creatorId: 'celeb-001' })
    dial(free)
    assert.match(await event(free,'failed'), /Premium/)
    dial(a)
    const [ring, one, two] = await Promise.all([event(a,'ringing'),event(star,'incoming'),event(second,'incoming')])
    assert.equal(one.id, two.id)
    assert.equal(one.id, ring.id)
    dial(b)
    assert.match(await event(b,'failed'), /busy/)
    star.emit('accept', one.id)
    const [other, offer, answer] = await Promise.all([event(second,'finished'),event(a,'start'),event(star,'start')])
    assert.match(other.reason,/elsewhere/)
    assert.equal(offer.offerer,true)
    assert.equal(answer.offerer,false)
    star.disconnect()
    assert.match((await event(a,'finished')).reason,/disconnected/)
    config.callRingingTimeoutMs = 200
    dial(b)
    const ended = await Promise.all([event(b,'finished'),event(second,'finished')])
    assert.ok(ended.every(e => e.reason === 'No answer'))
    free.emit('dial',{type:'audio'})
    free.disconnect()
    console.log('PASS server premium enforcement, busy, single answering device, disconnect and missed call')
  } finally {
    for (const s of clients) s.disconnect()
    gateway.close()
  }
})
