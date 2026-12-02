import {readFileSync} from 'node:fs';

const file = new URL('./resources/character-cards.json', import.meta.url);
export const characterCards = JSON.parse(readFileSync(file, 'utf8'));
const byWork = new Map();
const memberships = new Map();
for (const card of characterCards) {
  if (card.kind !== 'character') continue;
  if (!byWork.has(card.work)) byWork.set(card.work, []);
  byWork.get(card.work).push(card);
  if (!memberships.has(card.name)) memberships.set(card.name, new Set());
  memberships.get(card.name).add(card.work);
}

const escape = s => s.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&');
const keys = new Map();
for (const [work, cards] of byWork) {
  const lookup = new Map();
  for (const card of cards) {
    for (const key of [card.name, ...card.aliases]) {
      if (!lookup.has(key)) lookup.set(key, []);
      lookup.get(key).push(card);
    }
  }
  // Longest first, so 上官铁生 cannot also dispatch the shorter name 上官.
  const pattern = [...lookup.keys()].sort((a,b) => b.length-a.length).map(escape).join('|');
  keys.set(work, {lookup, pattern});
}

export function portraitLabel(work, name, originalMemberships) {
  const works = new Set([...(memberships.get(name) || []), ...(originalMemberships.get(name) || [])]);
  return works.size > 1 ? name+'（'+work+'）' : name;
}

export function eligiblePortraits(work, phase) {
  return (byWork.get(work) || []).filter(card => card.firstStage <= phase);
}

const generic = new Set(['上官','车夫','脚夫','店伴','樵夫','说不得','余婆','胡夫人','张大人','王夫人','苗卫士','范卫士','田卫士','百草仙','无恶不作','穷凶极恶','见人就杀','没本钱','右丞相','剑神','金算盘','无名老僧','神农帮帮主','玉像原型','冰蚕原主']);
const workList = [...byWork.keys()].map(escape).join('|');
const qualifiedNames = [...new Set([...keys.values()].flatMap(index => [...index.lookup.keys()]))]
  .sort((a,b) => b.length-a.length).map(escape).join('|');
const fullQualifier = new RegExp('《('+workList+')》的?('+qualifiedNames+')','gu');
const endQualifier = new RegExp('('+qualifiedNames+')（('+workList+')）','gu');
function scopedText(text, work) {
  return text.replace(fullQualifier, (_,book,name) => book===work ? name : ' ')
    .replace(endQualifier, (_,name,book) => book===work ? name : ' ');
}

function excerpt(card, previousCandidate) {
  return previousCandidate ? (card.previousPublicText ?? card.publicText) : card.publicText;
}

export function selectPortraits(work, phase, mentions, previousCandidate = false) {
  const index = keys.get(work);
  if (!index) return [];
  const text = scopedText(mentions, work);
  const selected = new Set();
  for (const match of text.matchAll(new RegExp(index.pattern, 'gu'))) {
    const name = match[0];
    if (generic.has(name)) {
      const before = text.slice(Math.max(0,match.index-12), match.index);
      const after = text.slice(match.index+name.length);
      if (!/(查阅|问起|打听|拜访|寻找|名为|名叫|向|见到|人物[：:]|[「《【])\s*$/u.test(before)
          && !(before.trim()==='' && /^(?:$|[。！？，\n])/u.test(after))) continue;
    }
    for (const card of index.lookup.get(name)) {
      if (phase >= card.firstStage) selected.add(card);
    }
  }
  return [...selected].map(card => {
    const full = phase >= card.fullStage;
    return {id:card.id, work, category:'人物', name:card.name, source:'resources/character-cards.json',
      line:work==='天龙八部'?783:845, detail:full?'全文':'阶段摘录', text:full?card.text:excerpt(card, previousCandidate)};
  });
}

export function selectFusionPortraits(input, previousCandidate = false) {
  const result = new Map();
  for (const pattern of [fullQualifier, endQualifier]) {
    for (const match of input.matchAll(pattern)) {
      const [work,name] = pattern === fullQualifier ? [match[1],match[2]] : [match[2],match[1]];
      for (const card of keys.get(work)?.lookup.get(name) || []) {
        if (card.firstStage !== 0 || !card.publicText) continue;
        result.set(card.id, {id:card.id, work, category:'人物', name:card.name, source:'resources/character-cards.json',
          line:1041, detail:'阶段摘录', text:excerpt(card, previousCandidate)});
      }
    }
  }
  return [...result.values()];
}
