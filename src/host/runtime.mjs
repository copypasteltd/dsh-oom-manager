import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import { randomUUID, createHash } from 'node:crypto';
import { isMainThread, threadId } from 'node:worker_threads';
const safe = value => Number.isFinite(value)&&value>=0 ? value : null;
export function detectOldSpace(args=process.execArgv) {
  const found=[];
  for(let i=0;i<args.length;i++){const a=args[i];const match=/^--max[-_]old[-_]space[-_]size(?:=(\d+))?$/.exec(a);if(!match)continue;const n=Number(match[1]??args[++i]);if(Number.isSafeInteger(n)&&n>0)found.push(n);}
  return found.at(-1)??null;
}
export class RuntimeInspector {
  constructor({processObject=process,v8Object=v8,osObject=os,clock=()=>Date.now(),thread={isMainThread,threadId},launchIdentity=null}={}) {
    Object.assign(this,{proc:processObject,v8:v8Object,os:osObject,clock,thread,launchIdentity});this.id=randomUUID();this.sequence=0;
    this.started=new Date(this.clock()-this.proc.uptime()*1000).toISOString();
    this.scope=createHash('sha256').update([this.id,this.proc.pid,this.started,thread.threadId].join(':')).digest('hex').slice(0,32);
  }
  sample(){
    const begin=performance.now(),missingReasons={};let m={},h={};
    try{m=this.proc.memoryUsage();}catch{missingReasons.memoryUsage='unavailable';}
    try{h=this.v8.getHeapStatistics();}catch{missingReasons.heapSizeLimitBytes='unavailable';}
    let total=null,free=null;try{total=safe(this.os.totalmem());free=safe(this.os.freemem());}catch{missingReasons.systemMemory='unavailable';}
    const extra={};for(const name of ['constrainedMemory','availableMemory']){try{const n=this.proc[name]?.();extra[name+'Bytes']=n===0&&name==='constrainedMemory'?null:safe(n);}catch{extra[name+'Bytes']=null;}}
    for(const key of ['privateCommitBytes','systemCommitBytes','systemCommitLimitBytes'])missingReasons[key]='No OS-specific provider configured';
    const sampledAt=new Date(this.clock()).toISOString();
    return {sequence:++this.sequence,sampledAt,durationMs:Math.round((performance.now()-begin)*1000)/1000,validity:safe(h.heap_size_limit)!==null&&safe(m.heapUsed)!==null?'valid':'unavailable',heapUsedBytes:safe(m.heapUsed),heapTotalBytes:safe(m.heapTotal),heapSizeLimitBytes:safe(h.heap_size_limit),rssBytes:safe(m.rss),externalBytes:safe(m.external),arrayBuffersBytes:safe(m.arrayBuffers),privateCommitBytes:null,systemAvailableBytes:free,systemTotalBytes:total,systemCommitBytes:null,systemCommitLimitBytes:null,...extra,missingReasons,provenance:{scope:this.thread.isMainThread?'host-main-isolate':'host-worker',source:'in-process node:process + node:v8 + node:os'}};
  }
  describe(){const p=this.proc;const vars=p.config?.variables??{};const flag=n=>vars[n]===undefined?null:vars[n]===1||vars[n]===true;return {host:{hostRunId:this.launchIdentity?.hostRunId??null,diagnosticInstanceId:this.id,pid:p.pid,processStartTime:this.started,uptimeSeconds:p.uptime(),threadId:this.thread.threadId,isMainThread:this.thread.isMainThread,engine:p.versions?.electron?'electron-node':p.versions?.node?'node':'unknown',nodeVersion:p.versions?.node??null,v8Version:p.versions?.v8??null,electronVersion:p.versions?.electron??null,platform:p.platform,arch:p.arch,executableLabel:path.basename(p.execPath||'unknown'),runtimeFingerprint:this.launchIdentity?.runtimeDigest??null},buildFlags:{pointerCompression:flag('v8_enable_pointer_compression'),sharedCage:flag('v8_enable_pointer_compression_shared_cage'),v8Sandbox:flag('v8_enable_sandbox')},requestedOldSpaceMiB:detectOldSpace(p.execArgv),historyScopeKey:this.scope};}
}
export class BoundedHistory {
  constructor(maxSamples=720,byteCap=1048576){this.maxSamples=maxSamples;this.byteCap=byteCap;this.rows=[];this.bytes=0;}
  add(sample){const s=structuredClone(sample);const bytes=Buffer.byteLength(JSON.stringify(s));if(bytes>this.byteCap)return false;this.rows.push({sample:s,bytes});this.bytes+=bytes;this.trim();return true;}
  trim(){while(this.rows.length>this.maxSamples||this.bytes>this.byteCap){this.bytes-=this.rows.shift().bytes;}}
  configure(maxSamples){this.maxSamples=maxSamples;this.trim();}
  get(after=0,limit=720){return this.rows.filter(x=>x.sample.sequence>after).slice(-limit).map(x=>structuredClone(x.sample));}
}
export class PressureRules {
  constructor(config){this.configure(config);}
  configure(config){this.config=config;this.warning=0;this.critical=0;this.clear=0;this.system=0;this.level='normal';}
  observe(s){if(s.validity!=='valid'||!s.heapSizeLimitBytes||s.heapUsedBytes===null)return {level:'unknown',reason:'sample-unavailable',ratio:null};const ratio=s.heapUsedBytes/s.heapSizeLimitBytes*100;this.warning=ratio>=this.config.warningPercent?this.warning+1:0;this.critical=ratio>=this.config.criticalPercent?this.critical+1:0;this.clear=ratio<this.config.warningPercent-5?this.clear+1:0;if(this.critical>=2)this.level='critical';else if(this.warning>=3&&this.level!=='critical')this.level='warning';else if(this.clear>=3)this.level='normal';const low=s.systemTotalBytes>0&&s.systemAvailableBytes!==null&&s.systemAvailableBytes/s.systemTotalBytes<.1;this.system=low?this.system+1:0;return {level:this.level,ratio,reason:this.level==='normal'?'within-observed-isolate-budget':'js-heap-pressure',systemPressure:this.system>=3,clearPercent:this.config.warningPercent-5,notALeakDiagnosis:true};}
}
