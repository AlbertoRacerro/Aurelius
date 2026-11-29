-- Immutable device association per private client ID. Never derive new authority from a later snapshot.
CREATE TABLE IF NOT EXISTS private_client_bindings (
 client TEXT PRIMARY KEY, device TEXT NOT NULL
);
-- Existing disabled/unbound clients remain unbound. An explicit local new client ID is needed
-- when the push subscription changes; no old client can be reclaimed with a shared bearer.
INSERT OR IGNORE INTO private_client_bindings(client,device)
 SELECT client,device FROM private_clients;
