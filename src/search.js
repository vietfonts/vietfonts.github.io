import { create, insertMultiple, search } from '@orama/orama';

export const fold = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();

// Quotes can enclose either a whole token or the value after a field colon.
// Keep source offsets so autocomplete replaces the token at the caret.
export function tokenize(source) {
  const tokens=[];let i=0;
  while(i<source.length){
    while(/\s/.test(source[i]??'') && i<source.length)i++;
    if(i>=source.length)break;
    const start=i;let negative=false,value='',exact=false,quoted=false;
    if(source[i]==='-'){negative=true;i++;while(i<source.length&&/\s/.test(source[i]))i++;}
    while(i<source.length){
      const ch=source[i];
      if(ch==='\\' && i+1<source.length && ['"','\\'].includes(source[i+1])){value+=source[i+1];i+=2;continue;}
      if(ch==='"'){quoted=!quoted;exact=true;i++;continue;}
      if(!quoted&&/\s/.test(ch))break;
      value+=ch;i++;
    }
    if(value)tokens.push({value,negative,exact,closed:!quoted,start,end:i,raw:source.slice(start,i)});
  }
  return tokens;
}

const plainFields=new Set(['name','family','style','author','collection','desc','search','text-search']);
export function classify(token, attributes) {
  const split=token.value.indexOf(':');
  const key=fold(split<0?token.value:token.value.slice(0,split));
  const value=split<0?'':token.value.slice(split+1);
  const attr=attributes.find(a=>[a.key,...(a.aliases??[])].some(alias=>fold(alias)===key));
  const boolValue=['true','false'].includes(fold(value))?fold(value):attr?.kind==='bool'?attr.options?.find(o=>[o.key,o.label,...(o.alias??[])].filter(Boolean).some(v=>fold(v)===fold(value)))?.key:undefined;
  if(attr?.kind==='bool' && (split<0 || ['true','false'].includes(boolValue))){
    let enabled=split<0||boolValue==='true';if(token.negative)enabled=!enabled;
    return {...token,kind:'bool',key:attr.key,value:String(enabled)};
  }
  if(attr&&split>=0&&['single','multi'].includes(attr.kind)){
    const option=attr.options?.find(o=>[o.key,o.label,...(o.alias||[])].some(v=>fold(v)===fold(value)));
    return {...token,kind:'tag',key:attr.key,value:option?.key??value};
  }
  if(attr&&split>=0&&['int','number'].includes(attr.kind)){
    const match=value.match(/^(-?\d+(?:\.\d+)?)(?:\.\.(-?\d+(?:\.\d+)?))?$/);
    if(!match)return {...token,kind:'range',key:attr.key,value,range:null};
    const a=Number(match[1]),b=Number(match[2]??match[1]);
    return {...token,kind:'range',key:attr.key,value,range:[Math.min(a,b),Math.max(a,b)]};
  }
  if(attr?.kind==='text'&&split>=0)return {...token,kind:'text',key:attr.key,field:attr.searchField??'t.'+attr.key,value};
  if(split>=0&&plainFields.has(key))return {...token,kind:'text',field:key,value};
  return {...token,kind:'text',field:'search'};
}
export const parseQuery=(source,attributes)=>tokenize(source).map(t=>classify(t,attributes)).filter(t=>t.value!==''||t.kind==='range');
export const quote=value=>/[\s"\\]/.test(value)?'"'+value.replace(/["\\]/g,'\\$&')+'"':value;

// Localized labels/aliases are resolved once; the index always uses English keys.
export function canonicalQuery(source,attributes){
  let result=source;
  for(const token of tokenize(source).reverse()){
    if(!token.closed)continue;
    const clause=classify(token,attributes);let canonical=token.raw;
    if(clause.kind==='bool')canonical=(clause.value==='false'?'-':'')+clause.key;
    else if(['tag','range'].includes(clause.kind))canonical=(clause.negative?'-':'')+clause.key+':'+quote(clause.value);
    else if(clause.kind==='text'&&clause.key)canonical=(clause.negative?'-':'')+clause.key+':'+(clause.exact?'"'+clause.value.replace(/["\\]/g,'\\$&')+'"':quote(clause.value));
    result=result.slice(0,token.start)+canonical+result.slice(token.end);
  }
  return result;
}

// The query is the single source of truth for both the sidebar and keyboard input.
export function setFilter(source, attributes, key, value=null, negative=false) {
  const attr=attributes.find(a=>a.key===key);
  const tokens=tokenize(source);
  const matches=t=>{const p=classify(t,attributes);return p.key===key && (attr?.kind==='bool'||attr?.kind==='single'||p.kind==='range'||p.value===value);};
  const existing=tokens.filter(matches).map(t=>classify(t,attributes));
  const isActive=existing.some(p=>p.kind==='bool'?p.value===String(!negative):p.value===value&&p.negative===negative);
  const kept=tokens.filter(t=>!matches(t)).map(t=>t.raw);
  if(value!==null&&!isActive)kept.push((negative?'-':'')+(attr?.kind==='bool'?key:key+':'+quote(value)));
  return kept.join(' ');
}

// Multi-option group: only a sole selected option cycles include → exclude → none.
export function cycleChoice(source,attributes,key,value){
  const tokens=tokenize(source),parsed=tokens.map(t=>classify(t,attributes));
  const group=parsed.filter(p=>p.kind==='tag'&&p.key===key);
  const selected=group.filter(p=>p.value===value),count=new Set(group.map(p=>p.value)).size;
  let kept=tokens.filter((t,i)=>!(parsed[i].kind==='tag'&&parsed[i].key===key&&parsed[i].value===value)).map(t=>t.raw);
  if(!selected.length){const negative=group.length>0&&group.every(p=>p.negative);kept.push((negative?'-':'')+key+':'+quote(value));}
  else if(count===1&&!selected[0].negative)kept.push('-'+key+':'+quote(value));
  return kept.join(' ');
}
export function clearField(source,attributes,key){
  const tokens=tokenize(source);return tokens.filter(t=>classify(t,attributes).key!==key).map(t=>t.raw).join(' ');
}
export function selectBinary(source,attributes,key,value){
  const attr=attributes.find(a=>a.key===key),current=parseQuery(source,attributes).filter(p=>p.key===key);
  const active=current.some(p=>p.value===value&&!p.negative||attr?.kind==='bool'&&p.value===value);
  const cleared=clearField(source,attributes,key);
  if(value===null||active)return cleared;
  return [cleared,attr?.kind==='bool'?(value==='false'?'-':'')+key:key+':'+quote(value)].filter(Boolean).join(' ');
}

export function phraseMatch(text, phrase){
  const haystack=fold(text),needle=fold(phrase);if(!needle)return false;
  const word=ch=>Boolean(ch&&/[\p{L}\p{N}_]/u.test(ch));
  let offset=haystack.indexOf(needle);
  while(offset>=0){
    if((!word(needle[0])||!word(haystack[offset-1]))&&(!word(needle.at(-1))||!word(haystack[offset+needle.length])))return true;
    offset=haystack.indexOf(needle,offset+1);
  }
  return false;
}
const get=(doc,path)=>path.split('.').reduce((o,k)=>o?.[k],doc);
export class FontSearch {
  constructor(documents, taxonomy, manifest){
    this.docs=documents;this.attrs=taxonomy.attributes;this.manifest=manifest;
    this.byId=new Map(documents.map(d=>[String(d.id),d]));
    this.tags=new Map();
    for(const d of documents)for(const tag of d.tags??[]){if(!this.tags.has(tag))this.tags.set(tag,new Set());this.tags.get(tag).add(String(d.id));}
  }
  async init(){
    this.index=await create({schema:this.manifest.orama_schema,components:{tokenizer:{language:'english',stemming:false,stopWords:false}}});
    const normalize=o=>typeof o==='string'?fold(o):Array.isArray(o)?o.map(normalize):o&&typeof o==='object'?Object.fromEntries(Object.entries(o).map(([k,v])=>[k,normalize(v)])):o;
    const docs=this.docs.map(d=>({...normalize(d),id:String(d.id)}));
    await insertMultiple(this.index,docs,500);
    return this;
  }
  async run(source,{ai=false,embed}={}){
    const clauses=parseQuery(source,this.attrs);let ids=new Set(this.byId.keys());const scores=new Map();
    const groups=new Map();
    for(const clause of clauses)if(clause.kind==='tag'){
      if(!groups.has(clause.key))groups.set(clause.key,{positive:new Set(),negative:new Set(),hasPositive:false});
      const group=groups.get(clause.key);if(!clause.negative)group.hasPositive=true;
      for(const id of this.tags.get(clause.key+':'+clause.value)??[]) (clause.negative?group.negative:group.positive).add(id);
    }
    for(const group of groups.values())ids=new Set([...ids].filter(id=>(!group.hasPositive||group.positive.has(id))&&!group.negative.has(id)));
    const semantic=ai?clauses.filter(c=>c.kind==='text'&&c.field==='search'&&!c.exact&&!c.negative):[];
    for(const clause of clauses.filter(c=>c.kind!=='tag'&&!semantic.includes(c))){
      let matched,exclude=clause.negative;
      if(clause.kind==='tag'||clause.kind==='bool'){
        matched=this.tags.get(clause.key+':'+clause.value)??new Set();
        if(clause.kind==='bool')exclude=false;
      }else if(clause.kind==='range'){
        if(!clause.range){matched=new Set();exclude=false;}
        else{
          const path=this.manifest.numeric?.[clause.key]?.path??'n.'+clause.key;
          matched=new Set(this.docs.filter(d=>{const value=get(d,path);return Number.isFinite(value)&&value>=clause.range[0]&&value<=clause.range[1];}).map(d=>String(d.id)));
        }
      }else if(clause.exact){
        matched=new Set(this.docs.filter(d=>phraseMatch(get(d,clause.field),clause.value)).map(d=>String(d.id)));
      }else{
        // A non-exported scoped field matches nothing instead of widening the search.
        const field=clause.field.split('.');let schema=this.manifest.orama_schema;for(const part of field)schema=schema?.[part];
        if(!schema){matched=new Set();}else{
          const result=await search(this.index,{term:fold(clause.value),properties:[clause.field],tolerance:clause.value.length>7?2:1,threshold:0,limit:this.docs.length});
          matched=new Set(result.hits.map(h=>String(h.id)));
          if(!exclude)for(const h of result.hits)scores.set(String(h.id),(scores.get(String(h.id))??0)+h.score);
        }
      }
      ids=new Set([...ids].filter(id=>exclude?!matched.has(id):matched.has(id)));
    }
    if(semantic.length&&ids.size){
      const settings=this.manifest.semantic_search;
      if(!settings?.count||!embed)throw new Error('AI vectors are unavailable. Build and export the semantic index first.');
      const vector=await embed(semantic.map(c=>c.value).join(' '));
      const result=await search(this.index,{mode:'vector',vector:{property:settings.property,value:vector},similarity:settings.similarity??0.65,limit:this.docs.length});
      const hits=new Set(result.hits.map(h=>String(h.id)));
      ids=new Set([...ids].filter(id=>hits.has(id)));
      for(const hit of result.hits)scores.set(String(hit.id),(scores.get(String(hit.id))??0)+hit.score);
    }
    return [...ids].map(id=>({doc:this.byId.get(id),score:scores.get(id)??0})).sort((a,b)=>b.score-a.score||String(a.doc.name??'').localeCompare(String(b.doc.name??'')));
  }
}

// A button field has one control cycling Any → option 1 → option 2 → … → Any.
export function cycleButton(source,attributes,key){
  const attr=attributes.find(a=>a.key===key);
  const values=attr?.kind==='bool'?['true','false']:(attr?.options??[]).map(o=>o.key);
  const clauses=parseQuery(source,attributes).filter(p=>p.key===key);
  const current=clauses.length===1&&(attr?.kind==='bool'||!clauses[0].negative)?values.indexOf(clauses[0].value):-1;
  const cleared=clearField(source,attributes,key);
  if((clauses.length&&current<0)||current===values.length-1)return cleared;
  return selectBinary(cleared,attributes,key,values[current+1]??null);
}
