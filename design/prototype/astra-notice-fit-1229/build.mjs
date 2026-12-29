import { build } from 'vite'
import react from '@vitejs/plugin-react'
import {execFileSync} from 'node:child_process'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {mkdirSync,writeFileSync,copyFileSync,existsSync,symlinkSync,cpSync} from 'node:fs'
export const home=dirname(fileURLToPath(import.meta.url))
export const repo=resolve(home,'../../..')
export const refs={
 capture2:'03e8d5861ced3000cfc865db56e26437a4dc6d1a',
 latest:'e6e2c802cdd5e8a486a0378f6c2a355331b45242',
 welcome2:'29a60defd8520ad0eb30454855e4a146d1127de6',
 folder2:'4c9bd082ce6fffd2566bb1e4ea902873b039d772',
 main:'357606614807fc950cbff93fb5aae005b7027ba9',
 welcome:'d38d44381ef3b60141c2e94e6991cc7e766c37cd',
 capture:'35b0bd96cfd4ef49d0a6910a08cc5fe0a2011bdd',
 folder:'122be6ccd844cc8f30d6d5fd1a3447573fb442c7',
 newer:'441b3ad5820c2b1bcdfdc48710415b338faf2f77'
}
export const scratch=resolve(process.env.NOTICE_TMP || resolve(repo,'../notice-scratch'))
export async function bundle(key) {
 const sha=refs[key.replace(/-fit$/,'')]
 if(!sha) throw Error(key)
 const root=resolve(scratch,key)
 mkdirSync(root,{recursive:true})
 const tar=execFileSync('git',['archive',sha,'src','design/prototype/main-window-material/backend.ts','tsconfig.json','public'],{cwd:repo,maxBuffer:128*1024*1024})
 execFileSync('tar',['xf','-'],{cwd:root,input:tar})
 if(!existsSync(root+'/node_modules')) symlinkSync(repo+'/node_modules',root+'/node_modules','dir')
 copyFileSync(home+'/fixture.ts',root+'/fixture.ts')
 if(key.endsWith('-fit')) cpSync(home+'/src',root+'/src',{recursive:true})
 writeFileSync(root+'/index.html','<!doctype html><html lang="zh-CN" data-view="main"><meta charset=utf-8><link rel="icon" href="data:,"><body><div id="root"></div><script type=module src="/fixture.ts"></script></body></html>')
 await build({root,configFile:false,plugins:[react()],logLevel:'error',build:{target:'chrome131',reportCompressedSize:false}})
 console.log('built',key,sha)
}
if(process.argv[1]===fileURLToPath(import.meta.url)) for(const key of process.argv.slice(2)) await bundle(key)
