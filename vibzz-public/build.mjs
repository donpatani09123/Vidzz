import { build } from 'esbuild'
import fs from 'node:fs'
const assets = Object.fromEntries(['index.html','bridge.js','live.js','friends.svg','auth.js','app.css'].map(file=>[file==='index.html'?'/':'/'+file,fs.readFileSync(file,'utf8')]))
const sdk=await build({
  stdin:{ contents:"export { AuthClient } from '@supabase/auth-js'",resolveDir:process.cwd() },
  bundle:true,write:false,format:'esm',platform:'browser',minify:true,target:'es2020'
})
assets['/supabase-auth.js']=sdk.outputFiles[0].text
fs.mkdirSync('dist/server',{recursive:true})
fs.writeFileSync('dist/web.json',JSON.stringify(assets))
await build({
  stdin:{contents:'const assets='+JSON.stringify(assets)+';\n'+fs.readFileSync('server.mjs','utf8'),resolveDir:process.cwd()},
  bundle:true,format:'esm',platform:'browser',target:'es2022',outfile:'dist/server/index.js'
})
