import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

// Export the pure wrapper so tests can exercise the deployment contract without
// generating lib or activating an installed plugin.
export function buildClientArtifact(source) {
  if(/^\s*import\b/m.test(source))throw Error('Client panel must remain self-contained');
  const panel=source.replace(/^export /gm,'');
  const before='window.__ModuleLoader__.load({id:"dsh-oom-manager",factory:(require)=>{const React=require("react");';
  const after=[
    'const Panel=createPanel(React);return {inject:["slots","locale","connection"],apply(ctx){',
    'ctx.effect(()=>ctx.locale.register("dsh-oom-manager",TRANSLATIONS),"dsh-oom-manager: locale dictionaries");',
    'const translate=ctx.locale.bind("dsh-oom-manager");',
    'const service={async call(method,payload={}){const result=await ctx.connection.rpc.call("/dsh-oom-manager",method,payload);if(!result||!result.ok){const e=new Error(result?.error?.message||"Host request failed");e.code=result?.error?.code||"E_RPC";throw e;}return result.value;}};',
    'ctx.slots.inject("settings.section",()=>ctx.slots.register({name:"settings.section",id:"dsh-oom-manager",order:35,label:()=>translate("title"),inject:()=>({service,hostLocale:ctx.locale,translate})},Panel));',
    '}};}});'
  ].join('\n');
  return [before,panel,after].join('\n');
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const artifact=buildClientArtifact(await readFile(path.join(root,'src/client/panel.mjs'),'utf8'));
  await mkdir(path.join(root,'lib'),{recursive:true});await writeFile(path.join(root,'lib/client.js'),artifact);console.log('Built lib/client.js ('+Buffer.byteLength(artifact)+' bytes)');
}
