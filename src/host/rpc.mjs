import {isIP} from 'node:net';
import {publicError,OomError} from '../shared/errors.mjs';
const METHODS=new Set(['inspect','history','capabilities','crashes','getMonitoringConfig','updateMonitoringConfig','getDraft','saveDraft','plan','apply','prepareRestart','status','cancel','exportPreview']);
const FORWARDED=/^(forwarded|x-forwarded(?:-.+)?|x-real-ip)$/i;
export function isLoopbackAddress(value) {
  if(typeof value!=='string')return false;
  const address=value.toLowerCase();
  if(isIP(address)===4)return address.startsWith('127.');
  if(address==='::1')return true;
  if(address.startsWith('::ffff:')){const mapped=address.slice(7);return isIP(mapped)===4&&mapped.startsWith('127.');}
  return false;
}
/** Only a direct loopback owner can change plugin configuration. Never infer locality from Peer IDs. */
export function localConfigurationAccess(req,peer,{host,port,allowsRemoteAuthorities}={}) {
  if(peer?.principal?.kind!=='owner'||peer?.signal?.aborted||allowsRemoteAuthorities!==false||!isLoopbackAddress(host)||!isLoopbackAddress(req.socket?.remoteAddress))return false;
  if(Object.keys(req.headers??{}).some(key=>FORWARDED.test(key)))return false;
  const header=req.headers?.host;
  if(typeof header!=='string'||!/^[A-Za-z0-9.:[\]-]+$/.test(header))return false;
  try {
    const authority=new URL('http://'+header);
    const hostname=authority.hostname.replace(/^\[|\]$/g,'');
    const suppliedHost=header.startsWith('[')?header.slice(1,header.indexOf(']')):header.split(':')[0];
    if(!isLoopbackAddress(suppliedHost)||!isLoopbackAddress(hostname)||authority.username||authority.password||authority.pathname!=='/'||authority.search||authority.hash)return false;
    return Number(authority.port||80)===port;
  }catch{return false;}
}
export function registerPluginRpc(ctx,service,{channel='/dsh-oom-manager'}={}) {
  const connection=ctx.connection,webServer=ctx.webServer;
  if(typeof webServer.register!=='function'||typeof connection.allowsRemoteAuthorities!=='boolean')throw new OomError('E_ADAPTER_UNSUPPORTED','This Host does not expose the required authenticated route contract');
  const send=(res,status,value)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(value));};
  return webServer.register({kind:'prefix',path:channel,auth:'required',handler:async(req,res,peer)=>{
    let rpcId='invalid';
    try {
      const url=new URL(req.url,'http://dsh.invalid');const method=url.pathname.slice(channel.length+1);
      if(req.method!=='POST'||!url.pathname.startsWith(channel+'/')||!METHODS.has(method)){res.writeHead(404,{'cache-control':'no-store'});res.end();return;}
      if((req.headers['content-type']||'').split(';')[0].trim().toLowerCase()!=='application/json'){res.writeHead(415,{'cache-control':'no-store'});res.end();return;}
      if(peer?.principal?.kind!=='owner'||peer?.signal?.aborted){res.writeHead(403,{'cache-control':'no-store'});res.end('forbidden');return;}
      let length=0;const parts=[];for await(const part of req){length+=part.length;if(length>16384){send(res,413,{error:'request too large'});return;}parts.push(part);}
      if(peer.signal?.aborted)throw new OomError('E_ABORTED','Authenticated peer was disposed');
      let body;try{body=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new OomError('E_INPUT','Request must be JSON');}
      if(!body||body.type!=='client-request'||typeof body.rpcId!=='string'||body.rpcId.length>128||body.method!==method||Object.keys(body).some(k=>!['type','rpcId','method','payload'].includes(k)))throw new OomError('E_INPUT','Invalid Connection RPC envelope');
      rpcId=body.rpcId;
      const canConfigure=localConfigurationAccess(req,peer,{host:webServer.host,port:webServer.port,allowsRemoteAuthorities:connection.allowsRemoteAuthorities});
      const value=await service.dispatch(method,body.payload??{},{canRead:true,canConfigure,ownerId:peer.id},peer.signal);
      send(res,200,{type:'server-response',rpcId,result:{ok:true,value}});
    }catch(error){if(!res.writableEnded)send(res,200,{type:'server-response',rpcId,result:{ok:false,error:{...publicError(error),details:{}}}});}
  }});
}
