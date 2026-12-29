// Run node build.mjs && node --test auth.test.mjs with Node 24.
import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import app from './dist/server/index.js'

function fixture(){
  const sql=new DatabaseSync(':memory:')
  for(const migration of ['0000_preview','0001_profiles']) sql.exec(readFileSync('drizzle/'+migration+'.sql','utf8'))
  const DB={prepare(query){
    const statement=sql.prepare(query)
    return {first:()=>statement.get(),bind:(...args)=>({
      first:()=>statement.get(...args),run:()=>({meta:statement.run(...args)})
    })}
  }}
  return async(body,route='auth/session',env={})=>app.fetch(new Request('https://example.test/api/'+route,{
    method:'POST',body:JSON.stringify(body)
  }),{DB,...env})
}
test('only new guest identities can enter without a provider and sign-out revokes sessions',async()=>{
  const request=fixture()
  const guest={method:'guest',name:'Mira',role:'NORMAL'}
  assert.equal((await request({},'auth/otp/request')).status,404)
  assert.equal((await request({...guest,role:'admin'})).status,400)
  assert.equal((await request({...guest,name:'  '})).status,400)
  assert.equal((await request({method:'supabase',accessToken:'invalid'})).status,401)
  const a=await (await request(guest)).json()
  const b=await (await request({...guest,role:'CELEBRITY'})).json()
  assert.notEqual(a.token,b.token)
  assert.equal(a.guest,true)
  const {stars}=await (await request({token:a.token,commands:[]},'relay')).json()
  assert.deepEqual(stars,[{id:b.id,name:'Mira',online:true,guest:true}])
  assert.equal((await request({token:a.token},'auth/logout')).status,200)
  assert.equal((await request({token:a.token,commands:[]},'relay')).status,401)
})
test('ordinary members cannot dial creators, guest VIP tests are limited to guest creators',async()=>{
  const request=fixture()
  const join=async(role,options={})=>(await request({method:'guest',role,name:'Guest',...options})).json()
  const member=await join('NORMAL',{premium:true})
  const vip=await join('NORMAL',{previewVip:true})
  const star=await join('CELEBRITY')
  const dial=async user=>(await request({token:user.token,cursor:0,commands:[{event:'dial',data:{type:'video',creatorId:star.id}}]},'relay')).json()
  assert.equal(member.premium,false)
  assert.equal((await dial(member)).events[0].data,'Premium membership required')
  assert.equal(vip.premium,false)
  assert.equal((await dial(vip)).events[0].event,'ringing')
  const receiver=await (await request({token:star.token,cursor:0,commands:[]},'relay')).json()
  assert.equal(receiver.events[0].event,'incoming')
})
import {PGlite} from '@electric-sql/pglite'

test('PostgreSQL migration, validated providers, role boundaries and simultaneous call updates',async t=>{
  const pg=new PGlite()
  t.after(()=>pg.close())
  const env={SUPABASE_URL:'https://example.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',
    VIBZZ_WORKER_TOKEN:'b'.repeat(64),ENABLE_GOOGLE:'true',ENABLE_SMS:'true'}
  const request=fixture()
  const login=(body,settings=env)=>request(body,'auth/session',settings)
  const member=crypto.randomUUID(),creator=crypto.randomUUID()
  await pg.exec(`create schema auth; create table auth.users(id uuid primary key);
    create role anon; create role authenticated; create role service_role bypassrls;
    insert into auth.users values ('${member}'),('${creator}');`)
  await pg.exec(readFileSync('supabase/migrations/20261220000100_vibzz.sql','utf8'))
  const sql=readFileSync('supabase/migrations/20261220000200_worker_access.sql','utf8')
  const digest=(await import('node:crypto')).createHash('sha256').update(env.VIBZZ_WORKER_TOKEN).digest('hex')
  await pg.exec(sql.replace(/[a-f0-9]{64}/,digest))
  await pg.exec('set role anon')
  assert.equal((await pg.query('select * from vibzz_lobby')).rows.length,0)
  await pg.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-vibzz-worker':'invalid'})])
  assert.equal((await pg.query('update vibzz_lobby set revision=100 returning id')).rows.length,0)
  await assert.rejects(pg.query("insert into vibzz_profiles(uid,name,role) values ($1,'Fake','NORMAL')",[member]),/row-level security/)
  await pg.exec('reset role; set role authenticated')
  await assert.rejects(pg.query('select * from vibzz_profiles'),/permission denied/)
  await pg.exec('reset role; set role anon')
  await pg.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-vibzz-worker':env.VIBZZ_WORKER_TOKEN})])
  const now=Math.floor(Date.now()/1000)
  const users=new Map()
  function identity(uid,provider,metadata={},amr=provider==='google'?'oauth':'otp'){
    const claims={iss:env.SUPABASE_URL+'/auth/v1',aud:'authenticated',sub:uid,exp:now+300,
      amr:[{method:amr,timestamp:now}]}
    const accessToken='test.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.'+crypto.randomUUID()
    users.set(accessToken,{id:uid,identities:[{provider}],app_metadata:metadata,
      user_metadata:{premium:true,role:'ADMIN'},email_confirmed_at:provider==='google'?now:null,
      phone_confirmed_at:provider==='phone'?now:null,phone:provider==='phone'?'12025550110':null})
    return {method:'supabase',accessToken}
  }
  let availability=()=>Response.json({external:{google:true,phone:false}})
  let conflict=true
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    const {pathname,searchParams}=new URL(url)
    assert.equal(options.redirect,'manual')
    if (pathname==='/auth/v1/settings') {
      assert.deepEqual(options.headers,{apikey:env.SUPABASE_PUBLISHABLE_KEY})
      return availability()
    }
    if (pathname==='/auth/v1/user'){
      assert.equal(options.headers.apikey,env.SUPABASE_PUBLISHABLE_KEY)
      const u=users.get(options.headers.Authorization.slice(7))
      return u?Response.json(u):Response.json({},{status:401})
    }
    assert.equal(options.headers.apikey,env.SUPABASE_PUBLISHABLE_KEY)
    assert.equal(options.headers['x-vibzz-worker'],env.VIBZZ_WORKER_TOKEN)
    const body=options.body&&JSON.parse(options.body)
    let result
    if(pathname==='/rest/v1/vibzz_profiles'){
      result=body?await pg.query('insert into vibzz_profiles(uid,name,role) values($1,$2,$3) on conflict(uid) do nothing',[body.uid,body.name,body.role]):
        await pg.query('select name,role from vibzz_profiles where uid=$1',[searchParams.get('uid').slice(3)])
    }else{
      assert.equal(pathname,'/rest/v1/vibzz_lobby')
      if(body&&conflict){conflict=false;return Response.json([])}
      result=body?await pg.query('update vibzz_lobby set revision=$1,state=$2 where id=1 and revision=$3 returning revision',
        [body.revision,JSON.stringify(body.state),searchParams.get('revision').slice(3)]):
        await pg.query('select revision,state from vibzz_lobby where id=1')
    }
    return Response.json(result.rows)
  })
  const config=await (await request({},'auth/config',env)).json()
  assert.deepEqual(config,{google:true,phone:true,config:{url:env.SUPABASE_URL,key:env.SUPABASE_PUBLISHABLE_KEY}})
  assert.equal((await login({method:'guest'})).status,403)
  assert.equal((await login({method:'guest'},{SUPABASE_URL:env.SUPABASE_URL})).status,503)
  const google=identity(member,'google'),sms=identity(creator,'phone')
  assert.equal((await login({...google,accessToken:'a.b.c'})).status,401)
  assert.equal((await login(sms,{...env,ENABLE_SMS:'false'})).status,401)
  assert.equal((await login(identity(member,'google',{},'password'))).status,401)
  assert.deepEqual(await (await login(google)).json(),{needsProfile:true})
  assert.equal((await login({...google,name:'Guest',role:'ADMIN'})).status,400)
  const a=await (await login({...google,name:'Mira',role:'NORMAL',premium:true})).json()
  assert.equal(a.role,'user')
  assert.equal(a.premium,false)
  const b=await (await login({...sms,name:'Arun',role:'CELEBRITY'})).json()
  assert.equal(b.role,'celebrity')
  const paid=await (await login({...identity(member,'google',{premium:true}),role:'CELEBRITY',name:'New'})).json()
  assert.equal(paid.name,'Mira')
  assert.equal(paid.premium,true)
  assert.equal(paid.role,'user')
  const relay=async(user,commands=[])=>(await request({token:user.token,cursor:0,commands},'relay',env)).json()
  const dial=[{event:'dial',data:{type:'video',creatorId:b.id}}]
  assert.equal((await relay(a,dial)).events[0].data,'Premium membership required')
  assert.equal((await relay(paid,dial)).events[0].event,'ringing')
  const incoming=(await relay(b)).events[0]
  assert.equal(incoming.event,'incoming')
  assert.equal((await relay(b,[{event:'accept',data:incoming.data.id}])).events.at(-1).event,'start')
  assert.equal((await relay(paid)).events.at(-1).event,'start')
  assert.equal((await login(identity(member,'google',{role:'SUPPORT'}))).status,200)
  assert.equal(conflict,false)
  const auto={...env,ENABLE_GOOGLE:'auto',ENABLE_SMS:'auto',ENABLE_GUEST_PREVIEW:'true'}
  const settings=async()=>await (await request({},'auth/config',auto)).json()
  assert.deepEqual(await settings(),{...config,guest:true,phone:false})
  assert.equal((await login(sms,auto)).status,401)
  assert.equal((await login(google,auto)).status,200)
  availability=()=>Response.json({external:{google:false,phone:true}})
  assert.deepEqual(await settings(),{...config,guest:true,google:false})
  assert.equal((await login(google,auto)).status,401)
  assert.equal((await login(sms,auto)).status,200)
  const guest=await (await login({method:'guest',name:'Viewer',role:'NORMAL',previewVip:true},auto)).json()
  assert.equal(guest.guest,true)
  const blocked=await relay(guest,dial)
  assert.equal(blocked.stars.length,0)
  assert.equal(blocked.events.at(-1).event,'failed')
  availability=()=>new Response(null,{status:503})
  assert.equal((await request({},'auth/config',{...auto,ENABLE_GUEST_PREVIEW:'false'})).status,503)
  assert.deepEqual(await settings(),{guest:true,google:false,phone:false})
  assert.equal((await login(sms,auto)).status,401)
  assert.equal((await request({token:guest.token,commands:[]},'relay',auto)).status,200)
})
