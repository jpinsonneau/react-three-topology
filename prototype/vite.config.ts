import { defineConfig } from 'vite';

const kubeProxyUrl = process.env.KUBE_PROXY_URL ?? 'http://127.0.0.1:8001';
const prometheusNamespace = process.env.PROMETHEUS_NAMESPACE ?? 'monitoring';
const prometheusService = process.env.PROMETHEUS_SERVICE ?? 'prometheus';
const prometheusPort = process.env.PROMETHEUS_PORT ?? '9090';
const prometheusScheme = process.env.PROMETHEUS_SCHEME ?? 'http';
const prometheusProxyPath = process.env.PROMETHEUS_K8S_PROXY_PATH ??
  `/api/v1/namespaces/${prometheusNamespace}/services/${prometheusScheme}:${prometheusService}:${prometheusPort}/proxy`;

export default defineConfig({
  server: {
    proxy: {
      '/kube-api': {
        target: kubeProxyUrl,
        rewrite: path => path.replace(/^\/kube-api/, ''),
      },
      '/prometheus-api': {
        target: kubeProxyUrl,
        rewrite: path => `${prometheusProxyPath.replace(/\/$/, '')}${path.replace(/^\/prometheus-api/, '')}`,
      },
    },
  },
});
