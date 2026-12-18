import type {
  K8sClusterState,
  ResourceStatus,
  TopologyEdge,
  TopologyNode,
} from '../types/k8s';

export function formatAge(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ${mins % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

export function formatTimeShort(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function getStatusTone(status: ResourceStatus): {
  textClass: string;
  dotClass: string;
  strokeHex: string;
} {
  switch (status) {
    case 'Running':
    case 'Healthy':
    case 'Ready':
      return {
        textClass: 'text-emerald-700 dark:text-emerald-400',
        dotClass: 'bg-emerald-600 dark:bg-emerald-400',
        strokeHex: '#059669',
      };
    case 'Pending':
    case 'Degraded':
    case 'SchedulingDisabled':
      return {
        textClass: 'text-amber-700 dark:text-amber-400',
        dotClass: 'bg-amber-600 dark:bg-amber-400',
        strokeHex: '#D97706',
      };
    case 'CrashLoopBackOff':
    case 'Terminating':
      return {
        textClass: 'text-rose-700 dark:text-rose-400',
        dotClass: 'bg-rose-600 dark:bg-rose-400',
        strokeHex: '#E11D48',
      };
    default:
      return {
        textClass: 'text-slate-600 dark:text-slate-400',
        dotClass: 'bg-slate-500 dark:bg-slate-400',
        strokeHex: '#64748B',
      };
  }
}

export function buildTopologyGraph(
  cluster: K8sClusterState,
  namespaceName: string,
  options: { showNodes: boolean; showConfigs: boolean }
): { nodes: TopologyNode[]; edges: TopologyEdge[] } {
  const ns = cluster.namespaces[namespaceName];
  if (!ns) return { nodes: [], edges: [] };

  const nodes: TopologyNode[] = [];
  const edges: TopologyEdge[] = [];

  // Column 0: Ingresses
  ns.ingresses.forEach((ing, idx) => {
    nodes.push({
      id: ing.id,
      kind: 'Ingress',
      name: ing.name,
      namespace: ing.namespace,
      status: ing.status,
      subtitle: `${ing.host} (${ing.ingressClass})`,
      meta: {
        Host: ing.host,
        Class: ing.ingressClass,
        TLS: ing.tls ? 'Enabled' : 'Disabled',
      },
      column: 0,
      row: idx,
    });
  });

  // Column 1: Services
  ns.services.forEach((svc, idx) => {
    nodes.push({
      id: svc.id,
      kind: 'Service',
      name: svc.name,
      namespace: svc.namespace,
      status: svc.status,
      subtitle: `${svc.type} · ${svc.clusterIp}`,
      meta: {
        Type: svc.type,
        ClusterIP: svc.clusterIp,
        Ports: svc.ports.join(', '),
        Selector: `app=${svc.selectorApp}`,
      },
      column: 1,
      row: idx,
    });

    for (const ing of ns.ingresses) {
      if (ing.targetServiceNames.includes(svc.name)) {
        edges.push({
          id: `edge-${ing.id}-${svc.id}`,
          source: ing.id,
          target: svc.id,
          relation: 'routes-to',
        });
      }
    }
  });

  // Column 2: Workloads (Deployments / StatefulSets)
  ns.workloads.forEach((w, idx) => {
    nodes.push({
      id: w.id,
      kind: w.kind,
      name: w.name,
      namespace: w.namespace,
      status: w.status,
      subtitle: `${w.readyReplicas}/${w.desiredReplicas} ready · ${w.strategy}`,
      meta: {
        Kind: w.kind,
        Replicas: `${w.readyReplicas}/${w.desiredReplicas}`,
        Image: w.image,
      },
      column: 2,
      row: idx,
    });

    for (const svc of ns.services) {
      if (svc.selectorApp === w.appLabel) {
        edges.push({
          id: `edge-${svc.id}-${w.id}`,
          source: svc.id,
          target: w.id,
          relation: 'selects',
        });
      }
    }
  });

  // Column 3: Pods
  ns.pods.forEach((pod, idx) => {
    nodes.push({
      id: pod.id,
      kind: 'Pod',
      name: pod.name,
      namespace: pod.namespace,
      status: pod.status,
      subtitle: `${pod.cpuCurrentMillicores}m CPU · ${pod.memCurrentMiB}Mi`,
      meta: {
        IP: pod.ip,
        Node: pod.nodeName,
        Restarts: pod.restarts,
        CPU: `${pod.cpuCurrentMillicores}m / ${pod.cpuLimitMillicores}m`,
        Memory: `${pod.memCurrentMiB}Mi / ${pod.memLimitMiB}Mi`,
      },
      column: 3,
      row: idx,
      podId: pod.id,
    });

    edges.push({
      id: `edge-${pod.workloadId}-${pod.id}`,
      source: pod.workloadId,
      target: pod.id,
      relation: 'owns',
    });
  });

  // Column 4: Configs & Worker Nodes
  let col4Row = 0;

  if (options.showConfigs) {
    ns.configs.forEach((cfg) => {
      nodes.push({
        id: cfg.id,
        kind: cfg.kind,
        name: cfg.name,
        namespace: cfg.namespace,
        status: cfg.status,
        subtitle: cfg.summary,
        meta: {
          Kind: cfg.kind,
          Summary: cfg.summary,
        },
        column: 4,
        row: col4Row++,
      });

      for (const w of ns.workloads) {
        const refs = [...w.configRefs, ...w.secretRefs, ...w.pvcRefs];
        if (refs.includes(cfg.name)) {
          edges.push({
            id: `edge-${w.id}-${cfg.id}`,
            source: w.id,
            target: cfg.id,
            relation: 'mounts',
          });
        }
      }
    });
  }

  if (options.showNodes) {
    const usedNodeNames = new Set(ns.pods.map((p) => p.nodeName));
    cluster.nodes.forEach((node) => {
      if (!usedNodeNames.has(node.name) && cluster.nodes.length > 1) return;
      nodes.push({
        id: node.id,
        kind: 'Node',
        name: node.name,
        namespace: 'cluster-wide',
        status: node.status,
        subtitle: `${node.instanceType} · ${node.zone}`,
        meta: {
          Role: node.role,
          Instance: node.instanceType,
          Zone: node.zone,
          Pods: node.podCount,
        },
        column: 4,
        row: col4Row++,
      });

      for (const pod of ns.pods) {
        if (pod.nodeName === node.name) {
          edges.push({
            id: `edge-${pod.id}-${node.id}`,
            source: pod.id,
            target: node.id,
            relation: 'scheduled-on',
          });
        }
      }
    });
  }

  return { nodes, edges };
}
