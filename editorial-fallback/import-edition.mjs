import {readFile} from 'node:fs/promises';
import {validateEdition} from '../src/editorial-contract.js';
// Emits SQL for an operator-selected public edition. Never connects by itself.
const raw = await readFile(process.argv[2]);
if(raw.byteLength>400000) throw Error('Edition too large');
const e = validateEdition(JSON.parse(raw));
const sql = value => "'" + value.replaceAll("'","''") + "'";
console.log(`INSERT INTO editorial_editions (edition_date, edition_json) VALUES (${sql(e.date)}, ${sql(JSON.stringify(e))}) ON CONFLICT(edition_date) DO NOTHING;`);
