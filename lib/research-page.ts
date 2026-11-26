import {getDomain, parse} from 'tldts';
import {getDocumentProxy} from 'unpdf';
import {attribute, contactForms, extractContacts, textOnly} from './contact-discovery.ts';
import {AccessError, boundedBody, fetchPublicPage, publicUrl} from './public-web.ts';
import type {PageScan, ResearchEmail, Target} from './research-types.ts';

const contactTerms = /(?:contact|kontakt|about|o[- ]nas|impressum|über uns|ueber-uns|équipe|a[- ]propos|quienes[- ]somos|equipo|redakcj|editorial|masthead|staff|team|advertis|reklam|publicit|werbung|partnership|współprac|wspolprac|partner|media[ -]?(?:kit|pack)|press[ -]?(?:kit|contact)|presse|commercial|sales|privacy|polityka[- ]prywatności|legal|terms|regulamin|mentions[- ]légales|datenschutz)/i;
const commercial = /advertis|reklam|publicit|werbung|partnership|współprac|wspolprac|media[ -]?(?:kit|pack)|commercial|sales/i;
const legal = /privacy|polityka|legal|terms|regulamin|datenschutz/i;
const bounds = {html: 3_000_000, pdf: 8_000_000, pdfPages:80};
const pageCache = new Map<string,{until:number; value:PageScan}>();

export function domainOf(url: string) {
  const host = new URL(url).hostname;
  return getDomain(host,{allowPrivateDomains:true}) ?? host;
}

function validTarget(raw: string, base: string) {
  if (!raw) return;
  try { return publicUrl(new URL(raw,base).href).href; } catch { return; }
}

function linkedTargets(html: string, url: string, depth: number, edition?: string) {
  const result = new Map<string,Target>();
  const profiles = new Map<string,{url:string; label:string}>();
  const site = domainOf(url);
  const safeMarkup = html.replace(/<!--[\s\S]*?-->|<(script|style|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
  for (const match of safeMarkup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const label = textOnly(match[2]).slice(0,150);
    const urlValue = validTarget(attribute(match[1],'href'),url);
    if (!urlValue || urlValue === url) continue;
    const link = new URL(urlValue);
    const path = link.pathname;
    const isProfile = /(^|\.)(linkedin\.com|facebook\.com|instagram\.com|youtube\.com|x\.com|twitter\.com|crunchbase\.com|mastodon\.social)$/i.test(link.hostname);
    if (isProfile) {
      if (/^\/(company|in|organization)\//.test(path) || (!/linkedin\.com$/.test(link.hostname)&&/^\/(?:@)?[\w.-]+\/?$/.test(path)&&!/^\/(share|login|intent|home|search|sharer|privacy)\/?$/.test(path))) {
        profiles.set(urlValue,{url:urlValue,label:label||link.hostname});
      }
      continue;
    }
    if (/\.(?:png|jpe?g|png|webp|svg|mp[34]|zip|css|woff2?|js)$/i.test(path)) continue;
    const sameSite = domainOf(urlValue)===site;
    const pdf = /\.pdf$/i.test(path) || /(?:media|press)\s*(?:kit|pack)|download.*pdf/i.test(label);
    if (/^\/(?:category|tag|tags|topics|search)\//i.test(path)||/\/(?:19|20)\d{2}\/(?:0?[1-9]|1[0-2])\//.test(path)) continue;
    const segment = path.split('/').filter(Boolean).slice(-1)[0] ?? '';
    const labelLooksLikeContact = label.length <= 52 && contactTerms.test(label) && !/blog|newsroom update|article|related stor/i.test(label);
    if (!labelLooksLikeContact && !(sameSite && segment.length<48 && contactTerms.test(segment) && !/\d{4}|privacy-news/i.test(segment)) && !pdf) continue;
    if (!sameSite && !labelLooksLikeContact) continue;
    if (!sameSite && depth >= 1) continue;
    if (/\/login|\/sign[-_]?in|\/admin|\/checkout|\/wp-admin|\/my-account|consent/i.test(path)) continue;
    const priority = commercial.test(label+' '+segment) ? 0 : legal.test(label+' '+segment) ? 5 : 2;
    const resolved = new URL(urlValue);
    for (const key of [...resolved.searchParams.keys()]) if (/^(utm_|trk$|fbclid$|gclid$)/i.test(key)) resolved.searchParams.delete(key);
    result.set(resolved.href,{url:resolved.href,depth:depth+1,priority,edition,kind:pdf?'PDF':(!sameSite?'Linked publisher page':undefined)});
  }
  return {links:[...result.values()],profiles:[...profiles.values()]};
}

function publishedData(html: string) {
  const values:string[] = [];
  function walk(value: unknown, contact = false, level = 0) {
    if (level > 15 || values.length >= 500) return;
    if (typeof value === 'string') {
      if (contact && value.length < 15000) values.push(value);
      return;
    }
    if (Array.isArray(value)) for (const item of value) walk(item,contact,level+1);
    else if (value && typeof value === 'object') {
      for (const [key,item] of Object.entries(value)) {
        walk(item, contact || /^(?:email|e-mail|contactEmail|emailAddress|mailto|contactPoint|publicEmail|contact_email|emails)$/i.test(key),level+1);
      }
    }
  }
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const scriptType = attribute(match[1],'type');
    if (/^application\/(?:ld\+)?json$/i.test(scriptType)) {
      try { walk(JSON.parse(match[2])); } catch {}
    } else if (/self\.__next_f\.push\(/.test(match[2])) {
      // React Flight sends serialized server output, including contact links rendered after hydration.
      for (const chunk of match[2].matchAll(/self\.__next_f\.push\(\[\d+,("(?:[^"\\]|\\.)*")\]\)/g)) {
        try {
          const output=JSON.parse(chunk[1]) as string;
          for (const mail of output.matchAll(/"href"\s*:\s*"mailto:([^"\s?]+)(?:\?[^"]*)?"/gi)) values.push(mail[1]);
        } catch {}
      }
    } else if (/^\s*(?:window\.)?__(?:INITIAL_STATE|PRELOADED_STATE|NUXT_DATA)__\s*=/.test(match[2])) {
      try { walk(JSON.parse(match[2].replace(/^\s*[^=]*=\s*/,'').trim().replace(/;$/,''))); } catch {}
    }
  }
  return values;
}

function asMarkup(text: string) {
  return text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}

function collect(html: string, source: string, root: string, kind: string, edition?: string, exactDomain = false): ResearchEmail[] {
  const canonical = new URL(source);
  canonical.hash = '';
  return extractContacts(html,canonical.href,new URL(root).hostname,true)
    .filter(e => {
      const [local,host]=e.email.split('@');
      // Avoid ordinary prose, protocol fragments and detached website addresses.
      return parse(host).isIcann===true && !local.startsWith('www.') &&
        (!exactDomain || getDomain(host,{allowPrivateDomains:true})===domainOf(root));
    })
    .map(e => ({email:e.email,category:e.category,priority:e.priority,evidence:e.evidence,sources:[{url:source,kind,edition}]}));
}

export function mergeEmails(old: ResearchEmail[], fresh: ResearchEmail[]) {
  const map = new Map(old.map(item=>[item.email,item]));
  for (const item of fresh) {
    const previous = map.get(item.email);
    if (!previous) { map.set(item.email,item); continue; }
    const sources = new Map([...previous.sources,...item.sources].map(s=>[s.url+'|'+s.kind+'|'+(s.edition??''),s]));
    map.set(item.email,{...(item.priority<previous.priority?item:previous),sources:[...sources.values()]});
  }
  return [...map.values()].sort((a,b)=>a.priority-b.priority || a.email.localeCompare(b.email));
}

function editions(html: string, url: string, languages: string[], depth: number) {
  const unique = new Map<string,Target>();
  const base = domainOf(url);
  for(const m of html.matchAll(/<link\b([^>]*)>/gi)){
    if (attribute(m[1],'rel').toLowerCase() !== 'alternate') continue;
    const edition = attribute(m[1],'hreflang').toLowerCase();
    const target = validTarget(attribute(m[1],'href'),url);
    if (!target || target===url || !/^[a-z]{2}(?:-[a-z]{2})?$/.test(edition)) continue;
    if (!languages.includes('all') && !languages.includes(edition) && !languages.includes(edition.split('-')[0])) continue;
    if (domainOf(target)!==base && (!languages.length || languages.includes('all'))) continue;
    unique.set(target,{url:target,edition,priority:1,depth:depth+1});
  }
  return [...unique.values()];
}

const accessChallenge = /<title[^>]*>\s*(?:just a moment|access denied|attention required|request blocked|captcha)|id=["'](?:challenge-form|captcha-form)["']/i;

async function renderPublicHtml(url: string) {
  const account=process.env.OUTREACH_CF_BROWSER_ACCOUNT;
  const token=process.env.OUTREACH_CF_BROWSER_TOKEN;
  if (!account || !/^[a-f0-9]{32}$/i.test(account) || !token || !url.startsWith('https:')) return;
  const origin=new URL(url).origin.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');
  try {
    const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+account+'/browser-rendering/content',{
      method:'POST',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({url,userAgent:'OutreachDesk/2.0',gotoOptions:{waitUntil:'networkidle2',timeout:6500},
        rejectRequestPattern:['^(?!'+origin+'/).+'],rejectResourceTypes:['image','font','media','eventsource','websocket','ping']}),
      signal:AbortSignal.timeout(9000),
    });
    if(!response.ok){await response.body?.cancel();return;}
    const {bytes,truncated}=await boundedBody(response,4_000_000);
    if(truncated)return;
    const result=JSON.parse(new TextDecoder().decode(bytes)) as {success?:boolean;result?:unknown};
    if(result.success && typeof result.result==='string' && !accessChallenge.test(result.result))return result.result;
  }catch{}
}
export async function scanPage(target: Target, root: string, languages:string[], refresh = false): Promise<PageScan> {
  const key = JSON.stringify([target,root,languages]);
  const cached = pageCache.get(key);
  if (!refresh && cached && cached.until > Date.now()) return cached.value;
  const blank:PageScan = {url:target.url,status:'unread',emails:[],links:[],forms:[],profiles:[]};
  try {
    const {response,url} = await fetchPublicPage(target.url,AbortSignal.timeout(14_000));
    const type = response.headers.get('Content-Type')?.toLowerCase() ?? '';
    const isPdf = type.includes('application/pdf') || /\.pdf$/i.test(new URL(url).pathname);
    const {bytes,truncated} = await boundedBody(response,isPdf?bounds.pdf:bounds.html);
    const payload = {...blank,url,status:'read' as PageScan['status']};
    if (isPdf) {
      if (truncated) return {...payload,status:'partial',detail:'PDF exceeds 8 MB.'};
      const doc = await getDocumentProxy(bytes,{stopAtErrors:true});
      try {
        let textFound = false;
        for (let n=1;n<=Math.min(doc.numPages,bounds.pdfPages);n++) {
          try {
          const page = await doc.getPage(n);
          const text = (await page.getTextContent()).items.flatMap(i=>'str' in i?[i.str+(i.hasEOL?'\n':' ')]:[]).join('');
          const hrefs = (await page.getAnnotations()).flatMap(a=>typeof a.url==='string'&&a.url.startsWith('mailto:')?[a.url.slice(7).split('?')[0]]:[]);
          const source = url+'#page='+n;
          textFound ||= Boolean(text.trim());
          payload.emails = mergeEmails(payload.emails,collect(asMarkup(text+'\n'+hrefs.join('\n')),source,root,'PDF',target.edition,target.kind==='Public profile'));
          } catch { payload.status='partial';payload.detail='Some PDF pages could not be read.'; }
        }
        if (doc.numPages > bounds.pdfPages || !textFound) {
          payload.status='partial';
          payload.detail= !textFound ? 'PDF has no extractable text. OCR is unavailable.' : 'PDF page limit reached (80).';
        }
      } finally { await doc.cleanup(); }
    } else if (type.includes('text/html') || (!type && new TextDecoder().decode(bytes.subarray(0,512)).includes('<'))) {
      const html = new TextDecoder().decode(bytes);
      if (accessChallenge.test(html)) throw new AccessError('The website requires an access challenge.',403);
      const metadata = [...html.matchAll(/<meta\b([^>]*)>/gi)].map(m=>m[1]).find(a=>['description','og:description'].includes(attribute(a,'name')||attribute(a,'property')));
      payload.title = textOnly(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||'').slice(0,150);
      payload.description = metadata ? attribute(metadata,'content').slice(0,500) : undefined;
      const external = target.kind==='Public profile';
      const kind = external?'Public profile':target.edition?'Language edition':domainOf(url)!==domainOf(root)?'Linked publisher page':'Publisher website';
      payload.emails = collect(html,url,root,kind,target.edition,external);
      const data = publishedData(html);
      payload.emails = mergeEmails(payload.emails,collect(data.map(asMarkup).join('\n'),url,root,external?'Public profile':'Published JavaScript data',target.edition,external));
      const linked = linkedTargets(html,url,target.depth,target.edition);
      payload.links = external?[]:[...linked.links,...(target.depth===0?editions(html,url,languages,target.depth):[])];
      payload.profiles = external?[]:linked.profiles;
      payload.forms = external?[]:contactForms(html,url);
      const jsShell = /<(?:div|main)\b[^>]*id=["'](?:root|app|__next)["'][^>]*>\s*<\/(?:div|main)>/i.test(html) || /<joomla-hidden-mail\b/i.test(html);
      const needsRendering=jsShell||(!payload.emails.length&&contactTerms.test(new URL(url).pathname)&&/<script[^>]+src=/i.test(html));
      const rendered=needsRendering&&!external&&!truncated?await renderPublicHtml(url):undefined;
      if(rendered){
        const dynamic=collect(rendered,url,root,'Rendered JavaScript',target.edition);
        payload.emails=mergeEmails(payload.emails,dynamic.filter(e=>!payload.emails.some(old=>old.email===e.email)));
        const renderedLinks=linkedTargets(rendered,url,target.depth,target.edition);
        payload.links=[...payload.links,...renderedLinks.links];
        payload.forms=[...payload.forms,...contactForms(rendered,url)];
        payload.profiles=[...payload.profiles,...renderedLinks.profiles];
      }
      if (truncated || (jsShell&&!rendered)) {
        payload.status='partial';
        payload.detail=truncated?'HTML exceeds 3 MB.':'Some contact details may require interactive JavaScript.';
      }
    } else if (type.includes('application/json') && target.kind==='Publisher directory') {
      const raw = JSON.parse(new TextDecoder().decode(bytes));
      const entity = Object.values(raw.entities ?? {})[0] as {claims?: typeof raw.claims} | undefined;
      const claims = entity?.claims?.P968 ?? [];
      const official = entity?.claims?.P856 ?? [];
      if (official.some((c:{mainsnak?:{datavalue?:{value?:string}}})=>{
        try { return domainOf(c.mainsnak?.datavalue?.value??'')===domainOf(root); } catch { return false; }
      })) {
        const addresses = claims.map((c:{mainsnak?:{datavalue?:{value?:string}}})=>c.mainsnak?.datavalue?.value??'').join('\n').replace(/mailto:/gi,'');
        const item = new URL(url).pathname.match(/\/(Q\d+)\.json$/)?.[1];
        if (item) payload.emails = collect(asMarkup(addresses),'https://www.wikidata.org/wiki/'+item+'#P968',root,'Publisher directory');
      }
    } else {
      return {...payload,status:'partial',detail:'Unsupported page format.'};
    }
    if (payload.status==='read') {
      if (pageCache.size >= 128) pageCache.delete(pageCache.keys().next().value!);
      pageCache.set(key,{until:Date.now()+900_000,value:payload});
    }
    return payload;
  } catch (error) {
    const failure = error instanceof AccessError ? error : new AccessError('Network, decoding or parsing error.',0,true);
    const missing = target.depth > 0 && [404,410].includes(failure.status);
    return {...blank,status:missing?'absent':'unread',detail:failure.message,retryable:failure.retryable,retryAfter:failure.retryAfter};
  }
}
