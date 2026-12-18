CREATE SCHEMA IF NOT EXISTS blindstop;

CREATE TABLE IF NOT EXISTS blindstop.confidential_vault_flows (
    id TEXT PRIMARY KEY,
    block_number BIGINT NOT NULL,
    block_timestamp TIMESTAMPTZ NOT NULL,
    transaction_hash TEXT NOT NULL,
    token_address TEXT NOT NULL,
    from_address TEXT NOT NULL,
    to_address TEXT NOT NULL,
    decrypted_amount NUMERIC(20, 0),
    flow_type TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_blindstop_flows_tx
    ON blindstop.confidential_vault_flows (transaction_hash);

CREATE INDEX IF NOT EXISTS idx_blindstop_flows_type
    ON blindstop.confidential_vault_flows (flow_type, block_number DESC);
