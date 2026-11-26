import assert from 'node:assert/strict';
import {POST} from './app/api/discover/route.ts';
let mode='email';
globalThis.fetch=async (url)=>{
 if(String(url).includes('cloudflare-dns.com'))return Response.json({Status:0,Answer:[{type:1,data:'93.184.215.14'}]});
 if(String(url).endsWith('/robots.txt'))return new Response('',{status:404});
 const html=mode==='email'?'<title>Publisher</title><meta name=description content="A test publisher"><a href=/contact>Contact</a><a href="https://tiktok.com/@404.media">TikTok</a><a href="mailto:advertising@publisher.com">Email</a>': '<h1>Marketing team</h1><a href="https://www.linkedin.com/in/test-person">Marketing director</a><form><textarea name="message"></textarea></form>';
 return new Response(html,{headers:{'Content-Type':'text/html'}});
};
const run=(url)=>POST(new Request('https://desk.test/api/discover',{method:'POST',body:JSON.stringify({url})})).then(r=>r.json());
const a=await run('https://publisher.com');assert.deepEqual(a.emails.map(x=>x.email),['advertising@publisher.com']);assert.equal(a.overview,'A test publisher');assert.equal(a.pages,2);assert.equal(a.linkedin.length,0);assert.deepEqual(a.emails[0].sources,['https://publisher.com/','https://publisher.com/contact']);
mode='fallback';const b=await run('https://publisher.com/contact');assert.equal(b.linkedin.length,1);assert.equal(b.forms.length,1);assert.equal(b.emails.length,0);
for(const url of ['http://127.0.0.1','file:///etc/passwd','https://localhost','https://user:pass@publisher.com'])assert.ok((await run(url)).error);
console.log('PASS: emails, URL false positives, metadata, linked pages, LinkedIn fallback, forms, unsafe addresses');
