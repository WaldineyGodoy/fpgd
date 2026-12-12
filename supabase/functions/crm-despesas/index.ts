// Despesas pagas por Pix a partir da conta Asaas da FPGD.
// Ações (JWT do usuário, só superadmin ou admin com função financeira):
//   pix_decodificar  { payload }                     → valor e recebedor de um QR Code/copia e cola
//   pix_enviar       { modo, valor, descricao, ... } → cria a transferência e registra a despesa
//   pix_atualizar    { despesa_id }                  → consulta o status no Asaas
//   webhook          {}                              → (superadmin) cadastra o webhook de transferências
// Sem ação + header asaas-access-token: webhook de transferências do Asaas.
// verify_jwt desligado por causa do webhook: o JWT do usuário é validado aqui.
import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2.93.3';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

const admin = (): SupabaseClient => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

async function getConfig(db: SupabaseClient, chave: string): Promise<Record<string, any>> {
  const { data } = await db.from('crm_config').select('valor').eq('chave', chave).maybeSingle();
  const v = { ...(data?.valor || {}) } as Record<string, any>;
  if (chave === 'asaas' && v.api_key && !v.api_key_producao) v.api_key_producao = v.api_key;
  return v;
}

function asaasCfg(cfg: Record<string, any>, ambiente: 'producao' | 'sandbox') {
  const key = ambiente === 'producao' ? cfg.api_key_producao : cfg.api_key_sandbox;
  if (!key) throw new HttpError(400, `Asaas: configure a chave de ${ambiente === 'producao' ? 'produção' : 'sandbox'} em Configurações.`);
  return { key: key as string, base: ambiente === 'producao' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3', ambiente };
}
type Asaas = ReturnType<typeof asaasCfg>;

async function asaas(a: Asaas, path: string, init: { method?: string; body?: unknown } = {}) {
  const r = await fetch(`${a.base}${path}`, {
    method: init.method || 'GET',
    headers: { access_token: a.key, 'Content-Type': 'application/json', 'User-Agent': 'fpgd-crm' },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, `Asaas: ${body.errors?.[0]?.description || r.statusText}`);
  return body;
}

/** Status do Asaas (transferência ou transação Pix) → status da despesa. */
function statusDespesa(s?: string) {
  const v = String(s || '').toUpperCase();
  if (v === 'DONE') return 'pago';
  if (['FAILED', 'REFUSED', 'ERROR'].includes(v)) return 'falhou';
  if (v === 'CANCELLED') return 'cancelado';
  return 'pendente';
}
const STATUS_LABEL: Record<string, string> = {
  PENDING: 'aguardando processamento', BANK_PROCESSING: 'em processamento no banco', AWAITING_REQUEST: 'aguardando autorização',
  REQUESTED: 'solicitado', SCHEDULED: 'agendado', DONE: 'concluído', BLOCKED: 'bloqueado (autorize no Asaas)',
  FAILED: 'falhou', REFUSED: 'recusado', ERROR: 'erro', CANCELLED: 'cancelado',
};

const TIPOS_CHAVE = ['CPF', 'CNPJ', 'EMAIL', 'PHONE', 'EVP'];
const digits = (v: string) => v.replace(/\D/g, '');

async function usuarioFinanceiro(req: Request, db: SupabaseClient) {
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Sessão ausente.');
  const { data: { user }, error } = await db.auth.getUser(token);
  if (error || !user) throw new HttpError(401, 'Sessão inválida.');
  const { data: me } = await db.from('companies').select('id, user_type, is_admin, funcao_financeira').eq('auth_user_id', user.id).maybeSingle();
  const root = me?.user_type === 'superadmin';
  if (!root && !(me?.is_admin && me?.funcao_financeira)) throw new HttpError(403, 'Só administradores com função financeira lançam despesas.');
  return { user, root };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const db = admin();
    const hookToken = req.headers.get('asaas-access-token');
    const body = await req.json().catch(() => ({}));

    // ---------- Webhook de transferências ----------
    if (hookToken !== null) {
      const cfg = await getConfig(db, 'despesas');
      if (!cfg.webhook_token || hookToken !== cfg.webhook_token) return json({ error: 'token inválido' }, 401);
      const t = body.transfer || body.pixTransaction || body.payment;
      if (!t?.id) return json({ ok: true, ignorado: body.event || 'sem transferência' });
      const { data: d } = await db.from('despesas').select('id').eq('asaas_transfer_id', t.id).maybeSingle();
      if (!d) return json({ ok: true, ignorado: 'transferência fora das despesas' });
      await db.from('despesas').update({
        asaas_status: t.status, status: statusDespesa(t.status), updated_at: new Date().toISOString(),
        ...(t.status === 'DONE' && t.effectiveDate ? { data_pagamento: String(t.effectiveDate).slice(0, 10) } : {}),
      }).eq('id', d.id);
      return json({ ok: true });
    }

    const action = body.action as string;
    const { user, root } = await usuarioFinanceiro(req, db);
    const cfgAsaas = await getConfig(db, 'asaas');
    // Teste no sandbox só pelo superadmin; a despesa fica marcada como sandbox e não entra no saldo de produção.
    const ambiente: 'producao' | 'sandbox' = root && body.sandbox === true ? 'sandbox' : (cfgAsaas.ambiente === 'producao' ? 'producao' : 'sandbox');
    const a = asaasCfg(cfgAsaas, ambiente);

    if (action === 'pix_decodificar') {
      const payload = String(body.payload || '').trim();
      if (!payload) throw new HttpError(400, 'Cole o código Pix copia e cola.');
      const r = await asaas(a, '/pix/qrCodes/decode', { method: 'POST', body: { payload } });
      return json({
        ok: true, ambiente,
        valor: r.value ?? r.totalValue ?? null,
        recebedor: r.receiver?.name || r.receiverName || r.name || null,
        documento: r.receiver?.cpfCnpj || r.receiverCpfCnpj || null,
        banco: r.receiver?.ispbName || r.receiver?.bankName || null,
        valor_editavel: r.canBeModifyed ?? r.canBeModified ?? (r.value == null),
      });
    }

    if (action === 'pix_enviar') {
      const valor = Math.round(Number(body.valor) * 100) / 100;
      const descricao = String(body.descricao || '').trim();
      if (!(valor > 0)) throw new HttpError(400, 'Informe o valor da despesa.');
      if (!descricao) throw new HttpError(400, 'Descreva a despesa.');
      const evento_id = body.evento_id || null;
      if (evento_id) {
        const { data: ev } = await db.from('agenda_eventos').select('id').eq('id', evento_id).maybeSingle();
        if (!ev) throw new HttpError(400, 'Evento da agenda não encontrado.');
      }
      let t: Record<string, any>;
      let destino: string;
      if (body.modo === 'qrcode') {
        const payload = String(body.payload || '').trim();
        if (!payload) throw new HttpError(400, 'Cole o código Pix copia e cola.');
        t = await asaas(a, '/pix/qrCodes/pay', { method: 'POST', body: { qrCode: { payload }, value: valor, description: descricao.slice(0, 140) } });
        destino = `QR Code${body.recebedor ? ` · ${String(body.recebedor).slice(0, 80)}` : ''}`;
      } else {
        const tipo = String(body.tipo_chave || '').toUpperCase();
        if (!TIPOS_CHAVE.includes(tipo)) throw new HttpError(400, 'Escolha o tipo da chave Pix.');
        let chave = String(body.chave || '').trim();
        if (tipo === 'CPF' || tipo === 'CNPJ') chave = digits(chave);
        if (tipo === 'PHONE') { chave = digits(chave); if (!chave.startsWith('55')) chave = `55${chave}`; chave = `+${chave}`; }
        if (!chave) throw new HttpError(400, 'Informe a chave Pix.');
        t = await asaas(a, '/transfers', {
          method: 'POST',
          body: { value: valor, operationType: 'PIX', pixAddressKey: chave, pixAddressKeyType: tipo, description: descricao.slice(0, 140) },
        });
        destino = `${tipo === 'EVP' ? 'Chave aleatória' : tipo === 'PHONE' ? 'Telefone' : tipo === 'EMAIL' ? 'E-mail' : tipo} ${chave}`;
      }
      const ins = await db.from('despesas').insert({
        tipo: 'pix', descricao, categoria: body.categoria || null, valor, evento_id,
        status: statusDespesa(t.status), asaas_status: t.status || null, asaas_transfer_id: t.id,
        asaas_ambiente: ambiente, pix_destino: destino, lancado_por: user.id,
      }).select('*').single();
      if (ins.error) {
        // a transferência já foi pedida: registra o problema para não perder o rastro
        console.error('despesa não gravada', t.id, ins.error.message);
        throw new HttpError(500, `Pix enviado ao Asaas (id ${t.id}), mas a despesa não foi gravada: ${ins.error.message}`);
      }
      return json({ ok: true, despesa: ins.data, status_label: STATUS_LABEL[t.status] || t.status, ambiente });
    }

    if (action === 'pix_atualizar') {
      const { data: d } = await db.from('despesas').select('*').eq('id', body.despesa_id).maybeSingle();
      if (!d?.asaas_transfer_id) throw new HttpError(404, 'Despesa sem Pix no Asaas.');
      const aa = asaasCfg(cfgAsaas, d.asaas_ambiente === 'producao' ? 'producao' : 'sandbox');
      let t: Record<string, any>;
      try { t = await asaas(aa, `/transfers/${d.asaas_transfer_id}`); } catch { t = await asaas(aa, `/pix/transactions/${d.asaas_transfer_id}`); }
      await db.from('despesas').update({ asaas_status: t.status, status: statusDespesa(t.status), updated_at: new Date().toISOString() }).eq('id', d.id);
      return json({ ok: true, status: statusDespesa(t.status), status_label: STATUS_LABEL[t.status] || t.status });
    }

    if (action === 'webhook') {
      if (!root) throw new HttpError(403, 'Só o superadmin configura o webhook.');
      const cfg = await getConfig(db, 'despesas');
      const token = cfg.webhook_token || `fpgd_${crypto.randomUUID().replace(/-/g, '')}${crypto.randomUUID().replace(/-/g, '')}`;
      const url = `${Deno.env.get('SUPABASE_URL')}/functions/v1/crm-despesas`;
      const conta = await asaas(a, '/myAccount/commercialInfo');
      const payload = {
        name: 'FPGD despesas (Pix)', url, email: conta.email, enabled: true, interrupted: false, apiVersion: 3,
        authToken: token, sendType: 'SEQUENTIALLY',
        events: ['TRANSFER_CREATED', 'TRANSFER_PENDING', 'TRANSFER_IN_BANK_PROCESSING', 'TRANSFER_BLOCKED', 'TRANSFER_DONE', 'TRANSFER_FAILED', 'TRANSFER_CANCELLED'],
      };
      const lista = await asaas(a, '/webhooks?limit=100');
      const existente = (lista.data || []).find((w: any) => w.url === url);
      const w = existente
        ? await asaas(a, `/webhooks/${existente.id}`, { method: 'PUT', body: payload })
        : await asaas(a, '/webhooks', { method: 'POST', body: payload });
      const { error } = await db.from('crm_config').upsert({
        chave: 'despesas', valor: { ...cfg, webhook_token: token, [`webhook_id_${ambiente}`]: w.id }, updated_at: new Date().toISOString(), updated_by: user.id,
      });
      if (error) throw new HttpError(500, error.message);
      return json({ ok: true, detalhe: `Webhook de transferências ${existente ? 'atualizado' : 'cadastrado'} no Asaas (${ambiente === 'producao' ? 'produção' : 'sandbox'}).` });
    }

    throw new HttpError(400, 'Ação inválida.');
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: (e as Error).message || 'Erro inesperado.' }, 500);
  }
});
