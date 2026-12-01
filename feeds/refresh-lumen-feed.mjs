// Preserve the audited print-only size and price configuration. No private credentials.
// On commercial changes, withhold affected items until a new audited baseline is approved.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const dir=path.dirname(fileURLToPath(import.meta.url));
const seed=await fs.readFile(path.join(dir,'lumen-arts-source.xml'),'utf8');
const dest=path.join(dir,'lumen-arts-products.xml');
const items=[...seed.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m=>m[0]);
const unescapeXML=s=>s.replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'");
const field=(s,k)=>unescapeXML(s.match(new RegExp('<g:'+k+'>([\\s\\S]*?)</g:'+k+'>'))?.[1]||'');
const ids=items.map(x=>field(x,'id'));
if(items.length!==98||new Set(ids).size!==98||ids.includes('69255'))throw Error('Audited source changed; review manifest');
const attrs=s=>Object.fromEntries([...s.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)].map(x=>[x[1],x[2]]));
const readMeta=(h,k)=>[...h.matchAll(/<meta\b[^>]*>/gi)].map(m=>attrs(m[0])).find(m=>m.property===k||m.name===k)?.content;
const money=x=>typeof x==='string'||typeof x==='number'?Math.round(Number(x)*100):NaN;
async function check(item){
 const id=field(item,'id'),url=field(item,'link'),expected=money(field(item,'price').replace(/ BRL$/,''));
 if(new URL(url).origin!=='https://lumenanima.com'||!Number.isFinite(expected)||expected<=0)throw Error('Invalid seed '+id);
 let err;
 for(let attempt=0;attempt<3;attempt++){
  try{
   const r=await fetch(url,{redirect:'follow',signal:AbortSignal.timeout(18000),headers:{'User-Agent':'LumenArtsCatalogValidator/1.0'}});
   if(r.status===404||r.status===410){if(attempt===2)return {id,keep:false,reason:'not_found'};throw Error('temporary missing page '+r.status)}
   if(!r.ok||new URL(r.url).origin!=='https://lumenanima.com'||new URL(r.url).pathname!==new URL(url).pathname)throw Error('HTTP/URL '+r.status);
   const html=await r.text();
   const products=[...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].flatMap(m=>{try{let x=JSON.parse(m[1]);return Array.isArray(x)?x:x['@graph']||[x]}catch{return []}});
   const p=products.find(x=>x?.['@type']==='Product'&&x.offers?.['@type']==='Offer');
   const offer=p?.offers,mp=readMeta(html,'product:price:amount')||readMeta(html,'og:price:amount'),currency=readMeta(html,'product:price:currency')||readMeta(html,'og:price:currency');
   if(!offer||offer.priceCurrency!=='BRL'||currency!=='BRL'||!Number.isFinite(money(mp))||money(mp)!==money(offer.price))throw Error('Metadata/Offer not consistent');
   if(offer.url&&new URL(offer.url).pathname!==new URL(url).pathname)throw Error('Offer URL mismatch');
   if(offer.availability!=='https://schema.org/InStock')return {id,keep:false,reason:'availability_changed',availability:offer.availability};
   if(money(offer.price)!==expected)return {id,keep:false,reason:'price_changed_requires_variant_revalidation',previous:expected/100,current:money(offer.price)/100};
   return {id,keep:true};
  }catch(e){err=e.message;if(attempt<2)await new Promise(r=>setTimeout(r,500*(attempt+1)))}
 }
 throw Error(id+': '+err);
}
const results=new Array(items.length);let next=0;
await Promise.all(Array.from({length:6},async()=>{while(next<items.length){const n=next++;results[n]=await check(items[n]);}}));
const held=results.filter(x=>!x.keep);
console.log(JSON.stringify({audited:results.length,eligible:results.length-held.length,withheld:held},null,2));
if(held.length>19)throw Error('Too many changed items; keep last verified feed and investigate');
const filtered=items.filter((_,i)=>results[i].keep);
const start=seed.slice(0,seed.indexOf('<item>')),end=seed.slice(seed.lastIndexOf('</item>')+7);
const out=start+filtered.join('\n')+end;
if(process.argv.includes('--check')){console.log('Read-only validation completed');}
else if(out.replace(/\r\n/g,'\n')!==(await fs.readFile(dest,'utf8')).replace(/\r\n/g,'\n')){await fs.writeFile(dest,out);console.log('Feed updated');}
else console.log('No feed changes needed');
