## DeliveryHub (full stack local)

Aplicação React/Vite com backend Node/Express e Postgres em containers Docker. Não há Firebase.

### Rodar localmente com Docker Desktop
1. `docker compose build`
2. `docker compose up -d`
3. Frontend: `http://localhost:8080`
4. API: `http://localhost:4000/health`
5. Postgres: porta `5432`, banco/usuário/senha `deliveryhub` (volume `db-data`).

### Desenvolvimento sem Docker (frontend)
- Requisitos: Node.js 18+ e npm.
- Instale deps: `npm install`
- Rode: `npm run dev`
- Aponte `VITE_API_URL` para sua API (padrão: `http://localhost:4000`).

### Backend
- Pasta `server/` (Express + Postgres).
- Inicia tabelas automaticamente na subida.
- SSE em `/events/orders/:companyId` para pedidos em tempo real.

### Notas
- Os dados persistem no Postgres (volume `db-data`).
- Ainda sem autenticação/controle de acesso; para produção adicione auth.
- Para simular pedidos, use o botão na UI (chama `/orders/simulate`).
