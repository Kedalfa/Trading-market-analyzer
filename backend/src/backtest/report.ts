import { instruments, replay, stats } from './replay';
import { root } from './history';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { z } from 'zod';

export const options = z.object({
  symbol:z.string().refine(s=>s==='ALL'||instruments.some(i=>i.id===s)),
  days:z.number().int().min(1).max(365),
  end:z.string().date().refine(s=>Date.parse(s)<=Date.now() && Date.parse(s)>=Date.UTC(2018,0,1)),
  costScale:z.number().finite().min(0).max(10)
});
const file = root+'/last.json';
export async function lastReport() {
  try { return JSON.parse(await readFile(file,'utf8')); } catch { return null; }
}
export async function runReport(input:z.infer<typeof options>, progress:(s:string)=>void) {
  const params = options.parse(input);
  const end = Date.parse(params.end)/1000, start = end-params.days*86400;
  const rows = [], errors:string[] = [];
  for (const inst of instruments.filter(i=>params.symbol==='ALL'||i.id===params.symbol)) {
    progress(inst.id);
    try { rows.push(await replay(inst,start,end,params.costScale)); }
    catch (e) { errors.push(inst.id+' • '+(e instanceof Error?e.message:'History unavailable')); }
  }
  const trades = rows.flatMap(r=>r.trades).sort((a,b)=>(a.exit??end)-(b.exit??end));
  const report = { params,start,end,rows,errors,stats:stats(trades), created:Date.now() };
  if (rows.length) {
    await writeFile(file+'.tmp',JSON.stringify(report));
    await rename(file+'.tmp',file);
  }
  return report;
}

if (require.main===module) {
  const [symbol='ALL', days='90', end=new Date().toISOString().slice(0,10), scale='1'] = process.argv.slice(2);
  runReport({symbol,days:+days,end,costScale:+scale},console.log).then(report=>{
    console.table(report.rows.map(r=>({id:r.id,bars:r.evaluated,...r.stats})));
    console.log(report.stats,report.errors);
    if (report.errors.length) process.exitCode=1;
  });
}
