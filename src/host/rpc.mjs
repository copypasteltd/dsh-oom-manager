import {publicError,OomError} from '../shared/errors.mjs';
const METHODS=new Set(['inspect','history','capabilities','crashes','getMonitoringConfig','updateMonitoringConfig','getDraft','saveDraft','plan','apply','prepareRestart','status','cancel','exportPreview']);
export function registerPluginRpc(ctx,service,{channel='/dsh-oom-manager'}={}) {
  const connection=ctx.connection,webServer=ctx.webServer;
  if(typeof connection.admit!=='function'||typeof webServer.register!=='function')throw new OomError('E_ADAPTER_UNSUPPORTED','This Host does not expose the required authenticated HTTP admission interface');
  const ownerPeerId=connection.browserPeer?.id;
  const send=(res,status,value)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(value));};
  return webServer.register({kind:'prefix',path:channel,handler:async(req,res)=>{
    const admission=connection.admit(req);
    if('rejection' in admission){res.writeHead(admission.rejection);res.end(admission.rejection===401?'unauthorized':'forbidden');return;}
    let rpcId='invalid';
    try{
      const url=new URL(req.url,'http://dsh.invalid');const method=url.pathname.slice(channel.length+1);
      if(req.method!=='POST'||!url.pathname.startsWith(channel+'/')||!METHODS.has(method)){res.writeHead(404);res.end();return;}
      if((req.headers['content-type']||'').split(';')[0].trim().toLowerCase()!=='application/json'){res.writeHead(415);res.end();return;}
      let length=0;const parts=[];for await(const part of req){length+=part.length;if(length>16384){send(res,413,{error:'request too large'});return;}parts.push(part);}
      let body;try{body=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new OomError('E_INPUT','Request must be JSON');}
      if(!body||body.type!=='client-request'||typeof body.rpcId!=='string'||body.rpcId.length>128||body.method!==method||Object.keys(body).some(k=>!['type','rpcId','method','payload'].includes(k)))throw new OomError('E_INPUT','Invalid Connection RPC envelope');
      rpcId=body.rpcId;const peer=admission.peer;const owner=peer?.principal?.kind==='owner';
      const value=await service.dispatch(method,body.payload??{},{canRead:owner,canConfigure:owner&&typeof ownerPeerId==='string'&&peer.id===ownerPeerId,ownerId:peer?.id??'unknown'},peer?.signal);
      send(res,200,{type:'server-response',rpcId,result:{ok:true,value}});
    }catch(error){send(res,200,{type:'server-response',rpcId,result:{ok:false,error:{...publicError(error),details:{}}}});}
  }});
}
