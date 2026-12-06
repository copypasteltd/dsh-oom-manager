import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {releasePolicy} from './release-policy.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const directory=path.join(root,'.local','release');
const source=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
const policy=releasePolicy(source.version);
const expectedName=source.name+'-'+source.version+'.tgz';
const packed=JSON.parse(await fs.readFile(path.join(directory,'pack.json'),'utf8'));
const pack=Array.isArray(packed)?packed[0]:packed;
if(pack.name!==source.name||pack.version!==source.version||path.basename(pack.filename)!==expectedName)throw Error('Packed identity differs from release');
if(process.env.GITHUB_REF_TYPE==='tag'&&process.env.GITHUB_REF_NAME!=='v'+source.version)throw Error('Tag/version mismatch');
const archive=await fs.readFile(path.join(directory,expectedName));
const tar=gunzipSync(archive,{maxOutputLength:64*1024*1024});
const members=new Map();let paxPath=null;
function extendedPath(data){
 let position=0,value=null;
 while(position<data.length){const space=data.indexOf(32,position);if(space<0)throw Error('Malformed PAX record');const length=Number(data.subarray(position,space).toString('ascii'));if(!Number.isSafeInteger(length)||length<=space-position+1||position+length>data.length)throw Error('Malformed PAX length');const record=data.subarray(space+1,position+length-1).toString('utf8');if(record.startsWith('path='))value=record.slice(5);position+=length;}
 return value;
}
for(let offset=0;offset+512<=tar.length;){
 const header=tar.subarray(offset,offset+512);if(header.every(b=>b===0))break;
 const text=(start,size)=>header.subarray(start,start+size).toString('utf8').replace(/\0.*$/s,'');
 const name=text(0,100),prefix=text(345,155);let full=prefix?prefix+'/'+name:name;
 const size=parseInt(text(124,12).trim()||'0',8),type=text(156,1);
 if(!Number.isSafeInteger(size)||size<0||offset+512+size>tar.length)throw Error('Invalid archive member length');
 if(!['','0','5','x'].includes(type))throw Error('Unsupported archive member type '+type);
 if(type==='x')paxPath=extendedPath(tar.subarray(offset+512,offset+512+size));
 else{if(paxPath){full=paxPath;paxPath=null;}if(members.has(full.slice(8)))throw Error('Duplicate archive member');}
 if((type===''||type==='0')&&(!full.startsWith('package/')||full.split('/').some(s=>s==='..')||/(^|\/)(node_modules|[.]local|[.]env|[.]git)(\/|$)/.test(full)))throw Error('Private or unsafe archive path '+full);
 if(type===''||type==='0')members.set(full.slice(8),tar.subarray(offset+512,offset+512+size));
 offset+=512+Math.ceil(size/512)*512;
}
for(const name of ['package.json','lib/client.js','src/host/index.mjs','src/client/panel.mjs','cordis.patch.yml','README.md','README.zh-CN.md','CHANGELOG.md','LICENSE','compatibility/supported.json'])if(!members.has(name))throw Error('Missing release member '+name);
const manifest=JSON.parse(members.get('package.json').toString('utf8'));
if(manifest.name!==source.name||manifest.version!==source.version)throw Error('Archive manifest identity mismatch');
for(const name of ['lib/client.js','src/host/index.mjs','src/client/panel.mjs','cordis.patch.yml'])if(!(await fs.readFile(path.join(root,name))).equals(members.get(name)))throw Error('Packed source mismatch '+name);
const scratch=await fs.mkdtemp(path.join(os.tmpdir(),'dsh-oom-release-'));
try{
 await fs.writeFile(path.join(scratch,'package.json'),JSON.stringify({name:'dsh-oom-release-verification',private:true,type:'module'}));
 const cli=process.env.DSH_PNPM_CLI;
 const args=['--dir',scratch,'add','file:'+path.join(directory,expectedName).replaceAll('\\','/'),'--offline','--ignore-scripts','--ignore-workspace','--prod','--store-dir',path.join(scratch,'store'),'--config.manage-package-manager-versions=false','--config.package-manager-strict=false'];
 const child=cli?spawnSync(process.execPath,[cli,...args],{encoding:'utf8',windowsHide:true,timeout:45000,env:{...process.env,CI:'true',COREPACK_ENABLE_NETWORK:'0',npm_config_update_notifier:'false'}}):spawnSync(process.platform==='win32'?'pnpm.cmd':'pnpm',args,{encoding:'utf8',windowsHide:true,timeout:45000,shell:process.platform==='win32',env:{...process.env,CI:'true',COREPACK_ENABLE_NETWORK:'0',npm_config_update_notifier:'false'}});
 if(child.status!==0)throw Error('Offline archive install failed: '+(child.error?.message||child.stderr||child.stdout));
 const installed=createRequire(path.join(scratch,'package.json'));
 const pkg=JSON.parse(await fs.readFile(installed.resolve(source.name+'/package.json'),'utf8'));
 if(pkg.version!==source.version||pkg.name!==source.name)throw Error('Installed package identity mismatch');
 const host=await import(pathToFileURL(installed.resolve(source.name)).href);if(host.name!==source.name||typeof host.apply!=='function')throw Error('Host export failed');
 for(const sub of ['/client','/cordis.patch.yml'])if(!(await fs.readFile(installed.resolve(source.name+sub))).equals(members.get(sub==='/client'?'lib/client.js':'cordis.patch.yml')))throw Error('Installed export mismatch');
}finally{await fs.rm(scratch,{recursive:true,force:true});}
const sha256=createHash('sha256').update(archive).digest('hex');
const git=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:5000});if(git.status!==0)throw Error('Cannot bind release source commit');
const release={schemaVersion:1,name:source.name,version:source.version,tag:policy.tag,channel:policy.channel,prerelease:policy.prerelease,sourceCommit:git.stdout.trim(),builtAt:new Date().toISOString(),buildNode:process.version,buildPlatform:process.platform,archive:{filename:expectedName,bytes:archive.length,sha256,files:members.size},checks:{archiveIdentity:true,requiredMembers:true,noPrivatePaths:true,sourceExportsMatch:true,offlineTarballInstall:true,installedHostImport:true,installedClientAndPatchMatch:true},scope:'Release archive verification only; current Desktop installation and native-theme evidence are separately retained in the repository.',limitations:['Release channel does not expand verified compatibility. No blanket Linux/macOS Desktop acceptance claim.','Launcher mutations require the exact supported optional adapter; installing this plugin does not modify the launcher.']};
await fs.writeFile(path.join(directory,'SHA256SUMS.txt'),sha256+'  '+expectedName+'\n');
await fs.writeFile(path.join(directory,'release-manifest.json'),JSON.stringify(release,null,2)+'\n');
console.log(JSON.stringify(release));
