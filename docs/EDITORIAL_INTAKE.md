# Editoriale: redazione separata dalla pubblicazione

La redazione è l’unica parte AI. Per giorno Europe/Rome: controllare solo la presenza
dell’edizione su main e la propria bozza. Usare le regole editoriali esistenti,
recuperare le fonti leggibili e salvare ogni articolo finito, in ordine, in
`intake/editorial/drafts/YYYY-MM-DD/{philosophy,books,future}.json` sul ramo
`aurelius-editorial-intake`. Si respinge un checkpoint con slot diverso.
Nessun dato privato: anche il ramo di ingresso è pubblico.

Dopo i tre articoli, assemblare l'edizione canonica completa in
`intake/editorial/ready/YYYY-MM-DD.json` sullo stesso ramo. Creare il file una
sola volta; rileggere il commit. Non aggiornare main, aprire PR, toccare
workflow o aspettare la CI dal task redazionale. Se interrotto, riusare i
checkpoint già presenti. Un file ready non è una pubblicazione.

Il commit del file `ready` deve avere un messaggio normale, senza `[skip ci]`.
Il relay sul ramo d’ingresso si avvia quando appare il file `ready`; le bozze
non lo avviano. Il relay richiama il workflow su main, che usa il commit
di consegna e non esegue codice dal ramo d’ingresso. Il cron e l’avvio
manuale su main restano di riserva. Tutti usano lo stesso gruppo di
concorrenza. Il workflow guarda il giorno corrente e possiede la pubblicazione, non
i testi: legge solo il file canonico, valida con gli stessi contratti del
lettore, aggiorna indice e edizione in un commit, riprova al massimo tre push
senza force e rilegge origin. Non riscrive edizioni esistenti. Se non c’è un
ready, non pubblica nulla; schedulazione GitHub non equivale a puntualità.
Per la prova: 1) salvare un articolo e rileggere dopo una pausa; 2) completare
il pacchetto in un'esecuzione successiva; 3) verificare il commit e aprire
l'edizione odierna in Aurelius. Nessuna prova sintetica va pubblicata.

## Piano B D1 (spento)

Non toccare il Worker delle notifiche, le chiavi VAPID o il DB esistente.
Usare solo se una consegna valida rimane bloccata su GitHub e ne è stato
verificato il motivo. Provisionare un DB D1 e un Worker **separati** con
`editorial-fallback/wrangler.example.toml`, applicando `schema.sql`.
L'importatore locale `node editorial-fallback/import-edition.mjs <edizione.json>`
valida e produce SQL da applicare al solo DB editoriale; verificare via GET
che il JSON pubblicato corrisponda esattamente al pacchetto. Nessun endpoint
di scrittura, nessun token nel client. Attivare `EDITORIAL_FALLBACK_BASE` solo
dopo il test su URL del Worker, con suffisso `/content/`. GitHub resta la prima
scelta; D1 viene letto solo per la data richiesta, prima di mostrare l’ultima
edizione GitHub o locale. Dopo recupero GitHub, spegnere la riserva.
