import {readFile,readdir,stat} from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');const errors=[];
async function walk(dir){const result=[];for(const entry of await readdir(dir,{withFileTypes:true})){if(['node_modules','.git','.local','.inspection'].includes(entry.name))continue;const p=path.join(dir,entry.name);if(entry.isDirectory())result.push(...await walk(p));else if(entry.isFile())result.push(p);}return result;}
const files=await walk(root);for(const f of files.filter(x=>x.endsWith('.mjs')||x.endsWith('/lib/client.js')||x.endsWith('\\lib\\client.js'))){const result=spawnSync(process.execPath,['--check',f],{encoding:'utf8',windowsHide:true,timeout:10000});if(result.status!==0)errors.push({file:path.relative(root,f),error:result.stderr});}
for(const relative of ['README.md','README.zh-CN.md','docs/需求文档.md','package.json','CHANGELOG.md','LICENSE','lib/client.js']){try{await stat(path.join(root,relative));}catch{errors.push({file:relative,error:'required deliverable absent'});}}
for(const f of files.filter(x=>x.endsWith('.md'))){const text=await readFile(f,'utf8');for(const m of text.matchAll(/\]\((?:<([^>]+)>|([^\s)]+))\)/g)){const target=m[1]||m[2];if(/^(?:https?:|mailto:|#)/.test(target))continue;const local=decodeURIComponent(target.split('#')[0]);if(!local)continue;try{await stat(path.resolve(path.dirname(f),local));}catch{errors.push({file:path.relative(root,f),error:'broken link '+target});}}}
const pkg=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));for(const p of Object.values(pkg.exports)){try{await stat(path.join(root,p));}catch{errors.push({file:p,error:'missing package export'});}}
if(errors.length){console.error(JSON.stringify({ok:false,errors},null,2));process.exitCode=1;}else console.log(JSON.stringify({ok:true,files:files.length,syntaxFiles:files.filter(x=>x.endsWith('.mjs')).length,scope:'syntax/package exports/document links; not a runtime test'}));
