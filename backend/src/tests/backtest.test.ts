import assert from 'node:assert/strict';
import { advance, stats, Trade } from '../backtest/replay';
import { options } from '../backtest/report';
import { getInstrumentMapping } from '../config/instrumentRegistry';

const order = ():Trade=>({id:'EURUSD',signal:900,side:'Long',entry:100,stop:98,target:104,
  status:'Pending',score:80,session:'test'});
const bar = (timestamp:number,open:number,low:number,high:number,close:number)=>
  ({timestamp,open,low,high,close,time:'',volume:0});
const long=order();
advance(long,bar(0,100,90,110,99),0);
assert.equal(long.status,'Pending');
advance(long,bar(900,102,99,105,101),0.2);
assert.equal(long.status,'Open');
assert(long.ambiguous);
advance(long,bar(1800,102,101,105,104),0.2);
assert.equal(long.netR,1.9);
const short:Trade={...order(),side:'Short',stop:102,target:96};
advance(short,bar(900,100,95,103,98),0.2);
assert.equal(short.netR,-1.1);
assert(short.ambiguous);
const gap=order();
advance(gap,bar(900,100,99,101,100),0);
advance(gap,bar(1800,96,95,99,97),0);
assert.equal(gap.netR,-2);
const expired=order();
advance(expired,bar(36900,100,95,105,101),0);
assert.equal(expired.status,'Expired');
const result=stats([long,short,expired,gap]);
assert.equal(result.closed,3);
assert.equal(result.wins,1);
assert.equal(result.drawdown,3.1);
assert.equal(stats([]).winRate,null);
assert.equal(getInstrumentMapping('S&P 500')?.id,'US500');
assert(!options.safeParse({days:366,symbol:'ALL',end:'2026-01-01',costScale:1}).success);

for (const side of ['Long','Short'] as const) {
  const missed:Trade = side === 'Long' ? order() : {...order(),side,stop:102,target:96};
  advance(missed,side==='Long'?bar(900,101,101,105,103):bar(900,99,95,98,97),0);
  advance(missed,bar(1800,100,98,104,100),0);
  assert.equal(missed.status,'Invalidated');
  assert.equal(missed.fill,undefined);
  assert.equal(missed.netR,undefined);
}
