import {parseJson} from '../../authoring/contracts.mjs';
import {need} from '../contracts.mjs';

const maxBytes=4096;
const invalid='STRUCTURED_OUTPUT_INVALID';

// Only text tasks that explicitly require a JSON object opt in. Never scan
// prose for a candidate, alter the original receipt, or repair a field.
export function readStructuredObject(raw){
  need(typeof raw==='string'&&Buffer.byteLength(raw)<=maxBytes,invalid);
  let text=raw.trim();
  if(text.startsWith('\x60')||text.startsWith('~')){
    const lines=text.split(/\r\n?|\n/);
    const open=/^(\x60{3,}|~{3,})[ \t]*(?:json)?[ \t]*$/i.exec(lines.shift());
    const close=/^ {0,3}(\x60{3,}|~{3,})$/.exec(lines.pop());
    need(open&&close&&close[1].startsWith(open[1]),invalid);
    text=lines.join('\n');
  }
  let value;
  // Reuse the duplicate-key and Unicode checks, including escaped field names.
  try{value=parseJson(text,maxBytes);}catch{need(false,invalid);}
  need(value!==null&&typeof value==='object'&&!Array.isArray(value),invalid);
  return value;
}
