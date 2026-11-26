import type {EmailSource, PageScan, Publisher, PublisherRun, ResearchEmail, ResearchRun, RunOptions, SearchPage, Target} from './research-types.ts';

const maxDepth = 3;
const dbName = 'outreach-desk-research-v1';
const retryBase = [850,2200];
const maxRounds = 3;

export function publisherKey(raw: string) {
  const url = new URL(raw);
  const host=url.hostname.replace(/^www\./,'');
  // Preserve separately listed publications on shared hosting instead of collapsing the entire host.
  const shared=/^(medium\.com|substack\.com|wordpress\.com|blogspot\.com|sites\.google\.com)$/i.test(host);
  return host+(shared?url.pathname.replace(/\/$/,'').split('/').slice(0,2).join('/'):'');
}

export function website(raw: string) {
  try {
    const url=new URL(/^https?:\/\//i.test(raw)?raw:'https://'+raw);
    if(!/^https?:$/.test(url.protocol)||url.username||url.password||url.port||!/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z][a-z\d-]+$/i.test(url.hostname)||/\.(?:local|internal|localhost|test|invalid|onion|lan|home|arpa)$/i.test(url.hostname)) return;
    url.hash='';
    return url.href;
  } catch {}
}

function addPublisher(run: ResearchRun, publisher: Publisher) {
  const found=run.publishers.find(p=>(publisher.entityId&&p.publisher.entityId===publisher.entityId)||publisherKey(p.publisher.url)===publisherKey(publisher.url));
  if (found) {
    found.publisher={...found.publisher,entityId:found.publisher.entityId||publisher.entityId,source:found.publisher.source||publisher.source,
      name:found.publisher.name===new URL(found.publisher.url).hostname?publisher.name:found.publisher.name};
    return;
  }
  if (run.publishers.length>=run.options.publisherLimit) return;
  run.publishers.push({publisher,queue:[{url:publisher.url,depth:0,priority:0}],fallback:[],checked:[],contacts:[]});
}

export function newRun(options: RunOptions, seed: string[]) {
  const run:ResearchRun={options,queries:[],publishers:[],phase:'running'};
  for(const url of seed) addPublisher(run,{name:new URL(url).hostname,url});
  return run;
}

export function combineContacts(list: ResearchEmail[], incoming: ResearchEmail[]) {
  const map=new Map(list.map(contact=>[contact.email,contact]));
  for (const contact of incoming) {
    const current=map.get(contact.email);
    const sources=new Map<string,EmailSource>();
    for (const source of [...(current?.sources??[]),...contact.sources]) sources.set(source.url+'|'+source.kind+'|'+(source.edition??''),source);
    map.set(contact.email,{...(current&&current.priority<=contact.priority?current:contact),sources:[...sources.values()]});
  }
  return [...map.values()].sort((a,b)=>a.priority-b.priority||a.email.localeCompare(b.email));
}

function database() {
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open(dbName,1);
    request.onupgradeneeded=()=>request.result.createObjectStore('runs');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

export async function checkpoint(run?: ResearchRun) {
  const db=await database();
  try {
    return await new Promise<ResearchRun|undefined>((resolve,reject)=>{
      const tx=db.transaction('runs',run?'readwrite':'readonly');
      const store=tx.objectStore('runs');
      const request=run?store.put(run,'latest'):store.get('latest');
      tx.oncomplete=()=>resolve(run?undefined:request.result);
      tx.onabort=()=>reject(tx.error);
      tx.onerror=()=>reject(tx.error);
    });
  } finally { db.close(); }
}

type ApiError = Error & {retryable?:boolean; retryAfter?:number};

export type ResearchTransport = (path:string, body:string, signal:AbortSignal) => Promise<Response>;
let researchTransport: ResearchTransport = (path,body,signal) => fetch('/api/research/'+path,{
  method:'POST',headers:{'Content-Type':'application/json'},body,signal,
});

export function setResearchTransport(transport:ResearchTransport) {
  researchTransport = transport;
}

async function call<T>(path:string, body:unknown, signal:AbortSignal):Promise<T> {
  const response = await researchTransport(path,JSON.stringify(body),AbortSignal.any([signal,AbortSignal.timeout(26_000)]));
  const data=await response.json() as {error?:string;retryAfter?:number};
  if (!response.ok) throw Object.assign(new Error(data.error??'Request failed.'),{retryable:response.status===429||response.status>=500,retryAfter:data.retryAfter});
  return data as unknown as T;
}

function pauseFor(delay:number, signal:AbortSignal) {
  return new Promise<void>((resolve,reject)=>{
    signal.throwIfAborted();
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},delay);
    function abort(){clearTimeout(timer);reject(signal.reason);}
    signal.addEventListener('abort',abort,{once:true});
  });
}

async function withRetry<T>(action:(attempt:number)=>Promise<T>,signal:AbortSignal):Promise<T> {
  for(let n=0;n<maxRounds;n++){
    try { return await action(n); }
    catch (e) {
      signal.throwIfAborted();
      const failure=e as ApiError;
      if(failure.retryable===false||n===maxRounds-1||(failure.retryAfter??0)>30) throw e;
      await pauseFor(Math.max(retryBase[n],(failure.retryAfter??0)*1000),signal);
    }
  }
  throw new Error('Retry limit reached.');
}

function addTargets(publisher:PublisherRun, targets:Target[], fallback=false) {
  for (const target of targets) {
    if (target.depth>maxDepth || publisher.checked.some(page=>page.url===target.url) ||
      [...publisher.queue,...publisher.fallback].some(t=>t.url===target.url)) continue;
    (fallback?publisher.fallback:publisher.queue).push(target);
  }
}

function seedFallback(publisher:PublisherRun) {
  if (publisher.publisher.entityId) addTargets(publisher,[{
    url:'https://www.wikidata.org/wiki/Special:EntityData/'+publisher.publisher.entityId+'.json',
    depth:1,priority:8,kind:'Publisher directory',
  }],true);
}

function addCommonPages(publisher: PublisherRun, page: PageScan) {
  const classes: [RegExp,string[]][] = [
    [/contact|kontakt/i,['/contact','/contact-us']],
    [/about|team|staff|editorial|redakcja/i,['/about','/about-us']],
    [/advertis|media-kit|reklama|partnership/i,['/advertise']],
    [/privacy|legal|terms/i,['/privacy-policy']],
  ];
  for (const [covered,paths] of classes) {
    if (page.links.some(link=>covered.test(new URL(link.url).pathname))) continue;
    addTargets(publisher,paths.map(path=>({url:new URL(path,page.url).href,depth:1,priority:6})));
  }
}

export function runStatus(publisher:PublisherRun,limit:number) {
  const root=publisher.checked[0];
  const limited=publisher.checked.length>=limit && (publisher.queue.length>0 || (!publisher.contacts.length&&publisher.fallback.length>0));
  const remaining=publisher.queue.length>0 || (!publisher.contacts.length&&(publisher.fallback.length>0||(!publisher.lookupComplete&&!publisher.publisher.entityId)));
  const partial=limited||Boolean(publisher.lookupError)||publisher.checked.some(p=>p.status==='partial'||p.status==='unread');
  if (publisher.contacts.length) return {label:'Contact found',partial,limited,remaining};
  if (!root) return {label:'Waiting to scan',partial,limited};
  if (root.status==='unread'&&!publisher.checked.some(p=>p.status==='read')) return {label:'Access error',partial,limited};
  if (partial || remaining) return {label:'Search incomplete',partial:true,limited};
  return {label:'No public email found',partial:false,limited};
}

export async function executeRun(run:ResearchRun,signal:AbortSignal,update:()=>void){
  if(run.options.topic&&!run.queries.length){
    const directory=await withRetry(()=>call<{queries:ResearchRun['queries']}>('publishers',{topic:run.options.topic,languages:run.options.languages},signal),signal);
    run.queries=directory.queries.map(query=>({...query,offset:0,pages:0}));
    update();
  }
  const active=new Set<PublisherRun>();
  let runningQuery=false;
  async function discover(){
    const query=run.queries.filter(q=>!q.done).sort((a,b)=>a.pages-b.pages)[0];
    if (!query) return false;
    if(run.publishers.length>=run.options.publisherLimit){for(const q of run.queries)q.done??='Publisher limit reached';update();return false;}
    runningQuery=true;
    try {
      const data=await withRetry(()=>call<SearchPage>('publishers',query,signal),signal);
      for(const publisher of data.publishers){if(website(publisher.url))addPublisher(run,publisher);}
      query.pages++;
      query.error=undefined;
      if(data.providerLimit)query.done='Provider page limit reached';
      else if(data.next===undefined)query.done='Results exhausted';
      else if(run.publishers.length>=run.options.publisherLimit)query.done='Publisher limit reached';
      else if(query.pages>=run.options.queryPages)query.done='Configured page limit reached';
      else query.offset=data.next;
    } catch(error){
      signal.throwIfAborted();
      query.done='Provider error';
      query.error=(error as Error).message;
    } finally{runningQuery=false;}
    update();
    return true;
  }
  async function scan(publisher:PublisherRun){
    const sourceQueue=publisher.queue.length?publisher.queue:publisher.fallback;
    if(!sourceQueue.length){
      try {
        const data=await withRetry(()=>call<{entityId?:string}>('publishers',{lookupHost:new URL(publisher.publisher.url).hostname},signal),signal);
        if(data.entityId)publisher.publisher.entityId=data.entityId;
        publisher.lookupError=undefined;
        seedFallback(publisher);
      }catch(error){
        signal.throwIfAborted();
        publisher.lookupError=(error as Error).message;
      }
      publisher.lookupComplete=true;
      update();
      return;
    }
    sourceQueue.sort((a,b)=>a.priority-b.priority||a.depth-b.depth);
    const target=sourceQueue[0];
    let last:PageScan|undefined;
    try{
      last=await withRetry(async attempt=>{
        const page=await call<PageScan>('page',{...target,root:publisher.publisher.url,languages:run.options.languages,refresh:attempt>0},signal);
        last=page;
        if(page.retryable)throw Object.assign(new Error(page.detail),{retryAfter:page.retryAfter});
        return page;
      },signal);
    }catch(error){
      signal.throwIfAborted();
      last??={url:target.url,status:'unread',retryable:true,detail:(error as Error).message,emails:[],links:[],forms:[],profiles:[]};
    }
    signal.throwIfAborted();
    sourceQueue.shift();
    const page=last!;
    publisher.checked.push({...page,links:[],emails:[]});
    publisher.contacts=combineContacts(publisher.contacts,page.emails);
    if(target.depth===0){
      if(page.title&&publisher.publisher.name===new URL(publisher.publisher.url).hostname)publisher.publisher.name=page.title;
      publisher.publisher.description=page.description||publisher.publisher.description;
      if(page.status==='read'||page.status==='partial'){
        const origin=new URL(publisher.publisher.url).origin+'/';
        if(!target.kind && origin!==page.url && !/\.pdf(?:$|[?#])/i.test(page.url)){
          addTargets(publisher,[{url:origin,depth:1,priority:1}]);
        }
        addCommonPages(publisher,page);
      }
    }
    addTargets(publisher,page.links);
    addTargets(publisher,page.profiles.filter(profile=>!(/linkedin\.com\/in\//i.test(profile.url))).map(profile=>({
      url:profile.url,depth:1,priority:9,kind:'Public profile',
    })),true);
    seedFallback(publisher);
    update();
  }
  async function worker(index:number){
    while(!signal.aborted){
      // Reserve one slot for search pagination while other workers scan publishers.
      if(index===0&&!runningQuery&&await discover())continue;
      const publisher=run.publishers.find(p=>!active.has(p)&&p.checked.length<run.options.sitePages&&
        (p.queue.length>0||(!p.contacts.length&&(p.fallback.length>0||(!p.lookupComplete&&!p.publisher.entityId)))));
      if(publisher){
        active.add(publisher);
        try{await scan(publisher);}finally{active.delete(publisher);}
      }else if(runningQuery||active.size||(index!==0&&run.queries.some(q=>!q.done))){
        await pauseFor(150,signal);
      }else return;
    }
  }
  await Promise.allSettled([worker(0),worker(1),worker(2)]).then(results=>{
    const error=results.find(item=>item.status==='rejected');
    if(error?.status==='rejected'&&!signal.aborted)throw error.reason;
  });
}

export function retryFailed(run:ResearchRun) {
  for(const publisher of run.publishers){
    if(publisher.lookupError){publisher.lookupComplete=false;publisher.lookupError=undefined;}
    const unread=publisher.checked.filter(p=>p.status==='unread'&&p.retryable);
    publisher.checked=publisher.checked.filter(p=>!unread.includes(p));
    addTargets(publisher,unread.map(p=>({url:p.url,depth:p.url===publisher.publisher.url?0:1,priority:-1})));
  }
  for(const query of run.queries){if(query.error){query.done=undefined;query.error=undefined;}}
}

function csvField(value:string) {
  const safe=/^[\s]*[=+\-@\t\r\n]/.test(value)?"'"+value:value;
  return '"'+safe.replaceAll('"','""')+'"';
}

export function resultsCsv(run:ResearchRun) {
  const rows=[['Publisher','Website','Status','Search incomplete','Email','Contact type','Source URL','Source type','Language edition','Publisher discovery source','Source evidence','Pages checked']];
  for(const p of run.publishers) {
    const status=runStatus(p,run.options.sitePages);
    const head=[p.publisher.name,p.publisher.url,status.label,status.partial||status.remaining?'Yes':'No'];
    const tail=[p.publisher.source??'', '',String(p.checked.length)];
    if(!p.contacts.length)rows.push([...head,'','','','','',...tail]);
    for(const email of p.contacts){
      for(const source of email.sources){
        rows.push([...head,email.email,email.category,source.url,source.kind,source.edition??'',tail[0],email.evidence,tail[2]]);
      }
    }
  }
  return '\ufeff'+rows.map(row=>row.map(csvField).join(',')).join('\r\n')+'\r\n';
}
