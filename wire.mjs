const ascii = str => new TextEncoder().encode(str)
const b64 = raw => btoa(String.fromCharCode(...new Uint8Array(raw))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')
export async function makePair(raw = crypto.getRandomValues(new Uint8Array(32))) {
  if (raw.length !== 32) throw new Error('key')
  const salted = Uint8Array.from([...ascii('belsein-topic-v1'), ...raw])
  const topic = b64(await crypto.subtle.digest('SHA-256', salted))
  const key = await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt'])
  return {code:'belsein:1:'+b64(raw), key, topic}
}
export async function decode(key, text) {
  if (typeof text !== 'string' || text.length !== 72) return null
  try {
    const packet=Uint8Array.from(atob(text), c=>c.charCodeAt(0))
    const body = await crypto.subtle.decrypt({name:'AES-GCM',iv:packet.slice(0,12),additionalData:ascii('belsein:1:')},key,packet.slice(12))
    const data = new Uint8Array(body)
    const kind = ['','ring','end','missed','test'][data[0]]
    if (data.length !== 26 || !kind || ![1,2].includes(data[1])) return null
    const time = Number(new DataView(body).getBigUint64(2))
    const id = b64(data.slice(10))
    return {kind, time, id, phone:data[1]===1}
  } catch {return null}
}

export class Inbox {
  constructor(receipts=[]) {
    this.receipts = new Map(receipts)
    this.open = new Map()
  }
  accept(event, now=Date.now()) {
    if (!event) return false
    const {id,time,kind}=event
    const previous=this.receipts.get(id)
    const rank = {ring:1,end:2,missed:3,test:4}[kind]
    const age=now-time
    if (!rank || !Number.isSafeInteger(time) || age < -60000 || age>43200000 ||
        (kind==='ring' && age>45000) || (kind==='test' && age>120000) ||
        rank<=(previous?.rank??0)) return false
    this.receipts.set(id,{rank,time})
    if (kind==='end') this.open.delete(id)
    else this.open.set(id,event)
    this.prune(now)
    return true
  }
  prune(now=Date.now()) {
    for(const [id,value] of this.receipts) if (now-value.time>43260000) this.receipts.delete(id)
    for(const [id,item] of this.open) if(item.kind==='ring' && now-item.time>=60000) this.open.delete(id)
  }
}
