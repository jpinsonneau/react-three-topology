# Deployment

The standalone page can run on OpenShift as an HTTPS Route or on Kubernetes behind an Ingress/gateway. The backend proxy holds cluster credentials, so browser clients do not need Kubernetes bearer tokens or direct Prometheus/Loki credentials.

## OpenShift standalone image

Build the production bundle, then build from the repository root so the container can copy the app and proxy server:

```sh
npm run build:openshift
docker build -f deploy/standalone/Dockerfile.openshift-standalone \
  -t quay.io/<org>/kubernetes-topology:<tag> .
docker push quay.io/<org>/kubernetes-topology:<tag>
```

Update the image in [`deploy/openshift/openshift-standalone.yaml`](../deploy/openshift/openshift-standalone.yaml) and apply it:

```sh
oc apply -f deploy/openshift/openshift-standalone.yaml
oc get route kubernetes-topology -n kubernetes-topology
```

The deployment grants read-only access to the Kubernetes inventory and monitoring endpoints. Review the OpenShift monitoring role binding and requested API resources against your cluster's least-privilege policy before production use.

## Helm

The chart is in [`deploy/helm/kubernetes-topology`](../deploy/helm/kubernetes-topology):

```sh
helm upgrade --install kubernetes-topology ./deploy/helm/kubernetes-topology \
  --namespace kubernetes-topology --create-namespace \
  --set image.repository=quay.io/<org>/kubernetes-topology \
  --set image.tag=<tag>
```

The chart defaults to OpenShift Route and service-serving certificate integration. For Kubernetes without OpenShift, disable the Route and expose the Service through your own Ingress or gateway. Review NetworkPolicy selectors and egress targets before enabling the chart's policy.

## OpenShift Console custom page

Build the Console-proxy variant and use the HTTPS service and Route manifest:

```sh
npm run build:openshift-console
docker build -f deploy/standalone/Dockerfile.openshift \
  -t quay.io/<org>/kubernetes-topology:<tag> .
```

Apply [`deploy/openshift/openshift-console-plugin.yaml`](../deploy/openshift/openshift-console-plugin.yaml). The Route makes the custom page reachable without enabling a dynamic Console plugin. The optional ConsolePlugin proxy configuration is available when embedding or proxying through the OpenShift Console is preferred.

## NetObserv test setup

Install the Network Observability operator and the test FlowCollector manifests from `deploy/openshift/`. Sampling is configured to `1`, with packet-drop, DNS, RTT, and TLS collection enabled. Demo Loki is intended for testing only. Do not enable its demo deployment for production clusters.

## Container variants

- `deploy/standalone/Dockerfile.openshift-standalone` runs the Node proxy and static app on the standalone Route.
- `deploy/standalone/Dockerfile.openshift` serves the Console-proxy build with nginx and TLS.
