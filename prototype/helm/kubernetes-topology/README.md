# Kubernetes topology Helm chart

This chart deploys the standalone authenticated topology page on OpenShift.
The frontend never receives Kubernetes, Prometheus, or Loki credentials; the
server-side proxy uses its ServiceAccount token.

```sh
helm upgrade --install kubernetes-topology ./prototype/helm/kubernetes-topology \
  --namespace kubernetes-topology --create-namespace \
  --set image.repository=quay.io/example/kubernetes-topology \
  --set image.tag=<tag>
```

The default values assume OpenShift monitoring (`thanos-querier`) and the
NetObserv Loki service. Set `loki.enabled=false` when Loki is unavailable.
Set `route.enabled=false` for a Kubernetes cluster and expose the Service with
your own Ingress or gateway. NetworkPolicy is disabled by default because
cluster DNS/API service IPs vary; enable it only after reviewing selectors.
