# Kubernetes topology prototype

Run from the repository root:

```sh
npm --prefix prototype ci
npm --prefix prototype run dev
```

Open the URL printed by Vite. Run `npm --prefix prototype run build` to type-check and build the static site into `prototype/dist`.

## Explore the mock cluster

The initial five-minute snapshot has ten worker nodes across three zones and 120 namespaces. Thirty-eight namespaces are empty, preview environments have one or two owners, and storefront has 54. Click **Mock data** to generate a random snapshot with independently chosen counts from 1 to 1,000 for nodes, namespaces, workload owners, pods, external peers, and flows. The data is generated in [mock-data.ts](src/mock-data.ts).

Use **Filter topology** to search nodes, namespaces, owners, pods, IP addresses, or external peer names. Each selected result adds a removable filter. You can combine one node, one namespace, one owner, and one resource filter. Matching flows satisfy all active filters on the same endpoint. The map shows matching resources and the peers they communicate with.

- **Nodes** shows every node in scope, including nodes with zero pods. Large snapshots use compact markers in the overview. Click a marker to browse its namespaces. In large snapshots, clicking also zooms in. Scroll the list or use the arrow buttons to show up to four namespaces at a time. Select a namespace to see its workload owners and pod placements.
- **Namespaces** shows individual namespaces, including empty namespaces. Select a namespace to see its owners and the namespaces they communicate with.
- **Owners** shows individual workload owners across all node placements. Use **Group by → Namespace** to put owners from each namespace together. Hover a group to see its owner count, or select an owner to see its kind, pod count, and the nodes where its pods run.
- **Resources** shows every pod and IP address in scope, including idle resources. Use **Group by** to arrange pods by namespace, by owner, or by owner within each namespace. Hover a group to see its name and pod count. IP markers remain separate from the groups. Select a flow to frame its endpoints, a pod to inspect its traffic, or an external IP to inspect the peer.
- Click a node or group to frame it in the 3D view and browse its children in the side panel. Scroll over the node or selected group to move through the list, or hover a row to highlight its 3D counterpart. In nested Resources, select an owner in the namespace list to see its pods. Use **Filter to this group** to add the corresponding namespace or owner filter.
- Hover a pod block to see its name. Click the block or select a pod in the open **Pods** list of the owner inspector to see its namespace, node, and owner. The map and flow list focus on that pod, with controls for incoming and outgoing traffic. The mock snapshot assigns each workload endpoint to one of its pods.
- **External** peers have individual markers sized by observed traffic beyond the cluster boundary. Select a peer to inspect its IP address and traffic. Public internet traffic reaches several router placements, the shipping webhook carries a trickle, and the standby recovery VPN has no observed flows. Click the **External traffic** summary to show both ingress and egress, or use **Traffic scope** to focus on one direction.
- Switch to **Drops** to find the payment partner egress with mock policy denies or **Latency** to inspect the flows with the highest TCP RTT. Click a traffic link to frame both endpoints and their connection in the 3D view. The source is amber and the destination is violet. An aggregate link starts with its top flow for the current metric. Select another flow in the inspector to frame its endpoints. Click a pod name in the flow details to focus on its traffic. **Reset camera** restores the overview while keeping the flow selected.
- **DNS** shows DNS response flows and their p95 latency. Links flag errors and `NXDOMAIN` separately, and flow details include the response code and queried name when available. The prototype uses mock observations. A live Prometheus source can use NetObserv's DNS flow counters and latency histograms with `DNSTracking` enabled. [NetObserv metrics](https://github.com/netobserv/netobserv-operator/blob/main/docs/Metrics.md#predefined-metrics)
- Click an endpoint, node, direction, or DNS response in a flow row to filter by it. Source and destination filters can be combined. Click the row background to inspect the flow in 3D.

The topology shows a subset of aggregated traffic links, including high-throughput links, links with packet drops, and leading external connections in both directions. The traffic list is paginated.

Map labels keep a fixed orientation in the scene and can pass behind closer geometry as you orbit. Dense overviews use hover labels so names remain readable. Zoom in to reveal labels with room on screen. Within a namespace, hover an owner's pod group to see its name and kind. Click an owner label or group base to inspect the owner. Pod blocks take priority when you click where a label overlaps them.

In the Nodes view with **All namespaces** selected, hovering a namespace highlights every node with pods in it. The viewer temporarily reveals the matching namespace on each of those nodes, then restores the previous pages when the pointer leaves. In the Namespaces view, hovering a namespace label or its platform shows the same tooltip.

In the Nodes overview, amber arrows beside node labels show which way you can browse their namespaces. Click an arrow or scroll over the node to change pages. The **+N namespaces** badge shows how many are outside the current page. Scroll over open space to zoom.
