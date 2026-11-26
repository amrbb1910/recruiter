import { contactLinks, extractContacts, regionalEdition, contactForms, type Contact } from '../../../lib/contact-discovery.ts';
import {boundedBody,fetchPublicPage,publicUrl} from '../../../lib/public-web.ts';
export const runtime = 'edge';
const json = (data: unknown, status = 200) => Response.json(data, {status});
async function page(raw: string, deadline: number) {
 const {response,url}=await fetchPublicPage(raw,AbortSignal.timeout(Math.max(1,Math.min(8000,deadline-Date.now()))));
 if(!response.headers.get('content-type')?.includes('text/html')){
  await response.body?.cancel();
  throw new Error('This address is not an HTML page.');
 }
 const {bytes,truncated}=await boundedBody(response,1_500_000);
 return {url,html:new TextDecoder().decode(bytes),truncated};
}
const clean=(s:string)=>s.replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
function attr(tag:string,name:string){const m=tag.match(new RegExp('\\b'+name+'\\s*=\\s*(?:"([^" ]*(?: [^"]*)?)"|\'([^\']*)\'|([^\\s>]+))','i'));return m?.[1]??m?.[2]??m?.[3]??'';}
function links(html:string,base:string){return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].flatMap(m=>{try{const href=attr(m[1],'href');if(!href)return [];const u=new URL(href.replace(/&amp;/g,'&'),base);return [{url:u.href,text:clean(m[2]),context:clean(html.slice(Math.max(0,m.index!-250),m.index!+m[0].length+250))}]}catch{return []}});}
export async function POST(req:Request){
 try{
  const body=await req.text();if(body.length>4000)return json({error:'Address is too long.'},400);
  const {url,regionalLanguage}=JSON.parse(body);if(typeof url!=='string')return json({error:'Enter a website address.'},400);
  const deadline=Date.now()+35000;
  const input=publicUrl(url);const home=await page(input.href,deadline);
  const pages:{url:string;html:string;truncated:boolean;edition?:string}[]=[home];
  const scanLog:{url:string;status:string;detail?:string;edition?:string}[]=[{url:home.url,status:home.truncated?'partial':'read'}];
  const visited=new Set([home.url,input.href]);
  const regional=typeof regionalLanguage==='string'?regionalEdition(home.html,home.url,regionalLanguage):undefined;
  type Task={url:string;depth:number;edition?:string;priority:number};
  const queue:Task[]=contactLinks(home.html,home.url).map(c=>({...c,depth:1}));
  if(regional)queue.unshift({url:regional.url,depth:1,edition:regional.language,priority:-1});
  let attempted=0;
  while(queue.length&&attempted<12&&Date.now()<deadline){
   queue.sort((a,b)=>a.priority-b.priority||a.depth-b.depth);
   const batch:Task[]=[];
   while(queue.length&&batch.length<3&&attempted<12){const task=queue.shift()!;if(visited.has(task.url))continue;visited.add(task.url);batch.push(task);attempted++;}
   await Promise.all(batch.map(async task=>{try{
    const p=await page(task.url,deadline);scanLog.push({url:p.url,status:p.truncated?'partial':'read',edition:task.edition});
    if(pages.some(old=>old.url===p.url))return;visited.add(p.url);pages.push({...p,edition:task.edition});
    if(task.depth<2)for(const c of contactLinks(p.html,p.url))if(!visited.has(c.url))queue.push({...c,depth:task.depth+1,edition:task.edition});
   }catch(e){scanLog.push({url:task.url,status:'unread',detail:e instanceof Error?e.message:'Could not read page',edition:task.edition});}}));
  }
  const failures=scanLog.filter(p=>p.status!=='read').length;
  const limited=queue.some(task=>!visited.has(task.url));
  const emails=new Map<string,Contact>();const profiles=new Map();const forms=new Map();
  for(const p of pages){
   const html=p.html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'').replace(/&#64;|&#x40;|&commat;/gi,'@').replace(/&#46;|&#x2e;/gi,'.');
   // Every page has provenance from an explicit contact or language-alternate link.
   const explicitExternal=p.url!==home.url;
   for(const c of extractContacts(html,p.url,new URL(home.url).hostname,explicitExternal)){
    if(p.edition)c.edition=p.edition;
    const old=emails.get(c.email);
    const sources=[...new Set([...(old?.sources??[]),...c.sources])];
    emails.set(c.email,{...(!old||c.priority<old.priority?c:old),sources});
   }
   for(const l of links(html,p.url)){try{const u=new URL(l.url);if(/(^|\.)linkedin\.com$/.test(u.hostname)&&u.pathname.startsWith('/in/')&&/marketing|advertis|partnership|commercial|media sales/i.test(l.context))profiles.set(l.url,{url:l.url,name:l.text||'Marketing contact',source:p.url});}catch{}}
   for(const form of contactForms(p.html,p.url))forms.set(form.url,form);
  }
  const descriptionTag=[...home.html.matchAll(/<meta\b[^>]*>/gi)].map(m=>m[0]).find(t=>attr(t,'name').toLowerCase()==='description'||attr(t,'property').toLowerCase()==='og:description');
  const description=descriptionTag?clean(attr(descriptionTag,'content')):'';
  return json({url:home.url,domain:new URL(home.url).hostname,title:clean(home.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||input.hostname),overview:description||'No website description is published.',emails:[...emails.values()].sort((a,b)=>a.priority-b.priority),linkedin:emails.size?[]:[...profiles.values()].slice(0,6),forms:[...forms.values()],pages:pages.length,partial:failures>0||limited,scanLog,scanLimited:limited,regionalEdition:regional??null,checkedAt:new Date().toISOString()});
 }catch(e){return json({error:e instanceof Error?e.message:'Unable to read this website.'},422);}
}
