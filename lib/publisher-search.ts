import {getDomain} from 'tldts';
import {textOnly} from './contact-discovery.ts';
import type {Publisher,SearchPage,SearchQuery} from './research-types.ts';
const publisherTerms: Record<string,string[]> = {
  en:['news website','magazine','online publication','trade journal','independent media','publisher'],
  pl:['portal branżowy','magazyn','serwis informacyjny','czasopismo','media branżowe','wydawca'],
  de:['Fachmagazin','Nachrichtenportal','Zeitschrift','Online-Magazin','Fachpresse','Verlag'],
  fr:['magazine','site d’actualité','revue spécialisée','presse professionnelle','média en ligne','éditeur'],
  es:['revista','portal de noticias','medio digital','revista especializada','prensa sectorial','editorial'],
};
const topics = [
  ['technology','technologia','Technologie','technologie','tecnología'],
  ['consumer electronics','elektronika użytkowa','Unterhaltungselektronik','électronique grand public','electrónica de consumo'],
  ['computer hardware','sprzęt komputerowy','Computerhardware','matériel informatique','hardware informático'],
  ['video games','gry wideo','Videospiele','jeux vidéo','videojuegos'],
  ['travel','podróże','Reisen','voyage','viajes'],
  ['automotive','motoryzacja','Automobil','automobile','automoción'],
  ['finance','finanse','Finanzen','finance','finanzas'],
  ['fashion','moda','Mode','mode','moda'],
  ['food','żywność','Lebensmittel','alimentation','alimentación'],
  ['health','zdrowie','Gesundheit','santé','salud'],
];
const languageOrder = ['en','pl','de','fr','es'];
const industrySynonyms = new Map([
  ['technology',['tech','computing','information technology']],
  ['computer hardware',['pc hardware','laptops','computer reviews']],
  ['video games',['gaming','games','esports']],
  ['consumer electronics',['gadgets','electronics']],
  ['automotive',['cars','motoring']],
  ['finance',['investing','financial markets']],
]);
const publisherEvidence = /publish(?:er|ing|es|ed|ation)|magazin|newspaper|journal|periodical|online media|news(?: website| site| portal| outlet)|editorial|reviews|wydaw|czasopism|portal|serwis|zeitschrift|verlag|revue|presse|revista|medio digital/i;

export function queryVariants(topic: string, languages: string[]): SearchQuery[] {
  const input = topic.split(/[;\n]/).map(s=>s.trim().slice(0,100)).filter(Boolean).slice(0,4);
  const result = new Map<string,SearchQuery>();
  for (const lang of languages) {
    if (!(lang in publisherTerms)) continue;
    for (const term of input) {
      const lower = term.toLowerCase();
      const translation = topics.find(row=>row.some(word=>word.toLowerCase()===lower) || industrySynonyms.get(row[0])?.includes(lower));
      const variant = translation ? translation[languageOrder.indexOf(lang)] : term;
      const alternate = lang==='en' ? industrySynonyms.get(translation?.[0]??lower)?.[0] : undefined;
      for (const [index,suffix] of publisherTerms[lang].entries()) {
        const query = (alternate && index%2 ? alternate : variant)+' '+suffix;
        result.set(lang+':'+query,{query,lang});
      }
    }
  }
  return [...result.values()];
}

function safeWebsite(raw: string) {
  try {
    const url = new URL(raw);
    if (!/^https?:$/.test(url.protocol)||url.username||url.password||url.port||!getDomain(url.hostname,{allowPrivateDomains:true})) return;
    url.hash = '';
    for (const name of [...url.searchParams.keys()]) if (/^(utm_|trk$|gclid$|fbclid$)/i.test(name)) url.searchParams.delete(name);
    return url;
  } catch {}
}

function directoryDomain(host: string) {
  return /(^|\.)(google\.[a-z.]+|proquest\.com|gale\.com|oclc\.org|worldcat\.org|issn\.org|archive\.org|wikidata\.org|wikipedia\.org|linkedin\.com|facebook\.com|youtube\.com)$/i.test(host);
}
function fold(value: string) {
  return value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'');
}
function matchesTopic(query: string, lang: string, info: string) {
  const term=publisherTerms[lang].reduce((value,suffix)=>value.endsWith(' '+suffix)?value.slice(0,-suffix.length-1):value,query);
  const topic=fold(term);
  const phrases=topics.find(row=>row.some(word=>fold(word)===topic)||industrySynonyms.get(row[0])?.some(word=>fold(word)===topic));
  const terms=[topic,...(phrases??[]).map(fold),...(phrases?industrySynonyms.get(phrases[0])??[]:[])];
  const content=fold(info);
  return terms.some(phrase=>{
    const words=phrase.match(/[\p{L}\d]+/gu)?.filter(word=>word.length>=3)??[];
    return words.length?words.every(word=>new RegExp('(?:^|[^\\p{L}\\p{N}])'+(word.length>6?word.slice(0,-1):word)+(word.length<5?'(?:$|[^\\p{L}\\p{N}])':''),'u').test(content)):content.split(/[^a-z0-9]+/).includes(phrase);
  });
}

type WikiClaim = {rank?:string; mainsnak?:{datavalue?:{value?:string}}};
type WikiPage = {title:string;index:number;fullurl?:string;extract?:string;pageprops?: {wikibase_item?:string; 'wikibase-shortdesc'?:string}};
type WikiEntity = {labels?:Record<string,{value:string}>; descriptions?:Record<string,{value:string}>; claims?:{P856?:WikiClaim[]}};
const searchCooldown = new Map<string,number>();
const searchCache = new Map<string,{until:number;data:SearchPage}>();

async function providerJson<T>(url: string, headers?: HeadersInit) {
  const family = new URL(url).hostname.endsWith('.wikipedia.org') ? 'Wikipedia' : new URL(url).hostname;
  const wait = Math.ceil(((searchCooldown.get(family)??0)-Date.now())/1000);
  if(wait>0)throw Object.assign(new Error('The search provider requested a delay.'),{status:429,retryAfter:wait});
  const response = await fetch(url,{signal:AbortSignal.timeout(9000),headers:{'User-Agent':'OutreachDesk/2.0 (public publisher discovery)',...headers}});
  if (!response.ok) {
    const header=response.headers.get('Retry-After');
    const retryAfter=(header?(Number(header)||Math.max(0,(Date.parse(header)-Date.now())/1000)||0):0)||(response.status===429?30:0);
    if(retryAfter)searchCooldown.set(family,Date.now()+retryAfter*1000);
    throw Object.assign(new Error('Search provider returned HTTP '+response.status+'.'),{status:response.status,retryAfter});
  }
  return await response.json() as T;
}

async function wikiSearch(query: string, lang: string, offset: number): Promise<SearchPage> {
  const queryParams = new URLSearchParams({action:'query',generator:'search',gsrsearch:query,gsrlimit:'18',gsroffset:String(offset),
    prop:'pageprops|info|extracts',inprop:'url',exintro:'1',explaintext:'1',exchars:'1200',exlimit:'18',format:'json',formatversion:'2'});
  const response = await providerJson<{query?:{pages?:WikiPage[]};continue?:{gsroffset?:number};error?:{info?:string}}>(
    'https://'+lang+'.wikipedia.org/w/api.php?'+queryParams);
  if (response.error) throw new Error(response.error.info||'Wikimedia search failed.');
  const found = (response.query?.pages??[]).sort((a,b)=>a.index-b.index);
  const ids = found.flatMap(page=>/^Q\d+$/.test(page.pageprops?.wikibase_item??'')?[page.pageprops!.wikibase_item!]:[]);
  const publishers: Publisher[] = [];
  if (ids.length) {
    const entities = await providerJson<{entities:Record<string,WikiEntity>}>('https://www.wikidata.org/w/api.php?'+new URLSearchParams({
      action:'wbgetentities',ids:ids.join('|'),props:'claims|labels|descriptions',languages:lang+'|en',format:'json',
    }));
    for (const page of found) {
      const id = page.pageprops?.wikibase_item;
      const entity = id ? entities.entities[id] : undefined;
      if (!entity) continue;
      const description = entity.descriptions?.[lang]?.value ?? entity.descriptions?.en?.value ?? page.pageprops?.['wikibase-shortdesc'] ?? '';
      const name = entity.labels?.[lang]?.value ?? entity.labels?.en?.value ?? page.title;
      const lead=(page.extract??'').split(/(?<=[.!?])\s+/).slice(0,2).join(' ');
      const info=[name,page.title,description,lead].join(' ');
      if (!publisherEvidence.test(info)||!matchesTopic(query,lang,info)) continue;
      const official = (entity.claims?.P856??[]).flatMap(claim=>{
        if (claim.rank==='deprecated') return [];
        const url=safeWebsite(claim.mainsnak?.datavalue?.value??'');
        if (!url || directoryDomain(url.hostname)) return [];
        const score=(claim.rank==='preferred'?8:0)+(url.protocol==='https:'?3:0)+(url.pathname==='/'?3:0)+(url.search?-4:0);
        return [{url,score}];
      }).sort((a,b)=>b.score-a.score);
      if(official[0])publishers.push({name,url:official[0].url.href,description,source:'https://www.wikidata.org/wiki/'+id,entityId:id});
    }
  }
  return {publishers,next:response.continue?.gsroffset,provider:'Wikipedia + Wikidata'};
}

async function braveSearch(query: string, lang: string, offset: number, key: string): Promise<SearchPage> {
  const params = new URLSearchParams({q:query,search_lang:lang,count:'20',offset:String(offset),result_filter:'web',safesearch:'moderate'});
  const data = await providerJson<{query?:{more_results_available?:boolean}; web?:{results?:{url:string;title:string;description?:string}[]}}>(
    'https://api.search.brave.com/res/v1/web/search?'+params,{'X-Subscription-Token':key});
  const publishers = (data.web?.results??[]).flatMap(item=>{
    const url = safeWebsite(item.url);
    if (!url || /(^|\.)(wikipedia\.org|wikidata\.org|linkedin\.com|reddit\.com|facebook\.com|youtube\.com|feedspot\.com|pinterest\.com)$/i.test(url.hostname)) return [];
    const info = textOnly(item.title+' '+(item.description??''));
    if (!publisherEvidence.test(info) || !matchesTopic(query,lang,info) || /(?:\btop\s+\d+|list of|best \w+ (?:sites|magazines)|aggregator)/i.test(item.title)) return [];
    const root = new URL(url.origin);
    const name = textOnly(item.title).split(/\s+[|–—]\s+/).at(-1)||root.hostname;
    return [{name,url:root.href,description:textOnly(item.description??''),source:url.href}];
  });
  return {publishers,next:data.query?.more_results_available&&offset<9?offset+1:undefined,provider:'Brave Search',providerLimit:offset===9&&data.query?.more_results_available};
}

export async function searchPublishers(query: string, lang: string, offset: number, provider: string) {
  const key=process.env.OUTREACH_BRAVE_SEARCH_KEY;
  const useBrave=provider==='Brave Search'&&Boolean(key);
  if (provider==='Brave Search'&&!key) throw new Error('Brave Search is not configured.');
  const cacheKey=JSON.stringify([query,lang,offset,useBrave]);
  const cached=searchCache.get(cacheKey);
  if (cached && cached.until>Date.now()) return cached.data;
  const result=useBrave?await braveSearch(query,lang,offset,key!):await wikiSearch(query,lang,offset);
  if (searchCache.size>=96) searchCache.delete(searchCache.keys().next().value!);
  searchCache.set(cacheKey,{until:Date.now()+900_000,data:result});
  return result;
}

export async function lookupPublisher(host: string) {
  const domain=getDomain(host,{allowPrivateDomains:true});
  if (!domain) return undefined;
  const brand=domain.split('.')[0].replaceAll('-',' ');
  const params=new URLSearchParams({action:'wbsearchentities',search:brand,language:'en',limit:'10',format:'json'});
  const matches=await providerJson<{search?:{id:string}[]}>('https://www.wikidata.org/w/api.php?'+params);
  const ids=(matches.search??[]).map(m=>m.id).filter(id=>/^Q\d+$/.test(id));
  if(!ids.length)return undefined;
  const response=await providerJson<{entities:Record<string,WikiEntity>}>('https://www.wikidata.org/w/api.php?'+new URLSearchParams({
    action:'wbgetentities',ids:ids.join('|'),props:'claims',format:'json',
  }));
  return ids.find(id=>response.entities[id]?.claims?.P856?.some(claim=>{
    const address=safeWebsite(claim.mainsnak?.datavalue?.value??'');
    return claim.rank!=='deprecated'&&address&&getDomain(address.hostname,{allowPrivateDomains:true})===domain;
  }));
}
