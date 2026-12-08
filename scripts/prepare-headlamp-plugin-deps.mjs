import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginModules = path.join(root, 'headlamp-plugin', 'node_modules');
const prototypeModules = path.join(root, 'prototype', 'node_modules');

// The prototype is also a standalone Vite app, so it has its own React
// installation. When its source is imported into the Headlamp plugin, Vite
// otherwise resolves that nested copy and bundles a second React renderer.
// React Three Fiber/Drei then receives hooks from a different React instance
// and fails at runtime (typically reading `.current` from an undefined hook
// dispatcher). Point the embedded build at the plugin's single React copy.
for (const packageName of ['react', 'react-dom', 'scheduler']) {
  const target = path.join(prototypeModules, packageName);
  const source = path.join(pluginModules, packageName);
  if (!fs.existsSync(source)) continue;
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) {
    if (fs.realpathSync(target) === fs.realpathSync(source)) continue;
    fs.unlinkSync(target);
  } else if (fs.existsSync(target)) {
    const backup = `${target}.standalone`;
    if (!fs.existsSync(backup)) fs.renameSync(target, backup);
    else fs.rmSync(target, { recursive: true, force: true });
  }
  fs.symlinkSync(path.relative(path.dirname(target), source), target, 'junction');
}
