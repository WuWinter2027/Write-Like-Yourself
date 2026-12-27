// Only project-owned fictional samples. Capture validated replies to allow
// auditable offline replay and a bounded, deliberate retry of a failed step.
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {createHash,randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
import {prepareAuto,autoRequest,autoReceipt,autoResult} from '../auto-analysis.js'
import {skillPreview} from '../skill-kit.js'

const names=['01-签收记录','02-会议纪要','03-系统日志']
const genre='课程论文'
export const samples=names.map(name=>({origin:'本人亲笔',
  text:readFileSync(new URL('../docs/DSH实测/样本/'+name+'.md',import.meta.url),'utf8').trim().replaceAll('\r\n','\n')}))
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function renderTrial(plan,receipts){
  const result=autoResult(plan,receipts)
  if(!result.adopted.length)return {result}
  const preview=skillPreview({name:'wly-seven-trial',label:'我的'+genre,genre,mode:'personal',
    evidenceIndex:plan.evidenceIndex,traits:result.adopted,keepExcerpts:false,profileVersion:1})
  return {result,preview}
}
export async function execute({out,base,getCall,runModel}){
  const file=join(base,'flash.json')
  const record=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):
    {analysisId:randomBytes(16).toString('hex'),route:out.route,samples:digest(samples),steps:[]}
  assert.equal(record.samples,digest(samples))
  assert.deepEqual(record.route,out.route)
  const {plan,requests,contextBound}=prepareAuto({analysisId:record.analysisId,genre,samples})
  assert.ok(contextBound+out.route.maxTokens<=out.context)
  assert.equal(requests,5)
  const receipts=[]
  for(let i=0;i<requests;i++){
    const input=autoRequest(plan,receipts),{batchId}=input
    const hash=digest([input.system,input.requestText])
    const parse=text=>autoReceipt(text,plan,receipts)
    out.current=batchId
    if(record.steps[i]){
      const step=record.steps[i]
      assert.equal(step.hash,hash)
      receipts.push(parse(step.text))
      continue
    }
    const signal=AbortSignal.timeout(120000)
    const call=await getCall(signal),stage={usage:{}}
    const start=Date.now()
    out.attempts++
    let text
    try{
      const {reply}=await runModel(call,input,signal,stage,value=>{
        text=value
        return parse(value)
      })
      receipts.push(reply)
    }catch(e){
      const failure={batchId,hash,usage:stage.usage,code:e.code}
      if(text)failure.text=text
      record.failures??=[]
      record.failures.push(failure)
      writeFileSync(file,JSON.stringify(record,null,2))
      throw e
    }
    record.steps.push({batchId,hash,text,usage:stage.usage,ms:Date.now()-start})
    writeFileSync(file,JSON.stringify(record,null,2))
  }
  const {result,preview}=renderTrial(plan,receipts)
  out.counts=receipts.map(r=>r.candidates.length)
  out.adopted=result.adopted.map(t=>t.dimension)
  out.review=result.review
  out.files=Object.keys(preview?.files??{})
  if(preview)writeFileSync(join(base,'flash-'+record.analysisId+'-files.json'),JSON.stringify(preview.files,null,2))
}
