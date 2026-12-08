import { readFileSync } from 'node:fs';

const readJson = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const root = readJson('../package.json');
const lock = readJson('../package-lock.json');
const app = readJson('../app/package.json');
const plugin = readJson('../headlamp-plugin/package.json');
const dependency = (manifest, name) => manifest.dependencies?.[name] ?? manifest.devDependencies?.[name];

for (const name of ['react', 'react-dom']) {
  const appVersion = dependency(app, name);
  const pluginVersion = dependency(plugin, name);
  if (!appVersion || appVersion !== pluginVersion) {
    throw new Error(`${name} must use the same version range in app and Headlamp plugin (${appVersion ?? 'missing'} vs ${pluginVersion ?? 'missing'})`);
  }
  const appLockVersion = lock.packages[`app/node_modules/${name}`]?.version;
  const pluginLockVersion = lock.packages[`headlamp-plugin/node_modules/${name}`]?.version;
  if (!appLockVersion || appLockVersion !== pluginLockVersion) {
    throw new Error(`${name} resolves to different runtime versions across workspaces (${appLockVersion ?? 'missing'} vs ${pluginLockVersion ?? 'missing'})`);
  }
}

for (const workspace of root.workspaces ?? []) {
  if (!lock.packages[workspace]?.name) throw new Error(`Workspace is missing from package-lock.json: ${workspace}`);
}

console.log('Workspace manifests and lockfile use matching React runtimes.');
