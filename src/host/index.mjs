import { resolveDshHome } from '../shared/home-path.mjs';
import path from 'node:path';
import { OomService } from './service.mjs';
import { registerPluginRpc } from './rpc.mjs';
export const name='dsh-oom-manager';
export const inject=['connection','webServer'];
export const CHANNEL='/dsh-oom-manager';
export function apply(ctx,config={}) {
  const home=resolveDshHome();
  const stateDirectory=config.stateDirectory?path.resolve(config.stateDirectory):path.join(home,'plugin-data','dsh-oom-manager');
  const logDirectory=config.logDirectory?path.resolve(config.logDirectory):process.platform==='win32'&&process.env.APPDATA?path.join(process.env.APPDATA,'@deepseek-ai','dsh-desktop','logs'):null;
  // No 0.3 Desktop launcher protocol has been qualified. A stale marker is not authority.
  const bridge=null;
  const service=new OomService({stateDirectory,logDirectory,bridge});
  ctx.effect(()=>async()=>{await service.dispose();bridge?.dispose();},'oom-manager: monitoring lifecycle');
  ctx.effect(()=>registerPluginRpc(ctx,service,{channel:CHANNEL}),'oom-manager: authenticated RPC');
  service.initialized.catch(()=>ctx.logger?.warn('OOM Manager: private configuration could not be initialized; no launch changes were made.'));
}
