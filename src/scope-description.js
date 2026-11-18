export function scopeDescription(scope) {
  if (!scope) return "";
  return `Changes since ${scope.label}: ${scope.requestedSha.slice(0, 10)}${scope.requestedSha !== scope.baselineSha ? ` → verified rebased baseline ${scope.baselineSha.slice(0, 10)}` : ""} through ${scope.headSha.slice(0, 10)}. ${scope.priorWalkthrough ? "Matching full walkthrough used as historical background." : "Standalone delta; no matching full walkthrough used."} Earlier approvals apply to their recorded revision, not this head.`;
}

export function reviewStorageKey(meta) {
  const suffix = meta?.scope ? `:since:${meta.scope.baselineSha}:${meta.headSha}` : "";
  return `review-${meta?.url || meta?.title || "local"}${suffix}`;
}

export function scopeRerunCommand(meta) {
  return meta.scope
    ? `review https://github.com/${meta.owner}/${meta.repo}/pull/${meta.number} --since ${meta.scope.requestedSha}`
    : "review";
}
