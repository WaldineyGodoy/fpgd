import { supabase } from '../supabaseClient';

export type Resultado = 'em_votacao' | 'aprovado' | 'reprovado';

export interface Saldo { receitas: number; despesas: number; saldo: number; reservado: number; disponivel: number }

export interface EventoAgenda {
  id: string;
  titulo: string;
  descricao: string | null;
  local: string | null;
  data_evento: string;
  votacao_ate: string;
  orcamento: number;
  imagem_url: string | null;
  destaque: boolean;
  peso_sim: number;
  peso_nao: number;
  votos: number;
  resultado: Resultado;
  gasto: number;
  /** quanto do orçamento já está coberto (gasto + saldo que cobre o restante) */
  coberto: number;
  /** quanto falta arrecadar para cobrir o evento */
  meta: number;
  meu_voto: boolean | null;
}

export interface Painel {
  saldo: Saldo;
  eventos: EventoAgenda[];
  eu: { pode_votar: boolean; peso: 1 | 3; diretoria: boolean; status: string | null };
}

const num = (v: unknown) => Number(v ?? 0);

export async function carregarPainel(): Promise<Painel> {
  const { data, error } = await supabase.rpc('agenda_painel');
  if (error) throw new Error(error.message);
  const p = data as Painel;
  return {
    eu: p.eu,
    saldo: { receitas: num(p.saldo.receitas), despesas: num(p.saldo.despesas), saldo: num(p.saldo.saldo), reservado: num(p.saldo.reservado), disponivel: num(p.saldo.disponivel) },
    eventos: (p.eventos || []).map((e) => ({
      ...e, orcamento: num(e.orcamento), gasto: num(e.gasto), coberto: num(e.coberto), meta: num(e.meta),
      peso_sim: num(e.peso_sim), peso_nao: num(e.peso_nao), votos: num(e.votos),
    })),
  };
}

export async function votar(eventoId: string, voto: boolean) {
  const { error } = await supabase.rpc('agenda_votar', { p_evento: eventoId, p_voto: voto });
  if (error) throw new Error(error.message);
}

export const RESULTADO: Record<Resultado, { label: string; cls: string }> = {
  em_votacao: { label: 'Em votação', cls: 'text-st-inscrito' },
  aprovado: { label: 'Orçamento aprovado', cls: 'text-ok' },
  reprovado: { label: 'Orçamento reprovado', cls: 'text-danger-text' },
};

const TZ = 'America/Fortaleza';
export const diaKey = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
export const dataLonga = (iso: string) =>
  new Date(iso).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ });
export const dataCurta = (iso: string) =>
  new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', timeZone: TZ }).replace('.', '');
export const hora = (iso: string) =>
  new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: TZ });

/** "encerra em 3 dias", "encerra hoje às 18:00", "encerrada em 10/12" */
export function prazoVotacao(iso: string) {
  const fim = new Date(iso).getTime();
  const agora = Date.now();
  if (fim <= agora) return `Votação encerrada em ${new Date(iso).toLocaleDateString('pt-BR', { timeZone: TZ })}`;
  const dias = Math.floor((fim - agora) / 86_400_000);
  if (dias === 0) return `Votação encerra hoje às ${hora(iso)}`;
  if (dias === 1) return 'Votação encerra amanhã';
  return `Votação encerra em ${dias} dias`;
}

/** Porcentagem do orçamento já coberta (0–100). */
export const cobertura = (e: Pick<EventoAgenda, 'orcamento' | 'coberto'>) =>
  e.orcamento > 0 ? Math.min(100, Math.round((e.coberto / e.orcamento) * 100)) : 100;
