import os from 'node:os';
import path from 'node:path';
import { OomService } from './service.mjs';
import { DesktopBridgeFacade } from './desktop-bridge.mjs';
import { registerPluginRpc } from './rpc.mjs';
export const name='dsh-oom-manager';
export const inject=['connection','webServer'];
export const CHANNEL='/dsh-oom-manager';
export function apply(ctx,config={}) {
  const home=process.env.DSH_HOME?path.resolve(process.env.DSH_HOME):path.join(os.homedir(),'.dsh');
  const stateDirectory=config.stateDirectory?path.resolve(config.stateDirectory):path.join(home,'plugin-data','dsh-oom-manager');
  const logDirectory=config.logDirectory?path.resolve(config.logDirectory):process.platform==='win32'&&process.env.APPDATA?path.join(process.env.APPDATA,'@deepseek-ai','dsh-desktop','logs'):null;
  const bridge=process.env.DSH_OOM_BRIDGE_PROTOCOL==='1'?new DesktopBridgeFacade():null;
  const service=new OomService({stateDirectory,logDirectory,bridge});
  ctx.effect(()=>async()=>{await service.dispose();bridge?.dispose();},'oom-manager: monitoring lifecycle');
  ctx.effect(()=>registerPluginRpc(ctx,service,{channel:CHANNEL}),'oom-manager: authenticated RPC');
  service.initialized.catch(()=>ctx.logger?.warn('OOM Manager: private configuration could not be initialized; no launch changes were made.'));
}
