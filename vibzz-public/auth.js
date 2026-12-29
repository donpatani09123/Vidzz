const phoneIcon='<svg viewBox="0 0 24 24" width="21" height="21" stroke="currentColor" stroke-width="2" fill="none"><rect x="5" y="2" width="14" height="20" rx="3"/><path d="M10 18h4"/></svg>'
const googleIcon='<svg width="20" height="20" viewBox="0 0 24 24"><path fill="#4285f4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.7v3h3.8c2.3-2.1 3.6-5.1 3.6-8.9Z"/><path fill="#34a853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3a7.1 7.1 0 0 1-10.8-3.8h-4v3.1A12 12 0 0 0 12 24Z"/><path fill="#fbbc05" d="M5.3 14.3a7.3 7.3 0 0 1 0-4.6v-3h-4a12 12 0 0 0 0 10.7Z"/><path fill="#ea4335" d="M12 4.7c1.8 0 3.4.6 4.6 1.8L20 3A12 12 0 0 0 1.3 6.7l4 3a7 7 0 0 1 6.7-5Z"/></svg>'
let sdk
async function initialize({url,key}) {
  const {AuthClient}=await import('/supabase-auth.js')
  // Retain only the OAuth verifier across the Google redirect. Vibzz continues
  // to use its existing short-lived call session after login.
  const storageKey='vibzz-supabase'
  const memory=new Map()
  const storage={
    getItem:k=>k===storageKey?memory.get(k)??null:sessionStorage.getItem(k),
    setItem:(k,v)=>k===storageKey?memory.set(k,v):sessionStorage.setItem(k,v),
    removeItem:k=>k===storageKey?memory.delete(k):sessionStorage.removeItem(k)
  }
  return new AuthClient({url:url+'/auth/v1',headers:{apikey:key},storage,storageKey,
    autoRefreshToken:false,persistSession:true,detectSessionInUrl:false,flowType:'pkce'})
}
export function entry(brand) {
  return `<main class="welcome">
    <aside class="poster">${brand}
      <h1>New voices.<br><span>New friends.</span></h1>
      <img alt="" src="/friends.svg" width="640" height="434">
      <p>Meet someone new on a voice or video call.</p>
    </aside>
    <section class="entry"><div id="signin" aria-live="polite">Opening Vibzz…</div></section>
  </main>`
}
export async function mountAuth(root,api,done) {
  let settings={}, client, phone, timer, accessToken
  try {
    const config=await fetch('/api/auth/config',{signal:AbortSignal.timeout?.(8000)})
    if (!config.ok) throw Error('Service unavailable')
    settings=await config.json()
    if (settings.google || settings.phone) {
      sdk ||= initialize(settings.config)
      client=await sdk
    }
  } catch { sdk=null; settings={failed:true} }
  if (!root.isConnected) return
  const enabled=settings.google||settings.phone
  function reset() {
    clearInterval(timer)
  }
  function screen(title,desc,html) {
    reset()
    root.innerHTML=`<h2 tabindex="-1">${title}</h2><p>${desc}</p>
      <form>${html}<div role="alert"></div></form>`
    root.querySelector('h2').focus({preventScroll:true})
    root.querySelector('form').onsubmit=e=>{e.preventDefault(); run(e.currentTarget.dataset.action)}
    root.querySelectorAll('[data-step]').forEach(b=>b.onclick=()=>run(b.dataset.step))
  }
  const button=(action,text,cls='secondary')=>`<button type="button" class="${cls}" data-step="${action}">${text}</button>`
  const back=button('home','← Back','link')
  const submit=txt=>`<button class="primary" type="submit">${txt}<span aria-hidden="true">→</span></button>`
  function home(){
    accessToken=null
    const method=(key,icon,label)=>settings[key]
      ? button(key,icon+label)
      : `<button class="secondary" type="button" disabled aria-describedby="provider-status">${icon}${label}</button>`
    const status=settings.failed?'Sign-in services are temporarily unavailable.':
      !enabled?'Google and SMS verification are awaiting setup. You can still explore Vibzz as a guest.':
      !settings.google?'Google sign-in is currently unavailable.':
      !settings.phone?'SMS verification is currently unavailable.':''
    screen('Welcome to Vibzz','Sign in or create your account.',
      method('phone',phoneIcon,'Continue with mobile OTP')+
      method('google',googleIcon,'Continue with Google')+
      (status?`<p id="provider-status" class="login-status">${status}</p>`:'')+
      ((!enabled || settings.guest) && !settings.failed?'<div class="or">or</div>'+button('guest','Continue as guest','primary'):'')+
      '<a class="brandlink" href="#home">Back to Vibzz</a>')
  }
  function profile(guest){
    const roles=[['NORMAL','Member','Meet people'],['CELEBRITY','Creator','Receive calls']]
    if (!guest) roles.push(['ORGANIZER','Organizer','Host events'])
    screen(guest?'Join as a guest':'Set up your profile',
      guest?'Pick a name and how you’d like to join.':'Choose how others will see you on Vibzz.',
      `<label for="nickname">Display name</label><input id="nickname" name="nickname" autocomplete="nickname" placeholder="Enter your name" maxlength="32" required>
      <fieldset><legend>Join as</legend><div class="roles">${roles.map(([role,label,hint],i)=>
        `<label><input type="radio" name="role" value="${role}" ${i?'':'checked'}><b>${label}</b><small>${hint}</small></label>`).join('')}</div></fieldset>
      ${guest?'<label class="preview-vip"><input type="checkbox" name="previewVip">Test VIP calls with guest creators</label>':''}
      ${submit(guest?'Join Vibzz':'Create account')}
      <small>${guest?'Your guest profile lasts for this session.':'Your display name will be visible to other callers.'}</small>
      ${back}`)
    root.querySelector('form').dataset.action=guest?'join':'create'
  }
  function phoneEntry(){
    screen('Your mobile number','We’ll text you a six-digit verification code.',
      '<label for="mobile">Phone number with country code</label><input type="tel" id="mobile" name="mobile" autocomplete="tel" value="+91 " required maxlength="24"><small>SMS rates may apply. By continuing, you agree to receive a verification text.</small>'+submit('Send code')+back)
    const input=root.querySelector('#mobile')
    if(phone) input.value=phone
    root.querySelector('form').dataset.action='send'
  }
  async function send(){
    const input=root.querySelector('#mobile')
    const value=input?input.value.replace(/[\s()-]/g,''):phone
    if(!/^\+[1-9]\d{6,14}$/.test(value)) throw Error('Include the country code, for example +91 followed by your number.')
    phone=value
    reset()
    const {error}=await client.signInWithOtp({phone,options:{channel:'sms',shouldCreateUser:true}})
    if (error) throw error
    screen('Check your messages','Enter the code sent by SMS to '+phone+'.',
      '<label for="code">Verification code</label><input id="code" name="code" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required>'+
      submit('Verify and continue')+button('send','Resend code','link')+button('phone','Change number','link'))
    root.querySelector('form').dataset.action='verify'
    const resend=root.querySelector('[data-step="send"]')
    const until=Date.now()+60000
    const tick=()=>{
      if (!root.isConnected) return reset()
      const left=Math.ceil((until-Date.now())/1000)
      resend.disabled=left>0
      resend.textContent=left>0?'Resend in '+left+'s':'Resend code'
      if(left<=0) clearInterval(timer)
    }
    timer=setInterval(tick,1000)
    tick()
  }
  async function run(action,code){
    const form=root.querySelector('form')
    if(form.getAttribute('aria-busy')==='true') return
    const error=form.querySelector('[role=alert]')
    error.textContent=''
    const keys=[...form.querySelectorAll('button:not(:disabled)')]
    form.setAttribute('aria-busy','true')
    keys.forEach(b=>b.disabled=true)
    try{
      if(action==='home') return home()
      if(action==='guest') return profile(true)
      if(action==='phone') return phoneEntry()
      if(action==='send') return await send()
      if(action==='google'){
        const {error}=await client.signInWithOAuth({provider:'google',options:{redirectTo:location.origin+'/'}})
        if(error) throw error
        return
      }
      if(action==='verify'||action==='callback'){
        const {data,error}=action==='verify'
          ? await client.verifyOtp({phone,token:form.elements.code.value,type:'sms'})
          : await client.exchangeCodeForSession(code)
        if (error) throw error
        accessToken=data.session?.access_token
        if(!accessToken) throw Error('Sign-in expired. Please try again.')
      }
      if(!root.isConnected) return
      const session=await api('auth/session',{method:action==='join'?'guest':'supabase',accessToken,
        previewVip:form.elements.previewVip?.checked,name:form.elements.nickname?.value,role:form.elements.namedItem('role')?.value})
      if(!root.isConnected) return
      if(session.needsProfile) return profile(false)
      reset()
      accessToken=null
      if(client) client.signOut({scope:'local'}).catch(()=>{})
      done(session)
    }catch(e){
      const messages={otp_expired:'Incorrect or expired code. Check your messages or request a new code.',
        over_sms_send_rate_limit:'Please wait before requesting another code.',
        over_request_rate_limit:'Too many attempts. Please try again later.',
        phone_provider_disabled:'SMS sign-in is temporarily unavailable.',
        sms_send_failed:'The SMS could not be sent. Check your number and try again.'}
      error.textContent=messages[e.code] || (e.code||e instanceof TypeError||e.name?.startsWith('Auth')?'Could not sign in. Please try again.':e.message)
    }finally{
      form.setAttribute('aria-busy','false')
      keys.forEach(b=>b.disabled=false)
    }
  }
  home()
  const query=new URLSearchParams(location.search)
  if(query.has('code')||query.has('error')||location.hash.startsWith('#error=')){
    const code=query.get('code')
    history.replaceState(null,'','/#login')
    if(code && settings.google) await run('callback',code)
    else root.querySelector('[role=alert]').textContent='Google sign-in was not completed. Please try again.'
  }
}
