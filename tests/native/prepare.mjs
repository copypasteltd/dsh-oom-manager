import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashFile } from '../../integration/desktop/launch.mjs';
import { digest } from '../../integration/desktop/protocol.mjs';
import { SHELL_MODULES, SUPPORTED_BUILD } from '../../integration/desktop/supported-build.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const scratch=path.join(root,'.local/native-acceptance');
const preflight=JSON.parse(await fs.readFile(path.join(scratch,'preflight.json'),'utf8'));
const install=path.dirname(preflight.executable), appRoot=path.join(scratch,'electron');
await fs.mkdir(appRoot,{recursive:true});
for(const item of await fs.readdir(install,{withFileTypes:true}))if(item.isFile()&&!/Uninstall|COPYING|LICENSE/i.test(item.name))await fs.copyFile(path.join(install,item.name),path.join(appRoot,item.name));
await fs.cp(path.join(install,'locales'),path.join(appRoot,'locales'),{recursive:true});
const resources=path.join(appRoot,'resources'),appDir=path.join(resources,'app'),moduleDirectory=path.join(resources,'oom-manager-bridge');
for(const d of [appDir,moduleDirectory,path.join(scratch,'state'),path.join(scratch,'userData'),path.join(scratch,'home'),path.join(scratch,'appdata'),path.join(scratch,'localappdata'),path.join(scratch,'temp'),path.join(scratch,'profile/node_modules'),path.join(scratch,'primary'),path.join(scratch,'static')])await fs.mkdir(d,{recursive:true});
const modules={};for(const name of SHELL_MODULES){const source=path.join(root,'integration/desktop',name);await fs.copyFile(source,path.join(moduleDirectory,name));modules[name]=await hashFile(source);}
const resourceDigests={};for(const name of ['runtime/node/node.exe','runtime/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js','runtime/dsh/package.json','runtime/primary-runtime/dependencies/pnpm/bin/pnpm.mjs','runtime/host-bin/node','runtime/host-bin/node.cmd']){const dest=path.join(resources,name);await fs.mkdir(path.dirname(dest),{recursive:true});await fs.copyFile(path.join(install,'resources',name),dest);if(name!=='runtime/node/node.exe')resourceDigests[dest]=await hashFile(dest);}
const config={root,scratch,preflight,appRoot,resources,appDir,moduleDirectory,executable:path.join(appRoot,'DeepSeek Harness.exe'),nodeExecutable:path.join(resources,'runtime/node/node.exe'),resourceDigests};
if(await hashFile(config.executable)!==preflight.executableSha256)throw Error('Copied Electron identity changed');
for(const name of ['package.json','main.cjs'])await fs.writeFile(path.join(appDir,name),name==='package.json'?JSON.stringify({name:'dsh-oom-native-acceptance',version:'0.0.0-test',main:'main.cjs'}):"require("+JSON.stringify(path.join(root,'tests/native/electron-main.cjs'))+");\n");
const files={};let offset=0;const bodies=[];for(const name of ['package.json','main.cjs']){const body=await fs.readFile(path.join(appDir,name));files[name]={size:body.length,offset:String(offset)};offset+=body.length;bodies.push(body);}
const json=Buffer.from(JSON.stringify({files}));const headerSize=Math.ceil((8+json.length)/4)*4;const prefix=Buffer.alloc(8+headerSize);prefix.writeUInt32LE(4,0);prefix.writeUInt32LE(headerSize,4);prefix.writeUInt32LE(headerSize-4,8);prefix.writeUInt32LE(json.length,12);json.copy(prefix,16);
await fs.writeFile(path.join(resources,'app.asar'),Buffer.concat([prefix,...bodies]));
const metadata={schemaVersion:1,adapterId:SUPPORTED_BUILD.adapterId,baseline:{...SUPPORTED_BUILD},patchedMainSha256:await hashFile(path.join(appDir,'main.cjs')),patchedArchiveSha256:await hashFile(path.join(resources,'app.asar')),moduleDigests:modules,testHarness:true,disclosure:'Own minimal test app archive and manifest, not an installed production patch'};
await fs.writeFile(path.join(moduleDirectory,'installed-manifest.json'),JSON.stringify(metadata,null,2));
const runtimeDigests={'packaged-node':await hashFile(config.nodeExecutable),'packaged-electron':await hashFile(config.executable)};
const generation=digest({adapterId:SUPPORTED_BUILD.adapterId,archive:metadata.patchedArchiveSha256,runtimeDigests,resourceDigests,modules,profile:path.join(scratch,'userData')});
config.generation=generation;config.metadataDigest=digest(metadata);
await fs.writeFile(path.join(scratch,'harness.json'),JSON.stringify(config,null,2));
await fs.writeFile(path.join(scratch,'userData/oom-launch.v1.json'),JSON.stringify({schemaVersion:1,generation,revision:0,runtimeId:'packaged-node',oldSpace:{mode:'explicit',limitMiB:512}})+'\n');
const profile=path.join(scratch,'profile');await fs.writeFile(path.join(profile,'package.json'),JSON.stringify({name:'isolated-native-acceptance-profile',private:true,dsh:{profile:{bundles:[]}}}));
try{await fs.symlink(root,path.join(profile,'node_modules/dsh-oom-manager'),'junction');}catch(e){if(e.code!=='EEXIST')throw e;}
await fs.writeFile(path.join(profile,'test-credentials.yaml'),'version: 1\nrefs: {}\n');
await fs.writeFile(path.join(scratch,'static/index.html'),'<!doctype html><title>Isolated native test Host</title><main>Isolated Host, no production profile or providers.</main>');
const q=JSON.stringify;await fs.writeFile(path.join(profile,'cordis.patch.yml'),['- insert:','    - id: credentials',"      name: '@deepseek-ai/dsh-credentials-local'",'      config:','        path: '+q(path.join(profile,'test-credentials.yaml')),'        watch: false','    - id: webserver',"      name: '@deepseek-ai/dsh-host-webserver'",'      config:',"        host: '127.0.0.1'",'        port: 0','        compression: none','    - id: connection',"      name: '@deepseek-ai/dsh-client-connection'",'      config:','        trustedHosts: []','    - id: frontend-static',"      name: '@deepseek-ai/dsh-host-frontend-static'",'      config:','        distIndex: '+q(path.join(scratch,'static/index.html')),'    - id: dsh-oom-manager','      name: dsh-oom-manager','      config:','        stateDirectory: '+q(path.join(scratch,'state')),'        logDirectory: '+q(path.join(scratch,'logs')),''].join('\n'));
console.log(JSON.stringify({prepared:true,executableSha256:runtimeDigests['packaged-electron'],nodeSha256:runtimeDigests['packaged-node'],generation,testHarness:true}));
