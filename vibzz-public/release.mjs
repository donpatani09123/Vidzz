import {createRemoteJWKSet, jwtVerify} from 'jose'

const issuer='https://token.actions.githubusercontent.com'
const keys=createRemoteJWKSet(new URL(issuer+'/.well-known/jwks'))
const repo='donpatani09123/Vidzz'
const ref='refs/heads/main'
const workflow=repo+'/.github/workflows/publish-site.yml@'+ref
const site='https://vibzz-connect.slateflask128.chatgpt.site'
const maxBytes=1_500_000

// Only the tested public assets go into D1. No executable Worker code, SQL or settings.
export async function publish(request,db,required,verifyKeys=keys) {
  const fail=status=>new Response(null,{status})
  if (request.method!=='POST') return fail(405)
  const match=/^Bearer ([\w.-]{1,12000})$/.exec(request.headers.get('authorization')||'')
  if (!match) return fail(401)
  if (!(Number(request.headers.get('content-length'))>0 && Number(request.headers.get('content-length'))<=maxBytes)) return fail(413)
  const bytes=await request.arrayBuffer()
  if (bytes.byteLength>maxBytes) return fail(413)
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
  let claims
  try {
    const checked=await jwtVerify(match[1],verifyKeys,{
      issuer,audience:site+'/api/releases/'+digest,algorithms:['RS256'],maxTokenAge:'6m',requiredClaims:['exp','iat']
    })
    claims=checked.payload
  } catch { return fail(401) }
  const run=Number(claims.run_number)
  if (claims.repository_id!=='1501648255' || claims.repository!==repo ||
    claims.ref!==ref || claims.workflow_ref!==workflow ||
    !['push','workflow_dispatch'].includes(claims.event_name) ||
    !/^[0-9a-f]{40}$/.test(claims.sha) || !Number.isSafeInteger(run) || run<1) return fail(403)
  let files
  const body=new TextDecoder().decode(bytes)
  try { files=JSON.parse(body) } catch { return fail(400) }
  if (!files || typeof files!=='object' || Array.isArray(files) ||
      !required.every(k=>typeof files[k]==='string' && files[k].trim()) ||
      Object.keys(files).some(k=>!required.includes(k))) return fail(422)
  // Atomic compare-and-swap also keeps an old workflow rerun from reverting production.
  const result=await db.prepare(`INSERT INTO web_release(id,run,revision,files) VALUES(1,?,?,?)
    ON CONFLICT(id) DO UPDATE SET run=excluded.run,revision=excluded.revision,files=excluded.files
    WHERE excluded.run>web_release.run`).bind(run,claims.sha,body).run()
  if (!result.meta.changes) {
    const live=await db.prepare('SELECT revision FROM web_release WHERE id=1').first()
    if (live?.revision!==claims.sha) return fail(409)
  }
  return Response.json({revision:claims.sha})
}

export async function serve(db,path,fallback) {
  let row
  try {
    row=await db.prepare('SELECT revision,json_extract(files,?) as content FROM web_release WHERE id=1')
      .bind('$."'+path+'"').first()
  } catch { console.error('Release store unavailable') }
  return new Response(row?.content??fallback,{headers:{
    'Content-Type':path==='/'?'text/html; charset=utf-8':path.endsWith('.css')?'text/css':path.endsWith('.svg')?'image/svg+xml':'text/javascript; charset=utf-8',
    'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin',
    'X-Vibzz-Revision':row?.revision??'bundled'}})
}
