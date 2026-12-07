-- Combustíveis: preços por posto do Levantamento de Preços da ANP (semanal)
CREATE TABLE IF NOT EXISTS postos (
    cnpj        TEXT PRIMARY KEY,
    razao       TEXT,
    fantasia    TEXT,
    bandeira    TEXT,
    endereco    TEXT,
    bairro      TEXT,
    cep         TEXT,
    municipio   TEXT,
    uf          TEXT,
    info_data   DATE,             -- data da coleta de onde veio o cadastro acima
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS combustivel_precos (
    id            BIGSERIAL PRIMARY KEY,
    cnpj          TEXT NOT NULL REFERENCES postos(cnpj),
    produto       TEXT NOT NULL,          -- GASOLINA COMUM, ETANOL, DIESEL S10, GNV, GLP...
    unidade       TEXT,                   -- R$ / litro, R$ / m³, R$ / 13 kg
    preco         NUMERIC(10,3) NOT NULL,
    data_coleta   DATE NOT NULL,
    semana_inicio DATE NOT NULL,
    semana_fim    DATE NOT NULL,
    arquivo       TEXT,
    UNIQUE (cnpj, produto, data_coleta)
);
CREATE INDEX IF NOT EXISTS ix_comb_prod_data ON combustivel_precos (produto, data_coleta DESC);

-- Preço mais recente de cada posto/produto, com a semana em que foi coletado
CREATE OR REPLACE VIEW v_combustivel_atual AS
SELECT DISTINCT ON (c.cnpj, c.produto)
       c.cnpj, c.produto, c.unidade, c.preco, c.data_coleta, c.semana_inicio, c.semana_fim,
       p.fantasia, p.razao, p.bandeira, p.endereco, p.bairro, p.cep, p.municipio, p.uf
FROM combustivel_precos c JOIN postos p USING (cnpj)
ORDER BY c.cnpj, c.produto, c.data_coleta DESC;
