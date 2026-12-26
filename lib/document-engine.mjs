// User-provided actual-value development example, version 2026-11-11.
// Process-only allocation; latest user precision rule: emissions/SEE 5, factors 3.
import {actualBenchmark} from './products.mjs';
import {clone} from './clone.mjs';
import {decimal as d} from './decimal.mjs';
import {calculationBatches,sourceWeights} from './precursor-weighting.mjs';
export const DOCUMENT_METHOD='actual-certificates-2026-12-02';
export const purchasedHeatId='purchased-heat';
export function precursorDefault(config,cn,country,year){
 return config.defaults.find(row=>row.cn===cn && row.country===country && Number(row.year)===Number(year));
}
const rnd=(x,n=0)=>Number(x.toFixed(n));
const val=(x,name,positive=false)=>{if(x===''||x===null||x===undefined||!Number.isFinite(Number(x))||Number(x)<0||(positive&&Number(x)===0))throw Error(name+'：请填写有效'+(positive?'正数':'非负数'));return Number(x);};
export function calculateDocument(input,config){
 const i=clone(input),warnings=[],trace=[],started=performance.now();
 const year=val(i.year,'年份',true),quarter=val(i.quarter,'季度',true);
 if(!Number.isInteger(year)||!Number.isInteger(quarter)||quarter>4)throw Error('年份或季度无效');
 if(!i.country)throw Error('请填写生产国');
 const factor=val(config.rules.phaseFactors[year],'年度CBAM因子');
 const priceOverride=i.priceOverride!==''&&i.priceOverride!==null&&i.priceOverride!==undefined;
 const official=config.prices.find(p=>p.kind==='CBAM'&&Number(p.year)===year&&Number(p.quarter)===quarter);
 const price=priceOverride?val(i.priceOverride,'情景碳价',true):official?val(official.value,'季度碳价',true):null;
 const priceSource=priceOverride?'用户情景价格 / User scenario':official?.source||'该季度价格尚未公布';
 if(price===null)warnings.push('该季度碳价未发布；可输入情景碳价计算成本。');
 const rows=i.products;
 if(!Array.isArray(rows)||!rows.length||rows.length>100)throw Error('请添加1–100项产品 / Add products');
 const byId=new Map(),completed=new Map(),embeddedExact=new Map(),visiting=new Set(),use=new Map();
 for(const p of rows){
  if(!p.id||byId.has(p.id))throw Error('产品编号缺失或重复');
  if(!p.name?.trim())throw Error('请填写产品名称');
  if(!(config.products||config.benchmarks).some(r=>r.cn===p.cn))throw Error('请选择产品库中的CN编码');
  if(!['primary','recycled','forming'].includes(p.kind))throw Error('请选择产品生产工序');
  const production=val(p.production,p.name+'产量',true),exports=val(p.exportQty,p.name+'输欧量');
  if(exports>production)throw Error(p.name+'输欧量不得超过产量');
  if(!Array.isArray(p.fuels)||p.fuels.length>100||!Array.isArray(p.precursors)||p.precursors.length>100)throw Error('源流格式或数量无效');
  const purchased=p.purchasedPrecursors??[];
  if(!Array.isArray(purchased)||purchased.length>100)throw Error('外购前体列表无效');
  if(p.kind==='primary'&&(p.precursors.length||purchased.length))throw Error('初级冶炼按无前体简单商品计算，请将后续成型单列为产品');
  byId.set(p.id,p);use.set(p.id,d(exports));
 }
 for(const p of rows)for(const m of p.precursors){if(!byId.has(m.productId))throw Error(p.name+'引用的前体产品不存在');use.set(m.productId,use.get(m.productId).add(val(m.quantity,'前体投入量',true)));}
 for(const p of rows)if(use.get(p.id).sub(p.production).isPositive())throw Error(p.name+'的输欧量与下游投入量合计超过其产量');
 const add=(p,name,formula,value,source='实际值计算示例（平台开发用）')=>trace.push({name:p.name+' · '+name,formula,value,source});
 const measured=rows.flatMap(p=>calculationBatches(p.purchasedPrecursors??[],i.country,year,p.id));
 const weights=sourceWeights(measured,{year,processOrder:rows.map(p=>p.id)});
 function compute(p){
  if(completed.has(p.id))return completed.get(p.id);
  if(visiting.has(p.id))throw Error('产品前体引用存在循环');
  visiting.add(p.id);
  const production=val(p.production,'产量',true),exportQty=val(p.exportQty,'输欧量');
  const activityRows=[];
  let fuelExact=d(0),heatExact=d(0);
  for(const f of p.fuels){
   if(f.type===purchasedHeatId){
    const heat=config.factors.find(row=>row.id===purchasedHeatId);
    const factor=d(val(heat?.ef,'外购热力排放因子',true)).mul(1000).round(3);
    const kg=val(f.quantity,'外购热力用量（kg）');
    const enthalpy=val(f.enthalpy===undefined?2.81292:f.enthalpy,'外购热力焓值',true);
    f.enthalpy=enthalpy;
    const emissions=d(kg).mul(enthalpy).mul(factor.div(1000)).div(1000).round(5);
    heatExact=heatExact.add(emissions);
    activityRows.push({name:'外购热力',activity:kg,unit:'kg',factor:d(enthalpy).mul(factor).div(1000000).number(),emissions:emissions.number(),detail:enthalpy+' GJ/t × '+factor.number()+' kgCO₂/GJ ÷ 1000000'});
    add(p,'外购热力',`${kg} kg × ${enthalpy} GJ/t × ${factor.div(1000).number()} tCO₂/GJ ÷ 1000`,emissions.number(),heat.source);
    continue;
   }
   const base=config.factors.find(x=>x.id===f.type&&['fossil','biomass'].includes(x.category));
   if(!base)throw Error('请选择有效燃料类型');
   const q=val(f.quantity,'燃料消耗量'),ncv=val(f.ncv===''||f.ncv==null?base.ncv:f.ncv,'净热值',true),ef=d(val(f.ef===''||f.ef==null?d(base.ef).mul(1000).number():f.ef,'燃料排放因子')).round(3).number();
   const oxidation=val(f.oxidation??100,'氧化率');if(oxidation>100)throw Error('氧化率不得超过100%');
   const emissionExact=d(q).mul(ncv).mul(ef).mul(oxidation).div(100000).round(5),emission=emissionExact.number();fuelExact=fuelExact.add(emissionExact);
   activityRows.push({name:base.name,activity:q,unit:'t',factor:d(ncv).mul(ef).mul(oxidation).div(100000).number(),energy:d(q).mul(ncv).number(),emissions:emission,detail:'净热值 '+ncv+' GJ/t × 排放因子 '+ef.toFixed(3)+' tCO₂/TJ × 氧化率 '+oxidation+'% ÷ 1000'});
   add(p,'燃料 '+base.name,`${q} × ${ncv} × ${ef} × ${oxidation}% ÷ 1000`,emission,base.source);
  }
  let anode=0,pfc=0,cf4=0,c2f6=0;
  if(p.kind==='primary'){
   const a=p.anode||{},amount=val(a.quantity,'阳极炭消耗量'),ef=d(val(a.ef??3.66,'阳极炭排放因子')).round(3).number(),loss=val(a.lossRate??0,'阳极损失率');
   if(loss>100)throw Error('阳极损失率不得超过100%');
   anode=d(amount).mul(ef).mul(d(1).sub(d(loss).div(100))).round(5).number();add(p,'阳极炭排放',`${amount} × ${ef} × (1 − ${loss}/100)`,anode);
   const f=p.pfc||{},tech=config.pfc.find(t=>t.id===(f.technology||'CWPB'));
   if(!tech)throw Error('请选择PFC槽型');
   const molten=val(f.production,'铝液产量',true),frequency=val(f.frequency,'阳极效应频率'),duration=val(f.duration,'阳极效应持续时间'),collection=val(f.collection,'管道气收集效率',true);
   if(collection>100)throw Error('收集效率不得超过100%');
   const sef=d(val(f.sef===''||f.sef==null?tech.sef:f.sef,'斜率因子')).round(3).number(),ratio=d(val(f.ratio===''||f.ratio==null?tech.ratio:f.ratio,'C₂F₆质量比')).round(3).number();
   cf4=d(molten).mul(frequency).mul(duration).mul(sef).div(1000).round(5).number();c2f6=d(cf4).mul(ratio).round(5).number();
   pfc=d(cf4).mul(config.rules.gwpCF4).add(d(c2f6).mul(config.rules.gwpC2F6)).mul(100).div(collection).round(5).number();
   activityRows.push({name:'阳极炭',activity:amount,unit:'t',factor:d(ef).mul(d(1).sub(d(loss).div(100))).number(),emissions:anode,detail:'排放因子 '+ef.toFixed(3)+' tCO₂/t，损失率 '+loss+'%'});
   activityRows.push({name:'阳极效应 PFC',activity:molten,unit:'t',emissions:pfc,detail:'CF₄ = '+molten+' × '+frequency+' × '+duration+' × '+sef+' ÷ 1000 = '+cf4.toFixed(5)+' t，C₂F₆ = CF₄ × '+ratio+' = '+c2f6.toFixed(5)+' t，CO₂e = (CF₄ × '+config.rules.gwpCF4+' + C₂F₆ × '+config.rules.gwpC2F6+') ÷ '+collection+'%'});
   add(p,'CF₄',`round(${molten} × ${frequency} × ${duration} × ${sef} ÷ 1000, 5)`,cf4);
   add(p,'C₂F₆',`round(${cf4} × ${ratio}, 5)`,c2f6);
   add(p,'PFC CO₂当量',`round((${cf4} × ${config.rules.gwpCF4} + ${c2f6} × ${config.rules.gwpC2F6}) ÷ (${collection}/100), 5)`,pfc);
  }
  const combustion=fuelExact.number(),direct=fuelExact.add(heatExact).add(anode).add(pfc).round(5).number(),se=d(direct).div(production).round(5).number();
  add(p,'工序直接排放',`round(${combustion} + ${heatExact.number()} + ${anode} + ${pfc}, 5)`,direct);
  let precursorExact=d(0);const sources=[];
  for(const m of p.precursors){const parent=compute(byId.get(m.productId)),q=Number(m.quantity),share=d(q).div(parent.production),allocated=embeddedExact.get(parent.id).mul(share).round(5);precursorExact=precursorExact.add(allocated);sources.push({productId:m.productId,name:parent.name,quantity:q,allocation:share.number(),emissions:allocated.number()});add(p,'上游分摊 '+parent.name,`${parent.embeddedProduction} × (${q} / ${parent.production})`,allocated.round(5).number());}
  const purchases=[],batches=p.purchasedPrecursors??[];
  const taggedCodes=new Set(batches.filter(x=>x.basis==='actual'&&String(x.sourceFacility??'').trim()).map(x=>x.cn));
  for(const [index,material] of batches.entries()){
   const {cn,basis}=material;
   if(!config.products.some(product=>product.cn===cn))throw Error('请选择有效的外购前体CN编码');
   if(!['default','actual'].includes(basis))throw Error('请选择外购前体默认值或实际值');
   const batchInfo={};
   if(basis==='actual'){
    const label=`${p.name} · ${cn} · 第 ${index+1} 批 / Batch ${index+1}`;
    const period=String(material.period??'').trim(),sourceFacility=String(material.sourceFacility??'').trim();
    if(period&&(!['number','string'].includes(typeof material.period)||!/^[12]\d{3}$/.test(period)||Number(period)>year))
     throw Error(`${label} 请填写不晚于 ${year} 年的四位前体报告期 / Enter a four-digit precursor year up to ${year}`);
    if((taggedCodes.has(cn)&&!sourceFacility)||(sourceFacility&&typeof material.sourceFacility!=='string'))
     throw Error(`${label} 请补齐该 CN 编码各实际值批次的来源生产设施名称或识别码 / Specify the source installation name or ID for each actual batch of this CN code`);
    if(period)batchInfo.period=period;
    if(sourceFacility)batchInfo.sourceFacility=sourceFacility;
   }else{
    delete material.period;
    delete material.sourceFacility;
   }
   const quantity=val(material.quantity,'外购前体实际投入量',true);
   const country=material.country||i.country;
   const match=basis==='default'?precursorDefault(config,cn,country,year):null;
   if(basis==='default'&&!match)throw Error(`未找到外购前体 ${cn} / ${country} / ${year} 的默认值，请核对产地或选择实际值`);
   const see=d(val(basis==='default'?match.value:material.see,'前体 SEE')).round(5);
   const emissions=see.mul(quantity).round(5);
   const source=match?.source||'用户录入实际 SEE';
   precursorExact=precursorExact.add(emissions);
   purchases.push({cn,basis,country,quantity,see:see.number(),emissions:emissions.number(),source,...batchInfo});
   add(p,'外购前体 '+cn,`${quantity} t × ${see.number()} tCO₂e/t`,emissions.number(),source);
  }
  const adjustment=weights.adjustments.get(p.id);
  if(adjustment&&Number(adjustment)!==0){
   precursorExact=precursorExact.add(adjustment);
   add(p,'跨期与多设施前体归属调整','同一编码加权分配排放 − 本工艺逐批排放',Number(adjustment));
  }
  const embedded=precursorExact.add(direct),embeddedProduction=embedded.number(),precursor=precursorExact.number(),see=embedded.div(production).round(5).number();embeddedExact.set(p.id,embedded);
  const autoBenchmark=actualBenchmark(config,p,year);
  const benchmark=d(val(p.benchmark===''||p.benchmark==null?autoBenchmark:p.benchmark,'A列本工序基准值')).round(3).number();
  const free=d(benchmark).mul(factor),sefa=free.number(),liability=d(see).sub(free).mul(exportQty),net=(liability.isNegative()?d(0):liability).round(5),netEmissions=net.number(),certificates=net.ceil();
  const cost=price===null?null:d(certificates).mul(price).round(2).number();
  add(p,'单位隐含排放 SEE',`round((${direct} + ${precursor}) / ${production}, 5)`,see);
  add(p,'本工序免费分配',`${benchmark} × ${factor}`,sefa);
  add(p,'排放负担（未取整）',`max(0, (${see} − ${sefa}) × ${exportQty})`,netEmissions);
  add(p,'证书成本',`${certificates} × ${price??'待填碳价'}`,cost);
  const result={id:p.id,name:p.name,cn:p.cn,kind:p.kind,activityRows,production,exportQty,combustion,purchasedHeat:heatExact.number(),purchases,anode,pfc,cf4,c2f6,direct,se,precursor:precursorExact.round(5).number(),sources,embeddedProduction,see,benchmark,sefa,total:d(see).mul(exportQty).round(5).number(),netEmissions,certificates,price,cost,costWan:cost===null?null:d(cost).div(10000).round(2).number()};
  visiting.delete(p.id);completed.set(p.id,result);return result;
 }
 const products=rows.map(compute),main=products[products.length-1];
 if(weights.issues.length)throw Error(weights.issues[0].message);
 i.cn=main.cn;i.production=main.production;i.exportQty=main.exportQty;
 return {version:'3.0.0',mode:'professional',method:DOCUMENT_METHOD,input:i,products,actual:main,default:null,comparison:null,breakdown:{combustion:main.combustion,heat:main.purchasedHeat,anode:main.anode,pfc:main.pfc,precursor:main.precursor},trace,warnings,priceSource,priceEstimate:priceOverride,configVersion:config.version,totalCost:price===null?null:products.reduce((s,p)=>s.add(p.cost),d(0)).round(2).number(),grossExportEmissions:products.reduce((s,p)=>s.add(p.total),d(0)).round(5).number(),totalExportEmissions:products.reduce((s,p)=>s.add(p.netEmissions),d(0)).round(5).number(),durationMs:rnd(performance.now()-started,2)};
}
