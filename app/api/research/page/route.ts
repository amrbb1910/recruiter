import { scanPage } from '../../../../lib/research-page.ts';
import { publicUrl } from '../../../../lib/public-web.ts';
export const runtime = 'edge';

export async function POST(request: Request) {
  if (request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin) return Response.json({error:'Origin mismatch.'},{status:403});
  try {
    const raw = await request.text();
    if (raw.length > 9000) throw new Error();
    const {url,root,depth,kind,edition,languages,refresh} = JSON.parse(raw);
    const target = {url:publicUrl(url).href,depth:Number.isInteger(depth)?Math.max(0,Math.min(4,depth)):0,priority:0,
      kind:['Public profile','Publisher directory','Linked publisher page','PDF'].includes(kind)?kind:undefined,
      edition:typeof edition==='string'&&/^[a-z]{2}(?:-[a-z]{2})?$/.test(edition)?edition:undefined};
    const output = await scanPage(target,publicUrl(root).href,Array.isArray(languages)?languages.filter(x=>typeof x==='string').slice(0,8):[],refresh===true);
    return Response.json(output,{headers:{'Cache-Control':'private, no-store'}});
  } catch {
    return Response.json({error:'Invalid website or request.'},{status:400});
  }
}
