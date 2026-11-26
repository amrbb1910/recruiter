'use client';
import {useEffect, useRef, useState} from 'react';
import {Search, Mail, Globe2, Layers3, ExternalLink, Check, FileText, Users, X, Compass, Download, Pause, Play} from 'lucide-react';
import {checkpoint, executeRun, newRun, publisherKey, resultsCsv, retryFailed, runStatus, website} from '../lib/research-run.ts';
import type {PublisherRun, ResearchRun} from '../lib/research-types.ts';

const external={target:'_blank',rel:'noopener noreferrer'};
const languages=[['en','English'],['pl','Polish'],['de','German'],['fr','French'],['es','Spanish']];
const saveLimits={publishers:250,queryPages:20,sitePages:100};

function PublisherCard({result,limit,outlook,finished}:{result:PublisherRun;limit:number;outlook:(email:string)=>string;finished:boolean}) {
  const {publisher,contacts,checked}=result;
  const status=runStatus(result,limit);
  const homepage=checked[0]?.url||publisher.url;
  const forms=[...new Map(checked.flatMap(p=>p.forms).map(item=>[item.url,item])).values()];
  const profiles=[...new Map(checked.flatMap(p=>p.profiles).map(item=>[item.url,item])).values()];
  return <article className="result-card">
    <div className="result-top">
      <span className="domain-icon"><Globe2 size={22}/></span>
      <div className="site-info">
        <h3>{publisher.name}</h3>
        <a href={homepage} {...external}>{new URL(homepage).hostname} <ExternalLink size={12}/></a>
        {publisher.source&&<a className="source" href={publisher.source} {...external}>Publisher discovery source <ExternalLink size={12}/></a>}
      </div>
      <span className={'status '+(contacts.length?'found':status.partial?'warn':'neutral')}>{status.label}</span>
    </div>
    {publisher.description&&<p className="overview">{publisher.description}</p>}
    {(status.partial||(finished&&status.remaining))&&<p className="scan-notice">{status.limited?'Page limit reached. Some sources are still queued.':'Search incomplete. Check scan details for coverage and access issues.'}</p>}
    <div className="contact-columns">
      <section>
        <h4><Mail size={16}/> Email contacts ({contacts.length})</h4>
        {contacts.map(email=><div className="email-row" key={email.email}>
          <div>
            <strong>{email.email}</strong>
            <span className="contact-category">{email.priority===0&&<b>Recommended · </b>}{email.category}</span>
            {email.evidence&&<details className="contact-evidence"><summary>Source context</summary><p>{email.evidence}</p></details>}
            <div className="email-sources"><span>Found on</span>
              {email.sources.map(source=><div className="source-entry" key={source.url+'|'+source.kind+'|'+source.edition}>
                <a className="source" href={source.url} {...external}>{source.url} <ExternalLink size={12}/></a>
                <span>{source.kind}{source.edition&&' · '+source.edition.toUpperCase()}</span>
              </div>)}
            </div>
          </div>
          <a className="propose" href={outlook(email.email)} {...external}>Propose collaboration <ExternalLink size={13}/></a>
        </div>)}
        {!contacts.length&&status.label==='No public email found'&&<p className="not-found">No public email detected in the sources checked.</p>}
      </section>
      <section>
        <h4><Users size={16}/> Public profiles</h4>
        {profiles.map(profile=><p key={profile.url}><a href={profile.url} {...external}>{profile.label} <ExternalLink size={12}/></a></p>)}
        {!profiles.length&&<p className="not-found">No linked public profiles detected.</p>}
        <h4 className="form-heading"><FileText size={16}/> Contact forms</h4>
        {forms.map(form=><p key={form.url}><a href={form.url} {...external}>{form.label} <ExternalLink size={12}/></a></p>)}
        {!forms.length&&<p className="not-found">No contact forms detected.</p>}
      </section>
    </div>
    <div className="result-footer">{checked.length} of {limit} page checks used{result.lookupError&&<p>Publisher directory unavailable. {result.lookupError}</p>}
      {!!checked.length&&<details className="scan-details"><summary>Scanned pages and reading issues</summary>
        {checked.map((page,i)=><div key={page.url+i}>
          <a href={page.url} {...external}>{page.url}</a> — {page.status}{page.detail&&' · '+page.detail}
        </div>)}
      </details>}
    </div>
  </article>;
}

export default function Home({researchAvailable=true}:{researchAvailable?:boolean} = {}){
  const [urls,setUrls]=useState('');
  const [topic,setTopic]=useState('');
  const [selectedLanguages,setLanguages]=useState(['en','pl']);
  const [publisherLimit,setPublisherLimit]=useState(100);
  const [queryPages,setQueryPages]=useState(3);
  const [sitePages,setSitePages]=useState(24);
  const [client,setClient]=useState('');
  const [sender,setSender]=useState('');
  const [preview,setPreview]=useState(false);
  const [run,setRun]=useState<ResearchRun>();
  const [running,setRunning]=useState(false);
  const [ready,setReady]=useState(false);
  const [error,setError]=useState('');
  const [storageError,setStorageError]=useState(false);
  const [filter,setFilter]=useState('all');
  const controller=useRef<AbortController|null>(null);
  const pendingSave=useRef(Promise.resolve());

  useEffect(()=>{
    let live=true;
    checkpoint().then(saved=>{
      if(!live||!saved)return;
      if(saved.phase==='running')saved.phase='paused';
      setRun(saved);
      setTopic(saved.options.topic);
      setLanguages(saved.options.languages);
      setPublisherLimit(saved.options.publisherLimit);
      setQueryPages(saved.options.queryPages);
      setSitePages(saved.options.sitePages);
    }).catch(()=>{if(live)setStorageError(true);}).finally(()=>{if(live)setReady(true);});
    return ()=>{live=false;controller.current?.abort();};
  },[]);

  const subject='Collaboration opportunity'+(client.trim()?' — '+client.trim():'');
  const message='Hello,\n\nWe are exploring new opportunities to increase visibility for '+(client.trim()||'our client')+' and would love to learn more about collaborating with your publication.\n\nWe are particularly interested in article placements and editorial partnership opportunities. Could you please share your full media kit, including available formats, audience insights, rates, and any relevant collaboration options?\n\nWe would also welcome a brief conversation to discuss how we might work together.\n\nThank you for your time. I would appreciate your feedback and look forward to hearing from you.\n\nBest regards,\n'+(sender.trim()||'Your name');
  const outlook=(email:string)=>'https://outlook.office.com/mail/deeplink/compose?'+new URLSearchParams({to:email,subject,body:message});

  async function start(working:ResearchRun){
    if(controller.current||!researchAvailable)return;
    setError('');
    setRunning(true);
    working.phase='running';
    const abort=new AbortController();
    controller.current=abort;
    function update(){
      const snapshot=structuredClone(working);
      setRun(snapshot);
      pendingSave.current=pendingSave.current.then(async()=>{await checkpoint(snapshot);}).catch(()=>setStorageError(true));
    }
    update();
    try {
      await executeRun(working,abort.signal,update);
      working.phase=abort.signal.aborted?'paused':'complete';
    } catch(e) {
      working.phase='paused';
      if(!abort.signal.aborted)setError(e instanceof Error?e.message:'Search stopped unexpectedly.');
    } finally {
      controller.current=null;
      setRunning(false);
      update();
    }
  }

  function search(){
    const raw=urls.trim().split(/[\s,;]+/).filter(Boolean);
    const valid=raw.map(website).filter((u):u is string=>Boolean(u));
    const unique=[...new Map(valid.map(url=>[publisherKey(url),url])).values()];
    if(raw.length!==valid.length){setError('Check the website URLs. Enter public website addresses separated by spaces or new lines.');return;}
    if(!unique.length&&!topic.trim()){setError('Enter a topic, a publisher name, or at least one website.');return;}
    if(topic.trim()&&!selectedLanguages.length){setError('Select at least one search language.');return;}
    if(!Number.isInteger(publisherLimit)||publisherLimit<1||publisherLimit>saveLimits.publishers||unique.length>publisherLimit||
      !Number.isInteger(queryPages)||queryPages<1||queryPages>saveLimits.queryPages||
      !Number.isInteger(sitePages)||sitePages<1||sitePages>saveLimits.sitePages){
      setError('Check the search limits. The publisher limit must also cover the URLs you entered.');return;
    }
    setFilter('all');
    void start(newRun({topic:topic.trim(),languages:selectedLanguages,publisherLimit,queryPages,sitePages},unique));
  }

  function exportCsv(){
    if(!run)return;
    const url=URL.createObjectURL(new Blob([resultsCsv(run)],{type:'text/csv;charset=utf-8'}));
    const link=document.createElement('a');
    link.href=url;
    link.download='outreach-desk-results.csv';
    link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const publishers=run?.publishers??[];
  const counts=publishers.reduce((count,p)=>({
    pages:count.pages+p.checked.length, emails:count.emails+p.contacts.length,
    retry:count.retry+p.checked.filter(page=>page.status==='unread'&&page.retryable).length,
    issues:count.issues+p.checked.filter(page=>page.status==='unread'||page.status==='partial').length,
  }),{pages:0,emails:0,retry:0,issues:0});
  const queryErrors=(run?.queries.filter(query=>query.error).length??0)+publishers.filter(p=>p.lookupError).length;
  const queryLimits=run?.queries.filter(query=>query.done?.includes('limit')).length??0;
  const shown=publishers.filter(p=>filter==='all'||(filter==='email'?p.contacts.length:!p.contacts.length));
  return <div className="app">
    <aside className="sidebar">
      <a className="brand" href="#finder"><span className="logo"><Layers3 size={22}/></span>outreach<span className="brand-light">desk</span></a>
      <div className="workspace">YOUR WORKSPACE</div>
      <a href="#finder" className="nav active"><Compass size={19}/> Publisher research</a>
      <button className="nav" onClick={()=>setPreview(true)}><FileText size={19}/> Outreach template</button>
    </aside>
    <div className="main">
      <header><span>Workspace <span className="slash">/</span> <strong>Publisher research</strong></span></header>
      <main id="finder">
        <div className="research-intro"><h1>Find publishers and contact details</h1>
          <p>Search by topic, add websites you already know, and review sourced contacts for your outreach.</p>
        </div>
        <div className="setup-grid">
          <section className="panel search-panel">
            <div className="panel-heading"><span className="icon-box"><Search size={20}/></span><h2>Search criteria</h2></div>
            <label htmlFor="topic">Topic, publisher names or keywords</label>
            <input id="topic" value={topic} onChange={e=>setTopic(e.target.value)} maxLength={350} placeholder="Computer hardware; laptop reviews" disabled={running}/>
            <div className="helper">Separate up to four topics or translated phrases with semicolons.</div>
            <label className="edition-label" htmlFor="urls">Known website or PDF URLs <span>(optional)</span></label>
            <textarea id="urls" value={urls} onChange={e=>setUrls(e.target.value)} placeholder="https://www.ign.com/uk" spellCheck={false} disabled={running}/>
            <fieldset className="languages"><legend>Search languages and linked editions</legend>
              {languages.map(([code,label])=><label key={code}><input type="checkbox" checked={selectedLanguages.includes(code)} disabled={running}
                onChange={e=>setLanguages(old=>e.target.checked?[...old,code]:old.filter(lang=>lang!==code))}/>{label}</label>)}
            </fieldset>
            <details className="search-limits"><summary>Search limits</summary>
              <div className="limit-grid">
                <label>Publishers<input type="number" min={1} max={saveLimits.publishers} value={publisherLimit} onChange={e=>setPublisherLimit(Number(e.target.value))} disabled={running}/></label>
                <label>Pages per query<input type="number" min={1} max={saveLimits.queryPages} value={queryPages} onChange={e=>setQueryPages(Number(e.target.value))} disabled={running}/></label>
                <label>Checks per publisher<input type="number" min={1} max={saveLimits.sitePages} value={sitePages} onChange={e=>setSitePages(Number(e.target.value))} disabled={running}/></label>
              </div>
            </details>
            <div className="research-actions">
              <button className="primary" onClick={search} disabled={!ready||!researchAvailable||running||run?.phase==='paused'}><Search size={17}/> {run?.phase==='complete'?'Start new search':'Search publishers and contacts'}</button>
              {running&&<button className="secondary" onClick={()=>controller.current?.abort()}><Pause size={16}/> Pause</button>}
              {!running&&run?.phase==='paused'&&<><button className="primary" disabled={!researchAvailable} onClick={()=>void start(structuredClone(run))}><Play size={16}/> Resume</button><button className="secondary" onClick={()=>{const stopped={...run,phase:'complete' as const};setRun(stopped);pendingSave.current=pendingSave.current.then(async()=>{await checkpoint(stopped);}).catch(()=>setStorageError(true));}}>End search</button></>}
            </div>
            {error&&<p className="error" role="alert">{error}</p>}
            {storageError&&<p className="error" role="alert">Browser storage is unavailable. Keep this tab open to retain progress.</p>}
          </section>
          <section className="panel personalize">
            <div className="panel-heading"><span className="icon-box violet"><FileText size={20}/></span><h2>Outreach message</h2></div>
            <label htmlFor="client">Client name <span>(optional)</span></label>
            <input id="client" value={client} onChange={e=>setClient(e.target.value)} placeholder="e.g. Acme Studio" maxLength={120}/>
            <label htmlFor="sender">Your name <span>(optional)</span></label>
            <input id="sender" value={sender} onChange={e=>setSender(e.target.value)} placeholder="Your signature" maxLength={120}/>
            <button className="text-button" onClick={()=>setPreview(true)}><FileText size={16}/> Preview outreach message</button>
            <div className="draft-note"><Check size={16}/> Review your draft in Outlook before sending.</div>
          </section>
        </div>
        <section className="results">
          <div className="results-heading"><div><h2>Research results</h2><p role="status">{running?'Search running':run?.phase==='paused'?'Search paused':run?'Search complete':'Your results will appear here.'}</p></div>
            {!!publishers.length&&<button className="secondary" onClick={exportCsv}><Download size={16}/> Export all results (CSV)</button>}
          </div>
          {run&&<div className="panel run-summary">
            <div className="run-metrics"><div><strong>{publishers.length}</strong> Publishers</div><div><strong>{counts.pages}</strong> Page checks</div><div><strong>{counts.emails}</strong> Unique emails per publisher</div><div><strong>{counts.retry+queryErrors}</strong> Retryable issues</div></div>
            <p>Limits for this run · {run.options.publisherLimit} publishers · {run.options.queryPages} pages per query · {run.options.sitePages} checks per publisher · 3 link levels</p>
            {(publishers.length>=run.options.publisherLimit||queryLimits>0||publishers.some(p=>runStatus(p,run.options.sitePages).limited))&&<p className="scan-notice">A search limit was reached. Review the query and page details for coverage.</p>}
            {counts.issues>0&&<p>{counts.issues} pages could not be read completely.</p>}
            {run.queries.length>0&&<details className="scan-details">
              <summary>Search queries and providers ({run.queries.filter(q=>q.done).length}/{run.queries.length} finished)</summary>
              {run.queries.map(q=><div key={q.provider+q.lang+q.query}>{q.query} · {q.lang.toUpperCase()} · {q.provider} · {q.pages} pages · {q.done??'Queued'}{q.error&&' · '+q.error}</div>)}
            </details>}
            {!!(counts.retry+queryErrors)&&!running&&<button className="secondary" disabled={!researchAvailable} onClick={()=>{const next=structuredClone(run);retryFailed(next);void start(next);}}>Retry failed checks</button>}
          </div>}
          {publishers.length>0&&<div className="filters result-filters" aria-label="Filter results">{[['all','All publishers'],['email','With email'],['other','Without email']].map(([key,label])=>
            <button key={key} aria-pressed={filter===key} className={filter===key?'selected':''} onClick={()=>setFilter(key)}>{label}</button>)}</div>}
          {shown.map(p=><PublisherCard key={publisherKey(p.publisher.url)} result={p} limit={run!.options.sitePages} outlook={outlook} finished={run?.phase==='complete'}/>)}
          {!publishers.length&&!running&&<div className="empty"><Globe2 size={24}/><p>{run?'No publishers returned for these criteria.':'Enter search criteria or add known websites.'}</p></div>}
        </section>
        <section className="how"><h2>How sources are checked</h2>
          <p>Search uses multiple queries and paginated publisher directories. Each publisher scan follows contact, team, advertising and legal pages, linked editions and public PDFs. It checks linked public profiles and directory records when the publisher scan yields no address.</p>
          <p>Page details identify unreadable sources. Public application data can supply contacts from JavaScript pages. Interactive pages and PDFs without text may require manual review.</p>
        </section>
        <footer><span>outreachdesk</span></footer>
      </main>
    </div>
    {preview&&<div className="modal-backdrop" onClick={()=>setPreview(false)}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="preview-title" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape')setPreview(false);}}>
        <button autoFocus className="close" aria-label="Close preview" onClick={()=>setPreview(false)}><X/></button>
        <h2 id="preview-title">Outreach message preview</h2><div className="subject"><span>Subject</span>{subject}</div><pre>{message}</pre>
      </section>
    </div>}
  </div>;
}
