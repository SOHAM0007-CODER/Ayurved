// Small, browser-local reference index. Associations are not a diagnosis or a triage tool.
const condition = (id,name,symptoms,aliases,slug=id) => ({id,name,symptoms,aliases,source:`https://www.nhs.uk/conditions/${slug}/`});
export const CONDITIONS = [
  condition('common-cold','Common cold',['Runny or blocked nose','Sneezing','Sore throat','Cough'],['cold','runny nose','blocked nose','sneezing','sneeze','sore throat','cough','nasal congestion']),
  condition('hay-fever','Hay fever / allergic rhinitis',['Sneezing','Itchy or watery eyes','Runny or blocked nose'],['hay fever','allergy','allergies','allergic rhinitis','sneezing','sneeze','itchy eyes','watery eyes','runny nose','blocked nose']),
  condition('migraine','Migraine',['Throbbing headache','Nausea','Sensitivity to light or sound'],['migraine','headache','head pain','throbbing','nausea','feeling sick','light sensitivity','sensitive to light','sound sensitivity']),
  condition('indigestion','Indigestion',['Bloating after meals','Heartburn','Burping','Feeling sick'],['indigestion','acidity','heartburn','bloating','bloated','burping','feeling sick','nausea','bitter taste']),
  condition('atopic-eczema','Atopic eczema',['Itchy skin','Dry or cracked skin','Scaly skin'],['eczema','itchy skin','itching','dry skin','cracked skin','scaly skin','skin itch']),
  condition('osteoarthritis','Osteoarthritis',['Joint pain','Stiffness','Difficulty moving a joint'],['osteoarthritis','arthritis','joint pain','knee pain','knee discomfort','joint stiffness','stiff joints','hip pain','painful joints']),
  condition('constipation','Constipation',['Hard stools','Straining','Bowel movements less often than usual'],['constipation','hard stool','hard stools','straining','infrequent stool','bowel movement','difficulty passing stool']),
  condition('insomnia','Insomnia',['Difficulty falling asleep','Waking repeatedly','Daytime tiredness'],['insomnia','sleepless','sleeplessness','sleep trouble','trouble sleeping','difficulty sleeping','cannot sleep','cant sleep','poor sleep','waking at night'])
];
const normalise = text => String(text).toLowerCase().replace(/[’']/g,'').replace(/[^a-z0-9\s]/g,' ').replace(/\s+/g,' ').trim();
export function matchSymptoms(query){
  const text=normalise(query).slice(0,1500);if(text.length<2)return [];
  const words=text.split(' ').filter(w=>w.length>2&&!['and','the','with','have','having','for','from','feel'].includes(w));
  return CONDITIONS.map(item=>{
    const matched=item.aliases.filter(alias=>{const phrase=normalise(alias);return ` ${text} `.includes(` ${phrase} `) || (phrase.split(' ').length===1 && words.some(w=>w===phrase));});
    return {...item,matched,score:matched.reduce((sum,a)=>sum+a.split(' ').length,0)};
  }).filter(item=>item.score>0).sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name)).slice(0,5);
}
export function hasUrgentTerms(query){
  return /\b(chest pain|chest tightness|tight chest|difficulty breathing|trouble breathing|cant breathe|cannot breathe|shortness of breath|sudden severe headache|worst headache|one sided weakness|face drooping|coughing blood)\b/.test(normalise(query));
}
