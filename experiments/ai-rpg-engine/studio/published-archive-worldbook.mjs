import {fail} from '../authoring/contracts.mjs';

const joinParts = parts => parts.filter(part => part !== '').join('\n\n');

// The published collection uses literal keywords on the current player's input.
// Reject other rule types at registration, before gameplay can discard a rule.
export function compilePublishedWorldbook(document) {
  const entries = document.worldbook.entries.filter(entry => entry.enabled);
  const parts = [{order: document.settings.orders.system, index: -1, body: document.sources.system}];
  for (const [index, entry] of entries.entries()) {
    if (entry.regex || entry.mode !== 'regular' || entry.chance !== 100 ||
        entry.depth !== 0 || entry.rule !== 'or' || entry.roles.length !== 1 ||
        entry.roles[0] !== 'user' || entry.targets.length !== 1 ||
        entry.targets[0] !== 'system' || !entry.keywords.length ||
        entry.keywords.some(keyword => !keyword.trim())) {
      fail('PUBLISHED_ARCHIVE_WORLDBOOK_UNSUPPORTED', '/worldbook/entries/' + entry.id);
    }
    parts.push({order: entry.order, index, body: entry.body, keywords: entry.keywords.map(keyword => keyword.toLowerCase())});
  }
  parts.sort((a, b) => a.order - b.order || a.index - b.index);
  const {prefix, suffix} = document.sources;
  return input => {
    const current = joinParts([prefix, input, suffix]);
    if ([...current].length > 1000000) fail('AUTHORING_WORLDBOOK_OUTPUT_CAPACITY');
    let selected;
    if (entries.length) {
      const folded = current.toLowerCase();
      let comparisons = 0;
      selected = parts.filter(part => {
        if (!part.keywords) return true;
        comparisons += part.keywords.length * (current.length + 1);
        if (comparisons > 20000000) fail('AUTHORING_WORLDBOOK_MATCH_CAPACITY');
        return part.keywords.some(keyword => folded.includes(keyword));
      });
    } else selected = parts;
    const system = joinParts(selected.map(part => part.body));
    if ([...system].length > 1000000) fail('AUTHORING_WORLDBOOK_OUTPUT_CAPACITY');
    return {system, current};
  };
}
