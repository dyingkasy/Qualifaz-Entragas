$ErrorActionPreference = "Stop"
# gera TRUNCATE de todas as tabelas do schema public, sem dropar o banco
$truncateSql = "SELECT 'TRUNCATE TABLE '||quote_ident(tablename)||' RESTART IDENTITY CASCADE;' FROM pg_tables WHERE schemaname='public' ORDER BY tablename;"
$cmd1 = "docker compose exec -T db psql -U deliveryhub -d deliveryhub -Atc `"$truncateSql`""
$cmd2 = "docker compose exec -T db psql -U deliveryhub -d deliveryhub"
Write-Host "Running: $cmd1 | $cmd2"
# executa: lista comandos TRUNCATE e já aplica
Invoke-Expression $cmd1 | Invoke-Expression $cmd2
