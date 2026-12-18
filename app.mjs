import {makePair,decode,Inbox} from './wire.mjs'
import {words,locales} from './words.mjs'

const $ = id=>document.getElementById(id)
const opt = navigator.languages?.map(l=>l.split('-')[0]).find(l=>locales.includes(l))
let lang=opt||'en', t=words(lang), box=new Inbox(), state='idle'
let pair=null, paired=false, persistent=false, channel=null, timeout, delay=1, active=0, queue=Promise.resolve()
const visible=new Map()
function render(){
  t=words(lang)
  document.documentElement.lang=lang
  $('locale').value=lang
  for (const elem of document.querySelectorAll('[data-t]')) elem.textContent=t[elem.dataset.t]
  $('status').className='status '+state
  $('status').textContent=t[state]
  $('title').textContent=paired?t.active:pair?t.pair:t.start
  $('info').textContent=paired?t.info:pair?'':t.about
  $('steps').hidden=!pair||paired
  $('qr').hidden=!pair||paired
  $('manual').hidden=!pair||paired
  $('device').hidden=!!pair&&!paired
  $('actions').hidden=!!pair
  $('controls').hidden=!pair
  $('notify').hidden=!paired||!('Notification' in window)
  if ('Notification' in window && Notification.permission==='granted'){
    $('notify').textContent=t.notified
    $('notify').disabled=true
  }
  $('privacy').href=lang==='en'?'privacy.html':'privacy-'+lang+'.html'
  drawFeed()
}
function drawFeed(){
  $('feed').replaceChildren()
  let title='CallGlance'
  for(const [id,event] of Array.from(box.open).reverse()){
    const item=document.createElement('article')
    item.className='alert'
    const icon=document.createElement('img')
    icon.src='mark.svg'
    icon.alt=''
    const text=document.createElement('div')
    const heading=document.createElement('strong')
    const meta=document.createElement('small')
    heading.textContent=event.kind==='test'?t.trial:t[event.kind]
    meta.textContent=(event.kind==='test'?'Android':event.phone?t.phone:'WhatsApp')+' · '+new Intl.DateTimeFormat(lang,{dateStyle:'short',timeStyle:'short'}).format(event.time)
    if(event.kind==='ring'||title==='CallGlance') title=heading.textContent+' · CallGlance'
    text.append(heading,meta)
    const close=document.createElement('button')
    close.type='button'
    close.setAttribute('aria-label',t.dismiss)
    close.textContent='×'
    close.onclick=()=>{box.open.delete(id);drawFeed()}
    item.append(icon,text,close)
    $('feed').append(item)
  }
  document.title=title
  for(const [id,n] of visible) if(!box.open.has(id)){n.close();visible.delete(id)}
}
function alertUser(e) {
  if(!('Notification' in window)||Notification.permission!=='granted'||e.kind==='end') return
  const heading=e.kind==='test'?t.trial:t[e.kind]
  try{
    const n=new Notification(heading,{body:'CallGlance · '+(e.kind==='test'?'Android':e.phone?t.phone:'WhatsApp'),
        icon:'mark.svg',tag:'callglance-'+e.id,requireInteraction:e.kind==='missed'})
    n.onclick=()=>{window.focus();n.close()}
    visible.set(e.id,n)
  }catch{ /* The visible alert in the tab remains available. */ }
}
function storage(mode,value) {
  return new Promise((resolve,reject)=>{
    if(!window.indexedDB) return reject(new Error('storage'))
    const open=indexedDB.open('callglance-v1',1)
    open.onupgradeneeded=()=>open.result.createObjectStore('devices')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result
      const txn=db.transaction('devices',mode==='read'?'readonly':'readwrite')
      const store=txn.objectStore('devices')
      const req=mode==='read'?store.get('pair'):mode==='forget'?store.delete('pair'):store.put(value,'pair')
      txn.oncomplete=()=>{db.close();resolve(req.result)}
      txn.onabort=()=>{db.close();reject(txn.error)}
    }
  })
}
function problem(message=t.error){$('notice').hidden=false;$('notice').textContent=message}
function qr(code) {
  const canvas=document.querySelector('canvas'), ctx=canvas.getContext('2d')
  ctx.clearRect(0,0,canvas.width,canvas.height)
  $('manual').open=false
  $('code').textContent=code?.split(':').pop()||''
  if(!code) return
  const matrix=window.qrcode(0,'M')
  matrix.addData(code,'Byte')
  matrix.make()
  const n=matrix.getModuleCount()
  canvas.width=canvas.height=(n+8)*10
  ctx.fillStyle='#fff'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.fillStyle='#103f38'
  for(let y=0;y<n;y++) for(let x=0;x<n;x++) if(matrix.isDark(y,x))ctx.fillRect((x+4)*10,(y+4)*10,10,10)
}
function connect(){
  clearTimeout(timeout)
  if(!pair) return
  const device=pair
  const previous=channel
  channel=null
  previous?.close()
  state='connecting'
  active=Date.now()
  render()
  const ws=new WebSocket('wss://ntfy.adminforge.de/'+device.topic+'/ws?since=12h')
  channel=ws
  ws.onmessage=({data})=>{
    if(ws!==channel||typeof data!=='string'||data.length>16384) return
    let frame
    try{frame=JSON.parse(data)}catch{return}
    if(frame?.topic!==device.topic)return
    active=Date.now()
    if(state!=='online'){delay=1;state='online';render()}
    if(frame.event!=='message')return
    queue=queue.then(async()=>{
      const event=await decode(device.key,frame.message)
      if(device!==pair||!box.accept(event))return
      if(!paired){paired=true;qr(null)}
      alertUser(event)
      render()
      if(persistent)await storage('save',{...device,receipts:Array.from(box.receipts)})
    }).catch(()=>problem())
  }
  ws.onclose=()=>{
    if(ws!==channel)return
    channel=null;state='offline';render()
    timeout=setTimeout(connect,delay*1000)
    delay=Math.min(45,2*delay)
  }
}
$('locale').onchange=e=>{lang=e.target.value;render()}
$('notify').onclick=async()=>{
  try{if(await Notification.requestPermission()!=='granted')problem(t.denied);render()}
  catch{problem(t.denied)}
}
$('create').onclick=async()=>{
  $('create').disabled=true
  try{
    $('notice').hidden=true
    const {code,key,topic}=await makePair()
    qr(code)
    pair={key,topic,created:Date.now()}
    persistent=$('remember').checked
    connect()
  }catch{problem()}
  finally{$('create').disabled=false}
}
$('reset').onclick=async()=>{
  if(!confirm(t.confirm))return
  clearTimeout(timeout)
  const old=channel
  channel=null
  old?.close()
  $('create').disabled=true
  pair=null;paired=false;box=new Inbox();state='idle';delay=1
  $('notice').hidden=true
  qr(null)
  render()
  if(persistent){
    try{await queue; await storage('forget')}catch{problem()}
  }
  persistent=false
  $('create').disabled=false
}
window.addEventListener('online',()=>{if(pair)connect()})
setInterval(()=>{
  if(!pair)return
  const size=box.open.size
  box.prune()
  if(size!==box.open.size)drawFeed()
  if(channel && Date.now()-active>(state==='online'?95000:20000))connect()
},3000)
render()
$('create').disabled=true
try{
  const saved=await storage('read')
  if(saved?.key && /^[a-zA-Z0-9_-]{43}$/.test(saved.topic)){
    box=new Inbox(saved.receipts)
    box.prune()
    persistent=true;paired=true
    pair={key:saved.key,topic:saved.topic,created:saved.created}
    connect()
  }
}catch{$('remember').disabled=true}
$('create').disabled=false
