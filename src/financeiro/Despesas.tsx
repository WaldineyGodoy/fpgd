import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Banknote, QrCode, RefreshCw, Send, Undo2, Zap } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { brl, callFn, dataBR } from '../crm/data';
import { Field, useToast } from '../crm/ui';
import Sheet, { useSheetBehavior } from '../crm/Sheet';
import { useSession } from '../components/AppLayout';
import type { Saldo } from '../agenda/data';

export interface Despesa {
  id: string; tipo: 'avulsa' | 'pix'; descricao: string; categoria: string | null; valor: number; data_pagamento: string;
  evento_id: string | null; status: 'pago' | 'pendente' | 'falhou' | 'cancelado'; pix_destino: string | null;
  asaas_status: string | null; asaas_ambiente: string | null; observacao: string | null; created_at: string;
  agenda_eventos?: { titulo: string } | null;
}

const CATEGORIAS = ['Evento', 'Administrativo', 'Jurídico', 'Comunicação', 'Viagem e deslocamento', 'Taxas e tarifas', 'Outros'];
const SITUACAO: Record<Despesa['status'], { label: string; cls: string }> = {
  pago: { label: 'Pago', cls: 'text-ok' },
  pendente: { label: 'Em processamento', cls: 'text-warn' },
  falhou: { label: 'Falhou', cls: 'text-danger-text' },
  cancelado: { label: 'Estornado', cls: 'text-fg-3' },
};
const TIPOS_CHAVE: [string, string][] = [['CNPJ', 'CNPJ'], ['CPF', 'CPF'], ['EMAIL', 'E-mail'], ['PHONE', 'Telefone'], ['EVP', 'Chave aleatória']];

async function carregarSaldo(): Promise<Saldo | null> {
  const { data, error } = await supabase.rpc('saldo_associacao');
  if (error) return null;
  const s = data as Record<string, unknown>;
  return { receitas: Number(s.receitas), despesas: Number(s.despesas), saldo: Number(s.saldo), reservado: Number(s.reservado), disponivel: Number(s.disponivel) };
}

/** Lista de despesas da associação, com o saldo depois delas. */
export const DespesasPanel: React.FC<{ versao: number }> = ({ versao }) => {
  const toast = useToast();
  const { financeiro } = useSession();
  const [rows, setRows] = useState<Despesa[] | null>(null);
  const [saldo, setSaldo] = useState<Saldo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [{ data, error }, s] = await Promise.all([
      supabase.from('despesas').select('*, agenda_eventos(titulo)').order('data_pagamento', { ascending: false }).order('created_at', { ascending: false }).limit(500),
      carregarSaldo(),
    ]);
    if (error) toast('error', `Não foi possível carregar as despesas: ${error.message}`);
    setRows(((data || []) as Despesa[]).map((d) => ({ ...d, valor: Number(d.valor) })));
    setSaldo(s);
  }, [toast]);
  useEffect(() => { load(); }, [load, versao]);

  const atualizar = async (d: Despesa) => {
    setBusy(d.id);
    try { const r = await callFn<{ status_label: string }>('crm-despesas', { action: 'pix_atualizar', despesa_id: d.id }); toast('ok', `Pix ${r.status_label}.`); await load(); }
    catch (e) { toast('error', (e as Error).message); }
    setBusy(null);
  };
  const estornar = async (d: Despesa) => {
    if (!confirm(`Estornar a despesa "${d.descricao}" de ${brl(d.valor)}? O valor volta para o saldo da associação.`)) return;
    setBusy(d.id);
    const { error } = await supabase.from('despesas').update({ status: 'cancelado', updated_at: new Date().toISOString() }).eq('id', d.id);
    setBusy(null);
    if (error) toast('error', error.message); else { toast('ok', 'Despesa estornada.'); load(); }
  };

  return (
    <section className="panel mt-6" aria-label="Despesas">
      <header className="p-5 border-b border-line flex flex-col md:flex-row md:items-end gap-4">
        <div className="flex-1">
          <h2 className="font-bold">Despesas da associação</h2>
          <p className="text-sm text-fg-2 mt-0.5 max-w-2xl">Saem do saldo das contribuições. Despesas vinculadas a um evento aprovado consomem a reserva dele.</p>
        </div>
        <dl className="flex gap-6 text-sm">
          <div><dt className="text-xs text-fg-3">Saldo da associação</dt><dd className="font-extrabold tabular-nums text-lg">{saldo ? brl(saldo.saldo) : '…'}</dd></div>
          <div><dt className="text-xs text-fg-3">Reservado na agenda</dt><dd className="font-extrabold tabular-nums text-lg text-fg-2">{saldo ? brl(saldo.reservado) : '…'}</dd></div>
          <div><dt className="text-xs text-fg-3">Disponível</dt><dd className="font-extrabold tabular-nums text-lg">{saldo ? brl(saldo.disponivel) : '…'}</dd></div>
        </dl>
      </header>
      {rows === null ? <div className="p-5 space-y-3">{[0, 1].map((i) => <div key={i} className="skeleton h-12" />)}</div> : rows.length === 0 ? (
        <p className="p-10 text-center text-sm text-fg-3">Nenhuma despesa lançada.{financeiro ? ' Use “Lançar despesa” para registrar um gasto ou pagar por Pix.' : ''}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-fg-3 border-b border-line">
                <th className="font-semibold px-4 py-3">Data</th>
                <th className="font-semibold px-4 py-3">Despesa</th>
                <th className="font-semibold px-4 py-3">Pagamento</th>
                <th className="font-semibold px-4 py-3 text-right">Valor</th>
                <th className="font-semibold px-4 py-3">Situação</th>
                <th className="px-4 py-3"><span className="sr-only">Ações</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => {
                const s = SITUACAO[d.status];
                return (
                  <tr key={d.id} className={`border-b border-line last:border-0 ${d.status === 'cancelado' || d.status === 'falhou' ? 'text-fg-3' : ''}`}>
                    <td className="px-4 py-3.5 tabular-nums whitespace-nowrap">{dataBR(d.data_pagamento)}</td>
                    <td className="px-4 py-3.5 min-w-[220px]">
                      <p className="font-semibold text-fg">{d.descricao}</p>
                      <p className="text-xs text-fg-3 mt-0.5">{[d.categoria, d.agenda_eventos?.titulo && `Evento: ${d.agenda_eventos.titulo}`].filter(Boolean).join(' · ') || '—'}</p>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="inline-flex items-center gap-1.5 font-semibold">{d.tipo === 'pix' ? <Zap size={14} className="text-cyan" /> : <Banknote size={14} className="text-fg-3" />}{d.tipo === 'pix' ? 'Pix · Asaas' : 'Avulsa'}</span>
                      {d.pix_destino && <p className="text-xs text-fg-3 mt-0.5 truncate max-w-[240px]">{d.pix_destino}</p>}
                      {d.asaas_ambiente === 'sandbox' && <span className="chip text-fg-3 mt-1">Sandbox</span>}
                    </td>
                    <td className="px-4 py-3.5 text-right font-bold tabular-nums whitespace-nowrap">{brl(d.valor)}</td>
                    <td className="px-4 py-3.5"><span className={`chip ${s.cls}`}><span className="size-1.5 rounded-full bg-current" />{s.label}</span></td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap">
                      {financeiro && d.tipo === 'pix' && d.status === 'pendente' && (
                        <button className="btn btn-ghost btn-sm" onClick={() => atualizar(d)} disabled={busy === d.id}><RefreshCw size={14} className={busy === d.id ? 'animate-spin' : ''} /> Atualizar</button>
                      )}
                      {financeiro && d.tipo === 'avulsa' && d.status === 'pago' && (
                        <button className="btn btn-ghost btn-sm" onClick={() => estornar(d)} disabled={busy === d.id}><Undo2 size={14} /> Estornar</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

interface Pix { modo: 'chave' | 'qrcode'; tipo_chave: string; chave: string; payload: string; recebedor: string | null; documento: string | null; valorFixo: boolean }

/** Folha "Lançar despesa": avulsa (já paga) ou Pix pela conta Asaas, com revisão antes de enviar. */
export const LancarDespesa: React.FC<{ onClose: () => void; onSaved: () => void }> = ({ onClose, onSaved }) => {
  const toast = useToast();
  const { role } = useSession();
  const ref = useRef<HTMLDivElement>(null);
  useSheetBehavior(ref, onClose);
  const [tipo, setTipo] = useState<'avulsa' | 'pix'>('avulsa');
  const [f, setF] = useState({ descricao: '', valor: '', categoria: '', evento_id: '', data: new Date().toLocaleDateString('en-CA'), observacao: '' });
  const [pix, setPix] = useState<Pix>({ modo: 'chave', tipo_chave: 'CNPJ', chave: '', payload: '', recebedor: null, documento: null, valorFixo: false });
  const [sandbox, setSandbox] = useState(false);
  const [eventos, setEventos] = useState<{ id: string; titulo: string; data_evento: string }[]>([]);
  const [saldo, setSaldo] = useState<Saldo | null>(null);
  const [revisar, setRevisar] = useState(false);
  const [busy, setBusy] = useState<'ler' | 'salvar' | null>(null);

  useEffect(() => {
    supabase.from('agenda_eventos').select('id, titulo, data_evento').eq('status', 'ativo').order('data_evento', { ascending: false }).limit(50)
      .then(({ data }) => setEventos(data || []));
    carregarSaldo().then(setSaldo);
  }, []);

  // aceita "1.234,56" e "1234.56"
  const valor = Math.round((String(f.valor).includes(',') ? Number(String(f.valor).replace(/\./g, '').replace(',', '.')) : Number(f.valor)) * 100) / 100 || 0;
  const passaDisponivel = saldo && valor > saldo.disponivel;

  const lerCodigo = async () => {
    setBusy('ler');
    try {
      const r = await callFn<{ valor: number | null; recebedor: string | null; documento: string | null; valor_editavel: boolean }>('crm-despesas', { action: 'pix_decodificar', payload: pix.payload, sandbox });
      setPix((p) => ({ ...p, recebedor: r.recebedor, documento: r.documento, valorFixo: r.valor != null && !r.valor_editavel }));
      if (r.valor != null) setF((x) => ({ ...x, valor: String(r.valor).replace('.', ',') }));
      toast('ok', r.recebedor ? `Código lido: ${r.recebedor}.` : 'Código lido.');
    } catch (e) { toast('error', (e as Error).message); }
    setBusy(null);
  };

  const validar = () => {
    if (!f.descricao.trim()) return 'Descreva a despesa.';
    if (!(valor > 0)) return 'Informe o valor.';
    if (tipo === 'pix' && pix.modo === 'chave' && !pix.chave.trim()) return 'Informe a chave Pix de quem recebe.';
    if (tipo === 'pix' && pix.modo === 'qrcode' && !pix.payload.trim()) return 'Cole o código Pix copia e cola.';
    return null;
  };

  const salvarAvulsa = async () => {
    const erro = validar(); if (erro) { toast('error', erro); return; }
    setBusy('salvar');
    const { data: { user } } = await supabase.auth.getUser();
    const { error } = await supabase.from('despesas').insert({
      tipo: 'avulsa', descricao: f.descricao.trim(), categoria: f.categoria || null, valor, data_pagamento: f.data,
      evento_id: f.evento_id || null, observacao: f.observacao.trim() || null, status: 'pago', lancado_por: user?.id,
    });
    setBusy(null);
    if (error) { toast('error', `Não foi possível lançar: ${error.message}`); return; }
    toast('ok', `Despesa de ${brl(valor)} lançada e abatida do saldo.`);
    onSaved();
  };

  const enviarPix = async () => {
    setBusy('salvar');
    try {
      const r = await callFn<{ status_label: string }>('crm-despesas', {
        action: 'pix_enviar', modo: pix.modo, valor, descricao: f.descricao.trim(), categoria: f.categoria || null, evento_id: f.evento_id || null,
        tipo_chave: pix.tipo_chave, chave: pix.chave, payload: pix.payload, recebedor: pix.recebedor, sandbox,
      });
      toast('ok', `Pix de ${brl(valor)} enviado ao Asaas: ${r.status_label}.`);
      onSaved();
    } catch (e) { toast('error', (e as Error).message); setRevisar(false); }
    setBusy(null);
  };

  const destino = pix.modo === 'chave'
    ? `${TIPOS_CHAVE.find(([k]) => k === pix.tipo_chave)?.[1]} ${pix.chave.trim()}`
    : pix.recebedor ? `${pix.recebedor}${pix.documento ? ` (${pix.documento})` : ''}` : 'Recebedor do QR Code';

  return (
    <Sheet title="Lançar despesa" panelRef={ref} onClose={onClose}
      subtitle={saldo ? <>Disponível para novas despesas: <b className="text-fg-2 tabular-nums">{brl(saldo.disponivel)}</b> · saldo {brl(saldo.saldo)}</> : 'Carregando saldo…'}>
      <div className="flex-1 overflow-y-auto">
        {revisar ? (
          <div className="p-6 space-y-5">
            <div className="rounded-[16px] border border-line p-5">
              <p className="text-sm text-fg-2">Você vai enviar</p>
              <p className="text-3xl font-extrabold tabular-nums mt-1">{brl(valor)}</p>
              <dl className="mt-4 grid grid-cols-[120px_1fr] gap-y-2 text-sm">
                <dt className="text-fg-3">Para</dt><dd className="font-semibold break-all">{destino}</dd>
                <dt className="text-fg-3">Despesa</dt><dd>{f.descricao}</dd>
                {f.evento_id && <><dt className="text-fg-3">Evento</dt><dd>{eventos.find((e) => e.id === f.evento_id)?.titulo}</dd></>}
                <dt className="text-fg-3">Conta</dt><dd>Asaas da FPGD · {sandbox ? 'sandbox (teste, sem dinheiro real)' : 'produção'}</dd>
              </dl>
            </div>
            <p className="flex gap-2.5 text-sm text-fg-2 rounded-[10px] bg-[rgb(255_164_58/.08)] border border-[rgb(255_164_58/.3)] p-3.5">
              <AlertTriangle size={18} className="text-warn shrink-0 mt-0.5" />
              <span>Confira o destino. Depois de concluído, um Pix não pode ser desfeito pelo sistema. Se a conta Asaas exigir autorização de transferências, aprove no app ou no painel do Asaas.</span>
            </p>
          </div>
        ) : (
          <div className="p-6 space-y-5">
            <div className="inline-flex p-1 rounded-[10px] bg-field border border-line" role="tablist" aria-label="Tipo de despesa">
              {([['avulsa', 'Avulsa', Banknote], ['pix', 'Pix via Asaas', Zap]] as const).map(([id, label, Icon]) => (
                <button key={id} role="tab" aria-selected={tipo === id} onClick={() => setTipo(id)}
                  className={`h-8 px-3 rounded-[7px] inline-flex items-center gap-1.5 text-sm font-semibold transition-colors ${tipo === id ? 'bg-raised text-fg shadow-[0_1px_2px_rgb(0_0_0/.4)]' : 'text-fg-3 hover:text-fg-2'}`}>
                  <Icon size={14} /> {label}
                </button>
              ))}
            </div>
            <p className="text-sm text-fg-2 -mt-2">{tipo === 'avulsa' ? 'Registra um gasto já pago por fora (dinheiro, cartão, transferência) e abate do saldo.' : 'Paga agora pela conta Asaas da FPGD e registra a despesa com o status do Pix.'}</p>

            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Descrição" className="sm:col-span-2"><input className="field" value={f.descricao} onChange={(e) => setF({ ...f, descricao: e.target.value })} placeholder="Ex.: Aluguel do auditório para o encontro" autoFocus /></Field>
              <Field label="Valor (R$)" hint={pix.valorFixo && tipo === 'pix' ? 'Valor definido pelo QR Code.' : undefined}>
                <input className="field tabular-nums" inputMode="decimal" value={f.valor} disabled={tipo === 'pix' && pix.valorFixo} onChange={(e) => setF({ ...f, valor: e.target.value })} placeholder="0,00" />
              </Field>
              <Field label="Categoria">
                <select className="field" value={f.categoria} onChange={(e) => setF({ ...f, categoria: e.target.value })}>
                  <option value="">Sem categoria</option>
                  {CATEGORIAS.map((c) => <option key={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="Evento da agenda" hint="Opcional. Consome a reserva do evento aprovado." className={tipo === 'avulsa' ? '' : 'sm:col-span-2'}>
                <select className="field" value={f.evento_id} onChange={(e) => setF({ ...f, evento_id: e.target.value })}>
                  <option value="">Nenhum</option>
                  {eventos.map((e) => <option key={e.id} value={e.id}>{e.titulo} · {dataBR(e.data_evento)}</option>)}
                </select>
              </Field>
              {tipo === 'avulsa' && (
                <Field label="Data do pagamento"><input className="field tabular-nums" type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} /></Field>
              )}
              {tipo === 'avulsa' && (
                <Field label="Observação" className="sm:col-span-2"><input className="field" value={f.observacao} onChange={(e) => setF({ ...f, observacao: e.target.value })} placeholder="Forma de pagamento, nota fiscal, quem pagou" /></Field>
              )}
            </div>

            {tipo === 'pix' && (
              <div className="rounded-[16px] border border-line p-5 space-y-4">
                <div className="flex gap-4 text-sm">
                  {([['chave', 'Chave Pix', Send], ['qrcode', 'Copia e cola / QR Code', QrCode]] as const).map(([id, label, Icon]) => (
                    <label key={id} className={`inline-flex items-center gap-2 cursor-pointer font-semibold ${pix.modo === id ? 'text-fg' : 'text-fg-3'}`}>
                      <input type="radio" name="modo-pix" className="accent-[#2F8CFF]" checked={pix.modo === id} onChange={() => setPix({ ...pix, modo: id, valorFixo: false })} />
                      <Icon size={15} /> {label}
                    </label>
                  ))}
                </div>
                {pix.modo === 'chave' ? (
                  <div className="grid sm:grid-cols-[160px_1fr] gap-3">
                    <Field label="Tipo da chave">
                      <select className="field" value={pix.tipo_chave} onChange={(e) => setPix({ ...pix, tipo_chave: e.target.value })}>
                        {TIPOS_CHAVE.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </Field>
                    <Field label="Chave de quem recebe"><input className="field" value={pix.chave} onChange={(e) => setPix({ ...pix, chave: e.target.value })} placeholder={pix.tipo_chave === 'EMAIL' ? 'financeiro@fornecedor.com.br' : pix.tipo_chave === 'PHONE' ? '(84) 99999-0000' : ''} /></Field>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <Field label="Código Pix copia e cola">
                      <textarea className="field min-h-[88px] font-mono text-xs break-all" value={pix.payload} onChange={(e) => setPix({ ...pix, payload: e.target.value, recebedor: null, documento: null, valorFixo: false })} placeholder="00020126…" />
                    </Field>
                    <div className="flex items-center gap-3">
                      <button className="btn btn-secondary btn-sm" onClick={lerCodigo} disabled={!pix.payload.trim() || busy === 'ler'}><QrCode size={14} /> {busy === 'ler' ? 'Lendo…' : 'Ler código'}</button>
                      {pix.recebedor && <span className="text-sm text-fg-2">Recebedor: <b className="text-fg">{pix.recebedor}</b></span>}
                    </div>
                  </div>
                )}
                {role === 'superadmin' && (
                  <label className="flex items-center gap-2 text-xs text-fg-2 cursor-pointer">
                    <input type="checkbox" className="accent-[#2F8CFF]" checked={sandbox} onChange={(e) => setSandbox(e.target.checked)} />
                    Testar no sandbox do Asaas (sem dinheiro real; não entra no saldo)
                  </label>
                )}
              </div>
            )}

            {passaDisponivel && (
              <p className="flex gap-2.5 text-sm text-fg-2 rounded-[10px] bg-[rgb(255_164_58/.08)] border border-[rgb(255_164_58/.3)] p-3.5">
                <AlertTriangle size={18} className="text-warn shrink-0 mt-0.5" />
                <span>O valor passa do saldo disponível ({brl(saldo!.disponivel)}).{f.evento_id ? ' Se o evento estiver aprovado, a despesa usa a reserva dele.' : ' A diferença sai das reservas de pautas aprovadas.'}</span>
              </p>
            )}
          </div>
        )}
      </div>
      <footer className="p-4 border-t border-line flex justify-end gap-2">
        {revisar
          ? <>
            <button className="btn btn-ghost mr-auto" onClick={() => setRevisar(false)} disabled={busy === 'salvar'}><ArrowLeft size={16} /> Voltar</button>
            <button className="btn btn-primary" onClick={enviarPix} disabled={busy === 'salvar'}><Send size={16} /> {busy === 'salvar' ? 'Enviando…' : `Confirmar Pix de ${brl(valor)}`}</button>
          </>
          : <>
            <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
            {tipo === 'avulsa'
              ? <button className="btn btn-primary" onClick={salvarAvulsa} disabled={busy === 'salvar'}>{busy === 'salvar' ? 'Lançando…' : 'Lançar despesa'}</button>
              : <button className="btn btn-primary" onClick={() => { const erro = validar(); if (erro) toast('error', erro); else setRevisar(true); }}>Revisar Pix</button>}
          </>}
      </footer>
    </Sheet>
  );
};
