import assert from 'node:assert/strict';
import {POST} from './app/api/discover/route.ts';
const docs={
 'https://www.ign.com/uk':'<link rel="alternate" hrefLang="pl" href="https://pl.ign.com/"><a href="https://corp.ign.com/contact">Contact Us</a>',
 'https://pl.ign.com/':'<a href="mailto:mateusz_kopacz@ign.com"><span>Reklama</span></a>',
 'https://corp.ign.com/contact':'<a href="/content-team">Content Team</a><a href="/advertise">Advertise</a><div class="sqs-block sqs-block-form" id="sales-uk"><script type="application/json">{"formFields":[]}</script><div class="sqs-block-content"><button class="lightbox-handle">UK &amp; ROW Sales</button><div class="form-wrapper"></div></div></div>',
 'https://corp.ign.com/content-team':'<a href="mailto:editor@ign.com">Email editor</a>',
};
globalThis.fetch=async input=>{const url=String(input);if(url.includes('dns-query'))return Response.json({Status:0,Answer:[{type:1,data:'93.184.215.14'}]});if(url.endsWith('/robots.txt'))return new Response('',{status:404});if(url==='https://corp.ign.com/advertise')return new Response(null,{status:302,headers:{location:'https://sales.publisher.com/contact'}});if(url==='https://sales.publisher.com/contact')return new Response('<a href="mailto:ads@publisher.com">Advertising</a>',{headers:{'Content-Type':'text/html'}});return url in docs?new Response(docs[url],{headers:{'Content-Type':'text/html'}}):new Response('',{status:403});};
const run=(regionalLanguage)=>POST(new Request('https://desk.test/api/discover',{method:'POST',body:JSON.stringify({url:'https://www.ign.com/uk',regionalLanguage})})).then(r=>r.json());
const a=await run('pl');const match=a.emails.find(e=>e.email==='mateusz_kopacz@ign.com');assert.ok(match);assert.equal(match.edition,'pl');assert.equal(match.category,'Advertising / partnerships');assert.deepEqual(match.sources,['https://pl.ign.com/']);assert.ok(a.emails.some(e=>e.email==='editor@ign.com'));assert.ok(a.emails.some(e=>e.email==='ads@publisher.com'&&e.source==='https://sales.publisher.com/contact'));assert.ok(a.forms.some(f=>f.label==='Open UK & ROW Sales form'&&f.url.endsWith('#sales-uk')));
const b=await run('');assert.ok(!b.emails.some(e=>e.email==='mateusz_kopacz@ign.com'));assert.equal(b.regionalEdition,null);
docs['https://corp.ign.com/contact']+='<a href="/about">About us</a>';
const c=await run('');assert.equal(c.partial,true);assert.ok(c.scanLog.some(p=>p.url==='https://corp.ign.com/about'&&p.status==='unread'&&p.detail.includes('403')));
console.log('PASS: IGN Poland email, explicit language scope, Polish advertising label, two-level traversal, redirected source provenance, dynamic IGN form buttons, unread-page diagnostics');
