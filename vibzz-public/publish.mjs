import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const site='https://vibzz-connect.slateflask128.chatgpt.site'
const body=readFileSync('dist/web.json')
const digest=createHash('sha256').update(body).digest('hex')
const url=new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL)
url.searchParams.set('audience',site+'/api/releases/'+digest)
const identity=await fetch(url,{headers:{Authorization:'Bearer '+process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN},redirect:'error'})
assert.ok(identity.ok,'GitHub identity request failed '+identity.status)
const {value}=await identity.json()
const release=await fetch(site+'/api/releases',{
  method:'POST',headers:{Authorization:'Bearer '+value,'Content-Type':'application/json'},body,redirect:'error'
})
assert.ok(release.ok,'Publication failed '+release.status)
assert.equal((await release.json()).revision,process.env.GITHUB_SHA)
for (const [path,content] of Object.entries(JSON.parse(body))) {
  const check=await fetch(site+path+'?build='+process.env.GITHUB_SHA,{redirect:'error'})
  assert.equal(check.status,200)
  assert.equal(check.headers.get('x-vibzz-revision'),process.env.GITHUB_SHA)
  assert.ok((await check.text())===content,'Live file does not match '+path)
}
console.log('Verified all public assets at',site,'for',process.env.GITHUB_SHA)
