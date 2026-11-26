import robotsParser from 'robots-parser';

// These caches are local to a worker isolate. Results also survive pause/reload in the browser.
const policies = new Map<string, {until: number; parser: ReturnType<typeof robotsParser>}>();
const dnsCache = new Map<string, number>();
const cooldown = new Map<string, number>();
const agent = 'OutreachDesk/2.0 (public publisher contact research)';
const maxRedirects = 4;

export class AccessError extends Error {
  status: number;
  retryable: boolean;
  retryAfter: number;
  constructor(message: string, status = 0, retryable = false, retryAfter = 0) {
    super(message);
    this.status = status;
    this.retryable = retryable;
    this.retryAfter = retryAfter;
  }
}

export function publicUrl(value: string) {
  const url = new URL(value.includes('://') ? value : 'https://' + value);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port ||
      !/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z][a-z\d-]+$/i.test(url.hostname) ||
      /\.(?:local|internal|localhost|test|invalid|onion|lan|home|arpa)$/i.test(url.hostname)) {
    throw new AccessError('Enter a public website URL.');
  }
  url.hash = '';
  return url;
}

function publicAddress(address: string) {
  if (address.includes(':')) return /^[23][a-f0-9]{3}:/i.test(address) && !/^2001:(?:db8|0):/i.test(address) && !/^2002:/i.test(address);
  const [a,b,c,d,...extra] = address.split('.').map(Number);
  if (extra.length || ![a,b,c,d].every(n => Number.isInteger(n) && n >= 0 && n <= 255)) return false;
  return a > 0 && a < 224 && ![10,127].includes(a) && !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && [0,168].includes(b)) && !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113);
}

function boundedSet<T>(cache: Map<string,T>, key: string, item: T) {
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  cache.set(key,item);
}

async function checkDns(host: string, signal: AbortSignal) {
  if ((dnsCache.get(host) ?? 0) > Date.now()) return;
  const addresses = (await Promise.all(['A','AAAA'].map(async type => {
    const url = new URL('https://cloudflare-dns.com/dns-query');
    url.search = new URLSearchParams({name:host,type}).toString();
    const response = await fetch(url, {signal, headers:{accept:'application/dns-json'}});
    if (!response.ok) throw new AccessError('DNS service temporarily unavailable.',response.status,true);
    const data = await response.json() as {Status: number; Answer?: {type: number; data: string}[]};
    if (data.Status === 3) throw new AccessError('The domain could not be found in DNS.');
    if (data.Status !== 0) throw new AccessError('Could not resolve the domain.',0,true);
    return (data.Answer ?? []).filter(a => a.type === 1 || a.type === 28).map(a => a.data);
  }))).flat();
  if (!addresses.length || addresses.some(address => !publicAddress(address))) throw new AccessError('The address could not be safely reached.');
  boundedSet(dnsCache,host,Date.now()+60_000);
}

function readRetryAfter(value: string | null) {
  if (!value) return 0;
  const seconds = Number(value);
  return Number.isFinite(seconds) ? Math.max(0,seconds) : Math.max(0,(Date.parse(value)-Date.now())/1000) || 0;
}

async function request(url: URL, signal: AbortSignal) {
  const hold = (cooldown.get(url.origin) ?? 0) - Date.now();
  if (hold > 0) throw new AccessError('The website requested a delay.',429,true,Math.ceil(hold/1000));
  await checkDns(url.hostname,signal);
  const response = await fetch(url,{signal,redirect:'manual',headers:{'User-Agent':agent,Accept:'text/html, application/pdf, application/json, text/plain;q=0.8'}});
  if ([408,425,429,500,502,503,504].includes(response.status)) {
    const retryAfter = readRetryAfter(response.headers.get('Retry-After')) || (response.status === 429 ? 30 : 0);
    if (retryAfter) boundedSet(cooldown,url.origin,Date.now()+retryAfter*1000);
    await response.body?.cancel();
    throw new AccessError('Website returned HTTP '+response.status+'.',response.status,true,retryAfter);
  }
  return response;
}

export async function boundedBody(response: Response, max: number) {
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  let truncated = false;
  if (reader) {
    try {
      for (;;) {
        const {done,value} = await reader.read();
        if (done) break;
        chunks.push(value.subarray(0,max-length));
        length += chunks[chunks.length-1].length;
        if (value.length > chunks[chunks.length-1].length) {
          truncated = true;
          await reader.cancel();
          break;
        }
      }
    } finally { reader.releaseLock(); }
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length; }
  return {bytes,truncated};
}

async function checkRobots(url: URL, signal: AbortSignal) {
  let policy = policies.get(url.origin);
  if (!policy || policy.until < Date.now()) {
    const robotsUrl = url.origin+'/robots.txt';
    let location = publicUrl(robotsUrl);
    let response: Response | undefined;
    for (let i=0; i<maxRedirects; i++) {
      response = await request(location,signal);
      const redirect = response.headers.get('Location');
      if (response.status < 300 || response.status >= 400 || !redirect) break;
      await response.body?.cancel();
      location = publicUrl(new URL(redirect,location).href);
    }
    if (!response || (!response.ok && response.status !== 404 && response.status !== 410)) {
      await response?.body?.cancel();
      throw new AccessError('The website’s robots.txt could not be read.',response?.status);
    }
    const {bytes,truncated} = await boundedBody(response,512_000);
    if (truncated) throw new AccessError('The website’s robots.txt exceeds the size limit.');
    policy = {until:Date.now()+900_000,parser:robotsParser(robotsUrl,response.ok ? new TextDecoder().decode(bytes) : '')};
    boundedSet(policies,url.origin,policy);
  }
  if (policy.parser.isAllowed(url.href,'OutreachDesk') === false) throw new AccessError('Access is disallowed by robots.txt.',403);
  const delay = policy.parser.getCrawlDelay('OutreachDesk');
  if (delay !== undefined && delay > 0) return delay;
  return 0;
}

export async function fetchPublicPage(value: string, signal: AbortSignal) {
  let url = publicUrl(value);
  for (let i=0;i<=maxRedirects;i++) {
    const delay = await checkRobots(url,signal);
    const response = await request(url,signal);
    if (delay) boundedSet(cooldown,url.origin,Date.now()+delay*1000);
    const location = response.headers.get('Location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      url = publicUrl(new URL(location,url).href);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new AccessError('Website returned HTTP '+response.status+'.',response.status);
    }
    return {response,url:url.href};
  }
  throw new AccessError('Too many redirects.');
}
