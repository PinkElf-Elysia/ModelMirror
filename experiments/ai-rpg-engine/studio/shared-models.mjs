// Explicit RPG model scope. Availability still comes from the central control plane.
export const sharedStoryModels=Object.freeze([
 'google/gemini-3.8-flash','google/gemini-4-argon',
 'anthropic/claude-opus-4.6','google/gemini-4-hydrogen',
 'google/gemini-4-carbon','deepseek/deepseek-v4.1-flash-1017',
 'google/gemini-4-neon'
]);

// Keep the existing card sampling policy; Opus uses temperature alone.
export function storyParameters(model,parameters){const result={...parameters};if(model==='anthropic/claude-opus-4.6')delete result.top_p;return result;}
export function preferredStoryModel(catalog,models){return models.map(m=>catalog.find(c=>c.model===m.model&&c.available)).find(Boolean);}
