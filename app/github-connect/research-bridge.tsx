'use client';
import {useEffect, useState} from 'react';
import {BRIDGE_PROTOCOL,PAGES_ORIGIN,isResearchPath} from '../../lib/github-pages-bridge';

type RequestMessage = {
  protocol?: string;
  channel?: string;
  type?: 'connect' | 'request' | 'cancel';
  id?: string;
  path?: string;
  body?: string;
};

export function ResearchBridge({origins}:{origins: string[]}) {
  const [connected,setConnected] = useState(false);
  useEffect(()=>{
    const opener = window.opener as Window | null;
    if (!opener) return;
    const requests = new Map<string,AbortController>();
    let session: {origin:string;channel:string} | undefined;

    function reply(origin:string,channel:string,fields:object) {
      opener!.postMessage({protocol:BRIDGE_PROTOCOL,channel,...fields},origin);
    }
    async function handle(event:MessageEvent<RequestMessage>) {
      if (event.source !== opener || !origins.includes(event.origin)) return;
      const data = event.data;
      if (!data || data.protocol !== BRIDGE_PROTOCOL || typeof data.channel !== 'string' ||
          !/^[a-f0-9-]{36}$/.test(data.channel)) return;

      if (data.type === 'connect') {
        if (session && (session.origin !== event.origin || session.channel !== data.channel)) return;
        session = {origin:event.origin,channel:data.channel};
        reply(session.origin,session.channel,{type:'ready'});
        setConnected(true);
        return;
      }
      if (!session || session.origin !== event.origin || session.channel !== data.channel ||
          typeof data.id !== 'string' || !/^[a-f0-9-]{36}$/.test(data.id)) return;
      const {id,body,path} = data;
      if (data.type === 'cancel') {
        requests.get(id)?.abort();
        return;
      }
      if (data.type !== 'request' || !isResearchPath(path) || typeof body !== 'string' ||
          body.length > 9000 || requests.has(id)) return;

      const send = (status:number,payload:unknown) => reply(event.origin,data.channel!,{type:'response',id,status,payload});
      if (requests.size >= 4) {
        send(429,{error:'The research window is handling several requests. Try again shortly.',retryAfter:1});
        return;
      }
      const controller = new AbortController();
      requests.set(id,controller);
      try {
        const response = await fetch('/api/research/'+path,{
          method:'POST',headers:{'Content-Type':'application/json'},body,
          redirect:'manual',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(24_000)]),
        });
        const type = response.headers.get('content-type') ?? '';
        if (response.type === 'opaqueredirect' || response.status === 401 || !type.includes('application/json')) {
          send(401,{error:'Your research session expired. Sign in and reconnect.'});
          return;
        }
        send(response.status,await response.json());
      } catch {
        if (!controller.signal.aborted) send(504,{error:'The research request timed out. Try again.'});
      } finally {
        requests.delete(id);
      }
    }
    window.addEventListener('message',handle);
    return ()=>{
      window.removeEventListener('message',handle);
      for (const request of requests.values()) request.abort();
    };
  },[origins]);

  return <main style={{maxWidth:530,padding:'36px 24px',margin:'auto'}}>
    <h1 style={{fontSize:27}}>Outreach Desk research</h1>
    <p role="status">{connected?'Connected. Keep this window open and return to the GitHub Pages tab to search.':'Waiting for the Outreach Desk tab on GitHub Pages to connect.'}</p>
    <p><a className="secondary" href={PAGES_ORIGIN+'/recruiter/'} target="_blank" rel="noopener noreferrer">Open Outreach Desk on GitHub Pages</a></p>
  </main>;
}
