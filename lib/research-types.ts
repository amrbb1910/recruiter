export type Publisher = {
  name: string;
  url: string;
  source?: string;
  entityId?: string;
  description?: string;
};
export type EmailSource = {url: string; kind: string; edition?: string};
export type ResearchEmail = {
  email: string;
  category: string;
  priority: number;
  evidence: string;
  sources: EmailSource[];
};
export type Target = {url: string; depth: number; priority: number; kind?: string; edition?: string};
export type PageScan = {
  url: string;
  status: 'read' | 'partial' | 'unread' | 'absent';
  detail?: string;
  retryable?: boolean;
  retryAfter?: number;
  title?: string;
  description?: string;
  emails: ResearchEmail[];
  links: Target[];
  forms: {url: string; label: string}[];
  profiles: {url: string; label: string}[];
};
export type SearchQuery = {query: string; lang: string};
export type SearchPage = {publishers: Publisher[]; next?: number; provider: string; providerLimit?: boolean};
export type PublisherRun = {
  publisher: Publisher;
  queue: Target[];
  fallback: Target[];
  checked: PageScan[];
  contacts: ResearchEmail[];
  lookupComplete?: boolean;
  lookupError?: string;
};
export type RunOptions = {
  topic: string; languages: string[]; publisherLimit: number; queryPages: number; sitePages: number;
};
export type ResearchRun = {
  options: RunOptions;
  queries: (SearchQuery & {offset: number; pages: number; done?: string; error?: string; provider?: string})[];
  publishers: PublisherRun[];
  phase: 'running' | 'paused' | 'complete';
};
