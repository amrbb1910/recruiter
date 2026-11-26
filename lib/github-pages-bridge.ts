export const BRIDGE_PROTOCOL = 'outreach-desk-research-v1';
export const PAGES_ORIGIN = 'https://amrbb1910.github.io';
export const SITES_ORIGIN = 'https://outreach-desk-mikolaj.mik987987.chatgpt.site';
export const BRIDGE_PATH = '/github-connect';

export function isResearchPath(value: unknown): value is 'page' | 'publishers' {
  return value === 'page' || value === 'publishers';
}
