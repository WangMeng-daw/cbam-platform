import assert from 'node:assert/strict';
import {createServer} from 'vite';
import fs from 'node:fs';
import {calculate} from '../lib/engine.mjs';
import {readXlsx} from '../lib/files.mjs';
const config=JSON.parse(fs.readFileSync(new URL('../lib/config.json',import.meta.url),'utf8'));
const vite=await createServer({configFile:'vite.pages.config.ts',optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true},appType:'custom'});
try{
 const {documentExampleInput,defaultExampleInput}=await vite.ssrLoadModule('/lib/fields.ts');
 const {reportBlob,localApi}=await vite.ssrLoadModule('/browser/client.ts');
 const memory=new Map();globalThis.localStorage={getItem:k=>memory.get(k)||null,setItem:(k,v)=>memory.set(k,v)};
 const input=documentExampleInput(),r=calculate(input,config),[a,b]=r.products;
 assert.deepEqual([a.combustion,a.anode,a.cf4,a.c2f6,a.pfc,a.direct,a.see],[32903.3232,252540,4.31789,.52246,35129.50684,320572.83004,1.60286]);
 assert.deepEqual([b.direct,b.sources[0].allocation,b.precursor,b.se,b.see],[5283.2736,.6,192343.69802,.04675,1.74891]);
 assert.equal(a.cost,1298829.6);assert.equal(a.costWan,129.88);assert.equal(b.cost,14395041.12);assert.equal(b.costWan,1439.5);
 assert.equal(a.sefa,1.387425);assert.equal(b.sefa,.0585);assert.equal(b.cost,b.certificates*b.price);
 assert.equal(r.totalCost,15693870.72);assert.equal(memory.size,0);
 const invalid=(mutator,pattern)=>{const v=structuredClone(input);mutator(v);assert.throws(()=>calculate(v,config),pattern);};
 invalid(v=>v.products[1].precursors[0].quantity=120001,/超过/);
 invalid(v=>v.products[0].pfc.collection=0,/收集/);
 invalid(v=>v.products[0].anode.lossRate=101,/损失/);
 invalid(v=>v.products[0].fuels[0].quantity=-1,/非负/);
 invalid(v=>v.products[1].precursors[0].productId='missing',/不存在/);
 invalid(v=>v.products[0].id=v.products[1].id,/重复/);
 invalid(v=>{v.products[0].kind='forming';v.products[0].exportQty=0;v.products[1].exportQty=0;v.products[0].precursors=[{productId:'forming',quantity:1}];},/循环/);
 const loss=structuredClone(input);loss.products[0].anode.lossRate=15.18;assert.equal(calculate(loss,config).products[0].anode,214204.428);
 const coal=structuredClone(input);coal.products[0].fuels.push({type:'fuel-19',quantity:1000,ncv:26.7,ef:98.3,oxidation:100});assert.ok(calculate(coal,config).products[0].direct>a.direct);
 const missingPrice=structuredClone(input);missingPrice.quarter=4;missingPrice.priceOverride='';assert.equal(calculate(missingPrice,config).totalCost,null);
 const def=calculate(defaultExampleInput(),config);assert.equal(def.default.cost,287992.46);
 const mixed=structuredClone(input);
 const forming=mixed.products[1];
 forming.fuels.push({type:'purchased-heat',quantity:1000,enthalpy:2.81292});
 forming.purchasedPrecursors=[
  {basis:'default',cn:'76011010',country:'China',quantity:5,see:999},
  {basis:'actual',cn:'76041090',quantity:2,see:1.23456}
 ];
 const mixedResult=calculate(mixed,config).products[1];
 assert.equal(mixedResult.purchasedHeat,0.30942);
 assert.equal(mixedResult.direct,5283.58302);
 assert.deepEqual(mixedResult.purchases.map(row=>row.emissions),[16.5,2.46912]);
 assert.equal(mixedResult.precursor,192362.66714);
 assert.equal(mixedResult.embeddedProduction,197646.25016);
 const heatInput=structuredClone(mixed);
 heatInput.products[1].fuels.at(-1).enthalpy=3;
 assert.equal(calculate(heatInput,config).products[1].purchasedHeat,.33);
 heatInput.products[1].fuels.at(-1).enthalpy='';
 assert.throws(()=>calculate(heatInput,config),/焓值/);
 delete heatInput.products[1].fuels.at(-1).enthalpy;
 assert.equal(calculate(heatInput,config).products[1].purchasedHeat,.30942,'Old heat rows retain equivalent enthalpy');
 const screenshotInput={...input,products:[{id:'foil',name:'12月测试铝箔',cn:'76071111',kind:'forming',production:1000,exportQty:351.9474,benchmark:.166,fuels:[],precursors:[],purchasedPrecursors:[{basis:'actual',cn:'76011010',quantity:1000,see:2.6333}]}]};
 const screenshotResult=calculate(screenshotInput,config);
 assert.equal(screenshotResult.products[0].netEmissions,869.8204);
 assert.equal(screenshotResult.products[0].certificates,870);
 assert.equal(screenshotResult.products[0].cost,65563.2);
 assert.equal(screenshotResult.totalExportEmissions,869.8204);
 assert.equal(screenshotResult.grossExportEmissions,926.78309);
 const missing=structuredClone(mixed);
 missing.products[1].purchasedPrecursors[0].country='no such origin';
 assert.throws(()=>calculate(missing,config),/没有|未找到/);
 missing.products[1].purchasedPrecursors[0].basis='actual';
 missing.products[1].purchasedPrecursors[0].see='';
 assert.throws(()=>calculate(missing,config),/SEE/);
 const changed=structuredClone(config);
 changed.factors.find(f=>f.id==='purchased-heat').ef=.12;
 assert.equal(calculate(mixed,changed).products[1].purchasedHeat,.33755);
 const mixedRecord=await localApi('/api/calculate',{input:mixed,consent:true});
 const {unzipSync,strFromU8}=await import('fflate');
 for(const lang of ['zh','en']){
  const report=await reportBlob({recordId:mixedRecord.id,format:'xlsx',lang});
  const xml=Object.values(unzipSync(new Uint8Array(await report.arrayBuffer()))).map(strFromU8).join('');
  for(const expected of ['76011010','16.5','2.46912','0.30942','197646.25016'])assert.ok(xml.includes(expected),expected);
  const pdf=await reportBlob({recordId:mixedRecord.id,format:'pdf',lang});
  assert.ok((await pdf.text()).startsWith('%PDF'));
 }
 const saved=await localApi('/api/calculate',{input,consent:true});assert.ok(saved.id);
 for(const lang of ['zh','en']){
  const x=await reportBlob({input:{...input,products:[]},recordId:saved.id,format:'xlsx',lang});const rows=readXlsx(Buffer.from(await x.arrayBuffer()));
  for(const value of [1.60286,1.74891,1298829.6,14395041.12,129.88,1439.5])assert.ok(rows.some(row=>Object.values(row).includes(value)),`Missing report value ${value}`);
  const p=await reportBlob({input,recordId:saved.id,format:'pdf',lang});assert.ok((await p.text()).startsWith('%PDF-1.4'));
 }
 console.log('PASS: document example emissions, five-decimal rounding, 60% allocation, both costs, graph validation, loss rate, extra fuel, price gaps, default regression and saved bilingual PDF/XLSX.');
 console.log(JSON.stringify(r.products.map(({name,see,cost,costWan,netEmissions,certificates})=>({name,see,cost,costWan,netEmissions,certificates})),null,2));
}finally{await vite.close();}
