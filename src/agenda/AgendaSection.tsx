import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, ImagePlus, Plus, Save, Star, Trash2, Ban, RotateCcw } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { brl } from '../crm/data';
import { Field, useToast } from '../crm/ui';
import { dataLonga, hora } from './data';

interface Linha {
  id: string; titulo: string; descricao: string | null; local: string | null; data_evento: string; votacao_ate: string;
  orcamento: number; imagem_url: string | null; destaque: boolean; status: 'ativo' | 'cancelado';
}
interface Rascunho {
  id?: string; titulo: string; descricao: string; local: string; data: string; votacao: string;
  orcamento: string; imagem_url: string | null; destaque: boolean;
}

/** ISO → valor de <input type="datetime-local"> no horário do navegador. */
const paraInput = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const menosDias = (local: string, dias: number) => {
  const d = new Date(local); d.setDate(d.getDate() - dias); return paraInput(d.toISOString());
};

const vazio = (): Rascunho => ({ titulo: '', descricao: '', local: '', data: '', votacao: '', orcamento: '', imagem_url: null, destaque: false });

/** Configurações › Agenda: admins criam eventos com data, orçamento, imagem, descrição e destaque. */
const AgendaSection: React.FC<{ readOnly: boolean }> = ({ readOnly }) => {
  const toast = useToast();
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const [draft, setDraft] = useState<Rascunho | null>(null);
  const [saving, setSaving] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('agenda_eventos').select('*').order('data_evento', { ascending: false });
    if (error) toast('error', error.message);
    setLinhas((data || []).map((r) => ({ ...r, orcamento: Number(r.orcamento) })) as Linha[]);
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const editar = (l: Linha) => setDraft({
    id: l.id, titulo: l.titulo, descricao: l.descricao || '', local: l.local || '', data: paraInput(l.data_evento),
    votacao: paraInput(l.votacao_ate), orcamento: String(l.orcamento), imagem_url: l.imagem_url, destaque: l.destaque,
  });

  const enviarImagem = async (f: File) => {
    if (!draft) return;
    if (f.size > 5 * 1024 * 1024) { toast('error', 'A imagem passa de 5 MB. Use uma menor.'); return; }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) { toast('error', 'Use uma imagem JPG, PNG ou WebP.'); return; }
    setEnviando(true);
    const ext = f.type === 'image/png' ? 'png' : f.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${crypto.randomUUID()}.${ext}`;
    const { error } = await supabase.storage.from('agenda').upload(path, f, { contentType: f.type, cacheControl: '31536000' });
    setEnviando(false);
    if (error) { toast('error', `Não foi possível enviar a imagem: ${error.message}`); return; }
    const { data } = supabase.storage.from('agenda').getPublicUrl(path);
    setDraft((d) => d && { ...d, imagem_url: data.publicUrl });
  };

  const salvar = async () => {
    if (!draft) return;
    if (!draft.titulo.trim()) { toast('error', 'Dê um título ao evento.'); return; }
    if (!draft.data) { toast('error', 'Informe a data do evento.'); return; }
    const orcamento = Number(String(draft.orcamento).replace(',', '.'));
    if (!(orcamento >= 0) || draft.orcamento === '') { toast('error', 'Informe o orçamento estimado (pode ser zero).'); return; }
    const votacao = draft.votacao || menosDias(draft.data, 7);
    if (new Date(votacao) > new Date(draft.data)) { toast('error', 'O prazo da votação precisa ser antes da data do evento.'); return; }
    setSaving(true);
    const row = {
      titulo: draft.titulo.trim(), descricao: draft.descricao.trim() || null, local: draft.local.trim() || null,
      data_evento: new Date(draft.data).toISOString(), votacao_ate: new Date(votacao).toISOString(),
      orcamento, imagem_url: draft.imagem_url, destaque: draft.destaque,
    };
    const { data: { user } } = await supabase.auth.getUser();
    const { error } = draft.id
      ? await supabase.from('agenda_eventos').update(row).eq('id', draft.id)
      : await supabase.from('agenda_eventos').insert({ ...row, criado_por: user?.id });
    setSaving(false);
    if (error) { toast('error', `Não foi possível salvar o evento: ${error.message}`); return; }
    toast('ok', `Evento "${row.titulo}" salvo.${row.destaque ? ' Ele está em destaque na agenda.' : ''}`);
    setDraft(null);
    load();
  };

  const mudarStatus = async (l: Linha, status: Linha['status']) => {
    if (status === 'cancelado' && !confirm(`Cancelar "${l.titulo}"? Ele sai da agenda e a reserva de orçamento é liberada.`)) return;
    const { error } = await supabase.from('agenda_eventos').update({ status, destaque: status === 'cancelado' ? false : l.destaque }).eq('id', l.id);
    if (error) toast('error', error.message); else { toast('ok', status === 'cancelado' ? 'Evento cancelado.' : 'Evento reativado.'); load(); }
  };

  const excluir = async (l: Linha) => {
    if (!confirm(`Excluir "${l.titulo}" de vez? Os votos dele também são apagados. Para só tirar da agenda, use Cancelar.`)) return;
    const { error } = await supabase.from('agenda_eventos').delete().eq('id', l.id);
    if (error) toast('error', error.message); else { toast('ok', 'Evento excluído.'); load(); }
  };

  const alternarDestaque = async (l: Linha) => {
    const { error } = await supabase.from('agenda_eventos').update({ destaque: !l.destaque }).eq('id', l.id);
    if (error) toast('error', error.message); else { toast('ok', l.destaque ? 'Destaque removido.' : `"${l.titulo}" agora é o destaque da agenda.`); load(); }
  };

  return (
    <section className="panel">
      <header className="flex items-center justify-between gap-3 p-5 border-b border-line">
        <div>
          <h2 className="font-bold">Agenda</h2>
          <p className="text-sm text-fg-2 mt-0.5 max-w-2xl">Eventos e pautas com orçamento. Associados ativos votam até o prazo; com maioria sim o orçamento é aprovado e reservado no saldo. O evento em destaque abre a página da agenda.</p>
        </div>
        {!readOnly && !draft && <button className="btn btn-primary shrink-0" onClick={() => setDraft(vazio())}><Plus size={16} /> Novo evento</button>}
      </header>

      {draft && (
        <div className="p-5 border-b border-line bg-raised/50 grid gap-5 lg:grid-cols-[280px_1fr]">
          <div>
            <span className="label">Imagem do evento</span>
            <button type="button" onClick={() => fileRef.current?.click()} disabled={enviando}
              className="relative w-full aspect-[16/10] rounded-[10px] border border-dashed border-line-strong bg-field overflow-hidden grid place-items-center hover:border-primary transition-colors">
              {draft.imagem_url
                ? <img src={draft.imagem_url} alt="" className="absolute inset-0 size-full object-cover" />
                : <span className="text-center text-sm text-fg-3 px-4"><ImagePlus className="mx-auto mb-2" size={24} />{enviando ? 'Enviando…' : 'Escolher imagem'}<span className="block text-xs mt-1">JPG, PNG ou WebP até 5 MB</span></span>}
            </button>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) enviarImagem(f); e.target.value = ''; }} />
            {draft.imagem_url && (
              <div className="mt-2 flex gap-2">
                <button className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()} disabled={enviando}>{enviando ? 'Enviando…' : 'Trocar'}</button>
                <button className="btn btn-ghost btn-sm" onClick={() => setDraft({ ...draft, imagem_url: null })}>Remover</button>
              </div>
            )}
          </div>

          <div className="grid sm:grid-cols-2 gap-4 content-start">
            <Field label="Título" className="sm:col-span-2"><input className="field" value={draft.titulo} onChange={(e) => setDraft({ ...draft, titulo: e.target.value })} placeholder="Ex.: Encontro dos integradores com a Cosern" autoFocus /></Field>
            <Field label="Data e hora do evento">
              <input className="field tabular-nums" type="datetime-local" value={draft.data}
                onChange={(e) => setDraft({ ...draft, data: e.target.value, votacao: draft.votacao || (e.target.value ? menosDias(e.target.value, 7) : '') })} />
            </Field>
            <Field label="Votação até" hint="Depois deste prazo o resultado vale. Padrão: 7 dias antes.">
              <input className="field tabular-nums" type="datetime-local" value={draft.votacao} max={draft.data || undefined} onChange={(e) => setDraft({ ...draft, votacao: e.target.value })} />
            </Field>
            <Field label="Orçamento estimado (R$)">
              <input className="field tabular-nums" inputMode="decimal" value={draft.orcamento} onChange={(e) => setDraft({ ...draft, orcamento: e.target.value })} placeholder="0,00" />
            </Field>
            <Field label="Local"><input className="field" value={draft.local} onChange={(e) => setDraft({ ...draft, local: e.target.value })} placeholder="Ex.: Sede da FIERN, Natal" /></Field>
            <Field label="Descrição" className="sm:col-span-2">
              <textarea className="field min-h-[120px]" value={draft.descricao} onChange={(e) => setDraft({ ...draft, descricao: e.target.value })} placeholder="Pauta, objetivo e o que o orçamento cobre" />
            </Field>
            <label className="sm:col-span-2 flex items-center justify-between gap-4 rounded-[10px] bg-field border border-line px-4 h-14 cursor-pointer">
              <span>
                <span className="flex items-center gap-1.5 text-sm font-semibold"><Star size={14} className="text-warn fill-current" /> Evento destaque</span>
                <span className="block text-xs text-fg-3">Aparece no topo da agenda para atrair votos. Marcar este tira o destaque do anterior.</span>
              </span>
              <input type="checkbox" role="switch" className="accent-[#2F8CFF] size-5" checked={draft.destaque} onChange={(e) => setDraft({ ...draft, destaque: e.target.checked })} />
            </label>
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button className="btn btn-ghost" onClick={() => setDraft(null)}>Cancelar</button>
              <button className="btn btn-primary" onClick={salvar} disabled={saving || enviando}><Save size={16} /> {saving ? 'Salvando…' : 'Salvar evento'}</button>
            </div>
          </div>
        </div>
      )}

      {linhas === null ? (
        <div className="p-5 space-y-3">{[0, 1].map((i) => <div key={i} className="skeleton h-16" />)}</div>
      ) : linhas.length === 0 && !draft ? (
        <div className="p-10 text-center">
          <CalendarDays className="mx-auto text-fg-3" size={24} />
          <p className="mt-3 font-semibold">Nenhum evento na agenda</p>
          <p className="text-sm text-fg-2 mt-1">Crie o primeiro evento para os associados votarem.</p>
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {linhas.map((l) => (
            <li key={l.id} className={`p-4 md:px-5 flex flex-wrap items-center gap-4 ${l.status === 'cancelado' ? 'opacity-60' : ''}`}>
              {l.imagem_url
                ? <img src={l.imagem_url} alt="" className="w-20 h-14 rounded-[10px] object-cover border border-line" />
                : <div className="w-20 h-14 rounded-[10px] bg-field border border-line grid place-items-center"><CalendarDays size={18} className="text-fg-3" /></div>}
              <div className="flex-1 min-w-[200px]">
                <p className="font-semibold flex flex-wrap items-center gap-2">
                  {l.titulo}
                  {l.destaque && <span className="inline-flex items-center gap-1 text-xs font-semibold text-fg-2"><Star size={12} className="text-warn fill-current" />Destaque</span>}
                  {l.status === 'cancelado' && <span className="chip text-fg-3">Cancelado</span>}
                </p>
                <p className="text-xs text-fg-3 mt-0.5 capitalize">{dataLonga(l.data_evento)} · {hora(l.data_evento)}{l.local ? ` · ${l.local}` : ''}</p>
              </div>
              <p className="text-lg font-extrabold tabular-nums">{brl(l.orcamento)}</p>
              {!readOnly && (
                <div className="flex gap-1">
                  {l.status === 'ativo' && (
                    <button className="btn btn-ghost btn-sm !px-2" onClick={() => alternarDestaque(l)} aria-label={l.destaque ? 'Tirar destaque' : 'Marcar como destaque'} title={l.destaque ? 'Tirar destaque' : 'Marcar como destaque'}>
                      <Star size={15} className={l.destaque ? 'text-warn fill-current' : ''} />
                    </button>
                  )}
                  <button className="btn btn-secondary btn-sm" onClick={() => editar(l)}>Editar</button>
                  {l.status === 'ativo'
                    ? <button className="btn btn-ghost btn-sm !px-2" onClick={() => mudarStatus(l, 'cancelado')} aria-label={`Cancelar ${l.titulo}`} title="Cancelar evento"><Ban size={15} /></button>
                    : <button className="btn btn-ghost btn-sm !px-2" onClick={() => mudarStatus(l, 'ativo')} aria-label={`Reativar ${l.titulo}`} title="Reativar"><RotateCcw size={15} /></button>}
                  <button className="btn btn-ghost btn-sm !px-2" onClick={() => excluir(l)} aria-label={`Excluir ${l.titulo}`} title="Excluir"><Trash2 size={15} /></button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export default AgendaSection;
