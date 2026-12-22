#!/usr/bin/env bash
set -euo pipefail

environment="${1:?Pass staging or production}"
case "$environment" in
  staging|production) ;;
  *) echo 'Unknown deployment environment' >&2; exit 1 ;;
esac

: "${KUBE_CONFIG:?Set the raw kubeconfig in KUBE_CONFIG}"
: "${DEPLOY_URL:?Set DEPLOY_URL to the environment HTTP(S) URL}"
: "${BACKEND_DIGEST:?Set BACKEND_DIGEST}"
: "${FRONTEND_DIGEST:?Set FRONTEND_DIGEST}"
[[ "$BACKEND_DIGEST" =~ ^sha256:[0-9a-f]{64}$ && "$FRONTEND_DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]]

host="$(node -e '
  const url = new URL(process.argv[1]);
  if (!["http:", "https:"].includes(url.protocol) || url.pathname !== "/" ||
      url.search || url.hash || url.username || url.password) {
    throw new Error("DEPLOY_URL must be an HTTP(S) origin");
  }
  process.stdout.write(url.hostname);
' "$DEPLOY_URL")"

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -r -- "$work"' EXIT
cp -R "$root/k8s/." "$work/"
jq -n --arg env "$environment" --arg host "$host" \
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
      patch: ([{op: "add", path: "/spec/rules/0/host", value: $host}] | tojson)
    }]
  }' > "$work/kustomization.yaml"

kube() {
  kubectl --kubeconfig <(printf '%s' "$KUBE_CONFIG") "$@"
}

kubectl kustomize "$work" | kube -n "timesheet-$environment" apply -f -
kube -n "timesheet-$environment" rollout status deployment/timesheet-backend --timeout=5m
kube -n "timesheet-$environment" rollout status deployment/timesheet-frontend --timeout=5m
