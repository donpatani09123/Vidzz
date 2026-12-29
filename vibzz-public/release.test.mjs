import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {generateKeyPair, SignJWT} from 'jose'
import {publish,serve} from './release.mjs'
import {createHash} from 'node:crypto'

test('only the authorized workflow can atomically publish the exact files it built',async t=>{
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  sql.exec(readFileSync('drizzle/0002_web_release.sql','utf8'))
  const db={prepare(query){
    const statement=sql.prepare(query)
    return {first:()=>statement.get(),bind:(...args)=>({
      first:()=>statement.get(...args),run:()=>({meta:statement.run(...args)})
    })}
  }}
  const {privateKey,publicKey}=await generateKeyPair('RS256')
  const url='https://vibzz-connect.slateflask128.chatgpt.site/api/releases'
  const files=JSON.parse(readFileSync('dist/web.json','utf8'))
  const body=JSON.stringify(files)
  const send=async (extras={},data=body,signed=data)=>{
    const payload={repository:'donpatani09123/Vidzz',repository_id:'1501648255',ref:'refs/heads/main',
      workflow_ref:'donpatani09123/Vidzz/.github/workflows/publish-site.yml@refs/heads/main',
      sha:'b'.repeat(40),run_number:'2',event_name:'push',...extras}
    const token=await new SignJWT(payload).setProtectedHeader({alg:'RS256'})
      .setIssuer('https://token.actions.githubusercontent.com').setIssuedAt().setExpirationTime('3m')
      .setAudience(url+'/'+createHash('sha256').update(signed).digest('hex')).sign(privateKey)
    return publish(new Request(url,{method:'POST',body:data,headers:{
      Authorization:'Bearer '+token,'Content-Length':String(Buffer.byteLength(data))}
    }),db,Object.keys(files),publicKey)
  }
  assert.equal(await (await serve(db,'/','fallback')).text(),'fallback')
  assert.equal((await publish(new Request(url,{method:'POST'}),db,[])).status,401)
  assert.equal((await send({repository_id:'1'})).status,403)
  assert.equal((await send({ref:'refs/heads/other'})).status,403)
  assert.equal((await send({event_name:'pull_request'})).status,403)
  assert.equal((await send({workflow_ref:'other'})).status,403)
  assert.equal((await send({},'{}',body)).status,401)
  assert.equal((await send({},'{}')).status,422)
  assert.equal((await send()).status,200)
  assert.equal((await send()).status,200)
  assert.equal((await send({sha:'a'.repeat(40),run_number:'1'})).status,409)
  for (const [path,content] of Object.entries(files)){
    const res=await serve(db,path,'fallback')
    assert.equal(res.headers.get('X-Vibzz-Revision'),'b'.repeat(40))
    assert.ok(await res.text()===content)
  }
})
