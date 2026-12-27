// Create a readable export from the exact result of the offline DSH replay.
import {recorded} from './dsh-seven-replay.mjs'
import {skillZip} from '../skill-zip.js'
import {showcase} from './skill-showcase.mjs'
import {skillManifest} from '../skill-kit.js'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
const {result,preview}=recorded()
const files=JSON.parse(readFileSync(new URL('../../.tmp/wly-open-seven/replay-files.json',import.meta.url),'utf8'))
assert.deepEqual(files,preview.files)
const name=preview.spec.name
const dir=new URL('../docs/DSH实测/开放七维/',import.meta.url)
mkdirSync(dir,{recursive:true})
const note='三篇虚构课程论文。Codex 独立提炼、汇总与复核，隔离 DSH Web 回放生成。Flash 连接未成功。未安装。'
const html=showcase({files,name,source:note,model:'Codex · 独立上下文',counts:result.adopted.length})
writeFileSync(new URL('WLY-七维文风完整Skill.html',dir),html)
writeFileSync(new URL(name+'.zip',dir),skillZip(name,files))
const blocks=skillManifest.map(({path,label},i)=>['## '+(i+1)+'　'+label,'文件为 '+path,'~~~markdown\n'+files[path]+'~~~'].join('\n\n'))
const md=['# '+name,'',note,'',blocks.join('\n\n'),''].join('\n')
assert.deepEqual(Array.from(md.matchAll(/~~~markdown\n([\s\S]*?)^~~~$/gm),m=>m[1]),skillManifest.map(f=>files[f.path]))
writeFileSync(new URL('WLY-七维文风完整Skill.md',dir),md)
console.log(name,result.adopted.length,'rules',Object.keys(files).length,'files',preview.chars.total,'characters')

