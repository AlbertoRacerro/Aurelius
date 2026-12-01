// Public metadata discovery only. No inference, no feed writes, no remote code execution.
import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const HOUR=3600000, DAY=24*HOUR, LIMIT=100, MAX_BYTES=8*1024*1024;
const labs=['stepfun-ai','Qwen','deepseek-ai','zai-org','THUDM','MiniMaxAI','moonshotai','tencent','LiquidAI','mistralai','NousResearch','nvidia','google','microsoft','meta-llama','HuggingFaceTB'];
const repos=['ggml-org/llama.cpp','ollama/ollama','sgl-project/sglang','vllm-project/vllm','kvcache-ai/ktransformers','anomalyco/opencode','NousResearch/hermes-agent','Aider-AI/aider','earendil-works/pi','huggingface/transformers','huggingface/optimum','huggingface/huggingface_hub','ggml-org/whisper.cpp','pytorch/ao'];
const validId=x=>typeof x==='string'&&/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.:.-]+$/.test(x);
const stamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))?new Date(x).toISOString():null;
const text=(x,n=180)=>typeof x==='string'?x.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,n):'';
const iso=n=>new Date(n).toISOString();
const modelUrl=(host,id)=>host+'/'+id.split('/').map(encodeURIComponent).join('/');
export function windowFor(feed,now){
 const last=Date.parse(feed?.last_success_at??'');
 if(!Number.isFinite(last)||last>now)return {since:iso(now-DAY),lastSuccess:null,gap:false};
 return {since:iso(Math.max(last-2*DAY,now-7*DAY)),lastSuccess:iso(last),gap:last-2*DAY<now-7*DAY};
}
export function normalize(kind,rows,source,now,since){
 if(!Array.isArray(rows))throw Error('unexpected response shape');
 const out=[];let invalid=0;let oldest=Infinity;
 for(const x of rows){
  if(!x||typeof x!=='object'){invalid++;continue;}
  let id,event,url,date,title,revision=null;
  if(kind==='github'){
   if(x.draft===true)continue;
   if(typeof x.tag_name!=='string'||!x.tag_name||x.tag_name.length>180){invalid++;continue;}
   id=source.repo;event='release:'+x.tag_name;date=stamp(x.published_at);title=text(x.name||x.tag_name);
   url='https://github.com/'+id+'/releases/tag/'+encodeURIComponent(x.tag_name);
  }else if(kind==='hf-created'||kind==='hf-updated'){
   id=x.id??x.modelId;if(!validId(id)||id.split('/')[0].toLowerCase()!==source.lab.toLowerCase()){invalid++;continue;}
   event=kind==='hf-created'?'model-created':'model-card-or-repo-updated';
   date=stamp(kind==='hf-created'?x.createdAt:x.lastModified);title=text(id);url=modelUrl('https://huggingface.co',id);
   revision=typeof x.sha==='string'&&/^[a-f0-9]{7,64}$/i.test(x.sha)?x.sha:null;
  }else if(kind==='catalog'){
   id=x.id;if(!validId(id)||!Number.isFinite(x.created)||x.created<0||x.created>now/1000+300){invalid++;continue;}
   date=iso(x.created*1000);event='provider-listing';title=text(x.name||id);url=modelUrl('https://openrouter.ai',id);
  }else throw Error('unknown source type');
  if(!date||Date.parse(date)>now+300000){invalid++;continue;}
  oldest=Math.min(oldest,Date.parse(date));
  if(Date.parse(date)<since)continue;
  const key=kind+':'+id+':'+event+(kind==='hf-updated'?':'+(revision||date):'');
  out.push({key,kind,id,event,title,url,date,revision,prerelease:kind==='github'?Boolean(x.prerelease):null});
 }
 return {items:out,invalid,oldest:Number.isFinite(oldest)?iso(oldest):null};
}
export function sources(){
 const a=repos.map(repo=>({key:'gh:'+repo,kind:'github',repo,url:'https://api.github.com/repos/'+repo+'/releases?per_page='+LIMIT}));
 for(const lab of labs)for(const kind of ['hf-created','hf-updated']){
  const field=kind==='hf-created'?'createdAt':'lastModified';
  a.push({key:kind+':'+lab,kind,lab,url:'https://huggingface.co/api/models?author='+encodeURIComponent(lab)+'&sort='+field+'&direction=-1&limit='+LIMIT+'&expand%5B%5D=createdAt&expand%5B%5D=lastModified&expand%5B%5D=sha'});
 }
 a.push({key:'openrouter-model-catalog',kind:'catalog',url:'https://openrouter.ai/api/v1/models'});
 return a;
}
async function request(url,fetchImpl,token){
 const u=new URL(url);
 if(!['api.github.com','huggingface.co','openrouter.ai'].includes(u.hostname)||u.protocol!=='https:'||u.port||u.username||u.password)throw Error('blocked source URL');
 const headers={Accept:'application/json','User-Agent':'Aurelius-public-radar/1'};
 if(u.hostname==='api.github.com'&&token)headers.Authorization='Bearer '+token;
 const r=await fetchImpl(url,{headers,redirect:'error',signal:AbortSignal.timeout(12000)});
 if(!r.ok)throw Error('HTTP '+r.status);
 if(!r.body)throw Error('empty body');
 const reader=r.body.getReader(), chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES)throw Error('response too large');chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>{});}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export async function collect(feed,{now=Date.now(),fetchImpl=fetch,token='',registry=sources()}={}){
 const window=windowFor(feed,now), since=Date.parse(window.since), reports=[], found=new Map();let cursor=0;
 async function worker(){
  for(;;){
   const source=registry[cursor++];if(!source)return;
   try{
    const body=await request(source.url,fetchImpl,token);
    const rows=source.kind==='catalog'?body.data:body;
    const parsed=normalize(source.kind,rows,source,now,since);
    // Saturation is coverage loss, not an empty result or a successful full scan.
    const capped=source.kind!=='catalog'&&rows.length>=LIMIT&&(!parsed.oldest||Date.parse(parsed.oldest)>=since);
    const partial=parsed.invalid>0||capped;
    reports.push({source:source.key,status:partial?'partial':'ok',records:rows.length,invalid:parsed.invalid,capped,oldest:parsed.oldest});
    for(const item of parsed.items)found.set(item.key,item);
   }catch(e){reports.push({source:source.key,status:'failed',error:text(e instanceof Error?e.message:'source failed',120)});}
  }
 }
 await Promise.all(Array.from({length:Math.min(5,registry.length)},worker));
 reports.sort((a,b)=>a.source.localeCompare(b.source));
 const items=[...found.values()].sort((a,b)=>b.date.localeCompare(a.date)||a.key.localeCompare(b.key));
 const truncated=items.length>1500;
 return {schema:1,generated_at:iso(now),window,coverage:window.gap||truncated||reports.some(r=>r.status!=='ok')?'partial':'ok',truncated,sources:reports,candidates:items.slice(0,1500)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const feed=JSON.parse(await readFile('content/radar/feed.json','utf8'));
 const snapshot=await collect(feed,{token:process.env.GH_READ_TOKEN||''});
 await writeFile(process.argv[2]||'radar-discovery.json',JSON.stringify(snapshot,null,2)+'\n');
 console.log('Discovery: '+snapshot.candidates.length+' candidates; coverage '+snapshot.coverage+'; '+snapshot.sources.filter(s=>s.status==='failed').length+' failed sources');
 // Even partial discovery is useful; status is explicit and never changes feed success.
}
