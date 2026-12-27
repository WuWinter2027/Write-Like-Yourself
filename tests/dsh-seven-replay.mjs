// Replays independent model outputs in the actual DSH Web carrier.
// Uses a dedicated offline adapter; neither a Flash call nor an installation.
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {randomUUID} from 'node:crypto'
import {autoRoutes} from '../auto-service.js'
import {prepareAuto,autoRequest,autoReceipt} from '../auto-analysis.js'
import {samples,renderTrial} from './skill-seven-fixture.mjs'
import {skillPreview} from '../skill-kit.js'

export function recorded(){
  const record=JSON.parse(readFileSync(new URL('./fixtures/wly-seven-replies.json',import.meta.url),'utf8'))
  const snapshot={analysisId:record[0].analysisId,genre:'课程论文',samples}
  const {plan,requests}=prepareAuto(snapshot)
  assert.equal(record.length,requests)
  const receipts=[],inputs=[]
  for(const row of record){
    inputs.push(autoRequest(plan,receipts))
    receipts.push(autoReceipt(JSON.stringify(row),plan,receipts))
  }
  const trial=renderTrial(plan,receipts)
  return {snapshot,requests,record,receipts,inputs,...trial}
}

export async function replay(ctx,{provider,model,base},out){
  const {snapshot,requests,record,inputs,preview}=recorded()
  const info={provider,id:model,name:'WLY offline replay',inputModalities:['text']}
  let step=0
  ctx.llm.registerAdapter([provider],{
    providerInfo:()=>({id:provider,name:'WLY replay'}),
    providerRetryPolicy:()=>undefined,imageRequestPricing:()=>undefined,
    async listModels(){return [info]},
    async resolveModel(id,name){
      assert.equal(id,provider)
      assert.equal(name,model)
      return {...info,context:{contextWindow:65536}}
    },
    async prepareCall(id,name){
      return {model:await this.resolveModel(id,name),stream:input=>this.stream(input)}
    },
    async *stream(input){
      const i=step++
      assert.equal(input.provider,provider)
      assert.equal(input.model,model)
      assert.equal(input.system,inputs[i].system)
      assert.equal(input.messages.length,1)
      assert.equal(input.messages[0].content[0].text,inputs[i].requestText)
      assert.equal(input.sessionId,undefined)
      assert.ok(!input.tools?.length)
      const text=JSON.stringify(record[i])
      yield {type:'block-start',index:0,blockType:'text'}
      for(let p=0;p<text.length;p+=128)yield {type:'text-delta',index:0,text:text.slice(p,p+128)}
      yield {type:'block-end',index:0,block:{type:'text',text}}
      yield {type:'finish',reason:{kind:'stop'}}
    }
  })
  const api=autoRoutes(ctx,{root:join(base,'no-install')})
  const window=randomUUID()
  const post=async(action,body)=>{
    const route=api.routes.find(r=>r.path.endsWith('/auto-'+action))
    const response=await route.fetch(new Request('http://dsh.internal'+route.path,{method:'POST',
      headers:{host:'127.0.0.1:8123','x-wly-window':window,'content-type':'application/json','x-wly-action':'analysis-v1'},
      body:JSON.stringify({sessionId:null,...body})}))
    const data=await response.json()
    if(!response.ok)throw Error(data.code)
    return data
  }
  try{
    const {route,name}=await post('capabilities',{genre:snapshot.genre})
    out.route=route
    assert.equal(route.provider,provider)
    let status=await post('start',{snapshot,budget:requests,consent:true,route,name})
    for(let i=0;status.state==='running'&&i<500;i++){
      await delay(20)
      status=await post('status',{analysisId:snapshot.analysisId})
    }
    out.step=step
    out.state=status.state
    if(status.state!=='done')throw Error(status.code||'FAILED')
    assert.equal(step,requests)
    const traits=status.adopted.map(i=>({...status.reply.candidates[i],status:'auto'}))
    const generated=skillPreview({...preview.spec,traits})
    assert.deepEqual(generated.files,preview.files)
    out.adopted=traits.map(t=>t.dimension)
    out.batches=status.batchCounts
    out.reviewed=status.reply.candidates.length
    out.files=Object.keys(generated.files)
    writeFileSync(join(base,'replay-files.json'),JSON.stringify(generated.files,null,2))
  }finally{api.dispose()}
}
