export type ResourceStatus =
  | 'Running'
  | 'Healthy'
  | 'Pending'
  | 'Degraded'
  | 'CrashLoopBackOff'
  | 'Terminating'
  | 'Ready'
  | 'SchedulingDisabled';

export type ResourceKind =
  | 'Ingress'
  | 'Service'
  | 'Deployment'
  | 'StatefulSet'
  | 'Pod'
  | 'ConfigMap'
  | 'Secret'
  | 'PVC'
  | 'Node';

export interface K8sNode {
  id: string;
  name: string;
  role: 'control-plane' | 'worker';
  instanceType: string;
  zone: string;
  kubeletVersion: string;
  status: 'Ready' | 'SchedulingDisabled';
  cpuCapacityMillicores: number;
  cpuUsedMillicores: number;
  memCapacityMiB: number;
  memUsedMiB: number;
  podCount: number;
}

export interface K8sIngress {
  id: string;
  name: string;
  namespace: string;
  host: string;
  ingressClass: string;
  tls: boolean;
  targetServiceNames: string[];
  status: ResourceStatus;
}

export interface K8sService {
  id: string;
  name: string;
  namespace: string;
  type: 'ClusterIP' | 'LoadBalancer' | 'NodePort';
  clusterIp: string;
  ports: string[];
  selectorApp: string;
  status: ResourceStatus;
}

export interface K8sWorkload {
  id: string;
  name: string;
  kind: 'Deployment' | 'StatefulSet';
  namespace: string;
  appLabel: string;
  desiredReplicas: number;
  readyReplicas: number;
  image: string;
  strategy: string;
  configRefs: string[];
  secretRefs: string[];
  pvcRefs: string[];
  status: ResourceStatus;
}

export interface PodMetricPoint {
  timestamp: string;
  cpuMillicores: number;
  memMiB: number;
  networkRxKBps: number;
  networkTxKBps: number;
}

export interface K8sPod {
  id: string;
  name: string;
  namespace: string;
  appLabel: string;
  workloadId: string;
  nodeName: string;
  ip: string;
  status: ResourceStatus;
  restarts: number;
  ageSeconds: number;
  containers: string[];
  cpuRequestMillicores: number;
  cpuLimitMillicores: number;
  cpuCurrentMillicores: number;
  memRequestMiB: number;
  memLimitMiB: number;
  memCurrentMiB: number;
  metricsHistory: PodMetricPoint[];
  lastEvent?: string;
}

export interface K8sConfigArtifact {
  id: string;
  name: string;
  kind: 'ConfigMap' | 'Secret' | 'PVC';
  namespace: string;
  summary: string;
  status: ResourceStatus;
}

export interface PodLogEntry {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';
  container: string;
  message: string;
}

export interface K8sNamespaceSnapshot {
  name: string;
  status: 'Active';
  ingresses: K8sIngress[];
  services: K8sService[];
  workloads: K8sWorkload[];
  pods: K8sPod[];
  configs: K8sConfigArtifact[];
}

export interface K8sClusterSummary {
  id: string;
  name: string;
  contextName: string;
  provider: 'EKS' | 'GKE' | 'AKS' | 'BareMetal';
  region: string;
  k8sVersion: string;
  status: 'Healthy' | 'Degraded';
  namespaces: string[];
  nodeCount: number;
  podCount: number;
}

export interface K8sClusterState {
  id: string;
  name: string;
  contextName: string;
  provider: 'EKS' | 'GKE' | 'AKS' | 'BareMetal';
  region: string;
  k8sVersion: string;
  apiServerEndpoint: string;
  status: 'Healthy' | 'Degraded';
  nodes: K8sNode[];
  namespaces: Record<string, K8sNamespaceSnapshot>;
}

export interface TopologyNode {
  id: string;
  kind: ResourceKind;
  name: string;
  namespace: string;
  status: ResourceStatus;
  subtitle: string;
  meta: Record<string, string | number>;
  column: number;
  row: number;
  podId?: string;
}

export interface TopologyEdge {
  id: string;
  source: string;
  target: string;
  relation: 'routes-to' | 'selects' | 'owns' | 'mounts' | 'scheduled-on';
}

export interface McpInputField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'select' | 'boolean' | 'textarea';
  required: boolean;
  defaultValue?: string | number | boolean;
  placeholder?: string;
  options?: Array<{ label: string; value: string }>;
  helpText?: string;
}

export interface McpElicitationRequest {
  requestId: string;
  serverName: string;
  toolName: string;
  title: string;
  description: string;
  riskLevel: 'info' | 'caution' | 'destructive';
  clusterId: string;
  namespace: string;
  targetResource?: string;
  fields: McpInputField[];
  pendingInteractionId?: string;
  pendingCallId?: string;
  pendingCallName?: string;
  pendingCallArgs?: Record<string, unknown>;
}

export interface McpToolTrace {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  status: 'completed' | 'awaiting_input' | 'cancelled' | 'error';
  resultSummary?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  clusterContext: string;
  namespaceContext: string;
  toolTraces?: McpToolTrace[];
  elicitation?: McpElicitationRequest;
  elicitationStatus?: 'pending' | 'submitted' | 'cancelled';
  error?: boolean;
}
