// Conservative extraction: published contact text and mailto links, never arbitrary HTML attributes.
const commercial = /\b(advertis(?:e|ing|ers?|ement)?|marketers?|marketing (?:team|enquir\w*|contact\w*|director)|commercial|partnerships?|sponsor(?:ship|ed)?|media kit|media sales|sales (?:team|director|enquir\w*|contact\w*)|business development|ad sales|sponsorship|reklama|współpraca|reklamowe)\b/i;
const specialistLocal = /(?:^|[._-])(legal|privacy|gdpr|dpo|datarequest|dataprotection|preferences|unsubscribe|abuse|security|copyright|dmca|corrections?|support|webmaster|websites|moderation|commentmoderation|noreply|no-reply|donotreply|careers|jobs|recruitment|press|editor|editors)(?:[._-]|$)/i;
const genericLocal = /^(contact|info|hello|office|enquiries|enquiry|inquiries|inquiry|business)([._-].*)?$/i;
const salesLocal = /^(advertis\w*|ads|sales|commercial|marketing|partnerships?|sponsor\w*|media[._-]?sales)([._-].*)?$/i;
const invalidDomain = /(^|\.)(example\.(com|net|org)|test\.(com|net)|sentry\.io|wixpress\.com|email\.com)$/i;
export function decodeHtml(s:string){return s.replace(/&(?:amp|quot|apos|lt|gt|nbsp|commat);|&#(?:x[0-9a-f]+|\d+);/gi,e=>{const named:Record<string,string>={'&amp;':'&','&quot;':'"','&apos;':"'",'&lt;':'<','&gt;':'>','&nbsp;':' ','&commat;':'@'};if(named[e.toLowerCase()])return named[e.toLowerCase()];const n=e[2].toLowerCase()==='x'?parseInt(e.slice(3),16):parseInt(e.slice(2),10);return n>0&&n<=0x10ffff?String.fromCodePoint(n):'';});}
export function normalizeContactText(text: string) {
 return text.replace(/([\w.!%+~-]+)\s*(?:\[at\]|\(at\)|\{at\})\s*([\w-]+(?:\s*(?:\.|\[dot\]|\(dot\)|\{dot\}|\s+dot\s+)\s*[\w-]+)+)/gi,
  (_,local,host) => local+'@'+host.replace(/\s*(?:\.|\[dot\]|\(dot\)|\{dot\}|\s+dot\s+)\s*/gi,'.'));
}
export function attribute(tag:string,name:string){const m=tag.match(new RegExp('(?:^|\\s)'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))','i'));return decodeHtml(m?.[1]??m?.[2]??m?.[3]??'');}
export function scrub(html:string){return html.replace(/<!--[\s\S]*?-->/g,'').replace(/<(script|style|template|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'').replace(/<(\w+)\b[^>]*(?:\shidden(?:\s|=|>)|aria-hidden\s*=\s*["']true["']|style\s*=\s*["'][^"']*display\s*:\s*none)[^>]*>[\s\S]*?<\/\1\s*>/gi,'');}
export function textOnly(s:string){return decodeHtml(s.replace(/<[^>]+>/g,' ')).replace(/\s+/g,' ').trim();}
export function siteDomainMatches(host:string,domain:string){host=host.toLowerCase();domain=domain.toLowerCase();return domain.includes('.')&&!['co.uk','com.au','co.nz','com.br','co.jp','co.in'].includes(domain)&&(host===domain||host.endsWith('.'+domain));}
export function contactLinks(html:string,base:string){return [...html.replace(/<!--[\s\S]*?-->/g,'').replace(/<(script|style|template|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'').matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].flatMap(m=>{try{const href=attribute(m[1],'href');const u=new URL(href,base);if(!href||!['http:','https:'].includes(u.protocol))return [];const label=textOnly(m[2]);const segments=u.pathname.split('/').filter(Boolean);const contactSegment=/^(?:contact(?:-us)?|about(?:-us)?|o-nas|redakcja|content-team|team|advertis(?:e|ing)(?:-with-us)?|commercial|partnerships?|media-kit|kontakt|reklama)(?:\.html?)?$/i;
 const labelMatches=/^(?:contact(?: us| [a-z0-9’' -]{1,40})?|about(?: us)?|o nas|redakcja|content team|our team|advertis(?:e|ing)(?: with us)?|commercial (?:enquiries|inquiries)|partnerships?|media kit|kontakt|reklama)$/i.test(label);
 const isLocal=new URL(base).hostname===u.hostname;
 // Avoid news articles whose title merely mentions marketing, advertising or a team.
 const pathMatches=segments.length<=3&&contactSegment.test(segments.at(-1)||'');
 if(!(labelMatches||(isLocal&&pathMatches)))return [];
 if(/privacy|legal|terms|preferences|policy/i.test(u.pathname+' '+label))return [];
 return [{url:u.href.split('#')[0],label,external:!isLocal,priority:/advertis|commercial|media.?kit|partnership/i.test(u.pathname+' '+label)?0:/contact/i.test(u.pathname+' '+label)?1:2}];}catch{return []}}).sort((a,b)=>a.priority-b.priority);}
export type Contact={email:string;source:string;sources:string[];priority:number;category:string;relationship:string;evidence:string;edition?:string};
export function extractContacts(html:string,source:string,siteHost:string,allowExternalPage=false):Contact[]{
 const sourceHost=new URL(source).hostname;const sourceOnSite=sourceHost===siteHost||sourceHost.replace(/^www\./,'')===siteHost.replace(/^www\./,'');
 if(!sourceOnSite&&!allowExternalPage)return [];
 let visible=scrub(html).replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi,(_all,attrs,body)=>{const href=attribute(attrs,'href');if(!/^mailto:/i.test(href))return textOnly(body);let mail=href.slice(7).split('?')[0];try{mail=decodeURIComponent(mail)}catch{}return textOnly(body)+' '+mail;});
 // Keep heading/paragraph boundaries so a marketing heading does not label an entire staff directory.
 visible=visible.replace(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi,(_all,_tag,body)=>'\n# '+textOnly(body)+'\n').replace(/<\/(?:p|li|div|tr|section|article)>|<br\s*\/?>/gi,'\n');
 visible=normalizeContactText(decodeHtml(visible.replace(/<[^>]+>/g,' ')));
 const result=new Map<string,Contact>();let heading='';let sinceHeading=0;
 for(const raw of visible.split('\n')){const block=raw.replace(/\s+/g,' ').trim();if(!block)continue;if(block.startsWith('# ')){heading=block.slice(2);sinceHeading=0;continue;}sinceHeading+=block.length;const headingContext=sinceHeading<1200?heading:'';
  const matches=[...block.matchAll(/(?<![\w@/])([a-z0-9][a-z0-9.!#$%&'*+=?^_`{|}~-]*@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,})(?![\w@])/gi)];
  for(const m of matches){const email=m[1].toLowerCase();const [local,domain]=email.split('@');if(invalidDomain.test(domain)||local.length>64||domain.length>253||local.includes('..')||domain.includes('..')||/\.(png|jpg|jpeg|gif|webp|svg|woff2?|js|css)$/i.test(domain)||/^(your|test|example|sample)$/.test(local))continue;
   const context=block.slice(Math.max(0,m.index!-180),m.index!+email.length+130);const isCommercial=salesLocal.test(local)||commercial.test(headingContext+' '+context);
   const sameDomain=siteDomainMatches(siteHost,domain);
   const isLicensing=/licens|reprints?/i.test(local+' '+context);
   const isAffiliate=/affiliate/i.test(local+' '+context);
   const isSpecialist=specialistLocal.test(local);
   const category=isSpecialist?'Editorial / support / other department':isLicensing?'Licensing / reprints':isAffiliate?'Affiliate partnerships':isCommercial?'Advertising / partnerships':genericLocal.test(local)?'General enquiries':'Other published contact · role unconfirmed';
   const relationship=sameDomain?'Website domain':sourceOnSite?'External email domain · found on this website':'External email domain · found on a linked contact page';
   const evidence=(headingContext?headingContext+' — ':'')+context;
   const c={email,source,sources:[source],priority:isSpecialist?4:isLicensing||isAffiliate?2:isCommercial?0:genericLocal.test(local)?1:3,category,relationship,evidence:evidence.slice(0,360)};
   const old=result.get(email);if(!old||c.priority<old.priority)result.set(email,c);
  }
 }
 return [...result.values()];
}

export function regionalEdition(html:string,base:string,language:string){
 if(!/^[a-z]{2}(?:-[a-z]{2})?$/.test(language))return undefined;
 for(const m of html.matchAll(/<link\b[^>]*>/gi)){
  const rel=attribute(m[0].slice(5),'rel');const lang=attribute(m[0].slice(5),'hreflang').toLowerCase();
  if(rel.toLowerCase()!=='alternate'||(lang!==language&&!lang.startsWith(language+'-')))continue;
  try{const url=new URL(attribute(m[0].slice(5),'href'),base);if(!['https:','http:'].includes(url.protocol)||url.origin===new URL(base).origin)continue;return {url:url.href,language:lang};}catch{}
 }
}
export function contactForms(html:string,url:string){
 const forms:{url:string;label:string}[]=[];
 // Squarespace embeds a visible button and a form definition, rendering the form only after clicking.
 for(const m of html.matchAll(/<div\b[^>]*class=["'][^"']*sqs-block-form[^"']*["'][^>]*>[\s\S]*?(?=<div\b[^>]*class=["'][^"']*sqs-block-form|$)/gi)){
  const block=m[0];const label=textOnly(block.match(/<button\b[^>]*class=["'][^"']*lightbox-handle[^"']*["'][^>]*>([\s\S]*?)<\/button>/i)?.[1]||'');
  const id=attribute(block.match(/^<div\b[^>]*>/i)?.[0].slice(4)||'','id');
  if(label&&/formFields|form-wrapper/.test(block))forms.push({url:id?url.split('#')[0]+'#'+encodeURIComponent(id):url,label:'Open '+label+' form'});
 }
 if(!forms.length&&/<form\b/i.test(html)&&/<textarea\b|name\s*=\s*["'][^"']*(message|inquiry)/i.test(html)&&/contact|advertis|partnership|enquir|inquir|kontakt|reklam/i.test(url+' '+textOnly(html).slice(0,12000)))forms.push({url,label:'Open contact form'});
 return forms;
}
