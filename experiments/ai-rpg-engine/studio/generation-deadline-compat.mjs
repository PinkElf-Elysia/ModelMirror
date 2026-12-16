import {readFile} from 'node:fs/promises';
import {canonical,sha} from '../plugins/catalog.mjs';
import {beforeManagedContext,priorContextStatus} from './managed/prior-context.mjs';
import {artifactChanges,baseChanges} from './generation-deadline-digests.mjs';

// Translate reviewed transport-only edits on a temporary validation copy.
// The original validator still checks the complete descriptor and setup.
export function deadlineRuntimeStatus(session, current, validate) {
  const result = priorContextStatus(session,validate);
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

const importBaseline = JSON.parse(await readFile(new URL('./imported-runtime-baseline.json', import.meta.url), 'utf8'));

export function beforeTranscriptImport(artifacts) {
  const prior = beforeManagedContext(artifacts);
  for (const [path, [previous, installed]] of Object.entries(importBaseline.artifacts)) {
    if (prior[path] === installed) prior[path] = previous;
  }
  return prior;
}

export function beforeGenerationDeadline(artifacts) {
  artifacts = beforeTranscriptImport(artifacts);
  const prior = {...artifacts};
  for (const [path, installed] of Object.entries(artifacts)) {
    const previous = artifactChanges[path]?.[installed];
    if (previous?.length === 1) prior[path] = previous[0];
  }
  return prior;
}
