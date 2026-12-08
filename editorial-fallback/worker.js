import {validDate, validateEdition} from '../src/editorial-contract.js';
const headers = {'content-type':'application/json; charset=utf-8','access-control-allow-origin':'*',
  'cache-control':'no-store','x-content-type-options':'nosniff'};
const json = (v,status=200) => Response.json(v,{status,headers});
export default {
  async fetch(req,env) {
    const path = new URL(req.url).pathname;
    if(req.method!=='GET') return json({error:'method_not_allowed'},405);
    const match = /^\/content\/editions\/(\d{4}-\d{2}-\d{2})\.json$/.exec(path);
    if(!match || !validDate(match[1])) return json({error:'not_found'},404);
    try {
      const row = await env.EDITORIAL_DB.prepare('SELECT edition_json FROM editorial_editions WHERE edition_date = ?').bind(match[1]).first();
      if(!row) return json({error:'not_found'},404);
      const e = validateEdition(JSON.parse(row.edition_json));
      if(e.date!==match[1]) throw Error('Date mismatch');
      return json(e);
    } catch {return json({error:'unavailable'},503);}
  }
};
