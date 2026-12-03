import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
const exec=promisify(execFile);
test('Electron hashes physical ASAR bytes while retaining virtual member access',async t=>{
 if(process.platform!=='win32'){t.skip('Windows Electron carrier regression');return;}
 const resources=process.env.DSH_RC5_RESOURCES||process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'Programs','DeepSeek Harness','resources');
 const executable=resources&&path.resolve(resources,'..','DeepSeek Harness.exe');
 if(!executable){t.skip('Electron carrier absent');return;}
 try{await fs.stat(executable);}catch(e){if(e.code==='ENOENT'){t.skip('Electron carrier absent');return;}throw e;}
 const archive=path.join(resources,'app.asar');const bytes=await fs.readFile(archive);const expected=createHash('sha256').update(bytes).digest('hex');
 const module=pathToFileURL(path.resolve('integration/desktop/launch.mjs')).href;
 const code='import {hashFile} from '+JSON.stringify(module)+';import fs from "node:fs/promises";console.log(JSON.stringify({electron:process.versions.electron,archiveHash:await hashFile('+JSON.stringify(archive)+'),member:JSON.parse(await fs.readFile('+JSON.stringify(path.join(archive,'package.json'))+',"utf8")).name}));';
 const {stdout}=await exec(executable,['--input-type=module','-e',code],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,timeout:15000,maxBuffer:10240});const result=JSON.parse(stdout.trim());assert(result.electron);assert.equal(result.archiveHash,expected);assert(result.member);
});
