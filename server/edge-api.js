import {createFleetApi} from './api.js';
import {createReceiptApi} from './receipts.js';
import {createCteApi} from './ctes.js';
import {createSupabaseBackend,corsResponse,emailAddress,randomTicket,sha256} from './supabase-adapter.js';
import {readLimitedJson} from './request-body.js';
const envKey=(modern,legacy)=>{try{const key=JSON.parse(Deno.env.get(modern)||'{}').default;if(key)return key;}catch{}return Deno.env.get(legacy);};
const backend=createSupabaseBackend({url:Deno.env.get('SUPABASE_URL'),publicKey:envKey('SUPABASE_PUBLISHABLE_KEYS','SUPABASE_ANON_KEY'),secretKey:envKey('SUPABASE_SECRET_KEYS','SUPABASE_SERVICE_ROLE_KEY')});
const dataApi=createFleetApi({repository:backend.repository,authenticate:backend.actor});
const receiptApi=createReceiptApi({backend});
const cteApi=createCteApi({backend,readPdf:async bytes=>(await import('./cte-pdf.js')).extractCtePdfText(bytes),readPdfPages:async(bytes,max)=>(await import('./cte-pdf.js')).extractCtePdfPages(bytes,max),splitPdf:async(bytes,groups)=>(await import('./cte-pdf.js')).splitCtePdf(bytes,groups)});
const escapeHtml=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const inviteSender=raw=>{
  const value=String(raw||'').trim(),match=value.match(/^([^<>\r\n]{1,80})\s*<([^<>\r\n]+)>$/);
  const email=(match?match[2]:value).trim(),name=(match?match[1].trim():String(Deno.env.get('FLEET_EMAIL_FROM_NAME')||'Rota Safra').trim())||'Rota Safra';
  if(/[\r\n]/.test(value)||email.length>200||!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email)||name.length>80)return null;
  return {email,name};
};
async function sendAccessInvite(email,ticket){
  const brevoKey=String(Deno.env.get('BREVO_API_KEY')||'').trim(),resendKey=String(Deno.env.get('RESEND_API_KEY')||'').trim(),from=inviteSender(Deno.env.get('FLEET_EMAIL_FROM'));
  if(!brevoKey&&!resendKey)return {sent:false,message:'O envio por e-mail ainda não está configurado. O link individual foi gerado e pode ser copiado abaixo.'};
  if(!from)return {sent:false,message:'O remetente configurado para o envio é inválido. Use um e-mail de domínio verificado em FLEET_EMAIL_FROM. O link individual foi gerado e pode ser copiado abaixo.'};
  const siteUrl=String(Deno.env.get('FLEET_SITE_URL')||'https://andersondanrlei33-blip.github.io/frota-quinzenal/').trim().replace(/#.*$/,'').replace(/\/$/,'');
  const link=siteUrl+'#activate='+encodeURIComponent(ticket);
  const safeLink=escapeHtml(link);
  const subject='Convite para acessar o Controle de Frota',textContent='Você recebeu acesso ao Controle de Frota. Abra este link para criar sua senha e ativar seu acesso (válido por 72 horas): '+link+'\n\nSe você não esperava este convite, ignore esta mensagem.',htmlContent='<!doctype html><html lang="pt-BR"><body style="margin:0;padding:32px;background:#f4f6f3;font-family:Arial,sans-serif;color:#18312d"><main style="max-width:560px;margin:auto;padding:32px;background:#fff;border:1px solid #dce4dc;border-radius:12px"><h1 style="font-size:24px">Acesso ao Controle de Frota</h1><p>Você recebeu um convite para acessar o portal da frota.</p><p>Use o botão abaixo para criar sua senha e concluir o cadastro. Este link é válido por 72 horas.</p><p style="margin:28px 0"><a href="'+safeLink+'" style="display:inline-block;padding:13px 20px;border-radius:8px;background:#246b52;color:#fff;text-decoration:none;font-weight:700">Criar senha e acessar</a></p><p style="font-size:13px;color:#66756e">Se o botão não abrir, copie este endereço para o navegador:<br><a href="'+safeLink+'">'+safeLink+'</a></p><p style="font-size:12px;color:#7a8580">Se você não esperava este convite, ignore esta mensagem.</p></main></body></html>';
  let response,provider;
  try{
    if(brevoKey){
      provider='Brevo';
      response=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',headers:{'api-key':brevoKey,'Content-Type':'application/json'},body:JSON.stringify({sender:from,to:[{email}],subject,textContent,htmlContent})});
    }else{
      provider='Resend';
      response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+resendKey,'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},body:JSON.stringify({from:from.name+' <'+from.email+'>',to:[email],subject,text:textContent,html:htmlContent})});
    }
  }catch{return {sent:false,message:'Não foi possível conectar ao '+provider+'. O link individual foi gerado e pode ser copiado abaixo.'};}
  if(response.ok)return {sent:true};
  const message=provider==='Brevo'?(response.status===401||response.status===403?'A chave ou o remetente da Brevo não foi aceito. Confira BREVO_API_KEY, o domínio verificado e FLEET_EMAIL_FROM.':response.status===429?'A Brevo limitou temporariamente o envio. Aguarde e tente novamente.':'A Brevo não conseguiu enviar o convite. Confira a configuração do remetente.'):(response.status===401?'A chave do Resend não foi aceita. Confira RESEND_API_KEY.':response.status===403?'O remetente não foi autorizado pelo Resend. Verifique o domínio e FLEET_EMAIL_FROM.':response.status===429?'O Resend limitou temporariamente o envio. Aguarde e tente novamente.':'O Resend não conseguiu enviar o convite. Confira a configuração do remetente.');
  return {sent:false,message:message+' O link individual foi gerado e pode ser copiado abaixo.'};
}
Deno.serve(async request=>{
  if(request.method==='OPTIONS')return corsResponse(new Response(null,{status:204}),request);
  try{
    const path=new URL(request.url).pathname;
      if(path.includes('/api/ctes')||path.includes('/api/cte-requests')||path.includes('/api/cte-payment-batches')||path.includes('/api/cte-billing-invoices'))return corsResponse(await cteApi(request),request);
    if(path.includes('/api/receipts')||path.includes('/api/funding-receipts'))return corsResponse(await receiptApi(request),request);
    if(path.endsWith('/api/team')||path.endsWith('/api/team/invite')||path.endsWith('/api/team/status')){
      const actor=await backend.actor(request);if(!actor?.userId)return corsResponse(backend.responseJson({error:'Faça login.'},401),request);
      if(!actor.companyId||actor.role!=='admin'||actor.party!=='group')return corsResponse(backend.responseJson({error:'Ação exige um administrador do grupo.'},403),request);
      if(request.method==='GET'&&path.endsWith('/api/team')){
         const members=await backend.service('/rest/v1/fleet_members?'+new URLSearchParams({company_id:'eq.'+actor.companyId,select:'user_id,email,role,party,farm_id,farm_ids,active',order:'created_at.asc'}));
        return corsResponse(backend.responseJson({members}),request);
      }
      if(request.method==='POST'){
        const body=await readLimitedJson(request);
        if(path.endsWith('/api/team/invite')){
           const email=emailAddress(body.email),role=body.role,party=body.party||'group',farmIds=party==='farm'?(Array.isArray(body.farmIds)?[...new Set(body.farmIds.map(id=>String(id).trim()))]:[]):[],farmId=party==='farm'?(String(body.farmId||'').trim()||null):null;if(!['admin','operator','viewer'].includes(role)||!['group','carrier','farm'].includes(party)||role==='admin'&&party!=='group'||party==='farm'&&((farmId&&farmIds.length>0)||(!farmId&&farmIds.length<2))||party!=='farm'&&(farmId||farmIds.length))throw Error('Selecione um perfil e uma fazenda válidos.');
           const chosenFarmIds=farmId?[farmId]:farmIds;if(chosenFarmIds.some(id=>!id||id.length>200))throw Error('Selecione fazendas válidas.');if(chosenFarmIds.length){const current=await backend.repository.load(actor.companyId);if(chosenFarmIds.some(id=>!current.state.farms?.some(farm=>farm.id===id&&farm.active!==false)))throw Error('Selecione somente fazendas ativas cadastradas.');}
          const ticket=randomTicket();
          const issued=await backend.rpc('fleet_issue_invitation',{p_company:actor.companyId,p_actor:actor.userId,p_email:email,p_role:role,p_party:party,p_farm_id:farmId,p_farm_ids:farmId?[]:farmIds,p_hash:await sha256(ticket)});
          const expires=issued.expiresAt;
          const delivery=await sendAccessInvite(email,ticket);
           return corsResponse(backend.responseJson({ticket,email,role,party,farmId,farmIds:chosenFarmIds,expiresAt:expires,emailSent:delivery.sent,emailMessage:delivery.message||''}),request);
        }
        if(typeof body.active!=='boolean'||!['admin','operator','viewer'].includes(body.role))throw Error('Confira o perfil e a situação do usuário.');
         const party=body.party||null,farmIds=party==='farm'?(Array.isArray(body.farmIds)?[...new Set(body.farmIds.map(id=>String(id).trim()))]:[]):[],farmId=party==='farm'?(String(body.farmId||'').trim()||null):null;if(party==='farm'&&((farmId&&farmIds.length)||(!farmId&&farmIds.length<2)))throw Error('Selecione uma fazenda ou pelo menos duas fazendas.');if(party!=='farm'&&(farmId||farmIds.length))throw Error('Fazendas só podem ser vinculadas a perfil de funcionário da fazenda.');const chosenFarmIds=farmId?[farmId]:farmIds;if(chosenFarmIds.some(id=>!id||id.length>200))throw Error('Selecione fazendas válidas.');if(chosenFarmIds.length){const current=await backend.repository.load(actor.companyId);if(chosenFarmIds.some(id=>!current.state.farms?.some(farm=>farm.id===id&&farm.active!==false)))throw Error('Selecione somente fazendas ativas cadastradas.');}
         const result=await backend.rpc('fleet_change_member',{p_company:actor.companyId,p_actor:actor.userId,p_target:body.userId,p_role:body.role,p_active:body.active,p_party:party,p_farm_id:farmId,p_farm_ids:farmIds});
        return corsResponse(backend.responseJson(result),request);
      }
      return corsResponse(backend.responseJson({error:'Método não permitido.'},405),request);
    }
    return corsResponse(await dataApi(request),request);
  }catch(error){const status=error.code==='42501'?403:[400,401,403,404,409,413,429,502,503].includes(error.status)?error.status:400;return corsResponse(backend.responseJson({error:error.code==='42501'?'Esta alteração não é permitida.':error.message||'Não foi possível concluir a solicitação.',...(error.code==='CTE_HIGH_VALUE'||error.code==='CTE_FARM_MISMATCH'||error.code==='CTE_CONFIRMATIONS_REQUIRED'||error.code?.startsWith('CTE_WEIGHT_')?{code:error.code,...(error.issues?{issues:error.issues}:{})}:{})},status),request);}
});
