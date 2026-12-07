import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { createServer as createTlsServer, request as httpsRequest } from 'node:https';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.STATIC_ROOT ?? join(fileURLToPath(new URL('.', import.meta.url)), '../dist');
const port = Number(process.env.PORT ?? 8443);
const topologyPath = process.env.TOPOLOGY_PATH ?? '/network-topology';
const kubeApiUrl = process.env.KUBERNETES_API_URL ?? `https://${process.env.KUBERNETES_SERVICE_HOST}:${process.env.KUBERNETES_SERVICE_PORT_HTTPS ?? 443}`;
const prometheusUrl = process.env.PROMETHEUS_URL ?? 'https://thanos-querier.openshift-monitoring.svc:9091';
const tokenFile = process.env.KUBERNETES_TOKEN_FILE ?? '/var/run/secrets/kubernetes.io/serviceaccount/token';
const kubeCaFile = process.env.KUBERNETES_CA_FILE ?? '/var/run/secrets/kubernetes.io/serviceaccount/ca.crt';
const prometheusCaFile = process.env.PROMETHEUS_CA_FILE ?? kubeCaFile;
const lokiUrl = process.env.LOKI_URL ?? 'http://loki.netobserv.svc.cluster.local:3100';
const token = existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : undefined;

function targetUrl(base, suffix, requestUrl) {
  const target = new URL(base);
  target.pathname = suffix;
  target.search = new URL(requestUrl, 'http://topology.local').search;
  return target;
}

function proxy(request, response, base, suffix, caFile) {
  if (request.method !== 'GET') {
    response.writeHead(405, { allow: 'GET' }).end('Method not allowed');
    return;
  }
  if (!token) {
    response.writeHead(500, { 'content-type': 'text/plain' }).end('Kubernetes ServiceAccount token is unavailable');
    return;
  }
  const target = targetUrl(base, suffix, request.url ?? '/');
  const requestUpstream = target.protocol === 'https:' ? httpsRequest : httpRequest;
  const upstream = requestUpstream(target, {
    method: 'GET',
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    ca: existsSync(caFile) ? readFileSync(caFile) : undefined,
    timeout: 15000,
  }, upstreamResponse => {
    response.writeHead(upstreamResponse.statusCode ?? 502, {
      'content-type': upstreamResponse.headers['content-type'] ?? 'application/json',
      'cache-control': 'no-store',
    });
    upstreamResponse.pipe(response);
  });
  upstream.on('timeout', () => upstream.destroy(new Error('Upstream request timed out')));
  upstream.on('error', error => {
    if (!response.headersSent) response.writeHead(502, { 'content-type': 'text/plain' });
    response.end(`Upstream request failed: ${error.message}`);
  });
  upstream.end();
}

const contentTypes = { '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
function serveStatic(request, response) {
  const requestPath = new URL(request.url ?? '/', 'http://topology.local').pathname;
  if (requestPath === '/' || requestPath === topologyPath) {
    response.writeHead(302, { location: `${topologyPath}/` }).end();
    return;
  }
  const assetPath = requestPath.startsWith(`${topologyPath}/`) ? requestPath.slice(topologyPath.length) : requestPath;
  const relative = normalize(assetPath).replace(/^([.][.][/\\])+/, '');
  const file = join(root, relative === '/' ? 'index.html' : relative);
  if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
    response.writeHead(404).end('Not found');
    return;
  }
  const isHtml = extname(file) === '.html';
  response.writeHead(200, { 'content-type': contentTypes[extname(file)] ?? 'text/html', 'cache-control': isHtml ? 'no-store' : 'public, max-age=31536000, immutable' });
  createReadStream(file).pipe(response);
}

function handler(request, response) {
  const pathname = new URL(request.url ?? '/', 'http://topology.local').pathname;
  if (pathname.startsWith('/api/kubernetes/')) {
    proxy(request, response, kubeApiUrl, pathname.slice('/api/kubernetes'.length), kubeCaFile);
    return;
  }
  if (pathname.startsWith('/api/prometheus/')) {
    proxy(request, response, prometheusUrl, pathname.slice('/api/prometheus'.length), prometheusCaFile);
    return;
  }
  if (pathname.startsWith('/api/loki/')) {
    proxy(request, response, lokiUrl, pathname.slice('/api/loki'.length), kubeCaFile);
    return;
  }
  serveStatic(request, response);
}

const tlsKey = process.env.TLS_KEY_FILE ?? '/etc/serving-cert/tls.key';
const tlsCert = process.env.TLS_CERT_FILE ?? '/etc/serving-cert/tls.crt';
const server = existsSync(tlsKey) && existsSync(tlsCert)
  ? createTlsServer({ key: readFileSync(tlsKey), cert: readFileSync(tlsCert) }, handler)
  : createServer(handler);
server.listen(port, '0.0.0.0', () => console.log(`Topology server listening on ${port}`));
