import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createCooperativeDesktopAdapter } from './cooperative-adapter.mjs';
import { publicError } from './protocol.mjs';

// Invoke from a trusted Host CLI/task context with its inherited parent IPC.
// A standalone Web page or unrelated process cannot reach the owning shell.
export async function prepareNormalRestart({ adapter = createCooperativeDesktopAdapter(), expected } = {}) {
  const current = await adapter.inspectRuntime();
  return adapter.requestNativeApply({ expected: expected ?? current.launchConfig.expected });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) { console.error('No executable, URL, argv, env, or consent flags are accepted.'); process.exitCode = 2; }
  else {
    const adapter = createCooperativeDesktopAdapter();
    prepareNormalRestart({ adapter }).then(result => console.log(JSON.stringify(result, null, 2)), error => {
      console.error(JSON.stringify(publicError(error))); process.exitCode = 1;
    }).finally(() => adapter.dispose());
  }
}
