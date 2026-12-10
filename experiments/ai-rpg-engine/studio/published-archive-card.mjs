import {canonical, fail, sha256, validateDocument} from '../authoring/contracts.mjs';
import {dialoguePreview} from '../authoring/dialogue.mjs';
import {compilePublishedWorldbook} from './published-archive-worldbook.mjs';

// The caller loads a fixed published version and supplies its trusted identity.
// Authoring draft data and client-provided prompt text never enter this contract.
export function createPublishedArchiveCard({cardId, workId, versionId, document}) {
  if (typeof cardId !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(cardId) ||
      typeof workId !== 'string' || !/^work-[0-9a-f]{64}$/.test(workId) ||
      typeof versionId !== 'string' || !/^version-[0-9a-f]{64}$/.test(versionId)) {
    fail('PUBLISHED_ARCHIVE_REFERENCE_INVALID');
  }
  const source = validateDocument(document);
  if (source.kind === 'character' || source.enhancements.dialogue.mode !== 'opening') {
    fail('PUBLISHED_ARCHIVE_DOCUMENT_UNSUPPORTED');
  }
  if (!source.sources.system.trim()) fail('AUTHORING_SYSTEM_REQUIRED');
  const context = compilePublishedWorldbook(source);
  const openings = Object.freeze(dialoguePreview(source.enhancements).choices);
  const configurationHash = sha256(canonical(source));
  return Object.freeze({
    cardId, workId, versionId, configurationHash,
    name: source.metadata.name, system: source.sources.system,
    opening: openings[0] ?? '', openings,
    assemble(session, input) {
      const {system, current} = context(input);
      return {current, messages: [{role: 'system', content: system}, ...session.history, {role: 'user', content: current}]};
    }
  });
}
