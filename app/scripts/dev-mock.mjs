import { spawn } from 'node:child_process';

// npm consumes `--host` when callers invoke `npm run dev:mock -- --host
// 127.0.0.1`, leaving only the host value in argv. Normalize both forms so
// Vite never mistakes the host for a project-root positional argument.
const raw = process.argv.slice(2);
const viteArgs = [];
for (let index = 0; index < raw.length; index += 1) {
  const value = raw[index];
  if (value === '--host') {
    viteArgs.push('--host', raw[index + 1] ?? '0.0.0.0');
    index += 1;
  } else if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\d{1,3}(?:\.\d{1,3}){3})$/.test(value)) {
    viteArgs.push('--host', value);
  } else if (value.startsWith('--')) {
    viteArgs.push(value);
  }
}

const vite = spawn('npm', ['run', 'dev', '--', ...viteArgs], {
  stdio: 'inherit',
  env: { ...process.env, VITE_DATA_SOURCE: 'mock' },
});

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  vite.kill('SIGTERM');
  setTimeout(() => process.exit(code), 100);
}

vite.on('error', error => {
  console.error(`Unable to start mock Vite server: ${error.message}`);
  stop(1);
});
vite.on('exit', code => stop(code ?? 0));
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
