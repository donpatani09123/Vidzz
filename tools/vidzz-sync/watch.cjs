// Run the installed copy under .git, never code loaded from a checked-out branch.
const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const gitExe = 'C:/Program Files/Git/cmd/git.exe'
const remote = 'git@github.com:donpatani09123/Vidzz.git'
const dir = '.git/vidzz-sync'
const pending = dir + '/pending'
const index = path.resolve(dir,'preview-index')
const operations = ['rebase-apply','rebase-merge','MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','BISECT_START','sequencer','index.lock']
let lastLog, previous, since, retryAt = 0

function log(message) {
  if (lastLog === message) return
  lastLog = message
  const file = dir + '/activity.log'
  if (fs.existsSync(file) && fs.statSync(file).size > 500000) fs.renameSync(file,file+'.old')
  fs.appendFileSync(file,new Date().toISOString()+' '+message+'\n')
}
function git(args, temp=false, input) {
  return execFileSync(gitExe,['--no-optional-locks','--literal-pathspecs',...args],{
    env:{...process.env,GIT_TERMINAL_PROMPT:'0',...(temp?{GIT_INDEX_FILE:index}:{})},
    input,encoding:'utf8',stdio:'pipe',windowsHide:true,timeout:45000,maxBuffer:12*1024*1024
  })
}
function eligible(name) {
  if (/^[.]/.test(name) || /(?:^|\/)(?:[.]|node_modules\/|dist\/|out\/|build\/|coverage\/|vendor\/|tmp\/|logs\/)/i.test(name)) return false
  if (/(?:credential|private[-_]?key|service[-_]?account|secrets?|password|google-services|GoogleService-Info|local\.properties|id_rsa|\.local\.|\.min\.|\.generated\.)/i.test(name)) return false
  if (/^(README\.md|CALLING\.md|package(?:-lock)?\.json|index\.html)$/.test(name)) return true
  return /^(?:backend|web|shared|mobile-android|mobile-ios|vibzz-public)\//.test(name) &&
    /\.(?:[cm]?[jt]sx?|html?|css|scss|svg|md|json|kt|kts|java|xml|swift|xcconfig|toml|sql|gradle|graphql|vue|svelte)$/i.test(name)
}
function sensitive(diff) {
  return diff.split('\n').some(line=>line.startsWith('+') && /-----BEGIN [A-Z ]*PRIVATE KEY-----|sb_secret_|github_pat_|gh[pousr]_[\w]{25,}|sk-[\w-]{24,}|AIza[\w-]{30,}|AKIA[A-Z0-9]{16}|GOCSPX-|eyJ[\w-]{20,}\.|(?:postgres(?:ql)?|https?|mongodb(?:\+srv)?):\/\/[^\s/]+:[^\s/]+@|(?:api[_-]?key|secret|auth[_-]?token|password|access[_-]?token|worker[_-]?token)["']?\s*[:=]\s*["'][^"'\s]{6,}["']/i.test(line))
}
function ready() {
  return !fs.existsSync(dir+'/PAUSE') && !operations.some(x=>fs.existsSync('.git/'+x)) &&
    git(['branch','--show-current']).trim()==='main' &&
    git(['remote','get-url','--push','--all','origin']).trim()===remote &&
    !git(['diff','--cached','--name-only','-z'])
}
function push(sha) {
  if (!ready() || git(['rev-parse','HEAD']).trim()!==sha) return
  try {
    git(['push','--no-follow-tags','origin',sha+':refs/heads/main'])
    fs.unlinkSync(pending)
    retryAt=0
    log('Pushed '+sha)
  } catch {
    retryAt=Date.now()+60000
    log('Push pending. Retrying in 60 seconds. Check SSH, network and remote history if this persists.')
  }
}
function tick() {
  if (!ready()) { previous=''; return log('Paused for branch, remote, staged edits, manual pause or Git operation') }
  const head=git(['rev-parse','HEAD']).trim()
  if (fs.existsSync(pending)) {
    const sha=fs.readFileSync(pending,'utf8').trim()
    if (sha===head) return push(sha)
    if (git(['rev-parse','origin/main']).trim()===head) fs.unlinkSync(pending)
    else return log('Paused because local history changed during a pending push')
  }
  if (head!==git(['rev-parse','origin/main']).trim()) return log('Paused for independent local or upstream commits')
  const files=[]
  for (const item of git(['status','--porcelain=v1','--no-renames','-z','-uall']).split('\0')) {
    const file=item.slice(3)
    if (!eligible(file) || ![' M',' D','??'].includes(item.slice(0,2))) continue
    const stat=fs.lstatSync(file,{throwIfNoEntry:false})
    if (stat && (!stat.isFile() || stat.size>1500000)) continue
    files.push([file,stat?.mtimeMs,stat?.size])
  }
  if (!files.length) {previous='';return log('Watching main')}
  if (files.length>100 || files.filter(f=>f[1]===undefined).length>10) return log('Large change paused for review')
  const signature=JSON.stringify([head,files])
  if (previous!==signature) {previous=signature; since=Date.now(); return log('Waiting for saves to settle')}
  if (Date.now()-since<15000) return
  git(['read-tree',head],true)
  const names=files.map(f=>f[0])
  git(['add','--',...names],true)
  const diff=['diff','--cached','--binary','--no-ext-diff','--no-textconv','--no-renames','--no-color',head]
  for (const file of names) {
    const patch=git([...diff,'--',file],true)
    if (sensitive(patch) || /^(?:GIT binary patch|new file mode 120000|new file mode 160000)/m.test(patch)) {
      git(['restore','--staged','--source='+head,'--',file],true)
      log('Excluded sensitive or binary change in '+file)
    }
  }
  const patch=git(diff,true)
  if (!patch.trim()) { since=Date.now()+45000;return log('No safe changes to publish') }
  const tree=git(['write-tree'],true).trim()
  if (!ready() || git(['rev-parse','HEAD']).trim()!==head) return
  git(['apply','--cached','--whitespace=nowarn','-'],false,patch)
  if (git(['write-tree']).trim()!==tree || git(['branch','--show-current']).trim()!=='main' ||
      git(['rev-parse','HEAD']).trim()!==head) return log('Concurrent Git edit. Review staged changes.')
  git(['commit','-m','Save Vidzz project updates '+new Date().toISOString()])
  const sha=git(['rev-parse','HEAD']).trim()
  if (git(['rev-parse','HEAD^']).trim()!==head || git(['rev-parse','HEAD^{tree}']).trim()!==tree) return log('Commit changed. Review locally.')
  fs.writeFileSync(pending,sha)
  previous=''
  log('Committed '+sha)
  push(sha)
}
if (require.main===module) {
  if (path.resolve(__dirname)!==path.resolve(dir)) throw Error('Run the installed local copy')
  log('Started Vidzz sync')
  function poll() {
    try { if (Date.now()>=retryAt) tick() }
    catch {log('Git or filesystem unavailable. Retrying.');retryAt=Date.now()+30000}
    setTimeout(poll,5000)
  }
  poll()
}
module.exports={eligible,sensitive}
