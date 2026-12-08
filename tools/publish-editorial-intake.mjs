import {readFile, writeFile, access} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {validDate, validateEdition} from '../src/editorial-contract.js';
import {romeDate} from '../src/editorial.js';

const read = async p => JSON.parse(await readFile(p, 'utf8'));
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
export async function publishEditorialIntake({root='content', input, date=romeDate(), today=romeDate()}) {
  if (!validDate(date) || date > today) throw Error('Editorial date not eligible');
  const raw = await readFile(input);
  if (raw.byteLength > 400000) throw Error('Editorial delivery too large');
  const e = validateEdition(JSON.parse(raw));
  if (e.date !== date) throw Error('Delivery date mismatch');
  const manifestPath = join(root,'manifest.json'), editionPath = join(root,'editions',date+'.json');
  const m = await read(manifestPath);
  if (m.schema !== 1 || !Array.isArray(m.editions) || !m.editions.every(validDate) ||
      new Set(m.editions).size !== m.editions.length || [...m.editions].sort().at(-1) !== m.latest) {
    throw Error('Invalid public manifest');
  }
  const exists = await access(editionPath).then(()=>true,err=>{if(err.code==='ENOENT') return false; throw err;});
  if (m.editions.includes(date) || exists) {
    if (m.editions.includes(date) && exists && same(await read(editionPath),e)) return 'already_published';
    throw Error('A different or inconsistent edition already exists');
  }
  const ids = new Set(e.articles.map(a=>a.id));
  for (const published of m.editions) {
    const old = validateEdition(await read(join(root,'editions',published+'.json')));
    if (old.date!==published || old.articles.some(a=>ids.has(a.id))) throw Error('Archive conflict');
  }
  await writeFile(editionPath, JSON.stringify(e,null,2)+'\n',{flag:'wx'});
  m.editions = [...m.editions,date].sort().reverse();
  m.latest = m.editions[0];
  await writeFile(manifestPath, JSON.stringify(m,null,2)+'\n');
  return 'ready_to_commit';
}
if(process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await publishEditorialIntake({input:process.argv[2],date:process.argv[3]}));
}
