import fs from 'node:fs/promises';import path from 'node:path';import {fileURLToPath}from 'node:url';import {execFileSync}from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const script=await fs.readFile(path.join(root,'tests/native/process-status.ps1'),'utf8');
const text=execFileSync('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{cwd:root,encoding:'utf8',windowsHide:true}).trim();
const data=text?JSON.parse(text):[];const rows=Array.isArray(data)?data:[data];
const result={at:new Date().toISOString(),processes:rows};
await fs.writeFile(path.join(root,'.local/native-acceptance/process-status.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
