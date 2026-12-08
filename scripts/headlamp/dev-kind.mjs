#!/usr/bin/env node

import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createConnection } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const clusterName = process.env.KIND_CLUSTER ?? 'topology';
const context = `kind-${clusterName}`;
const namespace = process.env.KIND_DEMO_NAMESPACE ?? 'topology-demo';
const headlampPort = process.env.HEADLAMP_PORT ?? '4466';
const headlampImage = process.env.HEADLAMP_IMAGE ?? 'ghcr.io/headlamp-k8s/headlamp:latest';
const installMetrics = !process.argv.includes('--no-metrics');
const replaceExisting = process.argv.includes('--replace');
const kubectl = process.env.KUBECTL_BIN ?? executable('kubectl');

function executable(name) {
  const result = spawnSync('sh', ['-lc', `command -v ${name}`], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

function run(command, args, options = {}) {
  console.log(`$ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.status !== 0) throw new Error(`${command} exited with status ${result.status ?? 'unknown'}`);
}

function output(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.status !== 0) return '';
  return result.stdout.trim();
}

function portInUse(port) {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port: Number(port) });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

function applyManifest(manifest) {
  const result = spawnSync(kubectl, ['--context', context, 'apply', '-f', '-'], {
    input: manifest,
    encoding: 'utf8',
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  if (result.status !== 0) throw new Error('kubectl apply failed');
}

function kube(args) {
  return ['--context', context, ...args];
}

function findHeadlampConfig() {
  const candidates = [
    process.env.HEADLAMP_CONFIG_DIR,
    process.env.XDG_DATA_HOME && join(process.env.XDG_DATA_HOME, 'Headlamp'),
    process.env.XDG_CONFIG_HOME && join(process.env.XDG_CONFIG_HOME, 'Headlamp'),
    join(homedir(), '.local', 'share', 'Headlamp'),
    join(homedir(), '.config', 'Headlamp'),
  ].filter(Boolean);
  const withPlugin = candidates.find(candidate => existsSync(join(candidate, 'plugins')));
  const config = withPlugin ?? candidates.find(Boolean);
  if (!config) throw new Error('Unable to determine the Headlamp configuration directory');
  mkdirSync(join(config, 'plugins'), { recursive: true });
  return config;
}

async function waitForDeployment(name, targetNamespace, timeoutMs = 120_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const ready = output(kubectl, kube(['-n', targetNamespace, 'get', 'deployment', name, '-o', 'jsonpath={.status.readyReplicas}']));
    const desired = output(kubectl, kube(['-n', targetNamespace, 'get', 'deployment', name, '-o', 'jsonpath={.spec.replicas}']));
    if (ready && desired && ready === desired) return;
    await delay(2000);
  }
  throw new Error(`Timed out waiting for deployment ${targetNamespace}/${name}`);
}

if (!executable('kind') || !kubectl) {
  throw new Error('This command requires kind and kubectl. Set KUBECTL_BIN if kubectl is not on PATH.');
}

const runtime = process.env.CONTAINER_RUNTIME ?? (executable('docker') ? 'docker' : executable('podman') ? 'podman' : undefined);
if (!runtime) throw new Error('This command requires Docker or Podman to launch Headlamp.');
const containerName = `kubernetes-topology-headlamp-${clusterName}`;
const existingContainer = output(runtime, ['ps', '-aq', '--filter', `name=^/${containerName}$`]);
if (existingContainer) {
  if (!replaceExisting) {
    throw new Error(`A previous Headlamp container is still present. Stop it or rerun with --replace.`);
  }
  run(runtime, ['rm', '-f', containerName]);
}
if (await portInUse(headlampPort)) {
  throw new Error(`Port ${headlampPort} is already in use. Stop the existing Headlamp process, set HEADLAMP_PORT to another port, or rerun with --replace.`);
}

const clusters = output('kind', ['get', 'clusters']).split(/\r?\n/).filter(Boolean);
if (!clusters.includes(clusterName)) {
  run('kind', ['create', 'cluster', '--name', clusterName, '--wait', '60s']);
} else {
  console.log(`Reusing existing Kind cluster ${clusterName}`);
}

applyManifest(`apiVersion: v1
kind: Namespace
metadata:
  name: ${namespace}
---
apiVersion: v1
kind: Namespace
metadata:
  name: topology-staging
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: storefront
  namespace: ${namespace}
  labels:
    app.kubernetes.io/name: storefront
    app.kubernetes.io/part-of: demo-store
spec:
  replicas: 3
  selector:
    matchLabels:
      app.kubernetes.io/name: storefront
  template:
    metadata:
      labels:
        app.kubernetes.io/name: storefront
        app.kubernetes.io/part-of: demo-store
    spec:
      containers:
        - name: web
          image: nginx:stable-alpine
          ports:
            - containerPort: 80
---
apiVersion: v1
kind: Service
metadata:
  name: storefront
  namespace: ${namespace}
spec:
  selector:
    app.kubernetes.io/name: storefront
  ports:
    - port: 80
      targetPort: 80
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
  namespace: ${namespace}
  labels:
    app.kubernetes.io/name: api
    app.kubernetes.io/part-of: demo-store
spec:
  replicas: 2
  selector:
    matchLabels:
      app.kubernetes.io/name: api
  template:
    metadata:
      labels:
        app.kubernetes.io/name: api
        app.kubernetes.io/part-of: demo-store
    spec:
      containers:
        - name: api
          image: nginx:stable-alpine
          ports:
            - containerPort: 80
---
apiVersion: v1
kind: Service
metadata:
  name: api
  namespace: ${namespace}
spec:
  selector:
    app.kubernetes.io/name: api
  ports:
    - port: 8080
      targetPort: 80
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: worker
  namespace: topology-staging
  labels:
    app.kubernetes.io/name: worker
    app.kubernetes.io/part-of: demo-store
spec:
  replicas: 1
  selector:
    matchLabels:
      app.kubernetes.io/name: worker
  template:
    metadata:
      labels:
        app.kubernetes.io/name: worker
        app.kubernetes.io/part-of: demo-store
    spec:
      containers:
        - name: worker
          image: busybox:1.36
          command: ["sh", "-c", "while true; do sleep 3600; done"]
`);

if (installMetrics) {
  try {
    console.log('Installing Metrics Server for CPU and memory data...');
    const manifest = spawnSync('curl', ['-fsSL', 'https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml'], { encoding: 'utf8' });
    if (manifest.status !== 0) throw new Error('Could not download Metrics Server manifest');
    applyManifest(manifest.stdout);
    const metricsArgs = output(kubectl, kube(['-n', 'kube-system', 'get', 'deployment', 'metrics-server', '-o', 'jsonpath={.spec.template.spec.containers[0].args}']));
    const metricsPatch = [];
    if (!metricsArgs.includes('--kubelet-insecure-tls')) {
      metricsPatch.push({ op: 'add', path: '/spec/template/spec/containers/0/args/-', value: '--kubelet-insecure-tls' });
    }
    if (!metricsArgs.includes('--kubelet-preferred-address-types=InternalIP,Hostname')) {
      metricsPatch.push({ op: 'add', path: '/spec/template/spec/containers/0/args/-', value: '--kubelet-preferred-address-types=InternalIP,Hostname' });
    }
    if (metricsPatch.length > 0) {
      run(kubectl, kube(['-n', 'kube-system', 'patch', 'deployment', 'metrics-server', '--type=json', '-p', JSON.stringify(metricsPatch)]));
    }
    await waitForDeployment('metrics-server', 'kube-system');
  } catch (error) {
    console.warn(`Metrics Server was not installed: ${error.message}`);
  }
}

console.log('Building the Headlamp plugin...');
run('npm', ['run', 'headlamp:build'], { cwd: root });
const headlampConfig = findHeadlampConfig();
const kubeconfig = process.env.KUBECONFIG?.split(':')[0] ?? join(homedir(), '.kube', 'config');
if (!existsSync(kubeconfig)) throw new Error(`Kubeconfig not found: ${kubeconfig}`);

// The official Headlamp image runs as an unprivileged user, while kubeconfig
// files are commonly mode 0600 and owned by the local user. Stage a temporary
// read-only copy so Headlamp can authenticate without changing permissions on
// the user's real kubeconfig.
const stagedKubeconfigDir = mkdtempSync(join(tmpdir(), 'headlamp-kind-'));
const stagedKubeconfig = join(stagedKubeconfigDir, 'config');
const minifiedKubeconfig = output(kubectl, kube(['config', 'view', '--minify', '--flatten']));
if (!minifiedKubeconfig) throw new Error(`Unable to create a kubeconfig for context ${context}`);
writeFileSync(stagedKubeconfig, `${minifiedKubeconfig}\n`);
chmodSync(stagedKubeconfigDir, 0o755);
chmodSync(stagedKubeconfig, 0o644);

console.log(`Starting plugin watch; Headlamp plugins mounted from ${headlampConfig}`);
const pluginWatch = spawn('npm', ['run', 'headlamp:start'], { cwd: root, stdio: 'inherit' });
const headlamp = spawn(runtime, [
  'run', '--rm', '--name', containerName, '--network=host',
  // The official image runs as the non-root `headlamp` user and expects this
  // path. `:Z` keeps the bind mounts readable on SELinux-enabled hosts.
  '--entrypoint', '/headlamp/headlamp-server',
  '-v', `${dirname(stagedKubeconfig)}:/home/headlamp/.kube:ro,Z`,
  '-v', `${join(headlampConfig, 'plugins')}:/headlamp/plugins:ro,Z`,
  headlampImage, '-port', String(headlampPort), '-html-static-dir', '/headlamp/frontend', '-plugins-dir=/headlamp/plugins',
], { stdio: 'inherit' });

let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  pluginWatch.kill('SIGTERM');
  headlamp.kill('SIGTERM');
  spawnSync(runtime, ['rm', '-f', containerName], { stdio: 'ignore' });
  rmSync(stagedKubeconfigDir, { recursive: true, force: true });
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
headlamp.on('exit', code => {
  stop();
  process.exit(code ?? 0);
});

console.log(`Headlamp will be available at http://localhost:${headlampPort}`);
console.log(`Kind context: ${context}. Stop this command with Ctrl-C; the cluster is kept for reuse.`);
