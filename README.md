# AgendaDoca

Agendamento de docas e portaria para armazéns e centros de distribuição. Fornecedores, planejadores e o administrador agendam por dia e hora. A portaria faz check-in e checkout com foto, o operador chama o caminhão para a doca, e o recebimento registra ocorrências com dossiê para o fornecedor.

**Stack:** Next.js 15 (App Router) + TypeScript + Tailwind · Supabase (PostgreSQL, login, armazenamento) · deploy na Vercel.

## Papéis

| Papel | O que faz |
|---|---|
| Administrador | Configura a unidade, cadastra fornecedores e planejadores, aprova pedidos (quando a aprovação automática está desligada), agenda, vê tudo. |
| Planejador de materiais | Agenda e edita os agendamentos dos fornecedores pelos quais é responsável; recebe as ocorrências desses fornecedores e repassa o dossiê. |
| Operador | Chama o caminhão para a doca (escolhe a doca), libera a doca e registra ocorrências de recebimento. |
| Portaria | Check-in (com foto) e checkout; entradas sem agendamento (veículos, entregadores, visitantes); histórico. |
| Fornecedor | Entra por convite e agenda pelo link da unidade; remarca, cancela, informa transportadora, motorista e notas; mostra o QR code na portaria. |

## Telas

| Rota | Quem usa | O que faz |
|---|---|---|
| `/agendar/[slug]` | Fornecedor | Agendar (tipo de carga, paletes, horário livre); notas XML/PDF opcionais. |
| `/agendar/[slug]/agendamentos` | Fornecedor | Seus agendamentos, comprovante com QR code, remarcar e cancelar. |
| `/painel/agenda` | Admin, operador | Docas agora, fila do pátio, linha do tempo do dia (atualiza sozinha). |
| `/painel/agendamentos` | Admin, planejador | Agendar, editar, cancelar e **copiar para vários dias** (calendário). |
| `/painel/solicitacoes` | Admin | Pedidos aguardando aprovação (só com a aprovação automática desligada). |
| `/painel/ocorrencias` | Admin, operador, planejador | Falta, sobra, avaria etc. com fotos; dossiê para imprimir/PDF. |
| `/painel/indicadores` | Admin, planejador | Pontualidade, não comparecimento, tempos, estadia, ranking de fornecedores, CSV. |
| `/painel/fornecedores` | Admin | Fornecedores, planejador responsável, convites, faltas e desbloqueio. |
| `/painel/portaria` | Portaria, admin | Check-in com foto, leitura do QR code, checkout, entradas sem agendamento. |
| `/painel/historico` | Portaria, admin | Histórico de entradas e saídas com fotos e CSV. |
| `/painel/tv` | Admin, operador, portaria | Painel de TV: "Placa → Doca", fila e próximos. |
| `/painel/configuracoes` | Admin | Link, regras (aprovação, bloqueio, estadia, LGPD), turnos, docas, tipos, bloqueios, equipe. |

## Como rodar

### 1. Banco (Supabase)

1. Crie um projeto em [supabase.com](https://supabase.com).
2. No **SQL Editor**, rode os arquivos de `supabase/migrations/` **em ordem numérica** (0001 até o último) e depois `supabase/seed.sql` (dados de exemplo).
   - A `0007` teve uma primeira versão com problema; as correções dela estão no começo da `0011`. Em um banco novo, rode todas normalmente.
3. Em **Database › Extensions**, ligue o **pg_cron** (opcional, recomendado) e rode `supabase/ligar_rotina_pg_cron.sql`: a rotina automática (não comparecimento, pedidos vencidos, alerta de estadia, LGPD) passa a rodar a cada 10 minutos. Sem o pg_cron ela roda quando alguém abre o painel.
4. Para os convites funcionarem sem depender de e-mail em testes, desligue **Confirm email** em Authentication › Sign In / Providers › Email. Em produção, deixe ligado e configure um SMTP próprio.

### 2. App

```bash
npm install
cp .env.example .env.local   # no Windows: copy .env.example .env.local
npm run dev
```

Preencha o `.env.local` com a URL e a chave publishable (ou anon) do Supabase. Acesse http://localhost:3000/cadastro para criar a sua empresa.

### 3. Publicar (Vercel)

Importe o repositório na Vercel e cadastre as variáveis do `.env.local`. Para a rotina diária que apaga do armazenamento as fotos vencidas (LGPD) e os arquivos removidos, cadastre também `SUPABASE_SERVICE_ROLE_KEY` e `CRON_SECRET` (só no servidor). O `vercel.json` já agenda a chamada de `/api/rotina` uma vez por dia.

## Onde ficam as regras

Quase toda regra de negócio está no banco, então nenhuma tela consegue quebrá-la:

- **Capacidade por horário:** quantos recebimentos e expedições ao mesmo tempo; turnos por dia (inclusive pausa e turno da noite).
- **Aprovação automática (padrão):** pedido entra confirmado se o horário estiver livre.
- **Faltas:** não comparecimento soma falta para fornecedor e transportadora; bloqueio opcional (padrão: nunca bloquear).
- **Estadia:** alerta quando o veículo passa do limite desde a chegada (padrão 5 h, Lei 11.442).
- **Ciclo de status validado** e **histórico** de cada mudança (inclusive remarcação e liberação).
- **Papéis por segurança de linha (RLS):** cada empresa e cada papel veem só o que podem.
- **LGPD:** foto e dados pessoais apagados após o prazo de guarda (padrão 12 meses); aviso de privacidade no link e na portaria.
- **NF-e:** confere o dígito da chave de acesso e aponta emitente/destinatário divergentes ou nota repetida.

## Opcional: aviso por WhatsApp

As mensagens (confirmação, recusa, chamada para a doca) já entram na fila `notificacoes`. O envio depende de um provedor (API oficial do WhatsApp) e tem custo por mensagem, por isso fica como opcional por cliente.
