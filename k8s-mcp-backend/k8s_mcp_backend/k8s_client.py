from __future__ import annotations
import yaml
import os
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from kubernetes import client, config
from kubernetes.client.rest import ApiException


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def parse_cpu_millicores(raw: Optional[str]) -> int:
    if not raw:
        return 0
    s = str(raw).strip()
    if s.endswith("n"):
        try:
            return max(0, round(float(s[:-1]) / 1_000_000))
        except ValueError:
            return 0
    if s.endswith("u"):
        try:
            return max(0, round(float(s[:-1]) / 1_000))
        except ValueError:
            return 0
    if s.endswith("m"):
        try:
            return max(0, round(float(s[:-1])))
        except ValueError:
            return 0
    try:
        return max(0, round(float(s) * 1000))
    except ValueError:
        return 0


def parse_memory_mib(raw: Optional[str]) -> int:
    if not raw:
        return 0
    s = str(raw).strip()
    multipliers = {
        "Ki": 1 / 1024,
        "Mi": 1,
        "Gi": 1024,
        "Ti": 1024 * 1024,
        "K": 1000 / (1024 * 1024),
        "M": 1_000_000 / (1024 * 1024),
        "G": 1_000_000_000 / (1024 * 1024),
        "T": 1_000_000_000_000 / (1024 * 1024),
    }
    for suffix, mult in multipliers.items():
        if s.endswith(suffix):
            try:
                return max(0, round(float(s[: -len(suffix)]) * mult))
            except ValueError:
                return 0
    try:
        return max(0, round(float(s) / (1024 * 1024)))
    except ValueError:
        return 0


def _sanitize_cluster_id(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "-", name).strip("-")
    return cleaned or "default-cluster"


def _infer_provider(context_name: str, server_url: str) -> Tuple[str, str]:
    joined = f"{context_name} {server_url}".lower()
    region_match = re.search(r"([a-z]{2}-[a-z]+-\d)", joined)
    region = region_match.group(1) if region_match else "local"
    if "eks" in joined or "amazonaws" in joined:
        return "EKS", region
    if "gke" in joined or "gke_" in joined:
        return "GKE", region
    if "aks" in joined or "azmk8s" in joined:
        return "AKS", region
    return "BareMetal", region


def _detect_log_level(line: str) -> str:
    upper = line.upper()
    if "ERROR" in upper or "FATAL" in upper or "PANIC" in upper or "EXCEPTION" in upper or "OOM" in upper:
        return "ERROR"
    if "WARN" in upper or "BACKOFF" in upper or "TIMEOUT" in upper or "RETRY" in upper:
        return "WARN"
    if "DEBUG" in upper:
        return "DEBUG"
    return "INFO"


class LiveKubernetesClientProvider:
    """Queries and mutates real Kubernetes clusters via the official kubernetes Python client."""

    def __init__(self) -> None:
        self.contexts: Dict[str, str] = {}  # cluster_id -> kube context_name (or '__incluster__')
        self.context_servers: Dict[str, str] = {}
        self.incluster: bool = False
        self.metrics_history: Dict[str, List[Dict[str, Any]]] = {}
        self.available: bool = self._discover_contexts()

    def _discover_contexts(self) -> bool:
        self.contexts.clear()
        self.context_servers.clear()
        self.incluster = False

        # 1. Try kubeconfig (KUBECONFIG or ~/.kube/config)
        print("ewrwrwerwr")
        try:
            print("Trying kubeconfig")
            # with open("./k8s-config.yml", "r") as f:
            #     kubeconfig = yaml.safe_load(f)
            # print(kubeconfig.keys())
            # print("Sfsdf",k8s_config)
            # return 1
            config.load_kube_config("./k8s-config.yml")
            contexts, active_ctx = config.list_kube_config_contexts('./k8s-config.yml')
            print(contexts)
            if contexts:
                for ctx in contexts:
                    ctx_name = ctx.get("name") or "default"
                    cid = _sanitize_cluster_id(ctx_name)
                    # Avoid collision if sanitized names collide
                    if cid in self.contexts:
                        cid = f"{cid}-{len(self.contexts)}"
                    self.contexts[cid] = ctx_name
                    cluster_ref = (ctx.get("context") or {}).get("cluster") or ctx_name
                    self.context_servers[cid] = str(cluster_ref)
                return True
        except Exception as e:
            print("srsrsrsrsr",e)
            return e

        # 2. Try in-cluster ServiceAccount
        try:
            print("Trying in-cluster config")
            config.load_incluster_config()
            self.incluster = True
            self.contexts["in-cluster"] = "__incluster__"
            host = os.environ.get("KUBERNETES_SERVICE_HOST", "kubernetes.default.svc")
            port = os.environ.get("KUBERNETES_SERVICE_PORT", "443")
            self.context_servers["in-cluster"] = f"https://{host}:{port}"
            return True
        except Exception:
            pass

        return False

    def reload(self) -> bool:
        self.available = self._discover_contexts()
        return self.available

    def _get_api_client(self, cluster_id: str) -> client.ApiClient:
        if cluster_id not in self.contexts:
            raise KeyError(f'Cluster "{cluster_id}" not found in kubeconfig.')
        ctx_name = self.contexts[cluster_id]
        if self.incluster or ctx_name == "__incluster__":
            config.load_incluster_config()
            return client.ApiClient()
        return config.new_client_from_config(context=ctx_name)

    def get_cluster_summaries(self) -> List[Dict[str, Any]]:
        summaries: List[Dict[str, Any]] = []
        for cid, ctx_name in self.contexts.items():
            try:
                api_client = self._get_api_client(cid)
                core_v1 = client.CoreV1Api(api_client)
                version_api = client.VersionApi(api_client)

                ns_list = [ns.metadata.name for ns in core_v1.list_namespace().items if ns.metadata and ns.metadata.name]
                nodes = core_v1.list_node().items
                pods = core_v1.list_pod_for_all_namespaces().items
                ver_info = version_api.get_code()
                k8s_version = getattr(ver_info, "git_version", "v1.x")

                server_url = api_client.configuration.host or self.context_servers.get(cid, "")
                provider, region = _infer_provider(ctx_name, server_url)

                degraded = any(
                    (p.status and p.status.phase not in ("Running", "Succeeded"))
                    for p in pods
                )

                summaries.append(
                    {
                        "id": cid,
                        "name": cid,
                        "contextName": ctx_name if ctx_name != "__incluster__" else "in-cluster",
                        "provider": provider,
                        "region": region,
                        "k8sVersion": k8s_version,
                        "status": "Degraded" if degraded else "Healthy",
                        "namespaces": sorted(ns_list)[:30] or ["default"],
                        "nodeCount": len(nodes),
                        "podCount": len(pods),
                    }
                )
            except Exception:
                provider, region = _infer_provider(ctx_name, self.context_servers.get(cid, ""))
                summaries.append(
                    {
                        "id": cid,
                        "name": cid,
                        "contextName": ctx_name,
                        "provider": provider,
                        "region": region,
                        "k8sVersion": "unknown",
                        "status": "Degraded",
                        "namespaces": ["default"],
                        "nodeCount": 0,
                        "podCount": 0,
                    }
                )
        return summaries

    def _fetch_pod_metrics_map(self, custom_api: client.CustomObjectsApi, namespace: str) -> Dict[str, Tuple[int, int]]:
        metrics_map: Dict[str, Tuple[int, int]] = {}
        try:
            res = custom_api.list_namespaced_custom_object(
                group="metrics.k8s.io",
                version="v1beta1",
                namespace=namespace,
                plural="pods",
            )
            for item in res.get("items", []):
                pod_name = item.get("metadata", {}).get("name")
                if not pod_name:
                    continue
                cpu_total = 0
                mem_total = 0
                for c in item.get("containers", []):
                    usage = c.get("usage", {})
                    cpu_total += parse_cpu_millicores(usage.get("cpu"))
                    mem_total += parse_memory_mib(usage.get("memory"))
                metrics_map[pod_name] = (cpu_total, mem_total)
        except ApiException:
            # metrics-server may not be installed on the cluster
            pass
        except Exception:
            pass
        return metrics_map

    def _fetch_node_metrics_map(self, custom_api: client.CustomObjectsApi) -> Dict[str, Tuple[int, int]]:
        metrics_map: Dict[str, Tuple[int, int]] = {}
        try:
            res = custom_api.list_cluster_custom_object(
                group="metrics.k8s.io",
                version="v1beta1",
                plural="nodes",
            )
            for item in res.get("items", []):
                node_name = item.get("metadata", {}).get("name")
                usage = item.get("usage", {})
                if node_name:
                    metrics_map[node_name] = (
                        parse_cpu_millicores(usage.get("cpu")),
                        parse_memory_mib(usage.get("memory")),
                    )
        except Exception:
            pass
        return metrics_map

    def get_namespace_snapshot(self, cluster_id: str, namespace: str) -> Optional[Dict[str, Any]]:
        api_client = self._get_api_client(cluster_id)
        core_v1 = client.CoreV1Api(api_client)
        apps_v1 = client.AppsV1Api(api_client)
        net_v1 = client.NetworkingV1Api(api_client)
        custom_api = client.CustomObjectsApi(api_client)

        pod_metrics_map = self._fetch_pod_metrics_map(custom_api, namespace)

        # Ingresses
        ingresses: List[Dict[str, Any]] = []
        try:
            for ing in net_v1.list_namespaced_ingress(namespace).items:
                rules = ing.spec.rules if ing.spec and ing.spec.rules else []
                host = rules[0].host if rules and rules[0].host else "*"
                target_services: List[str] = []
                for rule in rules:
                    if rule.http and rule.http.paths:
                        for p in rule.http.paths:
                            svc_name = p.backend.service.name if p.backend and p.backend.service else None
                            if svc_name and svc_name not in target_services:
                                target_services.append(svc_name)
                ing_class = (ing.spec.ingress_class_name if ing.spec else None) or "nginx"
                has_tls = bool(ing.spec and ing.spec.tls)
                ingresses.append(
                    {
                        "id": f"ing-{ing.metadata.name}",
                        "name": ing.metadata.name,
                        "namespace": namespace,
                        "host": host,
                        "ingressClass": ing_class,
                        "tls": has_tls,
                        "targetServiceNames": target_services,
                        "status": "Healthy",
                    }
                )
        except ApiException:
            pass

        # Services
        services: List[Dict[str, Any]] = []
        for svc in core_v1.list_namespaced_service(namespace).items:
            spec = svc.spec
            selector = spec.selector or {} if spec else {}
            selector_app = selector.get("app") or selector.get("app.kubernetes.io/name") or (
                next(iter(selector.values())) if selector else svc.metadata.name
            )
            ports = []
            if spec and spec.ports:
                for sp in spec.ports:
                    ports.append(f"{sp.port}/{sp.protocol or 'TCP'} -> {sp.target_port}")
            svc_type = (spec.type if spec and spec.type in ("ClusterIP", "LoadBalancer", "NodePort") else "ClusterIP")
            services.append(
                {
                    "id": f"svc-{svc.metadata.name}",
                    "name": svc.metadata.name,
                    "namespace": namespace,
                    "type": svc_type,
                    "clusterIp": (spec.cluster_ip if spec and spec.cluster_ip else "None"),
                    "ports": ports or ["80/TCP"],
                    "selectorApp": selector_app,
                    "status": "Healthy",
                }
            )

        # Workloads (Deployments + StatefulSets)
        workloads: List[Dict[str, Any]] = []
        for dep in apps_v1.list_namespaced_deployment(namespace).items:
            name = dep.metadata.name
            labels = (dep.spec.template.metadata.labels if dep.spec and dep.spec.template and dep.spec.template.metadata else None) or {}
            app_label = labels.get("app") or labels.get("app.kubernetes.io/name") or name
            containers = dep.spec.template.spec.containers if dep.spec and dep.spec.template and dep.spec.template.spec else []
            volumes = (dep.spec.template.spec.volumes if dep.spec and dep.spec.template and dep.spec.template.spec else None) or []
            cfg_refs, sec_refs, pvc_refs = self._extract_workload_refs(containers, volumes)
            desired = dep.spec.replicas if dep.spec and dep.spec.replicas is not None else 1
            ready = dep.status.ready_replicas if dep.status and dep.status.ready_replicas is not None else 0
            status = "Healthy" if ready >= desired and desired > 0 else ("Pending" if ready == 0 and desired > 0 else "Degraded")
            workloads.append(
                {
                    "id": f"dep-{name}",
                    "name": name,
                    "kind": "Deployment",
                    "namespace": namespace,
                    "appLabel": app_label,
                    "desiredReplicas": desired,
                    "readyReplicas": ready,
                    "image": containers[0].image if containers else "unknown",
                    "strategy": (dep.spec.strategy.type if dep.spec and dep.spec.strategy and dep.spec.strategy.type else "RollingUpdate"),
                    "configRefs": cfg_refs,
                    "secretRefs": sec_refs,
                    "pvcRefs": pvc_refs,
                    "status": status,
                }
            )

        for sts in apps_v1.list_namespaced_stateful_set(namespace).items:
            name = sts.metadata.name
            labels = (sts.spec.template.metadata.labels if sts.spec and sts.spec.template and sts.spec.template.metadata else None) or {}
            app_label = labels.get("app") or labels.get("app.kubernetes.io/name") or name
            containers = sts.spec.template.spec.containers if sts.spec and sts.spec.template and sts.spec.template.spec else []
            volumes = (sts.spec.template.spec.volumes if sts.spec and sts.spec.template and sts.spec.template.spec else None) or []
            cfg_refs, sec_refs, pvc_refs = self._extract_workload_refs(containers, volumes)
            if sts.spec and sts.spec.volume_claim_templates:
                for vct in sts.spec.volume_claim_templates:
                    if vct.metadata and vct.metadata.name and vct.metadata.name not in pvc_refs:
                        pvc_refs.append(vct.metadata.name)
            desired = sts.spec.replicas if sts.spec and sts.spec.replicas is not None else 1
            ready = sts.status.ready_replicas if sts.status and sts.status.ready_replicas is not None else 0
            status = "Healthy" if ready >= desired and desired > 0 else ("Pending" if ready == 0 and desired > 0 else "Degraded")
            workloads.append(
                {
                    "id": f"sts-{name}",
                    "name": name,
                    "kind": "StatefulSet",
                    "namespace": namespace,
                    "appLabel": app_label,
                    "desiredReplicas": desired,
                    "readyReplicas": ready,
                    "image": containers[0].image if containers else "unknown",
                    "strategy": "RollingUpdate",
                    "configRefs": cfg_refs,
                    "secretRefs": sec_refs,
                    "pvcRefs": pvc_refs,
                    "status": status,
                }
            )

        # Pods
        pods: List[Dict[str, Any]] = []
        now_dt = datetime.now(timezone.utc)
        for p in core_v1.list_namespaced_pod(namespace).items:
            pod_name = p.metadata.name
            labels = p.metadata.labels or {}
            app_label = labels.get("app") or labels.get("app.kubernetes.io/name") or pod_name
            workload_id = self._match_pod_workload(p, workloads, app_label)

            # Status detection
            pod_status = "Running"
            restarts = 0
            last_event = None
            if p.metadata.deletion_timestamp:
                pod_status = "Terminating"
            elif p.status:
                phase = p.status.phase or "Pending"
                c_statuses = p.status.container_statuses or []
                for cs in c_statuses:
                    restarts += int(cs.restart_count or 0)
                    if cs.state and cs.state.waiting and cs.state.waiting.reason:
                        reason = cs.state.waiting.reason
                        if reason in ("CrashLoopBackOff", "ImagePullBackOff", "ErrImagePull"):
                            pod_status = "CrashLoopBackOff"
                            last_event = cs.state.waiting.message or reason
                        elif pod_status == "Running":
                            pod_status = "Pending"
                            last_event = cs.state.waiting.message or reason
                if pod_status == "Running" and phase != "Running":
                    pod_status = "Pending" if phase == "Pending" else "Degraded"

            containers = [c.name for c in (p.spec.containers if p.spec and p.spec.containers else [])]
            cpu_req = 0
            cpu_lim = 0
            mem_req = 0
            mem_lim = 0
            if p.spec and p.spec.containers:
                for c in p.spec.containers:
                    res = c.resources
                    if res and res.requests:
                        cpu_req += parse_cpu_millicores(res.requests.get("cpu"))
                        mem_req += parse_memory_mib(res.requests.get("memory"))
                    if res and res.limits:
                        cpu_lim += parse_cpu_millicores(res.limits.get("cpu"))
                        mem_lim += parse_memory_mib(res.limits.get("memory"))

            cpu_req = cpu_req or 100
            cpu_lim = cpu_lim or max(500, cpu_req * 2)
            mem_req = mem_req or 128
            mem_lim = mem_lim or max(512, mem_req * 2)

            live_cpu, live_mem = pod_metrics_map.get(pod_name, (cpu_req if pod_status == "Running" else 0, mem_req if pod_status == "Running" else 0))

            created = p.metadata.creation_timestamp
            age_seconds = max(1, int((now_dt - created).total_seconds())) if created else 1

            history_key = f"{cluster_id}:{namespace}:{pod_name}"
            hist = self.metrics_history.setdefault(history_key, [])
            hist.append(
                {
                    "timestamp": _iso_now(),
                    "cpuMillicores": live_cpu,
                    "memMiB": live_mem,
                    "networkRxKBps": 0,
                    "networkTxKBps": 0,
                }
            )
            if len(hist) > 36:
                del hist[:-36]

            pods.append(
                {
                    "id": pod_name,
                    "name": pod_name,
                    "namespace": namespace,
                    "appLabel": app_label,
                    "workloadId": workload_id,
                    "nodeName": (p.spec.node_name if p.spec and p.spec.node_name else "unscheduled"),
                    "ip": (p.status.pod_ip if p.status and p.status.pod_ip else "0.0.0.0"),
                    "status": pod_status,
                    "restarts": restarts,
                    "ageSeconds": age_seconds,
                    "containers": containers or ["app"],
                    "cpuRequestMillicores": cpu_req,
                    "cpuLimitMillicores": cpu_lim,
                    "cpuCurrentMillicores": live_cpu,
                    "memRequestMiB": mem_req,
                    "memLimitMiB": mem_lim,
                    "memCurrentMiB": live_mem,
                    "metricsHistory": list(hist),
                    **({"lastEvent": last_event} if last_event else {}),
                }
            )

        # ConfigMaps, Secrets, PVCs
        configs: List[Dict[str, Any]] = []
        for cm in core_v1.list_namespaced_config_map(namespace).items:
            if cm.metadata.name == "kube-root-ca.crt":
                continue
            keys = list((cm.data or {}).keys())
            configs.append(
                {
                    "id": f"cm-{cm.metadata.name}",
                    "name": cm.metadata.name,
                    "kind": "ConfigMap",
                    "namespace": namespace,
                    "summary": f"{len(keys)} keys",
                    "status": "Healthy",
                }
            )
        for sec in core_v1.list_namespaced_secret(namespace).items:
            if sec.type == "kubernetes.io/service-account-token":
                continue
            configs.append(
                {
                    "id": f"sec-{sec.metadata.name}",
                    "name": sec.metadata.name,
                    "kind": "Secret",
                    "namespace": namespace,
                    "summary": sec.type or "Opaque",
                    "status": "Healthy",
                }
            )
        for pvc in core_v1.list_namespaced_persistent_volume_claim(namespace).items:
            storage = (
                pvc.spec.resources.requests.get("storage")
                if pvc.spec and pvc.spec.resources and pvc.spec.resources.requests
                else "PVC"
            )
            phase = pvc.status.phase if pvc.status else "Bound"
            configs.append(
                {
                    "id": f"pvc-{pvc.metadata.name}",
                    "name": pvc.metadata.name,
                    "kind": "PVC",
                    "namespace": namespace,
                    "summary": f"{storage} ({phase})",
                    "status": "Healthy" if phase == "Bound" else "Pending",
                }
            )

        # Update service status from matching workload
        for svc in services:
            matching_w = next((w for w in workloads if w["appLabel"] == svc["selectorApp"]), None)
            if matching_w:
                svc["status"] = matching_w["status"]

        return {
            "name": namespace,
            "status": "Active",
            "ingresses": ingresses,
            "services": services,
            "workloads": workloads,
            "pods": pods,
            "configs": configs,
        }

    def get_cluster_state(self, cluster_id: str, namespace_filter: Optional[str] = None) -> Optional[Dict[str, Any]]:
        if cluster_id not in self.contexts:
            return None
        api_client = self._get_api_client(cluster_id)
        core_v1 = client.CoreV1Api(api_client)
        version_api = client.VersionApi(api_client)
        custom_api = client.CustomObjectsApi(api_client)

        ctx_name = self.contexts[cluster_id]
        server_url = api_client.configuration.host or self.context_servers.get(cluster_id, "")
        provider, region = _infer_provider(ctx_name, server_url)
        try:
            k8s_version = version_api.get_code().git_version
        except Exception:
            k8s_version = "v1.x"

        node_metrics = self._fetch_node_metrics_map(custom_api)
        nodes: List[Dict[str, Any]] = []
        raw_nodes = core_v1.list_node().items
        all_pods = core_v1.list_pod_for_all_namespaces().items
        node_pod_counts: Dict[str, int] = {}
        for p in all_pods:
            if p.spec and p.spec.node_name:
                node_pod_counts[p.spec.node_name] = node_pod_counts.get(p.spec.node_name, 0) + 1

        for n in raw_nodes:
            n_name = n.metadata.name
            labels = n.metadata.labels or {}
            role = "control-plane" if (
                "node-role.kubernetes.io/control-plane" in labels
                or "node-role.kubernetes.io/master" in labels
            ) else "worker"
            instance_type = labels.get("node.kubernetes.io/instance-type") or labels.get("beta.kubernetes.io/instance-type") or "k8s-node"
            zone = labels.get("topology.kubernetes.io/zone") or labels.get("failure-domain.beta.kubernetes.io/zone") or region
            unschedulable = bool(n.spec and n.spec.unschedulable)
            ready_cond = any(
                c.type == "Ready" and c.status == "True"
                for c in (n.status.conditions if n.status and n.status.conditions else [])
            )
            status = "SchedulingDisabled" if (unschedulable or not ready_cond) else "Ready"
            cap = n.status.capacity if n.status and n.status.capacity else {}
            cpu_cap = parse_cpu_millicores(cap.get("cpu")) or 4000
            mem_cap = parse_memory_mib(cap.get("memory")) or 8192
            cpu_used, mem_used = node_metrics.get(n_name, (0, 0))
            kubelet_ver = n.status.node_info.kubelet_version if n.status and n.status.node_info else k8s_version
            nodes.append(
                {
                    "id": f"node-{n_name}",
                    "name": n_name,
                    "role": role,
                    "instanceType": instance_type,
                    "zone": zone,
                    "kubeletVersion": kubelet_ver,
                    "status": status,
                    "cpuCapacityMillicores": cpu_cap,
                    "cpuUsedMillicores": cpu_used,
                    "memCapacityMiB": mem_cap,
                    "memUsedMiB": mem_used,
                    "podCount": node_pod_counts.get(n_name, 0),
                }
            )

        ns_items = [ns.metadata.name for ns in core_v1.list_namespace().items if ns.metadata and ns.metadata.name]
        ns_names = sorted(ns_items)[:12]
        if namespace_filter and namespace_filter in ns_items and namespace_filter not in ns_names:
            ns_names.insert(0, namespace_filter)

        namespaces: Dict[str, Any] = {}
        degraded = False
        target_ns_list = [namespace_filter] if (namespace_filter and namespace_filter in ns_items) else ns_names[:4]
        for ns_name in ns_names:
            if ns_name in target_ns_list:
                snap = self.get_namespace_snapshot(cluster_id, ns_name)
                if snap:
                    namespaces[ns_name] = snap
                    if any(p["status"] in ("CrashLoopBackOff", "Pending", "Degraded") for p in snap["pods"]):
                        degraded = True
            else:
                namespaces[ns_name] = {
                    "name": ns_name,
                    "status": "Active",
                    "ingresses": [],
                    "services": [],
                    "workloads": [],
                    "pods": [],
                    "configs": [],
                }

        return {
            "id": cluster_id,
            "name": cluster_id,
            "contextName": ctx_name if ctx_name != "__incluster__" else "in-cluster",
            "provider": provider,
            "region": region,
            "k8sVersion": k8s_version,
            "apiServerEndpoint": server_url,
            "status": "Degraded" if degraded else "Healthy",
            "nodes": nodes,
            "namespaces": namespaces,
        }

    def get_pod_by_id(self, cluster_id: str, namespace: str, pod_name_or_id: str) -> Optional[Dict[str, Any]]:
        snap = self.get_namespace_snapshot(cluster_id, namespace)
        if not snap:
            return None
        return next((p for p in snap["pods"] if p["id"] == pod_name_or_id or p["name"] == pod_name_or_id), None)

    def get_pod_logs(self, cluster_id: str, namespace: str, pod_name: str, container: Optional[str] = None, tail_lines: int = 80) -> List[Dict[str, Any]]:
        api_client = self._get_api_client(cluster_id)
        core_v1 = client.CoreV1Api(api_client)
        try:
            pod_obj = core_v1.read_namespaced_pod(name=pod_name, namespace=namespace)
            target_container = container or (
                pod_obj.spec.containers[0].name if pod_obj.spec and pod_obj.spec.containers else None
            )
            raw_logs = core_v1.read_namespaced_pod_log(
                name=pod_name,
                namespace=namespace,
                container=target_container,
                tail_lines=tail_lines,
                timestamps=True,
            )
            entries: List[Dict[str, Any]] = []
            for idx, line in enumerate(raw_logs.splitlines()):
                if not line.strip():
                    continue
                parts = line.split(" ", 1)
                ts = _iso_now()
                msg = line
                if len(parts) == 2 and re.match(r"^\d{4}-\d{2}-\d{2}T", parts[0]):
                    ts = parts[0]
                    msg = parts[1]
                entries.append(
                    {
                        "id": f"k8s-log-{idx}-{hash(line) & 0xFFFF}",
                        "timestamp": ts,
                        "level": _detect_log_level(msg),
                        "container": target_container or "app",
                        "message": msg,
                    }
                )
            return entries
        except ApiException as e:
            return [
                {
                    "id": "k8s-log-err",
                    "timestamp": _iso_now(),
                    "level": "WARN",
                    "container": container or "kubelet",
                    "message": f"Kubernetes log stream unavailable ({e.status}): {e.reason}",
                }
            ]

    def scale_workload(self, cluster_id: str, namespace: str, workload_name: str, replicas: int) -> Dict[str, Any]:
        api_client = self._get_api_client(cluster_id)
        apps_v1 = client.AppsV1Api(api_client)
        target_replicas = max(0, min(50, int(round(replicas))))
        body = {"spec": {"replicas": target_replicas}}
        try:
            dep = apps_v1.patch_namespaced_deployment_scale(
                name=workload_name,
                namespace=namespace,
                body=body,
            )
            return {
                "ok": True,
                "workload": workload_name,
                "kind": "Deployment",
                "desiredReplicas": dep.spec.replicas,
                "readyReplicas": dep.status.replicas if dep.status else 0,
            }
        except ApiException as dep_err:
            if dep_err.status != 404:
                return {"ok": False, "error": f"Deployment scale failed: {dep_err.reason}"}
            try:
                sts = apps_v1.patch_namespaced_stateful_set_scale(
                    name=workload_name,
                    namespace=namespace,
                    body=body,
                )
                return {
                    "ok": True,
                    "workload": workload_name,
                    "kind": "StatefulSet",
                    "desiredReplicas": sts.spec.replicas,
                    "readyReplicas": sts.status.replicas if sts.status else 0,
                }
            except ApiException as sts_err:
                return {"ok": False, "error": f"Workload {workload_name} scale failed: {sts_err.reason}"}

    def restart_pod(self, cluster_id: str, namespace: str, pod_name: str, reason: Optional[str] = None) -> Dict[str, Any]:
        api_client = self._get_api_client(cluster_id)
        core_v1 = client.CoreV1Api(api_client)
        try:
            core_v1.delete_namespaced_pod(name=pod_name, namespace=namespace)
            return {
                "ok": True,
                "podName": pod_name,
                "action": "deleted_for_controller_restart",
                "reason": reason or "operator request",
            }
        except ApiException as e:
            return {"ok": False, "error": f"Failed to restart pod {pod_name}: {e.reason}"}

    def delete_pod(self, cluster_id: str, namespace: str, pod_name: str, force_replace: bool = True) -> Dict[str, Any]:
        api_client = self._get_api_client(cluster_id)
        core_v1 = client.CoreV1Api(api_client)
        try:
            kwargs: Dict[str, Any] = {"name": pod_name, "namespace": namespace}
            if not force_replace:
                kwargs["grace_period_seconds"] = 30
            core_v1.delete_namespaced_pod(**kwargs)
            return {
                "ok": True,
                "deletedPod": pod_name,
            }
        except ApiException as e:
            return {"ok": False, "error": f"Failed to delete pod {pod_name}: {e.reason}"}

    def update_workload_image(self, cluster_id: str, namespace: str, workload_name: str, new_image: str) -> Dict[str, Any]:
        api_client = self._get_api_client(cluster_id)
        apps_v1 = client.AppsV1Api(api_client)
        try:
            dep = apps_v1.read_namespaced_deployment(name=workload_name, namespace=namespace)
            containers = dep.spec.template.spec.containers if dep.spec and dep.spec.template and dep.spec.template.spec else []
            if not containers:
                return {"ok": False, "error": f"No containers found in Deployment {workload_name}"}
            prev_image = containers[0].image
            patch_body = {
                "spec": {
                    "template": {
                        "spec": {
                            "containers": [{"name": containers[0].name, "image": new_image}]
                        }
                    }
                }
            }
            apps_v1.patch_namespaced_deployment(name=workload_name, namespace=namespace, body=patch_body)
            return {"ok": True, "workload": workload_name, "previousImage": prev_image, "newImage": new_image}
        except ApiException as dep_err:
            if dep_err.status != 404:
                return {"ok": False, "error": f"Image update failed: {dep_err.reason}"}
            try:
                sts = apps_v1.read_namespaced_stateful_set(name=workload_name, namespace=namespace)
                containers = sts.spec.template.spec.containers if sts.spec and sts.spec.template and sts.spec.template.spec else []
                if not containers:
                    return {"ok": False, "error": f"No containers found in StatefulSet {workload_name}"}
                prev_image = containers[0].image
                patch_body = {
                    "spec": {
                        "template": {
                            "spec": {
                                "containers": [{"name": containers[0].name, "image": new_image}]
                            }
                        }
                    }
                }
                apps_v1.patch_namespaced_stateful_set(name=workload_name, namespace=namespace, body=patch_body)
                return {"ok": True, "workload": workload_name, "previousImage": prev_image, "newImage": new_image}
            except ApiException as sts_err:
                return {"ok": False, "error": f"Workload {workload_name} image update failed: {sts_err.reason}"}

    @staticmethod
    def _extract_workload_refs(containers: List[Any], volumes: List[Any]) -> Tuple[List[str], List[str], List[str]]:
        cfg_refs: List[str] = []
        sec_refs: List[str] = []
        pvc_refs: List[str] = []
        for vol in volumes:
            if getattr(vol, "config_map", None) and vol.config_map.name and vol.config_map.name not in cfg_refs:
                cfg_refs.append(vol.config_map.name)
            if getattr(vol, "secret", None) and vol.secret.secret_name and vol.secret.secret_name not in sec_refs:
                sec_refs.append(vol.secret.secret_name)
            if getattr(vol, "persistent_volume_claim", None) and vol.persistent_volume_claim.claim_name:
                cname = vol.persistent_volume_claim.claim_name
                if cname not in pvc_refs:
                    pvc_refs.append(cname)
        for c in containers:
            for ef in getattr(c, "env_from", None) or []:
                if getattr(ef, "config_map_ref", None) and ef.config_map_ref.name and ef.config_map_ref.name not in cfg_refs:
                    cfg_refs.append(ef.config_map_ref.name)
                if getattr(ef, "secret_ref", None) and ef.secret_ref.name and ef.secret_ref.name not in sec_refs:
                    sec_refs.append(ef.secret_ref.name)
        return cfg_refs, sec_refs, pvc_refs

    @staticmethod
    def _match_pod_workload(pod: Any, workloads: List[Dict[str, Any]], app_label: str) -> str:
        owners = (pod.metadata.owner_references if pod.metadata and pod.metadata.owner_references else None) or []
        for owner in owners:
            if owner.kind == "StatefulSet":
                w = next((item for item in workloads if item["kind"] == "StatefulSet" and item["name"] == owner.name), None)
                if w:
                    return w["id"]
            if owner.kind == "ReplicaSet":
                # ReplicaSet names are <deployment>-<hash>
                w = next(
                    (
                        item
                        for item in workloads
                        if item["kind"] == "Deployment" and owner.name.startswith(f"{item['name']}-")
                    ),
                    None,
                )
                if w:
                    return w["id"]
        w_by_label = next((item for item in workloads if item["appLabel"] == app_label), None)
        return w_by_label["id"] if w_by_label else f"standalone-{pod.metadata.name}"
