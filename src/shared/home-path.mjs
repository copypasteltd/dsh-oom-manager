import os from 'node:os';
import path from 'node:path';
/** Match DSH's documented home expansion without migrating existing plugin data. */
export function resolveDshHome(value=process.env.DSH_HOME,home=os.homedir(),cwd=process.cwd()) {
  const configured=typeof value==='string'&&value.trim().length>0?value:'';
  if(!configured)return path.join(home,'.dsh');
  if(configured==='~')return home;
  if(configured.startsWith('~/')||configured.startsWith('~\\'))return path.resolve(home,configured.slice(2));
  return path.resolve(cwd,configured);
}
