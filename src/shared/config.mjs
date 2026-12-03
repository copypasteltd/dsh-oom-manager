import { OomError, object, integer } from './errors.mjs';
export const DEFAULT_MONITORING = Object.freeze({schemaVersion:1,revision:0,enabled:true,sampleIntervalMs:10000,historyMaxSamples:720,warningPercent:75,criticalPercent:85});
export const DEFAULT_TARGET = Object.freeze({runtime:{mode:'preserve'},oldSpace:{mode:'preserve'}});
export function monitoringConfig(input,{revision=0}={}) {
  object(input,['schemaVersion','revision','enabled','sampleIntervalMs','historyMaxSamples','warningPercent','criticalPercent'],'monitoring config');
  if(input.schemaVersion!==undefined&&input.schemaVersion!==1)throw new OomError('E_INPUT','Unsupported monitoring schema');
  if(typeof input.enabled!=='boolean')throw new OomError('E_INPUT','Invalid monitoring enabled flag');
  integer(input.sampleIntervalMs,5000,60000,'sample interval');integer(input.historyMaxSamples,60,1440,'history capacity');
  integer(input.warningPercent,50,94,'warning threshold');integer(input.criticalPercent,51,95,'critical threshold');
  if(input.warningPercent>=input.criticalPercent)throw new OomError('E_INPUT','Warning threshold must be below critical');
  return {schemaVersion:1,revision,enabled:input.enabled,sampleIntervalMs:input.sampleIntervalMs,historyMaxSamples:input.historyMaxSamples,warningPercent:input.warningPercent,criticalPercent:input.criticalPercent};
}
export function launchTarget(input) {
  object(input,['runtime','oldSpace'],'launch target');object(input.runtime,['mode','runtimeId'],'runtime selection');object(input.oldSpace,['mode','limitMiB'],'old-space selection');
  const r=input.runtime,h=input.oldSpace;
  if(!['preserve','select'].includes(r.mode)||r.mode==='preserve'&&r.runtimeId!==undefined)throw new OomError('E_INPUT','Invalid runtime mode');
  if(r.mode==='select'&&(typeof r.runtimeId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(r.runtimeId)))throw new OomError('E_INPUT','Select a catalog runtime');
  if(!['preserve','runtime-default','explicit'].includes(h.mode))throw new OomError('E_INPUT','Invalid old-space mode');
  if(h.mode==='explicit'){integer(h.limitMiB,256,32768,'old-space MiB');if(h.limitMiB%256)throw new OomError('E_INPUT','Old-space MiB must use increments of 256');}
  else if(h.limitMiB!==undefined)throw new OomError('E_INPUT','Unexpected old-space value');
  return {runtime:r.mode==='select'?{mode:r.mode,runtimeId:r.runtimeId}:{mode:r.mode},oldSpace:h.mode==='explicit'?{mode:h.mode,limitMiB:h.limitMiB}:{mode:h.mode}};
}
