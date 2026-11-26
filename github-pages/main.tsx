/// <reference types="vite/client" />
import {useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import Home from '../app/page';
import {setResearchTransport} from '../lib/research-run';
import {BRIDGE_PATH,BRIDGE_PROTOCOL,SITES_ORIGIN} from '../lib/github-pages-bridge';
import '../app/globals.css';
import './pages.css';

type Connection = {popup:Window;channel:string;ready:boolean;openedAt:number};
type ResponseMessage = {protocol?:string;channel?:string;type?:'ready'|'response';id?:string;status?:number;payload?:unknown};

const origin = import.meta.env.DEV && import.meta.env.VITE_RESEARCH_ORIGIN
  ? new URL(import.meta.env.VITE_RESEARCH_ORIGIN).origin : SITES_ORIGIN;

function PagesApp(){
  const connection = useRef<Connection|null>(null);
  const [status,setStatus] = useState<'offline'|'connecting'|'ready'>('offline');
  const [error,setError] = useState('');
  const pending = useRef(new Map<string,{resolve:(response:Response)=>void;reject:(reason:unknown)=>void}>());

  useEffect(()=>{
    const requests = pending.current;
    function disconnect(message:string){
      connection.current=null;
      for (const item of requests.values()) item.reject(new Error(message));
      requests.clear();
      setError(message);
      setStatus('offline');
    }
    function receive(event:MessageEvent<ResponseMessage>){
      const active=connection.current;
      const data=event.data;
      if(!active||event.origin!==origin||event.source!==active.popup||!data||
          data.protocol!==BRIDGE_PROTOCOL||data.channel!==active.channel) return;
      if(data.type==='ready'){
        active.ready=true;
        setError('');
        setStatus('ready');
      }else if(data.type==='response'&&data.id&&Number.isInteger(data.status)&&data.status!>=200&&data.status!<=599){
        const request=requests.get(data.id);
        if(!request) return;
        requests.delete(data.id);
        if(data.status===401){
          request.reject(new Error('Sign in to the research server and reconnect.'));
          disconnect('Sign in to the research server and reconnect.');
        }else{
          request.resolve(Response.json(data.payload??{}, {status:data.status}));
        }
      }
    }
    setResearchTransport((path,body,signal)=>new Promise<Response>((resolve,reject)=>{
      const active=connection.current;
      if(!active?.ready||active.popup.closed){reject(new Error('Connect to the research server before searching.'));return;}
      signal.throwIfAborted();
      const id=crypto.randomUUID();
      const send=(fields:object)=>active.popup.postMessage({protocol:BRIDGE_PROTOCOL,channel:active.channel,...fields},origin);
      function abort(){
        requests.delete(id);
        send({type:'cancel',id});
        reject(signal.reason);
      }
      signal.addEventListener('abort',abort,{once:true});
      requests.set(id,{
        resolve(response){signal.removeEventListener('abort',abort);resolve(response);},
        reject(reason){signal.removeEventListener('abort',abort);reject(reason);},
      });
      send({type:'request',id,path,body});
    }));

    const timer=window.setInterval(()=>{
      const active=connection.current;
      if(!active) return;
      if(active.popup.closed){disconnect('The research window is closed. Reconnect to continue.');return;}
      if(!active.ready) {
        active.popup.postMessage({protocol:BRIDGE_PROTOCOL,channel:active.channel,type:'connect'},origin);
        if(Date.now()-active.openedAt>12_000) {
          setError('Connection pending. Check that you are signed in and the research window is open. If the in-app browser blocks the connection, open this page in Chrome.');
        }
      }
    },500);
    window.addEventListener('message',receive);
    return ()=>{window.clearInterval(timer);window.removeEventListener('message',receive);};
  },[]);

  function connect(){
    const existing=connection.current;
    if(existing&&!existing.popup.closed){
      existing.popup.focus();
      return;
    }
    const popup=window.open(origin+BRIDGE_PATH,'outreachDeskResearch','popup,width=560,height=380');
    if(!popup){setError('Allow the research window to open, then try again.');return;}
    connection.current={popup,channel:crypto.randomUUID(),ready:false,openedAt:Date.now()};
    setError('');
    setStatus('connecting');
  }

  return <>
    <aside className="pages-connection" aria-label="Research connection">
      <div>
        <strong>{status==='ready'?'Research server connected':status==='connecting'?'Connecting to research server':'Connect to search'}</strong>
        <p role="status">{error||(status==='ready'?'Keep the research window open while you search.':'Sign in to Outreach Desk in a new tab, then connect here.')}</p>
      </div>
      <div className="pages-connection-actions">
        {status!=='ready'&&<a className="secondary" href={origin} target="_blank" rel="noopener noreferrer">Sign in to Outreach Desk</a>}
        <button type="button" className="primary" onClick={connect}>{status==='offline'?'Connect research server':'Show research window'}</button>
      </div>
    </aside>
    <Home researchAvailable={status==='ready'}/>
  </>;
}

createRoot(document.getElementById('root')!).render(<PagesApp/>);
