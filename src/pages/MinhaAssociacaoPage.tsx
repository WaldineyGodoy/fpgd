import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, FileSignature, Mail, Pencil, Save } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { useSession } from '../components/AppLayout';
import {
  CICLO_LABEL, ambienteAsaas, brl, callFn, dataBR, filtroAmbiente, formatCnpj, formatPhone, matriculaLabel, nomeAssociado,
  type Associado, type Contrato, type Plano,
} from '../crm/data';
import { Field, PageHeader, StatusChip, contratoMeta, useToast } from '../crm/ui';

interface Cob { id: string; valor: number; vencimento: string; status: string; pago_em: string | null; invoice_url: string | null; descricao: string | null }
const PAGO = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];
const ABERTO = ['PENDING', 'OVERDUE'];

/** Campos que o próprio associado pode corrigir. Status, plano e matrícula são da Frente (trigger companies_protect). */
const EDITAVEIS = ['contato_nome', 'telefone', 'cep', 'logradouro', 'numero', 'bairro', 'municipio', 'uf'] as const;
type Editavel = typeof EDITAVEIS[number];

const MinhaAssociacaoPage: React.FC = () => {
  const { companyId, role } = useSession();
  const toast = useToast();
  const [a, setA] = useState<Associado | null>(null);
  const [plano, setPlano] = useState<Plano | null>(null);
  const [contrato, setContrato] = useState<Contrato | null>(null);
  const [cobs, setCobs] = useState<Cob[] | null>(null);
  const [preparando, setPreparando] = useState(false);
  const [editando, setEditando] = useState(false);
  const [form, setForm] = useState<Partial<Record<Editavel, string>>>({});
  const [salvando, setSalvando] = useState(false);

  const load = useCallback(async () => {
    if (!companyId) { setCobs([]); return null; }
    const { data: c } = await supabase.from('companies').select('*').eq('id', companyId).maybeSingle();
    setA(c as Associado);
    if (c?.plano_id) {
      const { data: p } = await supabase.from('planos').select('*').eq('id', c.plano_id).maybeSingle();
      setPlano(p as Plano);
    } else setPlano(null);
    const { data: ct } = await supabase.from('contratos').select('*').eq('company_id', companyId).neq('status', 'cancelado')
      .order('created_at', { ascending: false }).limit(1);
    setContrato((ct?.[0] as Contrato) || null);
    const amb = await ambienteAsaas();
    const { data: cb } = await supabase.from('cobrancas').select('id, valor, vencimento, status, pago_em, invoice_url, descricao')
      .eq('company_id', companyId).or(filtroAmbiente(amb)).order('vencimento', { ascending: false }).limit(48);
    setCobs((cb || []) as Cob[]);
    return { status: c?.status_associado as string | undefined, temContrato: Boolean(ct?.length), temCobranca: Boolean(cb?.length) };
  }, [companyId]);

  // Primeiro acesso de um integrador inscrito: o servidor gera e envia o termo de adesão e o 1º boleto.
  useEffect(() => {
    (async () => {
      const r = await load();
      if (role !== 'integrador' || !r || r.status !== 'inscrito' || (r.temContrato && r.temCobranca)) return;
      const chave = `fpgd-onboarding-${companyId}`;
      try { if (sessionStorage.getItem(chave)) return; sessionStorage.setItem(chave, '1'); } catch { /* sem storage: segue */ }
      setPreparando(true);
      try { await callFn('crm-onboarding', {}); } catch { /* a equipe vê a pendência no histórico */ }
      setPreparando(false);
      await load();
    })();
  }, [load, role, companyId]);

  const grupos = useMemo(() => {
    const lista = cobs || [];
    const abertas = lista.filter((c) => ABERTO.includes(c.status)).sort((x, y) => x.vencimento.localeCompare(y.vencimento));
    const pagas = lista.filter((c) => PAGO.includes(c.status)).sort((x, y) => (y.pago_em || y.vencimento).localeCompare(x.pago_em || x.vencimento));
    return {
      abertas, pagas,
      atraso: abertas.filter((c) => c.status === 'OVERDUE'),
      totalPago: pagas.reduce((s, c) => s + Number(c.valor), 0),
      totalAberto: abertas.reduce((s, c) => s + Number(c.valor), 0),
    };
  }, [cobs]);

  const abrirEdicao = () => {
    if (!a) return;
    setForm(Object.fromEntries(EDITAVEIS.map((k) => [k, (a[k] as string | null) ?? ''])));
    setEditando(true);
  };
  const salvar = async () => {
    if (!a) return;
    setSalvando(true);
    const patch: Record<string, string | null> = {};
    for (const k of EDITAVEIS) {
      const v = (form[k] ?? '').trim();
      patch[k] = k === 'telefone' || k === 'cep' ? v.replace(/\D/g, '') || null : v || null;
    }
    const { error } = await supabase.from('companies').update(patch).eq('id', a.id);
    setSalvando(false);
    if (error) { toast('error', `Não foi possível salvar: ${error.message}`); return; }
    toast('ok', 'Dados atualizados.');
    setEditando(false);
    await load();
  };

  if (!companyId) {
    return (
      <div className="panel p-8 max-w-xl">
        <h1 className="text-xl font-bold">Cadastro não encontrado</h1>
        <p className="mt-2 text-sm text-fg-2">Seu login ainda não está ligado a um cadastro na Frente. Escreva para <a className="text-primary hover:underline" href="mailto:fpgd.rn@gmail.com">fpgd.rn@gmail.com</a> com o CPF ou CNPJ usado no cadastro.</p>
      </div>
    );
  }

  const aberta = grupos.atraso[0] || grupos.abertas[0];
  const endereco = a && [
    [a.logradouro, a.numero].filter(Boolean).join(', '),
    a.bairro,
    [a.municipio, a.uf].filter(Boolean).join('/'),
    a.cep ? `CEP ${a.cep.replace(/^(\d{5})(\d{3})$/, '$1-$2')}` : null,
  ].filter(Boolean).join(' · ');

  return (
    <div className="max-w-[960px]">
      <PageHeader title="Minha associação" description="Situação do seu cadastro na Frente Potiguar de Geração Distribuída." />
      {preparando && <div className="panel p-4 mb-4 text-sm text-fg-2" role="status">Preparando seu termo de adesão e o boleto da 1ª mensalidade…</div>}

      {!a ? <div className="skeleton h-40" /> : (
        <section className="panel glow-corner p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className="text-xl font-extrabold tracking-tight">{nomeAssociado(a)}</h2>
              <p className="mt-1 text-sm text-fg-3 tabular-nums">
                {a.matricula ? matriculaLabel(a.matricula) : 'Matrícula gerada na adesão'}
                {a.data_adesao && <> · associado desde {dataBR(a.data_adesao)}</>}
              </p>
            </div>
            <StatusChip status={a.status_associado} />
          </div>
          <dl className="mt-6 grid sm:grid-cols-3 gap-4 text-sm">
            <div><dt className="text-xs text-fg-3">Plano</dt><dd className="mt-0.5 font-semibold">{plano ? plano.nome : 'A definir pela Frente'}</dd></div>
            <div><dt className="text-xs text-fg-3">Mensalidade</dt><dd className="mt-0.5 font-semibold tabular-nums">{plano ? `${brl(Number(plano.valor))} ${CICLO_LABEL[plano.ciclo]}` : '—'}</dd></div>
            <div><dt className="text-xs text-fg-3">Contrato</dt><dd className={`mt-0.5 font-semibold ${contrato ? contratoMeta(contrato.status).cls : 'text-fg-3'}`}>{contrato ? contratoMeta(contrato.status).label : 'Ainda não emitido'}</dd></div>
          </dl>
          {(contrato?.status === 'enviado' && contrato.link_assinatura) || aberta?.invoice_url ? (
            <div className="mt-6 pt-5 border-t border-line flex flex-wrap gap-2">
              {contrato?.status === 'enviado' && contrato.link_assinatura && (
                <a className="btn btn-primary" href={contrato.link_assinatura} target="_blank" rel="noreferrer"><FileSignature size={16} /> Assinar contrato</a>
              )}
              {aberta?.invoice_url && (
                <a className={`btn ${contrato?.status === 'enviado' ? 'btn-secondary' : 'btn-primary'}`} href={aberta.invoice_url} target="_blank" rel="noreferrer">
                  <ExternalLink size={16} /> {aberta.status === 'OVERDUE' ? 'Pagar mensalidade em atraso' : `Pagar mensalidade de ${dataBR(aberta.vencimento)}`}
                </a>
              )}
            </div>
          ) : null}
        </section>
      )}

      {/* Mensalidades */}
      <section className="panel mt-5 overflow-hidden">
        <div className="px-5 pt-5 flex items-center justify-between gap-3">
          <h2 className="font-bold">Mensalidades</h2>
        </div>
        {cobs?.length !== 0 && <dl className="mt-4 grid grid-cols-3 gap-px bg-line border-y border-line">
          {[
            ['Pagas', cobs ? brl(grupos.totalPago) : null, `${grupos.pagas.length} mensalidade${grupos.pagas.length === 1 ? '' : 's'}`, ''],
            ['A vencer', cobs ? brl(grupos.totalAberto - grupos.atraso.reduce((s, c) => s + Number(c.valor), 0)) : null,
              grupos.abertas.find((c) => c.status === 'PENDING') ? `próxima em ${dataBR(grupos.abertas.find((c) => c.status === 'PENDING')!.vencimento)}` : 'nenhuma em aberto', ''],
            ['Em atraso', cobs ? brl(grupos.atraso.reduce((s, c) => s + Number(c.valor), 0)) : null,
              grupos.atraso.length ? `${grupos.atraso.length} vencida${grupos.atraso.length === 1 ? '' : 's'}` : 'em dia', grupos.atraso.length ? 'text-st-inadimplente' : ''],
          ].map(([k, v, sub, cls]) => (
            <div key={k} className="bg-panel px-5 py-4">
              <dt className="text-xs text-fg-3">{k}</dt>
              <dd className={`mt-1 text-lg font-bold tabular-nums ${cls}`}>{v ?? <span className="skeleton inline-block h-6 w-20 align-middle" />}</dd>
              {cobs && <dd className="text-xs text-fg-3 mt-0.5">{sub}</dd>}
            </div>
          ))}
        </dl>}

        {cobs === null ? <div className="p-5"><div className="skeleton h-24" /></div> : cobs.length === 0 ? (
          <p className="px-5 py-8 text-sm text-fg-3">Nenhuma mensalidade emitida ainda. Elas aparecem aqui assim que a Frente ativar sua cobrança.</p>
        ) : (
          <>
            {grupos.abertas.length > 0 && (
              <>
                <h3 className="px-5 pt-5 pb-1 text-sm font-semibold text-fg-2">A pagar</h3>
                <ul className="divide-y divide-line">{grupos.abertas.map((c) => <Linha key={c.id} c={c} />)}</ul>
              </>
            )}
            {grupos.pagas.length > 0 && (
              <>
                <h3 className="px-5 pt-5 pb-1 text-sm font-semibold text-fg-2">Pagas</h3>
                <ul className="divide-y divide-line">{grupos.pagas.map((c) => <Linha key={c.id} c={c} />)}</ul>
              </>
            )}
            <div className="h-2" />
          </>
        )}
      </section>

      {/* Dados cadastrais */}
      {a && (
        <section className="panel mt-5 p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-bold">Dados cadastrais</h2>
            {!editando && <button className="btn btn-ghost btn-sm" onClick={abrirEdicao}><Pencil size={14} /> Corrigir dados</button>}
          </div>
          {!editando ? (
            <dl className="mt-4 grid sm:grid-cols-2 gap-x-6 gap-y-4 text-sm">
              <div><dt className="text-xs text-fg-3">{(a.cnpj || '').replace(/\D/g, '').length === 11 ? 'CPF' : 'CNPJ'}</dt><dd className="mt-0.5 tabular-nums">{a.cnpj ? formatCnpj(a.cnpj) : '—'}</dd></div>
              <div><dt className="text-xs text-fg-3">Razão social</dt><dd className="mt-0.5">{a.razao_social || '—'}</dd></div>
              <div><dt className="text-xs text-fg-3">Responsável</dt><dd className="mt-0.5">{a.contato_nome || '—'}</dd></div>
              <div><dt className="text-xs text-fg-3">E-mail de acesso</dt><dd className="mt-0.5 break-all">{a.email || '—'}</dd></div>
              <div><dt className="text-xs text-fg-3">WhatsApp</dt><dd className="mt-0.5 tabular-nums">{a.telefone ? formatPhone(a.telefone) : '—'}</dd></div>
              <div><dt className="text-xs text-fg-3">Cadastro em</dt><dd className="mt-0.5 tabular-nums">{dataBR(a.created_at)}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-fg-3">Endereço</dt><dd className="mt-0.5">{endereco || '—'}</dd></div>
            </dl>
          ) : (
            <>
              <div className="mt-4 grid sm:grid-cols-2 gap-4">
                <Field label="Responsável"><input className="field" value={form.contato_nome ?? ''} onChange={(e) => setForm((f) => ({ ...f, contato_nome: e.target.value }))} /></Field>
                <Field label="WhatsApp"><input className="field tabular-nums" inputMode="tel" value={formatPhone(form.telefone ?? '')} onChange={(e) => setForm((f) => ({ ...f, telefone: e.target.value.replace(/\D/g, '').slice(0, 11) }))} /></Field>
                <Field label="CEP"><input className="field tabular-nums" inputMode="numeric" value={form.cep ?? ''} onChange={(e) => setForm((f) => ({ ...f, cep: e.target.value.replace(/\D/g, '').slice(0, 8) }))} /></Field>
                <Field label="Logradouro"><input className="field" value={form.logradouro ?? ''} onChange={(e) => setForm((f) => ({ ...f, logradouro: e.target.value }))} /></Field>
                <Field label="Número"><input className="field" value={form.numero ?? ''} onChange={(e) => setForm((f) => ({ ...f, numero: e.target.value }))} /></Field>
                <Field label="Bairro"><input className="field" value={form.bairro ?? ''} onChange={(e) => setForm((f) => ({ ...f, bairro: e.target.value }))} /></Field>
                <div className="grid grid-cols-[1fr_72px] gap-3">
                  <Field label="Cidade"><input className="field" value={form.municipio ?? ''} onChange={(e) => setForm((f) => ({ ...f, municipio: e.target.value }))} /></Field>
                  <Field label="UF"><input className="field uppercase" maxLength={2} value={form.uf ?? ''} onChange={(e) => setForm((f) => ({ ...f, uf: e.target.value.toUpperCase() }))} /></Field>
                </div>
              </div>
              <p className="mt-3 text-xs text-fg-3">CPF/CNPJ, razão social e e-mail de acesso só a Frente altera.</p>
              <div className="mt-4 flex justify-end gap-2">
                <button className="btn btn-ghost" onClick={() => setEditando(false)} disabled={salvando}>Cancelar</button>
                <button className="btn btn-primary" onClick={salvar} disabled={salvando}><Save size={16} /> {salvando ? 'Salvando…' : 'Salvar'}</button>
              </div>
            </>
          )}
        </section>
      )}

      <p className="mt-6 text-sm text-fg-3 flex items-center gap-2"><Mail size={15} /> Dúvidas sobre sua associação: <a className="text-fg-2 hover:text-fg" href="mailto:fpgd.rn@gmail.com">fpgd.rn@gmail.com</a></p>
    </div>
  );
};

const Linha: React.FC<{ c: Cob }> = ({ c }) => {
  const pago = PAGO.includes(c.status);
  return (
    <li className="px-5 py-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <span className="tabular-nums text-fg-2 w-24">{dataBR(c.vencimento)}</span>
      <span className="tabular-nums font-semibold w-24">{brl(Number(c.valor))}</span>
      <span className={`chip ${pago ? 'text-st-ativo' : c.status === 'OVERDUE' ? 'text-st-inadimplente' : 'text-st-inscrito'}`}>
        {pago ? `Pago em ${dataBR(c.pago_em)}` : c.status === 'OVERDUE' ? 'Em atraso' : 'A vencer'}
      </span>
      {c.descricao && <span className="text-xs text-fg-3 truncate max-w-[260px] hidden md:inline">{c.descricao}</span>}
      {c.invoice_url && (
        <a className="ml-auto text-primary hover:underline inline-flex items-center gap-1" href={c.invoice_url} target="_blank" rel="noreferrer">
          {pago ? 'Comprovante' : 'Abrir fatura'} <ExternalLink size={12} />
        </a>
      )}
    </li>
  );
};

export default MinhaAssociacaoPage;
