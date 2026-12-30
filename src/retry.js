// Acknowledgement is local to the current uninterrupted retry episode.
// Never invoke confirm_light: a reconnecting turn is still working.
const seen = new Set();
export function syncRetries(lights) {
  const current = new Set();
  for (const light of lights) {
    for (const session of light.sessions || []) {
      if (session.observation?.retrying) current.add(session.session_id);
    }
  }
  for (const id of seen) if (!current.has(id)) seen.delete(id);
}

export function flashing(session) {
  return session.status === "Working" && session.observation?.retrying &&
    !session.observation.disconnected && !seen.has(session.session_id);
}

export function retrying(light) {
  return light.status === "Working" && !!light.sessions?.some(flashing);
}

export function acknowledge(sessions) {
  for (const session of sessions) {
    if (flashing(session)) seen.add(session.session_id);
  }
}
