'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Download, Play } from 'lucide-react';
import type { runReport } from '../../../../backend/src/backtest/report';

type Report = Awaited<ReturnType<typeof runReport>>;
type Trade = Report['rows'][number]['trades'][number];
type State = {running:string; instruments:string[]; error:string; report:Report|null};
const endpoint = (process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:4000')+'/api/backtest';
const date = (s:number)=>new Date(s*1000).toISOString().slice(0,16).replace('T',' ');
const num = (n?:number|null)=>n==null?'—':n.toFixed(2);
const tone = (n=0)=>n>0?'text-emerald-700':n<0?'text-rose-700':'text-slate-700';
const input = 'block mt-1.5 w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-950 [color-scheme:light]';
const panel = 'rounded-2xl border border-slate-200 bg-white p-5';
const table = 'w-full text-xs text-left whitespace-nowrap tabular-nums [&_th]:font-medium [&_th]:text-slate-600 [&_td]:pr-5 [&_th]:pr-5 [&_td]:py-3 [&_th]:pb-3 [&_tr]:border-b [&_tr]:border-slate-200';
function download(report:Report) {
  const fields:(keyof Trade)[]=['id','signal','side','session','score','zone','zoneId','distanceATR','status','entry','stop','target','fill','exit','exitPrice','grossR','netR','ambiguous'];
  const rows=report.rows.flatMap(r=>r.trades.map(t=>fields.map(k=>{
    const v=t[k];
    return typeof v==='number' && ['signal','fill','exit'].includes(k)?new Date(v*1000).toISOString():v;
  }).concat(r.cost)));
  const url=URL.createObjectURL(new Blob([[fields.concat().join(',')+',costPrice',...rows.map(row=>row.join(','))].join('\n')],{type:'text/csv'}));
  const link=document.createElement('a');
  link.href=url;
  link.download='smc-'+report.params.end+'.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function Results({r}:{r:Report}) {
  const [symbol,setSymbol]=useState('ALL');
  const [side,setSide]=useState('Both');
  const [status,setStatus]=useState('All');
  const [session,setSession]=useState('All');
  const [score,setScore]=useState(75);
  const all=r.rows.flatMap(row=>row.trades).sort((a,b)=>a.signal-b.signal);
  const filtered=all.filter(t=>(symbol==='ALL'||t.id===symbol)&&(side==='Both'||side===t.side)&&
    (status==='All'||status===t.status)&&(session==='All'||session===t.session)&&t.score>=score);
  const closed=all.filter(t=>t.netR!=null).sort((a,b)=>a.exit!-b.exit!);
  const equity=[0];
  for(const t of closed) equity.push(equity[equity.length-1]+t.netR!);
  const lo=Math.min(...equity), hi=Math.max(...equity);
  const y=(v:number)=>128-(v-lo)/(hi-lo||1)*116;
  const s=r.stats;
  const gross=closed.reduce((sum,t)=>sum+t.grossR!,0);
  const metrics=[['Signals',s.signals],['Closed',s.closed],['Win rate',s.closed?num(s.winRate)+'%':'—'],
    ['Profit factor',num(s.profitFactor)],['Net R',num(s.netR)],['Max drawdown',num(s.drawdown)+' R']];
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-lg font-semibold">{r.params.symbol==='ALL'?'All instruments':r.params.symbol} · {r.params.days} days</h2>
      <p className="text-sm text-slate-600">{date(r.start).slice(0,10)} to {date(r.end).slice(0,10)} exclusive · UTC · {r.params.costScale}× costs</p></div>
      <button disabled={!all.length} className="flex items-center gap-2 text-sm text-teal-700" onClick={()=>download(r)}><Download size={15}/> Export all signals</button>
    </div>
    {r.errors.map(e=><p className="text-amber-800" key={e}>Excluded · {e}</p>)}
    <section className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">{metrics.map(([k,v])=>
      <div key={k} className={panel}><div className="text-xs text-slate-600">{k}</div><div className={'text-2xl font-semibold mt-2 tabular-nums '+(k==='Net R'?tone(s.netR):'')}>{v}</div></div>)}</section>
    <section className={panel}>
      <h3 className="font-semibold">Cumulative result · R per closed trade</h3>
      <div className="text-xs text-slate-600 mt-2">{s.wins} wins · {s.closed-s.wins} non-wins · {all.filter(t=>t.status==='Expired').length} expired · {all.filter(t=>t.status==='Invalidated').length} targets reached before entry · {all.filter(t=>t.status==='Replaced').length} replaced · {all.filter(t=>['Open','Pending'].includes(t.status)).length} unresolved · {s.ambiguous} ambiguous</div>
      {closed.length>0&&<svg className="my-4 w-full h-36" viewBox="0 0 800 144" preserveAspectRatio="none" role="img" aria-label={'Cumulative R from zero to '+num(s.netR)}>
        <line x1="0" x2="800" y1={y(0)} y2={y(0)} stroke="#64748b" strokeDasharray="4 5"/>
        <polyline points={equity.map((v,i)=>i*800/closed.length+','+y(v)).join(' ')} stroke="#0f766e" fill="none" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
      </svg>}
      <p className="text-sm text-slate-700 mt-2">Gross {num(gross)} R · Modeled costs {num(gross-s.netR)} R · Average {num(s.expectancy)} R · Double these costs {num(2*s.netR-gross)} R</p>
    </section>
    <section className={panel+' overflow-auto'}><h3 className="font-semibold mb-4">Instrument results</h3>
      <table className={table}><thead><tr>{['Market','Feed','15m bars','No 4h context','Signals','Closed','Wins','Net R','Drawdown R','Spread / slip¹'].map(l=><th key={l}>{l}</th>)}</tr></thead>
      <tbody>{r.rows.map(row=><tr key={row.id}><td>{row.id}</td><td>{row.provider}</td><td>{row.evaluated}</td><td>{row.counts.noContext}</td><td>{row.stats.signals}</td><td>{row.stats.closed}</td><td>{row.stats.wins}</td><td className={tone(row.stats.netR)}>{num(row.stats.netR)}</td><td>{num(row.stats.drawdown)}</td><td>{num(row.spread)} / {num(row.slippage)}</td></tr>)}</tbody></table>
      <p className="mt-3 text-xs text-slate-600">¹ Estimated spread and per-side slippage in instrument pip units. CSV includes the total price cost.</p>
    </section>
    <section className={panel}>
      <h3 className="font-semibold">Signal log · {filtered.length} of {all.length}</h3>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 my-4 text-xs text-slate-600">
        {[{label:'Market',value:symbol,set:setSymbol,list:['ALL',...r.rows.map(x=>x.id)]},
        {label:'Direction',value:side,set:setSide,list:['Both','Long','Short']},
        {label:'Status',value:status,set:setStatus,list:['All',...new Set(all.map(t=>t.status))]},
        {label:'Session',value:session,set:setSession,list:['All',...new Set(all.map(t=>t.session))]}].map(f=>
          <label key={f.label}>{f.label}<select className={input} value={f.value} onChange={e=>f.set(e.target.value)}>{f.list.map(v=><option key={v}>{v}</option>)}</select></label>)}
        <label>Minimum score<input type="number" className={input} min={75} max={100} value={score} onChange={e=>setScore(+e.target.value)}/></label>
      </div>
      <p className="text-xs text-slate-600 mb-4">Filtered log · {filtered.filter(t=>t.netR!=null).length} closed · {num(filtered.reduce((sum,t)=>sum+(t.netR??0),0))} R</p>
      <div className="max-h-96 overflow-auto"><table className={table}><thead><tr>{['Signal UTC','Market','Side','Score','Zone','Distance (ATR)','Entry','Stop','Target','Fill bar UTC','Status','Net R','Session'].map(k=><th key={k}>{k}</th>)}</tr></thead>
      <tbody>{filtered.map(t=><tr key={t.id+t.signal}><td>{date(t.signal)}</td><td>{t.id}</td><td>{t.side}</td><td>{t.score}</td><td>{t.zone?.replace('_',' ') ?? '—'}</td><td>{num(t.distanceATR)}</td><td>{t.entry}</td><td>{t.stop}</td><td>{t.target}</td><td>{t.fill?date(t.fill):'—'}</td><td>{t.status}{t.ambiguous?' *':''}</td><td className={tone(t.netR)}>{num(t.netR)}</td><td>{t.session}</td></tr>)}</tbody></table></div>
    </section>
  </>;
}

export default function Backtest(){
  const [data,setData]=useState<State>();
  const [error,setError]=useState('');
  const [pending,setPending]=useState(false);
  const [version,setVersion]=useState(0);
  const today=new Date().toISOString().slice(0,10);
  useEffect(()=>{
    let stopped=false;
    let timer:ReturnType<typeof setTimeout>;
    async function poll(){
      try {
        const res=await fetch(endpoint,{cache:'no-store'});
        if(!res.ok) throw Error();
        const state:State=await res.json();
        if(stopped)return;
        setData(state);setError(state.error);
        if(state.running)timer=setTimeout(poll,1200);
      }catch{if(!stopped){setError('Cannot reach backtest service. Retrying…');timer=setTimeout(poll,4000);}}
    }
    void poll();
    return ()=>{stopped=true;clearTimeout(timer);};
  },[version]);
  return <main className="w-full max-w-7xl mx-auto px-5 py-8 space-y-5">
    <Link href="/" className="inline-flex items-center gap-2 text-sm text-teal-700"><ArrowLeft size={16}/> Analyzer</Link>
    <h1 className="text-3xl font-semibold tracking-tight">Strategy backtest</h1>
    <p className="text-slate-600 text-sm">Standard SMC · 15m signal · 4h trend · Price only, historical news excluded · No real orders or alerts</p>
    <form className={panel+' grid gap-4 sm:grid-cols-2 lg:grid-cols-5 items-end text-xs text-slate-700'} onSubmit={async e=>{
      e.preventDefault();
      const f=new FormData(e.currentTarget);
      setPending(true);
      try{
        const res=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
          symbol:f.get('symbol'),end:f.get('end'),days:Number(f.get('days')),costScale:Number(f.get('costScale'))})});
        if(!res.ok)throw Error((await res.json()).error);
        setVersion(v=>v+1);
      }catch(e){setError(e instanceof Error?e.message:'Run failed');}finally{setPending(false);}
    }}>
      <label>Instrument<select name="symbol" className={input}><option value="ALL">All instruments</option>{data?.instruments.map(i=><option key={i}>{i}</option>)}</select></label>
      <label>End date · exclusive<input className={input} type="date" name="end" required max={today} defaultValue={today}/></label>
      <label>Calendar days<input className={input} type="number" required name="days" min={1} max={365} defaultValue={90}/></label>
      <label>Cost multiplier<input className={input} type="number" required name="costScale" min={0} max={10} step={0.1} defaultValue={1}/></label>
      <button disabled={!data||pending||!!data.running} className="bg-teal-700 hover:bg-teal-800 rounded-lg py-2.5 text-white flex justify-center gap-2 font-bold text-sm disabled:opacity-60"><Play size={16}/>{data?.running?'Running '+data.running:pending?'Starting…':'Run backtest'}</button>
    </form>
    {error&&<p role="alert" className="text-amber-800">{error}</p>}
    <details className={panel+' text-sm text-slate-600 leading-6'}><summary className="cursor-pointer text-slate-800">Execution assumptions and limitations</summary>
      <p className="mt-3">Signals use closed bars only. Entries must be within 2.5 ATR. Gap entries require an untouched edge after formation. Reaching the target before entry cancels a waiting order. One order per market. A new opposite signal replaces a waiting order. Limits can fill from the next bar and expire after 10 hours. The primary target closes the full trade. A stop wins ambiguous ties (*). A gap through a stop uses the worse open price.</p>
      <p>1 R is the initial entry-to-stop distance. Results use equal risk per trade and closed trades only. Drawdown follows realized results in exit order. Costs are deducted after fills. Historical bid/ask changes, financing, fees, news and intrabar paths are unavailable. Missing bars are never filled in. Deriv indices are OTC. Small samples can be misleading.</p>
    </details>
    {data?.report&&<Results r={data.report} key={data.report.created}/>}
  </main>;
}
