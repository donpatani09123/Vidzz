import {publish,serve} from './release.mjs'
const json = (body, status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store'}})
const iceServers = [{urls:'stun:stun.l.google.com:19302'}]
function push(person,event,data) {
  person.events.push({seq: ++person.seq,event,data})
  if (person.events.length > 80) person.events.shift()
}
function finish(person, other, reason) {
  for (const side of [person,other]) if (side?.call) {
    push(side,'finished',{id:side.call.id,reason})
    delete side.call
  }
}
function start(caller, receiver) {
  for (const side of [caller,receiver]) {
    side.call.stage = 'connecting'
    push(side,'start',{id:side.call.id,type:side.call.type,offerer:side===caller,iceServers})
  }
}
function command(users, me, event, data, now) {
  const fail = text => push(me,'failed',text)
  if (event === 'offline') {
    me.available = false
    delete me.wait
  }
  if (event === 'available') me.available = !!data
  const call = me.call
  const peer = users.find(u=>u.id===call?.peer)
  if (event === 'leave') {
    delete me.wait
    if (call && (!data || data===call.id)) finish(me,peer,'Call ended')
  }
  if (event === 'dial' && !call && !me.wait) {
    if (me.role !== 'NORMAL' || !['audio','video'].includes(data?.type)) return fail('Invalid request')
    const direct = !!(data.creatorId || data.phone)
    if (direct && !me.premium && !me.previewVip) return fail('Premium membership required')
    const target = users.find(u=>u!==me && !u.call && now-u.last<6500 &&
      (direct ? u.id===data.creatorId && u.role==='CELEBRITY' && u.available && !!u.guest===!!me.guest : u.wait===data.type && !!u.guest===!!me.guest))
    if (!target) {
      if (direct) return fail('Creator offline or busy')
      me.wait = data.type
      return
    }
    delete target.wait
    const pair = {id:crypto.randomUUID(),type:data.type,stage:'ringing',since:now}
    me.call = {...pair,peer:target.id,caller:true}
    target.call = {...pair,peer:me.id,caller:false}
    if (!direct) return start(me,target)
    push(me,'ringing',{id:pair.id,name:target.name,type:pair.type})
    push(target,'incoming',{id:pair.id,name:me.name,type:pair.type})
  }
  if (!call || !peer || peer.call?.id !== call.id) return
  if (event==='accept' && !call.caller && data===call.id && call.stage==='ringing') start(peer,me)
  if (event==='signal' && data?.id===call.id && call.stage!=='ringing') {
    if (data.description && data.description.type !== (call.caller?'offer':'answer')) return
    if (++me.signalCount <= 100) push(peer,'signal',data)
  }
  if (event==='media' && data===call.id && call.stage==='connecting') {
    call.ready = true
    if (peer.call.ready) for (const u of [me,peer]) {
      u.call.stage='live'
      push(u,'connected',{id:call.id})
    }
  }
}
function displayName(body) {
  const name=typeof body.name==='string'?body.name.trim().replace(/\s+/gu,' '):''
  if (!name || name.length>32 || /[\p{Cc}\p{Cf}<>]/u.test(name) || !/[\p{L}\p{N}]/u.test(name))
    return null
  return name
}
function handle(state,path,body) {
  const now = Date.now()
  const users = state.users.filter(u=>u.token?.startsWith("v2."))
  for (const u of users) {
    if (!u.call) { u.signalCount=0; continue }
    const other = users.find(p=>p.id===u.call.peer)
    if (!other || now-other.last>(u.call.stage==='ringing'?6500:22000) || (u.call.stage!=='live' && now-u.call.since>50000))
      finish(u,other,'Call timed out')
  }
  state.users = users.filter(u=>now-u.last<900000)
  delete state.codes
  if (path==='/api/auth/session') {
    if (state.users.length>=120) return json({error:'All call slots are in use. Please try again shortly.'},429)
    const {name,role,guest,premium=false,previewVip=false,profileKey}=body
    const id=crypto.randomUUID()
    const token='v2.'+crypto.randomUUID()+'.'+crypto.randomUUID()
    state.users.push({id,token,role,name,guest,premium,previewVip,last:now,seq:0,events:[],available:true,signalCount:0})
    return json({token,name,guest,id,premium,previewVip,profileKey,role:{NORMAL:'user',CELEBRITY:'celebrity',ORGANIZER:'org',ADMIN:'admin',SUPPORT:'support'}[role]})
  }
  const me=state.users.find(u=>u.token===body.token)
  if (!me) return json({error:'Session expired'},401)
  if (path==='/api/profile') {
    const name=displayName(body)
    if (me.role!=='CELEBRITY' || !name) return json({error:'Enter a valid display name.'},400)
    me.name=name
    return json({name})
  }
  if (path==='/api/auth/logout') {
    finish(me,state.users.find(u=>u.id===me.call?.peer),'Call ended')
    state.users=state.users.filter(u=>u!==me)
    return json({ok:true})
  }
  if (!Array.isArray(body.commands)) return json({},400)
  me.last=now
  me.events=me.events.filter(e=>e.seq>body.cursor)
  for(const cmd of body.commands.slice(0,24)) command(state.users,me,cmd?.event,cmd?.data,now)
  const stars=state.users.filter(u=>u.role==='CELEBRITY' && !!u.guest===!!me.guest && now-u.last<6500)
    .map(u=>({id:u.id,name:u.name,guest:u.guest,online:u.available && !u.call}))
  return json({events:me.events,stars})
}
// The public Worker keeps all database privileges on the server. With no
// Supabase settings the existing D1 guest preview remains available.
function backend(env) {
  const {SUPABASE_URL:url, SUPABASE_PUBLISHABLE_KEY:key, VIBZZ_WORKER_TOKEN:secret}=env
  const google=env.ENABLE_GOOGLE, phone=env.ENABLE_SMS
  if (!url && !key && !secret && !['true','auto'].includes(google) && !['true','auto'].includes(phone)) return null
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) ||
      !key?.startsWith('sb_publishable_') || !(/^[0-9a-f]{64}$/).test(secret)) {
    throw Error('Missing Supabase configuration')
  }
  async function rest(path,method='GET',body,prefer) {
    const response=await fetch(url+'/rest/v1/'+path,{
      method, redirect:'manual', signal:AbortSignal.timeout(8000),
      headers:{apikey:key,'x-vibzz-worker':secret,'Content-Type':'application/json',...(prefer?{Prefer:prefer}:{})},
      body:body?JSON.stringify(body):undefined
    })
    if (!response.ok) throw Error('Database '+method+' '+response.status)
    if (method==='POST') return
    return response.json()
  }
  return {
    async settings() {
      let external={}
      if (google==='auto' || phone==='auto') {
        const res=await fetch(url+'/auth/v1/settings',{
          headers:{apikey:key},redirect:'manual',signal:AbortSignal.timeout(5000)
        })
        if (!res.ok) throw Error('Provider status unavailable')
        external=(await res.json()).external
        if (!external || typeof external!=='object') throw Error('Provider status unavailable')
      }
      const active=(flag,provider)=>flag==='true' || (flag==='auto' && external[provider]===true)
      return {config:{url,key},google:active(google,'google'),phone:active(phone,'phone'),
        ...(env.ENABLE_GUEST_PREVIEW==='true'?{guest:true}:{})}
    },
    async profile(uid,initial) {
      if (initial) await rest('vibzz_profiles?on_conflict=uid','POST',{uid,...initial},'resolution=ignore-duplicates,return=minimal')
      const [profile]=await rest('vibzz_profiles?select=name,role&uid=eq.'+encodeURIComponent(uid))
      return profile
    },
    async read(){
      const [row]=await rest('vibzz_lobby?select=revision,state&id=eq.1')
      if (!row) throw Error('Missing lobby')
      return row
    },
    async write(row,state) {
      // The revision check prevents simultaneous callers from overwriting a match.
      const changed=await rest('vibzz_lobby?id=eq.1&select=revision&revision=eq.'+row.revision,
        'PATCH',{revision:row.revision+1,state},'return=representation')
      return changed.length===1
    }
  }
}
function preview(DB) {
  return {
    settings:()=>({google:false,phone:false}),
    async read() {
      const row=await DB.prepare('SELECT revision,state FROM lobby WHERE id=1').first()
      return row?{revision:row.revision,state:JSON.parse(row.state)}:{revision:0,state:{users:[]}}
    },
    async write(row,state) {
      const snapshot=JSON.stringify(state)
      const write=row.revision ? DB.prepare('UPDATE lobby SET state=?, revision=revision+1 WHERE id=1 AND revision=?').bind(snapshot,row.revision)
        : DB.prepare('INSERT OR IGNORE INTO lobby (id,revision,state) VALUES (1,1,?)').bind(snapshot)
      return !!(await write.run()).meta.changes
    }
  }
}
async function verifiedUser(settings,token) {
  if (!settings.config || typeof token!=='string' || token.length>8192 || token.split('.').length!==3) return
  const {url,key}=settings.config
  // Have Supabase validate this exact bearer token before using its login method.
  const response=await fetch(url+'/auth/v1/user',{
    headers:{apikey:key,Authorization:'Bearer '+token},redirect:'manual',signal:AbortSignal.timeout(8000)
  })
  if (!response.ok) return
  const user=await response.json()
  let claims
  try {
    const payload=token.split('.')[1].replaceAll('-','+').replaceAll('_','/')
    claims=JSON.parse(atob(payload))
  } catch { return }
  const now=Date.now()/1000
  if (!user.id || user.is_anonymous || claims.sub!==user.id || claims.iss!==url+'/auth/v1' ||
      claims.aud!=='authenticated' || !(claims.exp>now) || !Array.isArray(claims.amr)) return
  const recent=method=>claims.amr.some(item=>item.method===method && item.timestamp>now-600 && item.timestamp<=now+60)
  const google=settings.google && recent('oauth') && user.email_confirmed_at &&
    user.identities?.some(identity=>identity.provider==='google')
  const phone=settings.phone && recent('otp') && user.phone_confirmed_at && user.phone &&
    user.identities?.some(identity=>identity.provider==='phone')
  if (!google && !phone) return
  // app_metadata is maintained by trusted backend administrators, unlike user_metadata.
  const metadata=user.app_metadata||{}
  return {uid:user.id,premium:metadata.premium===true,
    staff:['ADMIN','SUPPORT'].includes(metadata.role)?metadata.role:null}
}
async function signIn(db,body,settings) {
  const guest=body.method==='guest'
  if (guest && !settings.guest && (settings.google || settings.phone)) return json({error:'Please use a verified sign-in method.'},403)
  let identity
  if (!guest) {
    if (body.method!=='supabase') return json({error:'Choose a sign-in method.'},400)
    identity=await verifiedUser(settings,body.accessToken)
    if (!identity) return json({error:'Unable to verify your account. Please sign in again.'},401)
    const {uid,staff,premium}=identity
    if (staff) return {name:staff==='ADMIN'?'Admin':'Support Agent',role:staff,guest:false,profileKey:uid}
    const profile=await db.profile(uid)
    if (profile) return {...profile,guest:false,premium,profileKey:uid}
    if (!body.role) return json({needsProfile:true})
  }
  const name=displayName(body)
  if (!name) return json({error:'Use a display name with letters or numbers, up to 32 characters.'},400)
  const role=body.role
  if (!['NORMAL','CELEBRITY'].includes(role) && (guest || role!=='ORGANIZER')) return json({error:'Select a profile type.'},400)
  if (guest) return {name,role,guest,previewVip:role==='NORMAL' && body.previewVip===true}
  const profile=await db.profile(identity.uid,{name,role})
  if(!profile) throw Error('Profile unavailable')
  return {...profile,guest:false,premium:identity.premium,profileKey:identity.uid}
}
export default {
  async fetch(request,env) {
    const path=new URL(request.url).pathname
    if (path==='/api/releases') return publish(request,env.DB,Object.keys(assets))
    if (Object.hasOwn(assets,path)) return serve(env.DB,path,assets[path])
    let db
    try { db=backend(env) || preview(env.DB) }
    catch { return json({error:'Sign-in configuration incomplete.'},503) }
    // Only login needs a provider lookup. Ongoing calls never depend on Auth settings.
    let settings
    if (path==='/api/auth/config' || path==='/api/auth/session') {
      try { settings=await db.settings() }
      catch {
        if (env.ENABLE_GUEST_PREVIEW!=='true') return json({error:'Sign-in services unavailable.'},503)
        settings={guest:true,google:false,phone:false}
      }
      if (path==='/api/auth/config') return json(settings)
    }
    if (request.method!=='POST' || !['/api/profile','/api/auth/session','/api/auth/logout','/api/relay'].includes(path)) return json({},404)
    const raw=await request.text()
    if (raw.length>40000) return json({},413)
    let body
    try { body=JSON.parse(raw) } catch { return json({},400) }
    if (!body || typeof body!=='object') return json({},400)
    try {
      if (path==='/api/auth/session') {
        body=await signIn(db,body,settings)
        if (body instanceof Response) return body
      }
      for (let attempt=0;attempt<10;attempt++) {
        const row=await db.read()
        const response=handle(row.state,path,body)
        if (!response.ok) return response
        if (await db.write(row,row.state)) return response
      }
    } catch (err) {
      const known=/^(Database (GET|POST|PATCH) [0-9]{3}|Missing lobby|Profile unavailable)$/
      console.error('Session handler',known.test(err.message)?err.message:err.name)
      return json({error:'Service temporarily unavailable. Try again.'},503)
    }
    return json({error:'The service is busy. Please try again.'},503)
  }
}
