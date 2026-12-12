# Tarefa: Pauta e agenda + Lançar despesas (Pix via Asaas)

Registrada em 11/12/2026; melhorias incluídas no mesmo dia. **Status: aguardando o comando do usuário para começar.**
Design: implementar com as skills `/impeccable` e `/ui-taste`, seguindo a direção visual do projeto (padrão da categoria, sem headline centralizada).

## 1. Pauta e agenda

**Menu lateral:** item "Pauta e agenda" logo abaixo de "Associados" (grupo CRM/FPGD).
Diferente de "Associados" (só equipe), este item aparece para **todo usuário logado** que tenha empresa, incluindo associados que ainda não estão ativos.

**Tela:**
- **Hero:** o evento marcado como **destaque** aparece em um hero no topo da página, para atrair votos. Ele mostra:
  - imagem grande, título e data;
  - orçamento, saldo disponível e meta de arrecadação;
  - placar e botão de votar.
- **Calendário mensal** com navegação entre meses (anterior, hoje, próximo). Cada evento aparece no seu dia como um card. No celular, a grade vira uma lista do mês.
- **Card do evento:** imagem, título, data e situação (em votação / aprovado / reprovado). Sempre mostra também:
  - **saldo disponível** (livre de reservas);
  - **orçamento do evento**;
  - **meta de arrecadação** para cobrir o custo, com barra de progresso.
- **Modal (clique no card):** tudo o que o card mostra, mais a descrição completa, o placar ponderado e o voto do usuário.

**Criação (admins):** em Configurações, uma seção "Agenda" para criar e editar eventos com:
- data (e hora);
- título;
- orçamento estimado;
- imagem (upload);
- descrição;
- prazo da votação;
- **Evento destaque**: um destaque por vez, e marcar outro desmarca o anterior.

Só admin/superadmin cria, edita ou cancela eventos.

**Votação:**
- Todo associado logado vê os detalhes.
- Só associados **ativos** (`status_associado = 'ativo'`) votam **sim** (manter a pauta conforme data e orçamento) ou **não**.
- O voto é um por empresa. A regra vale no servidor, por RLS ou RPC, não só escondendo o botão.
- **Peso:** o voto de um associado vale 1. O voto de uma empresa da **Diretoria** vale 3.
- **Diretoria:** atributo novo da empresa, mostrado no card e no modal da empresa com o selo "Diretoria". Só admin/superadmin atribui ou remove.
- **Resultado:** soma ponderada dos votos.
  - Maioria sim: **orçamento aprovado**.
  - Maioria não: **orçamento reprovado**.
  - Durante a votação, o card mostra o placar parcial.
- **Reserva:** um evento aprovado reserva o orçamento no saldo. As despesas lançadas e vinculadas ao evento consomem essa reserva: reserva restante = orçamento − gasto, no mínimo 0.

**Saldo:** um único saldo por associação, vindo das contribuições pagas.
- Saldo = contribuições recebidas (Asaas de produção + lançamentos manuais) − despesas lançadas.
- **Saldo disponível** = saldo − reservas dos eventos aprovados.
- **Meta de arrecadação** de um evento = `max(0, orçamento − saldo disponível)`.

## 2. Pagamentos › Lançar despesas

- Botão "Lançar despesas" na página Pagamentos (`src/pages/PagamentosPage.tsx`).
- Só aparece para **admin com função financeira**. Também é validado no servidor.
- Tipos:
  - **Avulsa:** registra uma despesa já paga por fora (descrição, valor, data, categoria, comprovante opcional) e abate do saldo.
  - **Pix via Asaas:** paga pela conta Asaas da FPGD. Pode ser por chave Pix (`POST /v3/transfers` com `pixAddressKey`) ou por QR Code/copia e cola (`POST /v3/pix/qrCodes/pay`). Fica registrada como despesa, com o status do Asaas, atualizado pelo webhook de transferências.
- Toda despesa pode ser vinculada a um evento da agenda. Nesse caso ela consome a reserva desse evento.

## Mudanças técnicas previstas

**Banco:**
- `agenda_eventos`:
  - data, título, descrição, orçamento, imagem_url;
  - destaque, votacao_ate;
  - resultado: em_votacao | aprovado | reprovado;
  - status, criado_por.
- `agenda_votos`: evento, empresa, voto (sim | não), peso gravado no momento do voto. Único por evento + empresa; insert só se a empresa estiver ativa.
- `despesas`: tipo (avulsa | pix), valor, descrição, categoria, evento_id, asaas_transfer_id, status, comprovante_url, lançado_por.
- Flags novas na tabela `companies`, as duas protegidas pelo gatilho `companies_protect`:
  - `funcao_financeira`, ligada pelo superadmin em Acessos;
  - `diretoria`, atribuída por admin no modal da empresa.
- RPCs:
  - `saldo_associacao()`, que devolve saldo, reservado e disponível;
  - `agenda_votar(evento, voto)`;
  - placar ponderado (view ou RPC).
- Bucket de storage `agenda` para as imagens.

**Edge Functions:**
- Nova ação de despesa Pix em `crm-asaas`, protegida por `funcao_financeira`.
- Eventos de transferência (`TRANSFER_*`) no `crm-webhooks`, adicionados ao cadastro do webhook em `crm-config`.

**Frontend:**
- Rota `/agenda` (hero + calendário + modal) e item no `Sidebar.tsx`.
- Seção Agenda em `CrmConfigPage`.
- Selo e toggle "Diretoria" em `AssociadoModal`.
- Modal "Lançar despesa" em `PagamentosPage`.
- Toggle "Função financeira" em `AdminPage`.

## Decisões confirmadas

- **11/12:** um saldo único por associação; evento aprovado reserva o orçamento; voto da Diretoria tem peso 3; evento destaque vai para o hero.

## Pontos a confirmar

1. **Quem é "admin com função financeira":** proposta de nova permissão, ligada pelo superadmin em Acessos para cada admin. O superadmin tem a permissão sempre.
2. **Transferência Pix pela API do Asaas em produção:** pode exigir habilitação na conta (autorização de transferências via API / IP liberado / token de evento crítico). Verificar ao implementar.
3. **Fechamento da votação:** proposta: a votação fecha no prazo definido pelo admin (padrão: 7 dias antes do evento). Até lá o voto pode ser trocado e o placar é parcial; o resultado e a reserva valem a partir do fechamento.
4. **Empate:** proposta: não aprova, porque o orçamento só sai com maioria sim.
5. **Diretor precisa estar ativo para votar?** Proposta: sim, a mesma regra dos associados.
6. **Saldo insuficiente:** se o saldo disponível não cobre um evento aprovado, proposta: a reserva fica parcial e o card mostra a meta de arrecadação que falta.
7. **Testes de Pix:** só em sandbox. Nenhum Pix real é enviado sem confirmação explícita de valor e destinatário.
