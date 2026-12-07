import { spawn } from 'node:child_process';

const port = process.env.KUBE_PROXY_PORT ?? '8001';
const context = process.env.KUBE_CONTEXT;
const kubectlArgs = [...(context ? [`--context=${context}`] : []), 'proxy', `--port=${port}`, '--accept-hosts=^127\\.0\\.0\\.1$|^localhost$'];
const proxy = spawn('kubectl', kubectlArgs, { stdio: 'inherit', env: process.env });
const vite = spawn('npm', ['run', 'dev'], {
  stdio: 'inherit',
  env: { ...process.env, VITE_DATA_SOURCE: 'kubernetes', KUBE_PROXY_URL: `http://127.0.0.1:${port}` },
});

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  proxy.kill('SIGTERM');
  vite.kill('SIGTERM');
  setTimeout(() => process.exit(code), 100);
}

proxy.on('error', error => {
  console.error(`Unable to start kubectl proxy: ${error.message}`);
  stop(1);
});
proxy.on('exit', code => {
  if (!stopping && code !== 0) {
    console.error(`kubectl proxy exited with code ${code ?? 'unknown'}`);
    stop(code ?? 1);
  }
});
vite.on('exit', code => stop(code ?? 0));
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
