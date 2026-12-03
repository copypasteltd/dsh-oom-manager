export const SUPPORTED_BUILD = Object.freeze({
  adapterId: 'local-windows-rc5-node-4b1-v1',
  desktopVersion: '0.2.2-rc.5', platform: 'win32', arch: 'x64',
  buildCommit: '3f85d888b1297107937d9bd5b853f7e733e179a4',
  archiveSha256: '4b1cd190c31cf9fe5a2a3d134c64ace9af9aefa0b03544bc8b5b711c285facf0',
  mainSha256: '6ad48d61e2c850b0ef0b7c8aeaa2b98c44883e8ce3ce089134efabfa46ba3307',
  packageSha256: '38ce2c1baf343d76d6f36106dd9f7475655b2e1eb09a63b2e9fd347406a5d78f',
});
export const STOCK_BUILD = Object.freeze({
  ...SUPPORTED_BUILD, adapterId: 'stock-windows-rc5-5ec8-v1',
  archiveSha256: '5ec8acd9e72b93b6680c953c1be44a729fd3a5170e472e8025690a1713d20f69',
  mainSha256: '837418111658dcc404ab991957dc3143af4c25dacf2781362a8785ee368fbb25',
  hostSha256: 'a0615d7ff792eda4dbd576dd4d0996ee150dd875d9dead8d72f1e9f1cd02fdb0',
  descriptorSha256: 'bc7390d0088b9a4e850e3e3bf3c4bf7e3eaf09752c0505d20b6f8215640ee0e8',
  runtimeFileCount: 20563,
  primaryManifestSha256: '67eb75d68a29871e04e245346351e89224c86d0d0d5298984f9a9de519c074f6',
  nodeSha256: 'ba4e6d110e8c1592a1ecd390f6b05f3da124b13871a5be62b341a07a853c6c32',
  nodeVersion: '24.21.0', pnpmVersion: '11.28.5',
  pnpmEntrySha256: 'ff3224d46b47fbb24a7e9fe15fededef7e00892d07d4e376b6762d4899906bfd',
  pnpmPackageSha256: '2dd7bab34254562873ed6a748748f7259b727b143c2f8cca9966069cfdcae800',
});
export const SUPPORTED_BUILDS = Object.freeze([SUPPORTED_BUILD, STOCK_BUILD]);
export function findBuild(archiveSha256) { return SUPPORTED_BUILDS.find(build => build.archiveSha256 === archiveSha256); }
export const SHELL_MODULES = Object.freeze([
  'protocol.mjs', 'config-store.mjs', 'launch.mjs', 'supported-build.mjs',
  'shell-bridge.mjs', 'restart-helper.mjs',
]);
