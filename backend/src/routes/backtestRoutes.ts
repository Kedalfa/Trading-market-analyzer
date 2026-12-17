import { Router } from 'express';
import { lastReport, options, runReport } from '../backtest/report';
import { instruments } from '../backtest/replay';

const router = Router();
let running = '';
let error = '';
let report:Awaited<ReturnType<typeof runReport>>|undefined;
router.get('/', async (_,res)=>{
  res.set('Cache-Control','no-store').json({ running, error, instruments:instruments.map(i=>i.id),
    report:report ?? await lastReport() });
});
router.post('/', (req,res)=>{
  if (running) return res.status(409).json({error:'A backtest is already running.'});
  const parsed = options.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error:'Check the instrument, date, days and cost multiplier.'});
  error = '';
  void runReport(parsed.data, id=>{running=id;}).then(result=>{report=result;})
    .catch(()=>{error='Backtest failed. Check history and local storage.';})
    .finally(()=>{running='';});
  res.status(202).json({running});
});
export default router;
