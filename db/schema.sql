-- Buscador de preços — supermercados de Volta Redonda
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- unaccent() não é IMMUTABLE; wrapper para poder indexar
CREATE OR REPLACE FUNCTION f_unaccent(text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS
$$ SELECT public.unaccent('public.unaccent', $1) $$;

CREATE TABLE IF NOT EXISTS mercados (
    id          SERIAL PRIMARY KEY,
    slug        TEXT UNIQUE NOT NULL,
    nome        TEXT NOT NULL,
    site        TEXT,
    plataforma  TEXT,
    loja_ref    TEXT,          -- loja/filial/CEP usado na coleta
    cor         TEXT,          -- cor de identificação na UI
    ativo       BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS coletas (
    id          SERIAL PRIMARY KEY,
    mercado_id  INT NOT NULL REFERENCES mercados(id),
    inicio      TIMESTAMPTZ NOT NULL DEFAULT now(),
    fim         TIMESTAMPTZ,
    status      TEXT NOT NULL DEFAULT 'rodando',   -- rodando | ok | erro
    itens       INT NOT NULL DEFAULT 0,
    erro        TEXT
);

-- Produto como aparece em cada mercado
CREATE TABLE IF NOT EXISTS produtos (
    id              SERIAL PRIMARY KEY,
    mercado_id      INT NOT NULL REFERENCES mercados(id),
    sku_externo     TEXT NOT NULL,
    nome            TEXT NOT NULL,
    marca           TEXT,
    ean             TEXT,
    categoria       TEXT,
    unidade         TEXT,             -- ex.: "5 kg", "1 L", "un"
    qtd_base        NUMERIC,          -- quantidade normalizada (g, ml ou un)
    unidade_base    TEXT,             -- g | ml | un
    chave           TEXT NOT NULL,    -- chave de comparação entre mercados (EAN ou nome normalizado)
    url             TEXT,
    imagem          TEXT,
    atualizado_em   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (mercado_id, sku_externo)
);
CREATE INDEX IF NOT EXISTS ix_produtos_chave ON produtos (chave);
CREATE INDEX IF NOT EXISTS ix_produtos_ean ON produtos (ean);
CREATE INDEX IF NOT EXISTS ix_produtos_nome_trgm ON produtos USING gin (f_unaccent(lower(nome)) gin_trgm_ops);

-- Histórico de preços (uma linha por coleta em que o produto apareceu)
CREATE TABLE IF NOT EXISTS precos (
    id            BIGSERIAL PRIMARY KEY,
    produto_id    INT NOT NULL REFERENCES produtos(id) ON DELETE CASCADE,
    coleta_id     INT REFERENCES coletas(id),
    preco         NUMERIC(10,2) NOT NULL,
    preco_de      NUMERIC(10,2),          -- preço "de" (antes da promoção)
    disponivel    BOOLEAN NOT NULL DEFAULT TRUE,
    coletado_em   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_precos_produto_data ON precos (produto_id, coletado_em DESC);

-- Preço mais recente de cada produto
CREATE OR REPLACE VIEW v_preco_atual AS
SELECT DISTINCT ON (p.id)
       p.id AS produto_id, p.mercado_id, m.slug AS mercado_slug, m.nome AS mercado,
       p.nome, p.marca, p.ean, p.categoria, p.unidade, p.qtd_base, p.unidade_base,
       p.chave, p.url, p.imagem,
       pr.preco, pr.preco_de, pr.disponivel, pr.coletado_em,
       CASE WHEN p.qtd_base > 0 AND p.unidade_base IN ('g','ml')
            THEN round(pr.preco / p.qtd_base * 1000, 2) END AS preco_por_kg_l
FROM produtos p
JOIN mercados m ON m.id = p.mercado_id
JOIN precos pr ON pr.produto_id = p.id
WHERE m.ativo
ORDER BY p.id, pr.coletado_em DESC;
