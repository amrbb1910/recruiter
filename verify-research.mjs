import assert from 'node:assert/strict';
import {scanPage} from './lib/research-page.ts';
import {newRun, executeRun, resultsCsv, runStatus} from './lib/research-run.ts';
import {queryVariants} from './lib/publisher-search.ts';

const root='https://publisher-company.com/';
const story=root+'story';
const contact=root+'contact';
const blocked='https://network-publications.com/';
const options={topic:'computer hardware',languages:['en','pl'],publisherLimit:12,queryPages:2,sitePages:12};
assert.ok(queryVariants(options.topic,options.languages).some(q=>q.lang==='pl'&&q.query.includes('sprzęt komputerowy')));
assert.ok(queryVariants(options.topic,['en']).some(q=>q.query.includes('pc hardware')));
const pages=new Map([
  [root,'<title>Publisher</title><a href="/contact">Contact us</a><p>Email me at anytime. You will hear from us.</p>'],
  [contact,'<title>Contact</title><a href="mailto:ads@publisher-company.com">Advertising</a><p>desk <span>[at]</span> publisher-company [dot] com</p><script type="application/json">{"email":"js@publisher-company.com","unrelated":"noise@publisher-company.com"}</script>'],
]);
let requests=0, disallowed=0;
function html(body){return new Response(body,{headers:{'Content-Type':'text/html'}});}
globalThis.fetch=async raw=>{
  const url=String(raw);
  if(url.includes('cloudflare-dns.com'))return Response.json({Status:0,Answer:[{type:1,data:'93.184.215.14'}]});
  if(url.endsWith('/robots.txt'))return new Response('User-agent: *\nDisallow: /story\n');
  if(url===story)disallowed++;
  if(url===blocked)return new Response('Forbidden',{status:403});
  if(pages.has(url)){requests++;return html(pages.get(url));}
  return new Response('',{status:404});
};
const initial=await scanPage({url:root,depth:0,priority:0},root,[]);
assert.equal(initial.links[0].url,contact);
assert.deepEqual(initial.emails,[]);
await scanPage({url:root,depth:0,priority:0},root,[]);
assert.equal(requests,1,'success was cached');
const extra=await scanPage({url:contact,depth:1,priority:0},root,[]);
assert.deepEqual(extra.emails.map(e=>e.email).sort(),['ads@publisher-company.com','desk@publisher-company.com','js@publisher-company.com']);
assert.equal(extra.emails.find(e=>e.email==='js@publisher-company.com').sources[0].kind,'Published JavaScript data');
assert.equal((await scanPage({url:story,depth:1,priority:0},root,[])).status,'unread');
assert.equal(disallowed,0);
const access=await scanPage({url:blocked,depth:0,priority:0},blocked,[]);
assert.equal(access.status,'unread');
assert.match(access.detail,/403/);

const run=newRun(options,[]);
let searchPages=0;
let delayed=0;
const controller=new AbortController();
globalThis.fetch=async (path,init)=>{
  const body=JSON.parse(init.body);
  if(path.endsWith('/publishers')){
    if(body.topic)return Response.json({queries:[{query:'technology magazine',lang:'en',provider:'fixture'}]});
    if(body.lookupHost)return Response.json({});
    searchPages++;
    if(body.offset===0)return Response.json({publishers:[{name:'Publisher',url:root}],next:1,provider:'fixture'});
    return Response.json({publishers:[{name:'Duplicate',url:'https://www.publisher-company.com/'},{name:'Blocked',url:blocked}],provider:'fixture'});
  }
  if(body.url===root)return Response.json(initial);
  if(body.url===contact){
    delayed++;
    if(delayed===1)return Response.json({...extra,status:'unread',retryable:true});
    return Response.json(extra);
  }
  if(body.url===blocked)return Response.json(access);
  return Response.json({url:body.url,status:'absent',emails:[],links:[],forms:[],profiles:[]});
};
await executeRun(run,controller.signal,()=>{if(run.publishers[0]?.contacts.length)controller.abort();});
assert.equal(run.publishers[0].contacts.length,3);
await executeRun(run,new AbortController().signal,()=>{});
assert.equal(searchPages,2);
assert.equal(delayed,2);
assert.equal(run.publishers.length,2);
assert.equal(runStatus(run.publishers[1],12).label,'Access error');
const csv=resultsCsv(run);
for(const email of extra.emails)for(const source of email.sources)assert.ok(csv.includes('"'+email.email+'"')&&csv.includes('"'+source.url+'"'));
console.log('PASS research: localized query variants, two pages, publisher deduplication, retry, pause/resume, robots, cache, structured JavaScript, obfuscation and sourced CSV');
