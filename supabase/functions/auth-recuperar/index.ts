// Recuperação de senha com remetente da FPGD.
// O SMTP padrão do Supabase (noreply@mail.app.supabase.io) é barrado por muitos domínios
// corporativos e tem limite de envio baixo. Aqui o link é gerado no servidor e enviado pelo
// Resend configurado em Configurações (domínio fpgd.site).
// Público (verify_jwt desligado): responde igual exista ou não a conta, para não revelar e-mails.
// Autocontida de propósito: não depende de _shared/crm.ts para não arriscar o login se aquele módulo mudar.
import { createClient } from 'npm:@supabase/supabase-js@2.93.3';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
const admin = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const handler = (fn: (req: Request) => Promise<Response>) => async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try { return await fn(req); } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: 'Não foi possível enviar agora. Tente de novo em alguns minutos.' }, 500);
  }
};

async function resendSend(cfg: Record<string, any>, to: string, subject: string, html: string) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.api_key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: cfg.from, to: [to], subject, html, reply_to: cfg.reply_to || undefined }),
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Resend: ${b.message || r.statusText}`);
}

const SITE = 'https://fpgd.site';
const ESPERA_SEG = 60;     // entre dois pedidos para o mesmo e-mail
const MAX_POR_HORA = 5;    // pedidos por e-mail por hora

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function htmlEmail(link: string, nome: string) {
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f3f5f9;font-family:Arial,Helvetica,sans-serif;color:#1b2433">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;border:1px solid #e3e7ef">
<tr><td style="padding:28px 32px 8px;font-size:18px;font-weight:bold;color:#0b0e17">FPGD RN</td></tr>
<tr><td style="padding:8px 32px 0;font-size:15px;line-height:1.6">
<p style="margin:0 0 12px">Olá${nome ? `, ${esc(nome)}` : ''}.</p>
<p style="margin:0 0 20px">Recebemos um pedido para criar uma nova senha de acesso ao portal da Frente Potiguar de Geração Distribuída.</p>
</td></tr>
<tr><td style="padding:0 32px 8px"><a href="${esc(link)}" style="display:inline-block;background:#2b7cff;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:12px 22px;border-radius:8px">Criar nova senha</a></td></tr>
<tr><td style="padding:16px 32px 28px;font-size:13px;line-height:1.6;color:#5b6577">
<p style="margin:0 0 10px">O link vale por 1 hora e só pode ser usado uma vez. Se você não pediu, ignore este e-mail: sua senha continua a mesma.</p>
<p style="margin:0;word-break:break-all">Se o botão não abrir, copie este endereço no navegador:<br>${esc(link)}</p>
</td></tr></table>
<p style="font-size:12px;color:#7f899c;margin:16px 0 0">FPGD RN · fpgd.rn@gmail.com</p>
</td></tr></table></body></html>`;
}

Deno.serve(handler(async (req) => {
  const body = await req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new HttpError(400, 'Informe um e-mail válido.');
  const db = admin();

  // Limite por e-mail (sem revelar se a conta existe).
  const desde = new Date(Date.now() - 3600_000).toISOString();
  const { data: recentes } = await db.from('auth_recuperacoes').select('enviado_em').eq('email', email).gte('enviado_em', desde)
    .order('enviado_em', { ascending: false });
  if (recentes?.length) {
    const ultimo = new Date(recentes[0].enviado_em).getTime();
    if (Date.now() - ultimo < ESPERA_SEG * 1000) throw new HttpError(429, 'Aguarde 1 minuto antes de pedir outro link.');
    if (recentes.length >= MAX_POR_HORA) throw new HttpError(429, 'Muitos pedidos para este e-mail. Tente de novo em 1 hora.');
  }
  await db.from('auth_recuperacoes').insert({ email });

  // O link volta para a raiz do site; o index.html leva o #access_token para #/reset-password.
  const { data, error } = await db.auth.admin.generateLink({ type: 'recovery', email, options: { redirectTo: SITE } });
  if (error || !data?.properties?.action_link) {
    // Conta inexistente (ou outro erro do Auth): resposta neutra.
    console.warn('recuperar: link não gerado', error?.message);
    return json({ ok: true });
  }

  const { data: c } = await db.from('companies').select('contato_nome').eq('auth_user_id', data.user.id).maybeSingle();
  const nome = String(c?.contato_nome || '').trim().split(/\s+/)[0] || '';
  const { data: row } = await db.from('crm_config').select('valor').eq('chave', 'resend').maybeSingle();
  const cfg = (row?.valor || {}) as Record<string, any>;
  if (!cfg.api_key || !cfg.from) throw new Error('Resend sem api_key/from em Configurações.');
  await resendSend(cfg, email, 'Crie sua nova senha · FPGD RN', htmlEmail(data.properties.action_link, nome));
  return json({ ok: true });
}));
