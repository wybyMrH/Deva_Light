import { retrying } from "./retry.js";

// Keep acknowledgement scoped to one request, even when several share a project.
const requests = new Map();
let sequence = 0;

function waiting(light) {
  if (light.status !== "Waiting") return [];
  const sessions = light.sessions?.filter(s => s.status === "Waiting") || [];
  return sessions.length ? sessions : light.status === "Waiting" ? [light] : [];
}
const key = s => s.session_id ?? "project:" + s.project_id;
export function syncWaiting(lights, now = Date.now()) {
  const active = new Set();
  for (const light of lights) {
    for (const session of waiting(light)) {
      const id = key(session);
      active.add(id);
      const action = session.pending_action || session.pendingAction;
      const token = action?.action_id ?? action?.actionId ?? null;
      if (requests.get(id)?.token !== token) {
        const at = action?.created_at_ms || session.observation?.at || now;
        requests.set(id, {token, at, sequence: sequence++, seen:false});
      }
    }
  }
  for (const id of requests.keys()) if (!active.has(id)) requests.delete(id);
}

export function silence(light) {
  for (const s of waiting(light)) {
    const request = requests.get(key(s));
    if (request) request.seen = true;
  }
}
export function pulsing(light) {
  return waiting(light).some(s => !requests.get(key(s))?.seen);
}

function compare(a,b) {
  return a.at - b.at || a.sequence - b.sequence;
}
export function priority(lights, dock = false) {
  const first = light => waiting(light).map(s => requests.get(key(s))).filter(Boolean).sort(compare)[0];
  const rank = light => light.status === "Error" ? 1 : retrying(light) ? 2 :
    light.status === "Working" ? 3 : 4;
  return [...lights].sort((a,b) => {
    const x = first(a), y = first(b);
    if (x && y) return compare(x,y);
    if (x || y) return x ? -1 : 1;
    return dock ? rank(a) - rank(b) : 0;
  });
}
