# Preços VR — mercados, açougue, peixaria, hortifruti e combustíveis em Volta Redonda

Site estático (HTML/CSS/JS, mobile first, sem servidor nem banco). Um script coleta os preços
uma vez por dia e grava arquivos JSON que o site lê.

- **Buscar** — busca em todas as lojas, agrupa o mesmo produto (pelo código de barras ou nome + tamanho)
  e mostra o mais barato, preço por kg/L e link para a loja. Atalhos por seção: Açougue, Peixaria, Hortifruti…
- **Lista** — monte a lista de compras e veja o total em cada loja e a combinação mais barata.
- **Combustível** — postos do mais barato ao mais caro, evolução semanal e etanol × gasolina (dados da ANP).

## Fontes

| Loja | Site | Como é lido | Loja usada |
|---|---|---|---|
| Atacadão | atacadao.com.br | API pública VTEX (busca + pontos de retirada) | Volta Redonda – São Geraldo (vendedor `atacadaobr815`) |
| Hortifruti | hortifruti.com.br | API pública VTEX | Volta Redonda – Aterrado |
| Bramil | bramilemcasa.com.br | VipCommerce, via navegador headless | VR (cd 24) |
| Royal | royalsupermercados.com.br | VipCommerce, via navegador headless | VR – Retiro (cd 1) |
| Spani | spanionline.com.br | VipCommerce, via navegador headless | VR (cd 6) |
| Combustíveis | ANP – Levantamento de Preços | planilhas semanais | postos de VR na amostra da ANP |

A loja de VR das lojas VTEX é descoberta sozinha (ponto de retirada mais próximo de VR), então se o
Atacadão trocar o código da loja a coleta continua funcionando.

**Açougues e peixarias:** não achei nenhum açougue ou peixaria de Volta Redonda com loja online ou API —
eles vendem por WhatsApp ou iFood (que bloqueia robôs). Por isso carnes e peixes vêm das seções de
açougue/peixaria dos mercados acima (picanha, alcatra, tilápia, salmão, camarão…).

Também ficaram de fora: Rede Supermarket (VR só no iFood), Assaí (só encarte em imagem),
Carrefour/Prezunic (bloqueio Cloudflare), Guanabara/Mundial (sem loja em VR).

## Rodar no computador

```bash
pip install -r requirements.txt
python -m playwright install chromium     # no Windows ele usa o Edge instalado, se existir
python coletar.py                         # coleta tudo (~25 min) e gera web/data/
python coletar.py --lojas atacadao --termos "arroz,picanha"   # teste rápido
python -m http.server 8010 --directory web                    # site em http://localhost:8010
```

Se uma loja falhar (ou vier com menos de 40% dos itens da coleta anterior), a coleta anterior dela é mantida.

## Publicar de graça (GitHub Pages + GitHub Actions)

1. Crie um repositório **público** no GitHub e envie este projeto (`git push`).
2. No repositório: **Settings → Pages → Source: GitHub Actions**.
3. Pronto: o workflow `.github/workflows/atualizar.yml` roda todo dia às 05:00 (Brasília), coleta os
   preços, guarda em `dados/` e publica o site em `https://<usuário>.github.io/<repositório>/`.
   Para rodar na hora: aba **Actions → Atualizar preços e publicar → Run workflow**.

Custo: zero (Actions e Pages são gratuitos em repositório público).

## Estrutura

- `coletar.py` — roda a coleta e monta `web/data/mercados.json` e `web/data/combustiveis.json`
- `coleta/` — `vtex.py` (Atacadão, Hortifruti), `vipcommerce.py` (Bramil, Royal, Spani), `anp.py`, `comum.py`
- `dados/` — última coleta de cada loja (fica no repositório; serve de reserva se uma loja falhar)
- `web/` — o site (`index.html`, `app.css`, `app.js`, `data/`)

As pastas `api/`, `db/`, `scrapers/` e os arquivos `docker-compose.yml`, `atualizar.py`, `coleta*.log`
são da versão antiga (Postgres + FastAPI) e não são mais usados — podem ser apagados.
