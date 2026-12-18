from __future__ import annotations

import os
from typing import Any, Dict, List, Optional

from k8s_mcp_backend.fallback_store import FallbackClusterStore
from k8s_mcp_backend.k8s_client import LiveKubernetesClientProvider


class K8sService:
    """Unified Kubernetes service backed by the official kubernetes Python client API,
    with automatic fallback when no kubeconfig or in-cluster ServiceAccount is present."""

    def __init__(self) -> None:
        self.live_provider = LiveKubernetesClientProvider()
        self.fallback_store = FallbackClusterStore()
        force_fallback = os.environ.get("K8S_MODE", "").lower() == "fallback"
        self.use_live = (not force_fallback) and self.live_provider.available

    @property
    def mode(self) -> str:
        return "kubernetes-client" if self.use_live else "fallback"

    def reload_kubeconfig(self) -> str:
        force_fallback = os.environ.get("K8S_MODE", "").lower() == "fallback"
        if not force_fallback and self.live_provider.reload():
            self.use_live = True
        else:
            self.use_live = False
        return self.mode

    def tick(self) -> None:
        if not self.use_live:
            self.fallback_store.tick()

    def get_cluster_summaries(self) -> List[Dict[str, Any]]:
        if self.use_live:
            return self.live_provider.get_cluster_summaries()
        return self.fallback_store.get_cluster_summaries()

    def get_cluster_state(self, cluster_id: str, namespace_filter: Optional[str] = None) -> Optional[Dict[str, Any]]:
        if self.use_live:
            return self.live_provider.get_cluster_state(cluster_id, namespace_filter=namespace_filter)
        return self.fallback_store.get_cluster_state(cluster_id)

    def get_namespace_snapshot(self, cluster_id: str, namespace: str) -> Optional[Dict[str, Any]]:
        if self.use_live:
            return self.live_provider.get_namespace_snapshot(cluster_id, namespace)
        return self.fallback_store.get_namespace_snapshot(cluster_id, namespace)

    def get_pod_by_id(self, cluster_id: str, namespace: str, pod_name_or_id: str) -> Optional[Dict[str, Any]]:
        if self.use_live:
            return self.live_provider.get_pod_by_id(cluster_id, namespace, pod_name_or_id)
        return self.fallback_store.get_pod_by_id(cluster_id, namespace, pod_name_or_id)

    def get_pod_logs(
        self, cluster_id: str, namespace: str, pod_id_or_name: str, tail_lines: int = 80
    ) -> List[Dict[str, Any]]:
        if self.use_live:
            return self.live_provider.get_pod_logs(cluster_id, namespace, pod_id_or_name, tail_lines=tail_lines)
        return self.fallback_store.get_pod_logs(pod_id_or_name)

    def scale_workload(self, cluster_id: str, namespace: str, workload_name: str, replicas: int) -> Dict[str, Any]:
        if self.use_live:
            return self.live_provider.scale_workload(cluster_id, namespace, workload_name, replicas)
        return self.fallback_store.scale_workload(cluster_id, namespace, workload_name, replicas)

    def restart_pod(self, cluster_id: str, namespace: str, pod_name: str, reason: Optional[str] = None) -> Dict[str, Any]:
        if self.use_live:
            return self.live_provider.restart_pod(cluster_id, namespace, pod_name, reason=reason)
        return self.fallback_store.restart_pod(cluster_id, namespace, pod_name, reason=reason)

    def delete_pod(self, cluster_id: str, namespace: str, pod_name: str, force_replace: bool = True) -> Dict[str, Any]:
        if self.use_live:
            return self.live_provider.delete_pod(cluster_id, namespace, pod_name, force_replace=force_replace)
        return self.fallback_store.delete_pod(cluster_id, namespace, pod_name, force_replace=force_replace)

    def update_workload_image(self, cluster_id: str, namespace: str, workload_name: str, new_image: str) -> Dict[str, Any]:
        if self.use_live:
            return self.live_provider.update_workload_image(cluster_id, namespace, workload_name, new_image)
        return self.fallback_store.update_workload_image(cluster_id, namespace, workload_name, new_image)


k8s_service = K8sService()
