import {canonical,sha} from '../plugins/catalog.mjs';
import {artifactChanges,baseChanges} from './generation-deadline-digests.mjs';

// Translate reviewed transport-only edits on a temporary validation copy.
// The original validator still checks the complete descriptor and setup.
export function deadlineRuntimeStatus(session, current, validate) {
  const result = validate(session);
  const saved = session.runtime;
  if (result.compatible || !saved?.descriptor || saved.hash !== sha(canonical(saved.descriptor))) return result;
  const descriptor = structuredClone(saved.descriptor);
  let changed = false;
  function translate(artifacts, installed, prefix = '') {
    if (!artifacts || !installed) return;
    for (const [path, before] of Object.entries(artifacts)) {
      const after = installed[path];
      if (artifactChanges[prefix + path]?.[after]?.includes(before)) {
        artifacts[path] = after;
        changed = true;
      }
    }
  }
  translate(descriptor.artifacts, current.artifacts);
  translate(descriptor.hostArtifacts, current.hostArtifacts);
  translate(descriptor.content?.cardArtifacts, current.content?.cardArtifacts);
  if (descriptor.cardId === current.cardId)
    translate(descriptor.transportArtifacts, current.transportArtifacts, current.cardId + '-card/');
  if (baseChanges[current.baseRuntimeHash]?.includes(descriptor.baseRuntimeHash)) {
    descriptor.baseRuntimeHash = current.baseRuntimeHash;
    changed = true;
  }
  if (!changed) return result;
  const checked = validate({...session, runtime:{...saved, descriptor, hash:sha(canonical(descriptor))}});
  return checked.compatible ? {...checked, hash:saved.hash} : result;
}

export function beforeGenerationDeadline(artifacts) {
  const prior = {...artifacts};
  for (const [path, installed] of Object.entries(artifacts)) {
    const previous = artifactChanges[path]?.[installed];
    if (previous?.length === 1) prior[path] = previous[0];
  }
  return prior;
}
