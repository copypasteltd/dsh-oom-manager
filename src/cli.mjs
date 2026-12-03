#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {RuntimeInspector} from './host/runtime.mjs';
import {readCrashes,sanitizeDiagnostic} from './host/diagnostics.mjs';
import {publicError} from './shared/errors.mjs';
const help='DSH OOM Manager\n\nUsage (Node 24+):\n  dsh-oom-manager inspect\n  dsh-oom-manager crashes --log-directory <absolute-path>\n  dsh-oom-manager help\n\ninspect reports THIS CLI process. Use Settings > Plugins > Runtime & memory for the real DSH Host.\nRuntime/heap changes require a supported Desktop bridge and native confirmation.\nNo command modifies an installation, profile or runtime automatically.\n';
try{
  if(Number(process.versions.node.split('.')[0])<24)throw Object.assign(new Error('Node 24 or newer is required'),{code:'E_NODE_VERSION'});
  const {values,positionals}=parseArgs({allowPositionals:true,options:{'log-directory':{type:'string'},help:{type:'boolean'}}});const command=positionals[0]??'help';if(positionals.length>1)throw Object.assign(new Error('Unexpected command argument'),{code:'E_INPUT'});
  if(command==='help'||values.help)console.log(help);
  else if(command==='inspect'){const inspector=new RuntimeInspector();console.log(JSON.stringify({schemaVersion:1,scope:'cli-process-not-dsh-host',...inspector.describe(),sample:inspector.sample()},null,2));}
  else if(command==='crashes'){const directory=values['log-directory'];if(!directory||!path.isAbsolute(directory))throw Object.assign(new Error('An absolute configured log directory is required'),{code:'E_INPUT'});console.log(JSON.stringify(sanitizeDiagnostic(await readCrashes({logDirectory:directory})),null,2));}
  else throw Object.assign(new Error('Unknown command; use help'),{code:'E_INPUT'});
}catch(error){console.error(JSON.stringify({code:error.code??'E_INTERNAL',message:error.code&&/^E_[A-Z_]+$/.test(error.code)?error.message:'Command could not complete'}));process.exitCode=1;}
