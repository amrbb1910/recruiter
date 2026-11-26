import {lookupPublisher,queryVariants,searchPublishers} from '../../../../lib/publisher-search.ts';
export const runtime = 'edge';

export async function POST(request: Request) {
  if (request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin) return Response.json({error:'Origin mismatch.'},{status:403});
  try {
    const raw = await request.text();
    if (raw.length > 4000) throw new Error('Search criteria are too long.');
    const {topic,languages,query,lang,offset,provider,lookupHost} = JSON.parse(raw);
    if(typeof lookupHost==='string'&&/^[a-z0-9.-]+$/i.test(lookupHost)&&lookupHost.length<=253){
      return Response.json({entityId:await lookupPublisher(lookupHost)});
    }
    if (typeof topic === 'string' && Array.isArray(languages)) {
      const variants=queryVariants(topic,languages.slice(0,5).filter(x=>typeof x==='string'));
      const providers=['Wikipedia + Wikidata',...(process.env.OUTREACH_BRAVE_SEARCH_KEY?['Brave Search']:[])];
      return Response.json({queries:providers.flatMap(p=>variants.map(v=>({...v,provider:p}))),providers});
    }
    if (typeof query!=='string'||!query.trim()||query.length>160||!['en','pl','de','fr','es'].includes(lang)||!Number.isInteger(offset)||offset<0||offset>500||!['Wikipedia + Wikidata','Brave Search'].includes(provider)) throw new Error('Invalid search query.');
    return Response.json(await searchPublishers(query,lang,offset,provider));
  } catch (error) {
    const failure=error as {message?:string;status?:number;retryAfter?:number};
    const status=failure.status && failure.status >= 400 && failure.status <= 599 ? failure.status : 502;
    return Response.json({error:failure.message||'Search unavailable.',retryAfter:failure.retryAfter??0},{status});
  }
}
