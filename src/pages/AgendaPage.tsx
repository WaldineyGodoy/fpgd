import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronLeft, ChevronRight, MapPin, Star, ThumbsDown, ThumbsUp, Vote, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { brl } from '../crm/data';
import { PageHeader, useToast } from '../crm/ui';
import Sheet, { useSheetBehavior } from '../crm/Sheet';
import { useSession } from '../components/AppLayout';
import {
  RESULTADO, carregarPainel, cobertura, dataCurta, dataLonga, diaKey, hora, prazoVotacao, votar,
  type EventoAgenda, type Painel,
} from '../agenda/data';

const SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const mesNome = (d: Date) => d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
const hojeKey = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Fortaleza' });

const AgendaPage: React.FC = () => {
  const toast = useToast();
  const { canManage } = useSession();
  const [painel, setPainel] = useState<Painel | null>(null);
  const [erro, setErro] = useState('');
  const [mes, setMes] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [aberto, setAberto] = useState<string | null>(null);
  const [votando, setVotando] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setPainel(await carregarPainel()); setErro(''); }
    catch (e) { setErro((e as Error).message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const onVotar = async (e: EventoAgenda, voto: boolean) => {
    setVotando(e.id);
    try {
      await votar(e.id, voto);
      toast('ok', voto ? `Voto registrado: manter "${e.titulo}".` : `Voto registrado: não manter "${e.titulo}".`);
      await load();
    } catch (err) { toast('error', (err as Error).message); }
    setVotando(null);
  };

  const eventos = painel?.eventos || [];
  const destaque = eventos.find((e) => e.destaque) || null;
  const doMes = useMemo(() => {
    const y = mes.getFullYear(), m = mes.getMonth();
    return eventos
      .filter((e) => { const [ey, em] = diaKey(e.data_evento).split('-').map(Number); return ey === y && em === m + 1; })
      .sort((a, b) => a.data_evento.localeCompare(b.data_evento));
  }, [eventos, mes]);
  const evAberto = eventos.find((e) => e.id === aberto) || null;

  return (
    <div>
      <PageHeader title="Pauta e agenda"
        description="Eventos e pautas da Frente com o orçamento de cada um. Associados ativos votam se a pauta segue com a data e o orçamento propostos; a maioria aprova e o orçamento fica reservado no saldo." />

      {erro && <div className="panel p-4 mb-5 text-sm">Não foi possível carregar a agenda: {erro}</div>}

      <SaldoFaixa painel={painel} />

      {destaque && painel && (
        <Hero e={destaque} painel={painel} votando={votando === destaque.id} onVotar={(v) => onVotar(destaque, v)} onAbrir={() => setAberto(destaque.id)} />
      )}

      <div className="mt-6 grid xl:grid-cols-[minmax(0,1fr)_380px] gap-6 items-start">
        <section className="panel min-w-0" aria-label="Calendário do mês">
          <header className="flex items-center gap-2 p-4 md:px-5 border-b border-line">
            <h2 className="font-bold text-lg capitalize mr-auto">{mesNome(mes)}</h2>
            <button className="btn btn-secondary btn-sm" onClick={() => { const d = new Date(); setMes(new Date(d.getFullYear(), d.getMonth(), 1)); }}>Hoje</button>
            <button className="btn btn-ghost btn-sm !px-2" aria-label="Mês anterior" onClick={() => setMes(new Date(mes.getFullYear(), mes.getMonth() - 1, 1))}><ChevronLeft size={18} /></button>
            <button className="btn btn-ghost btn-sm !px-2" aria-label="Próximo mês" onClick={() => setMes(new Date(mes.getFullYear(), mes.getMonth() + 1, 1))}><ChevronRight size={18} /></button>
          </header>
          {painel === null && !erro ? <div className="p-5"><div className="skeleton h-[420px]" /></div> : (
            <Calendario mes={mes} eventos={doMes} onAbrir={setAberto} />
          )}
        </section>

        <section aria-label="Eventos do mês" className="min-w-0">
          <h2 className="font-bold mb-3 flex items-baseline gap-2">
            Eventos de <span className="capitalize">{mes.toLocaleDateString('pt-BR', { month: 'long' })}</span>
            <span className="text-xs font-semibold text-fg-3 tabular-nums">{doMes.length}</span>
          </h2>
          {painel === null && !erro ? (
            <div className="space-y-3">{[0, 1].map((i) => <div key={i} className="skeleton h-64" />)}</div>
          ) : doMes.length === 0 ? (
            <div className="rounded-[16px] border border-dashed border-line p-8 text-center">
              <CalendarDays className="mx-auto text-fg-3" size={24} />
              <p className="mt-3 font-semibold">Nenhum evento neste mês</p>
              <p className="text-sm text-fg-2 mt-1">
                {canManage ? <>Crie eventos em <Link className="text-primary hover:underline" to="/crm/configuracoes?secao=agenda">Configurações › Agenda</Link>.</> : 'Quando a diretoria publicar uma pauta, ela aparece aqui.'}
              </p>
            </div>
          ) : (
            <ul className="space-y-3">
              {doMes.map((e) => <li key={e.id}><EventoCard e={e} disponivel={painel!.saldo.disponivel} onAbrir={() => setAberto(e.id)} /></li>)}
            </ul>
          )}
        </section>
      </div>

      {evAberto && painel && (
        <EventoSheet e={evAberto} painel={painel} votando={votando === evAberto.id}
          onVotar={(v) => onVotar(evAberto, v)} onClose={() => setAberto(null)} />
      )}
    </div>
  );
};

// ---------- Saldo ----------
const SaldoFaixa: React.FC<{ painel: Painel | null }> = ({ painel }) => {
  const s = painel?.saldo;
  const itens = [
    { label: 'Saldo da associação', valor: s?.saldo, nota: s ? `${brl(s.receitas)} em contribuições, ${brl(s.despesas)} em despesas` : '' },
    { label: 'Reservado em pautas aprovadas', valor: s?.reservado, nota: 'Orçamento aprovado que ainda não foi gasto' },
    { label: 'Saldo disponível', valor: s?.disponivel, nota: 'Livre de reservas, para novas pautas', forte: true },
  ];
  return (
    <div className="panel overflow-hidden grid sm:grid-cols-3 gap-px bg-line">
      {itens.map((i) => (
        <div key={i.label} className="bg-panel p-4 md:px-5">
          <p className="text-xs font-semibold text-fg-3">{i.label}</p>
          {i.valor === undefined ? <div className="skeleton h-7 w-32 mt-1.5" /> : (
            <p className={`mt-1 text-2xl font-extrabold tabular-nums tracking-tight ${i.forte ? 'text-fg' : 'text-fg-2'}`}>{brl(i.valor)}</p>
          )}
          <p className="mt-0.5 text-xs text-fg-3">{i.nota}</p>
        </div>
      ))}
    </div>
  );
};

// ---------- Peças compartilhadas ----------
const ResultadoChip: React.FC<{ e: EventoAgenda }> = ({ e }) => {
  const r = RESULTADO[e.resultado];
  return <span className={`chip ${r.cls}`}><span className="size-1.5 rounded-full bg-current" />{r.label}</span>;
};

const Imagem: React.FC<{ e: EventoAgenda; className?: string }> = ({ e, className = '' }) => (
  e.imagem_url
    ? <img src={e.imagem_url} alt="" className={`object-cover ${className}`} loading="lazy" />
    : <div className={`bg-field grid place-items-center ${className}`}><CalendarDays className="text-fg-3" size={28} /></div>
);

/** Orçamento, saldo disponível e meta de arrecadação, com a barra de cobertura. */
const Orcamento: React.FC<{ e: EventoAgenda; disponivel: number; compacto?: boolean }> = ({ e, disponivel, compacto }) => {
  const pct = cobertura(e);
  const reprovado = e.resultado === 'reprovado';
  return (
    <div>
      <dl className={`grid grid-cols-3 gap-3 ${compacto ? 'text-xs' : 'text-sm'}`}>
        <div><dt className="text-fg-3 text-xs">Orçamento</dt><dd className="font-bold tabular-nums mt-0.5">{brl(e.orcamento)}</dd></div>
        <div><dt className="text-fg-3 text-xs">Disponível</dt><dd className="font-bold tabular-nums mt-0.5 text-fg-2">{brl(disponivel)}</dd></div>
        <div>
          <dt className="text-fg-3 text-xs">Meta de arrecadação</dt>
          <dd className={`font-bold tabular-nums mt-0.5 ${reprovado ? 'text-fg-3' : e.meta > 0 ? 'text-warn' : 'text-ok'}`}>
            {reprovado ? '—' : e.meta > 0 ? brl(e.meta) : 'Coberto'}
          </dd>
        </div>
      </dl>
      {!reprovado && (
        <div className="mt-3">
          <div className="h-2 rounded-full bg-raised overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Orçamento coberto">
            <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-fg-3 tabular-nums">{pct}% do orçamento coberto{e.gasto > 0 ? ` · ${brl(e.gasto)} já gastos` : ''}</p>
        </div>
      )}
    </div>
  );
};

const Placar: React.FC<{ e: EventoAgenda }> = ({ e }) => {
  const total = e.peso_sim + e.peso_nao;
  const sim = total ? Math.round((e.peso_sim / total) * 100) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-bold tabular-nums text-ok">Sim {e.peso_sim}</span>
        <span className="text-xs text-fg-3 tabular-nums">{e.votos} {e.votos === 1 ? 'empresa votou' : 'empresas votaram'}</span>
        <span className="font-bold tabular-nums text-danger-text">Não {e.peso_nao}</span>
      </div>
      <div className="mt-2 h-2 rounded-full bg-raised overflow-hidden flex" aria-hidden>
        {total > 0 && <>
          <div className="h-full bg-ok transition-[width] duration-500" style={{ width: `${sim}%` }} />
          <div className="h-full bg-danger flex-1" />
        </>}
      </div>
      <p className="mt-1.5 text-xs text-fg-3">Placar ponderado: associado vale 1, Diretoria vale 3.</p>
    </div>
  );
};

const VotoControle: React.FC<{ e: EventoAgenda; painel: Painel; votando: boolean; onVotar: (v: boolean) => void }> = ({ e, painel, votando, onVotar }) => {
  if (e.resultado !== 'em_votacao') {
    return (
      <p className="text-sm text-fg-2">
        {prazoVotacao(e.votacao_ate)}. {e.resultado === 'aprovado' ? 'A maioria votou sim e o orçamento está reservado no saldo.' : 'A maioria não aprovou o orçamento.'}
        {e.meu_voto !== null && <> Sua empresa votou <b className="text-fg">{e.meu_voto ? 'sim' : 'não'}</b>.</>}
      </p>
    );
  }
  if (!painel.eu.pode_votar) {
    return <p className="text-sm text-fg-2">Só associados ativos votam. Você pode acompanhar a pauta e o placar.</p>;
  }
  const opcao = (v: boolean) => {
    const sel = e.meu_voto === v;
    const Icon = v ? ThumbsUp : ThumbsDown;
    return (
      <button type="button" onClick={() => onVotar(v)} disabled={votando || sel} aria-pressed={sel}
        className={`btn flex-1 border ${sel
          ? (v ? 'border-ok text-ok bg-[rgb(43_217_159/.1)]' : 'border-danger text-danger-text bg-[rgb(242_98_110/.1)]') + ' disabled:opacity-100 disabled:cursor-default'
          : 'btn-secondary'}`}>
        {sel ? <Check size={16} /> : <Icon size={16} />} {v ? 'Sim, manter' : 'Não manter'}
      </button>
    );
  };
  return (
    <div>
      <div className="flex gap-2">{opcao(true)}{opcao(false)}</div>
      <p className="mt-2 text-xs text-fg-3">
        {e.meu_voto === null ? 'Você ainda não votou.' : 'Você pode trocar o voto até o prazo.'} Seu voto vale <b className="text-fg-2 tabular-nums">{painel.eu.peso}</b>{painel.eu.diretoria ? ' (Diretoria)' : ''}. {prazoVotacao(e.votacao_ate)}.
      </p>
    </div>
  );
};

// ---------- Hero do destaque ----------
const Hero: React.FC<{ e: EventoAgenda; painel: Painel; votando: boolean; onVotar: (v: boolean) => void; onAbrir: () => void }> = ({ e, painel, votando, onVotar, onAbrir }) => (
  <section className="panel mt-6 overflow-hidden grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]" aria-label="Evento em destaque">
    <button type="button" onClick={onAbrir} className="relative block min-h-[220px] lg:min-h-full group" aria-label={`Ver detalhes de ${e.titulo}`}>
      <Imagem e={e} className="absolute inset-0 size-full transition-transform duration-500 group-hover:scale-[1.02]" />
      <span className="absolute left-4 top-4 inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-[rgb(14_19_32/.88)] backdrop-blur text-xs font-bold text-fg">
        <Star size={13} className="text-warn fill-current" /> Destaque
      </span>
    </button>
    <div className="glow-corner p-5 md:p-7 flex flex-col gap-5">
      <div>
        <div className="flex flex-wrap items-center gap-2"><ResultadoChip e={e} /></div>
        <h2 className="mt-3 text-2xl md:text-3xl font-extrabold tracking-tight text-balance">{e.titulo}</h2>
        <p className="mt-2 text-sm text-fg-2 flex flex-wrap gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5 capitalize"><CalendarDays size={15} className="text-fg-3" />{dataLonga(e.data_evento)} · {hora(e.data_evento)}</span>
          {e.local && <span className="inline-flex items-center gap-1.5"><MapPin size={15} className="text-fg-3" />{e.local}</span>}
        </p>
        {e.descricao && <p className="mt-3 text-sm text-fg-2 line-clamp-3 max-w-prose">{e.descricao}</p>}
      </div>
      <Orcamento e={e} disponivel={painel.saldo.disponivel} />
      <Placar e={e} />
      <div className="mt-auto">
        <VotoControle e={e} painel={painel} votando={votando} onVotar={onVotar} />
        <button className="mt-3 text-sm font-semibold text-primary hover:underline underline-offset-4" onClick={onAbrir}>Ver todos os detalhes</button>
      </div>
    </div>
  </section>
);

// ---------- Calendário ----------
const Calendario: React.FC<{ mes: Date; eventos: EventoAgenda[]; onAbrir: (id: string) => void }> = ({ mes, eventos, onAbrir }) => {
  const hoje = hojeKey();
  const dias = useMemo(() => {
    const ini = new Date(mes.getFullYear(), mes.getMonth(), 1 - mes.getDay());
    const fimMes = new Date(mes.getFullYear(), mes.getMonth() + 1, 0);
    const total = Math.ceil((mes.getDay() + fimMes.getDate()) / 7) * 7;
    return Array.from({ length: total }, (_, i) => new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + i));
  }, [mes]);
  const porDia = useMemo(() => {
    const m = new Map<string, EventoAgenda[]>();
    for (const e of eventos) { const k = diaKey(e.data_evento); m.set(k, [...(m.get(k) || []), e]); }
    return m;
  }, [eventos]);

  return (
    <div className="p-2 md:p-3">
      <div className="grid grid-cols-7 text-center text-xs font-semibold text-fg-3 pb-2">
        {SEMANA.map((d) => <div key={d}>{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-px bg-line rounded-[10px] overflow-hidden border border-line">
        {dias.map((d) => {
          const k = d.toLocaleDateString('en-CA');
          const fora = d.getMonth() !== mes.getMonth();
          const evs = porDia.get(k) || [];
          const isHoje = k === hoje;
          return (
            <div key={k} className={`${fora ? 'bg-sunk' : 'bg-panel'} min-h-[64px] md:min-h-[108px] p-1 md:p-1.5 flex flex-col gap-1`}>
              <span className={`self-start grid place-items-center size-6 rounded-full text-xs font-bold tabular-nums
                ${isHoje ? 'bg-primary text-white' : fora ? 'text-fg-3/60' : 'text-fg-2'}`}>{d.getDate()}</span>
              {evs.map((e) => (
                <button key={e.id} onClick={() => onAbrir(e.id)} title={e.titulo}
                  className="w-full text-left rounded-[7px] bg-raised border border-line hover:border-line-strong transition-colors px-1.5 py-1 flex items-center gap-1.5 min-w-0">
                  <span className={`size-1.5 shrink-0 rounded-full bg-current ${RESULTADO[e.resultado].cls}`} />
                  <span className="hidden md:block text-xs font-semibold truncate">{e.titulo}</span>
                  {e.destaque && <Star size={11} className="hidden md:block shrink-0 text-warn fill-current" aria-label="Destaque" />}
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1 px-1 pt-3 text-xs text-fg-3">
        {(Object.keys(RESULTADO) as (keyof typeof RESULTADO)[]).map((r) => (
          <span key={r} className="inline-flex items-center gap-1.5"><span className={`size-1.5 rounded-full bg-current ${RESULTADO[r].cls}`} />{RESULTADO[r].label}</span>
        ))}
      </p>
    </div>
  );
};

// ---------- Card ----------
const EventoCard: React.FC<{ e: EventoAgenda; disponivel: number; onAbrir: () => void }> = ({ e, disponivel, onAbrir }) => (
  <article className="panel overflow-hidden hover:border-line-strong transition-colors">
    <button type="button" onClick={onAbrir} className="block w-full text-left">
      <div className="relative">
        <Imagem e={e} className="w-full aspect-[16/7]" />
        <span className="absolute left-3 top-3 inline-flex flex-col items-center justify-center w-12 h-12 rounded-[10px] bg-[rgb(14_19_32/.88)] backdrop-blur leading-none">
          <span className="text-lg font-extrabold tabular-nums">{new Date(e.data_evento).toLocaleDateString('pt-BR', { day: '2-digit', timeZone: 'America/Fortaleza' })}</span>
          <span className="text-[11px] font-semibold text-fg-2 mt-0.5">{dataCurta(e.data_evento).split(' ').pop()}</span>
        </span>
      </div>
      <div className="p-4">
        <div className="flex items-center gap-2 flex-wrap">
          <ResultadoChip e={e} />
          {e.destaque && <span className="inline-flex items-center gap-1 text-xs font-semibold text-fg-2"><Star size={12} className="text-warn fill-current" />Destaque</span>}
        </div>
        <h3 className="mt-2 font-bold leading-snug">{e.titulo}</h3>
        <p className="text-xs text-fg-3 mt-0.5 capitalize">{dataLonga(e.data_evento)} · {hora(e.data_evento)}{e.local ? ` · ${e.local}` : ''}</p>
        <div className="mt-4"><Orcamento e={e} disponivel={disponivel} compacto /></div>
        <p className="mt-3 pt-3 border-t border-line text-xs text-fg-3 flex items-center gap-1.5">
          <Vote size={13} /> {e.votos} {e.votos === 1 ? 'voto' : 'votos'} · Sim {e.peso_sim} × Não {e.peso_nao}
          {e.meu_voto !== null && <span className="ml-auto font-semibold text-fg-2">Você votou {e.meu_voto ? 'sim' : 'não'}</span>}
        </p>
      </div>
    </button>
  </article>
);

// ---------- Detalhes ----------
const EventoSheet: React.FC<{ e: EventoAgenda; painel: Painel; votando: boolean; onVotar: (v: boolean) => void; onClose: () => void }> = ({ e, painel, votando, onVotar, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);
  useSheetBehavior(ref, onClose);
  return (
    <Sheet title={e.titulo} panelRef={ref} onClose={onClose}
      subtitle={<span className="flex flex-wrap items-center gap-2"><ResultadoChip e={e} />{e.destaque && <span className="inline-flex items-center gap-1 font-semibold text-fg-2"><Star size={12} className="text-warn fill-current" />Destaque</span>}</span>}>
      <div className="flex-1 overflow-y-auto">
        <Imagem e={e} className="w-full aspect-[16/7] border-y border-line" />
        <div className="p-6 space-y-6">
          <div className="text-sm text-fg-2 space-y-1.5">
            <p className="inline-flex items-center gap-2 capitalize"><CalendarDays size={16} className="text-fg-3" />{dataLonga(e.data_evento)} às {hora(e.data_evento)}</p>
            {e.local && <p className="flex items-center gap-2"><MapPin size={16} className="text-fg-3" />{e.local}</p>}
          </div>
          {e.descricao
            ? <p className="text-sm text-fg-2 leading-relaxed whitespace-pre-line max-w-prose">{e.descricao}</p>
            : <p className="text-sm text-fg-3">Sem descrição.</p>}

          <section className="rounded-[16px] border border-line p-5">
            <h3 className="font-bold mb-4">Orçamento</h3>
            <Orcamento e={e} disponivel={painel.saldo.disponivel} />
            <p className="mt-4 text-xs text-fg-3 leading-relaxed">
              O custo sai do saldo das contribuições. A meta de arrecadação é o que falta para cobrir o orçamento com o saldo disponível
              (já descontadas as reservas das pautas aprovadas). Saldo da associação: <b className="text-fg-2 tabular-nums">{brl(painel.saldo.saldo)}</b>.
            </p>
          </section>

          <section className="rounded-[16px] border border-line p-5">
            <h3 className="font-bold mb-4">Votação</h3>
            <Placar e={e} />
            <div className="mt-5"><VotoControle e={e} painel={painel} votando={votando} onVotar={onVotar} /></div>
          </section>
        </div>
      </div>
      <footer className="p-4 border-t border-line flex justify-end">
        <button className="btn btn-ghost" onClick={onClose}><X size={16} /> Fechar</button>
      </footer>
    </Sheet>
  );
};

export default AgendaPage;
