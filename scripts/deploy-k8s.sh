#!/usr/bin/env bash
set -euo pipefail

environment="${1:?Pass staging or production}"
case "$environment" in
  staging|production) ;;
  *) echo 'Unknown deployment environment' >&2; exit 1 ;;
esac

: "${KUBE_CONFIG:?Set the raw kubeconfig in KUBE_CONFIG}"
: "${DEPLOY_URL:?Set DEPLOY_URL to the environment HTTPS origin}"
: "${BACKEND_DIGEST:?Set BACKEND_DIGEST}"
: "${FRONTEND_DIGEST:?Set FRONTEND_DIGEST}"
: "${K8S_POSTGRES_CIDR:?Set K8S_POSTGRES_CIDR}"
: "${K8S_REDIS_CIDR:?Set K8S_REDIS_CIDR}"
: "${K8S_OIDC_CIDR:?Set K8S_OIDC_CIDR}"
[[ "$BACKEND_DIGEST" =~ ^sha256:[0-9a-f]{64}$ && "$FRONTEND_DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]]

read -r host origin < <(node -e '
  const url = new URL(process.argv[1]);
  if (url.protocol !== "https:" || url.pathname !== "/" ||
      url.search || url.hash || url.username || url.password) {
    throw new Error("DEPLOY_URL must be an HTTPS origin");
  }
  console.log(url.hostname, url.origin);
' "$DEPLOY_URL")

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -r -- "$work"' EXIT
cp -R "$root/k8s/." "$work/"
jq -n --arg env "$environment" --arg host "$host" --arg origin "$origin" \
  --arg postgres "$K8S_POSTGRES_CIDR" --arg redis "$K8S_REDIS_CIDR" --arg oidc "$K8S_OIDC_CIDR" \
  --arg backend "$BACKEND_DIGEST" --arg frontend "$FRONTEND_DIGEST" '{
    apiVersion: "kustomize.config.k8s.io/v1beta1",
    kind: "Kustomization",
    resources: ["overlays/" + $env],
    images: [
      {name: "ghcr.io/codev-workshops/timesheet-backend", digest: $backend},
      {name: "ghcr.io/codev-workshops/timesheet-frontend", digest: $frontend}
    ],
    patches: [{
      target: {kind: "Ingress", name: "timesheet"},
      patch: ([
        {op: "replace", path: "/spec/rules/0/host", value: $host},
        {op: "replace", path: "/spec/tls/0/hosts/0", value: $host}
      ] | tojson)
    }, {
      target: {kind: "ConfigMap", name: "timesheet-config"},
      patch: ([
        {op: "replace", path: "/data/CORS_ORIGINS", value: $origin},
        {op: "replace", path: "/data/OIDC_REDIRECT_URI", value: ($origin + "/api/auth/oidc/callback")}
      ] | tojson)
    }, {
      target: {kind: "NetworkPolicy", name: "allow-backend-dependencies"},
      patch: ([
        {op: "replace", path: "/spec/egress/0/to/0/ipBlock/cidr", value: $postgres},
        {op: "replace", path: "/spec/egress/1/to/0/ipBlock/cidr", value: $redis},
        {op: "replace", path: "/spec/egress/2/to/0/ipBlock/cidr", value: $oidc}
      ] | tojson)
    }]
  }' > "$work/kustomization.yaml"

kube() {
  kubectl --kubeconfig <(printf '%s' "$KUBE_CONFIG") "$@"
}

kubectl kustomize "$work" | kube -n "timesheet-$environment" apply -f -
kube -n "timesheet-$environment" rollout status deployment/timesheet-backend --timeout=5m
kube -n "timesheet-$environment" rollout status deployment/timesheet-frontend --timeout=5m
