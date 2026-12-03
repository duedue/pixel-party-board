// Shared agent-type defaults and resolver for the server and page.
export const JOBS = Object.freeze(['pioneer', 'art', 'scholar', 'sentinel', 'aide', 'observer']);
export const BUILTIN = Object.freeze({
  'general-purpose': 'pioneer', explore: 'observer', plan: 'scholar',
  'claude-code-guide': 'scholar', 'statusline-setup': 'aide',
  pioneer: 'pioneer', art: 'art', scholar: 'scholar', sentinel: 'sentinel', aide: 'aide', observer: 'observer',
});
export function jobOf(type, jobs = {}) {
  const lower = String(type || '').toLowerCase();
  return (Object.hasOwn(jobs, lower) ? jobs[lower] : undefined) ??
    (Object.hasOwn(BUILTIN, lower) ? BUILTIN[lower] : undefined) ?? 'pioneer';
}
