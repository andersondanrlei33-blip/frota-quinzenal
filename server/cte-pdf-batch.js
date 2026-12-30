import {parseCtePdfText} from './ctes.js';
const plain=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
export function pageCteKey(text){
 const source=plain(text),label=source.match(/CHAVE\s+(?:DE\s+)?ACESSO/);
 const candidates=[...source.matchAll(/(?:\d[ .-]?){44}/g)].map(m=>m[0].replace(/\D/g,'')).filter(k=>k.length===44&&k.slice(20,22)==='57');
 if(!candidates.length)return '';
 const after=label?source.slice(label.index,label.index+180):source;
 return candidates.find(k=>after.replace(/[ .-]/g,'').includes(k))||candidates[0];
}
export function groupCtePages(pages){
 const groups=[];
 for(const [index,text] of pages.entries()){
  const key=pageCteKey(text),isDacte=plain(text).includes('DACTE');
  const last=groups.at(-1);
  if(last&&((key&&key===last.key)||(!key&&!isDacte))){last.pages.push(index);last.text+='\n'+text;}
  else groups.push({key,pages:[index],text});
 }
 return groups;
}
export function inspectCtePdfGroups(pages){
 return groupCtePages(pages).map(group=>{
  try{
   if(!group.key)throw Error('Chave de acesso não identificada. Envie o DACTE completo.');
   let cte;try{cte=parseCtePdfText(group.text);}catch{cte=parseDacteLayout(group.text);}
   if(!cte.number)throw Error('Número do CT-e não identificado.');
   if(String(Number(group.key.slice(25,34)))!==String(Number(cte.number)))throw Error('Número divergente da chave de acesso.');
   const gross=plain(group.text).match(/PESO\s+BRUTO\s*[: ]*([\d.,]+)\s*(KG|T)\b/);
   let weightKg=null;
   if(gross){const n=Number(gross[1].replace(/\./g,'').replace(',','.'));if(Number.isFinite(n)&&n>0)weightKg=n*(gross[2]==='T'?1000:1);}
   return {...group,cte:{...cte,weightKg},issue:''};
  }catch(error){return {...group,cte:null,issue:error.message};}
 });
}
// Text layouts where labels and values occupy separate lines in the DACTE.
export function parseDacteLayout(text){
 const lines=String(text).split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 const folded=lines.map(plain);
 const after=label=>{const i=folded.findIndex(s=>s.startsWith(label));return i<0?'':lines[i].slice(label.length).replace(/^\s*:\s*/,'').trim();};
 const number=after('NRO. DOCUMENTO')||after('NUMERO')||'';
 const issued=String(text).match(/(?:DATA(?:\s+E\s+HORA)?\s+DE\s+EMISS[AÃ]O)[\s\S]{0,70}?(\d{2})\/(\d{2})\/(\d{4})/i);
 const issuedOn=issued?issued[3]+'-'+issued[2]+'-'+issued[1]:'';
 const party=label=>{const value=after(label);return value.split(/\s{2,}(?:MUNIC[IÍ]PIO|CNPJ|CPF|ENDERE[CÇ]O)\s*:/i)[0].trim();};
 const observation=folded.findIndex(s=>s.includes('OBSERVACOES'));
 const obs=observation<0?'':plain(lines.slice(observation+1,observation+5).join(' '));
 const plateMatch=obs.match(/\b(?:PLACA|PLACAS|CAVALO)\s*(?:DO\s+CAVALO|CAMINHAO)?\s*[:= -]*([A-Z]{3})[ -]?(\d[A-Z0-9]\d{2})\b/)||obs.match(/^([A-Z]{3})[ -]?(\d[A-Z0-9]\d{2})\b/);
 const label=folded.findIndex(s=>s.includes('VALOR TOTAL DO SERVICO'));
 const amounts=label<0?[]:lines.slice(label,label+4).flatMap(s=>[...s.matchAll(/(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}/g)].map(m=>Number(m[0].replace(/\./g,'').replace(',','.'))));
 const issuerIndex=folded.findIndex(s=>/^CNPJ\s*:\s*[\d./-]+\s+IE\s*:/.test(s));
 const issuer=issuerIndex>=0?lines.slice(issuerIndex+1,issuerIndex+6).find(s=>/\b(?:LTDA|S\.?A\.?)\b/i.test(s))||'':'';
 const recipient=party('DESTINATARIO'),shipper=party('REMETENTE'),serviceTaker=party('TOMADOR DO SERVICO')||party('TOMADOR SERVICO');
 const manifestedNotes=[...new Set([...String(text).matchAll(/\b\d{44}\b/g)].map(m=>m[0]).filter(k=>k.slice(20,22)==='55').map(k=>String(Number(k.slice(25,34)))))];
 if(!/^\d{1,20}$/.test(number)||!issuedOn||!plateMatch||!amounts.length||!issuer||!recipient||!shipper||!serviceTaker)throw Error('DACTE incompleto ou sem placa legível. Confira o PDF.');
 return {number,issuedOn,plate:plateMatch[1]+plateMatch[2],issuer:issuer.slice(0,160),recipient:recipient.slice(0,160),shipper:shipper.slice(0,160),serviceTaker:serviceTaker.slice(0,160),totalValue:amounts[0],manifestedNotes};
}
