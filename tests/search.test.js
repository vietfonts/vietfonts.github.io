import test from 'node:test';
import assert from 'node:assert/strict';
import { FontSearch, fold, tokenize, parseQuery, setFilter } from '../src/search.js';
const attributes=[
  {key:'italic',kind:'bool'},
  {key:'layout',kind:'single',options:[{key:'sans',label:'Sans serif'},{key:'serif',label:'Serif'}]},
  {key:'language',kind:'multi',options:[{key:'vietnamese',label:'Tiếng Việt'},{key:'english',label:'English'}]},
  {key:'note',kind:'text'}, {key:'contrast',kind:'number'}
];
const docs=[
  {id:1,name:'Não Cá',family:'Ocean',desc:'humanist type',t:{note:'rounded friendly'},tags:['italic:true','layout:sans','language:vietnamese','language:english'],n:{contrast:.2},v:{contrast:1}},
  {id:2,name:'Nao Caa',family:'Não Cá',desc:'editorial classic',t:{note:'serious'},tags:['italic:false','layout:serif','language:english'],n:{contrast:.9},v:{contrast:10}},
  {id:3,name:'Đường Phố',family:'Urban',desc:'display modern',t:{note:'thân thiện'},tags:['layout:sans','language:vietnamese'],n:{contrast:.5},v:{contrast:5}},
];
for(const doc of docs)doc.search=fold([doc.name,doc.family,doc.desc,...Object.values(doc.t)].join(' '));
const manifest={orama_schema:{name:'string',family:'string',desc:'string',search:'string',tags:'string[]',t:{note:'string'},n:{contrast:'number'},v:{contrast:'number'}},numeric:{contrast:{path:'v.contrast'}}};
const engine=await new FontSearch(docs,{attributes},manifest).init();
const ids=async q=>(await engine.run(q)).map(r=>r.doc.id).sort();
test('tokenization retains quoted phrases, field quotes, standalone minus and offsets',()=>{
  const q='  name:"nao ca" - "layout:sans" -italic language:english';
  const t=tokenize(q);assert.deepEqual(t.map(x=>[x.value,x.exact,x.negative]),[['name:nao ca',true,false],['layout:sans',true,true],['italic',false,true],['language:english',false,false]]);
  for(const token of t)assert.equal(q.slice(token.start,token.end),token.raw);
});
test('escaped quotes and incomplete quotes are safe while typing',()=>{
  assert.equal(tokenize('"a\\"b"')[0].value,'a"b');assert.equal(tokenize('name:"não cá')[0].value,'name:não cá');assert.deepEqual(tokenize('- '),[]);
});
test('Vietnamese accents and đ are folded',()=>assert.equal(fold('ĐƯỜNG phố'), 'duong pho'));
test('scoped exact phrase does not use fuzzy or other fields',async()=>assert.deepEqual(await ids('name:"nao ca"'),[1]));
test('quoted phrases preserve order and prevent fuzzy matching',async()=>{assert.deepEqual(await ids('"duong pho"'),[3]);assert.deepEqual(await ids('"duong phoo"'),[]);assert.deepEqual(await ids('"pho duong"'),[]);});
test('unquoted fuzzy terms search merged text and text tags',async()=>{assert.deepEqual(await ids('frendly'),[1]);assert.deepEqual(await ids('search: than thien'),[3]);assert.deepEqual(await ids('name:duong'),[3]);});
test('all positive text terms required',async()=>{assert.deepEqual(await ids('ocean friendly'),[1]);assert.deepEqual(await ids('ocean classic'),[]);});
test('exclusion supports attached and separate minus',async()=>{assert.deepEqual(await ids('-italic'),[2]);assert.deepEqual(await ids('- italic'),[2]);assert.deepEqual(await ids('-"layout:sans"'),[2]);assert.deepEqual(await ids('- modern'),[1,2]);});
test('bool false excludes unknown; absent bool applies no filter',async()=>{assert.deepEqual(await ids('italic'),[1]);assert.deepEqual(await ids(''),[1,2,3]);assert.deepEqual(await ids('italic:false'),[2]);});
test('multi tags use OR within their field',async()=>assert.deepEqual(await ids('language:vietnamese language:english'),[1,2,3]));
test('quoted tags and aliases recognized before phrase search',async()=>{assert.deepEqual(await ids('"layout:sans"'),[1,3]);assert.deepEqual(await ids('layout:"Sans serif"'),[1,3]);});
test('text attributes are scoped, accent-insensitive, fuzzy or quoted',async()=>{assert.deepEqual(await ids('note:frendly'),[1]);assert.deepEqual(await ids('note:"than thien"'),[3]);assert.deepEqual(await ids('note:"classic"'),[]);});
test('normalized slider ranges use their own field',async()=>{assert.deepEqual(await ids('contrast:1..5'),[1,3]);assert.deepEqual(await ids('-contrast:1..5'),[2]);assert.deepEqual(await ids('contrast:oops'),[]);});
test('sidebar recognizes typed aliases and quoted tokens; preserves unrelated words',()=>{
  assert.equal(setFilter('ocean "layout:sans" language:english',attributes,'layout','sans'),'ocean language:english');
  assert.equal(setFilter('name:"não cá" layout:serif',attributes,'layout','sans'),'name:"não cá" layout:sans');
  assert.equal(setFilter('italic language:english',attributes,'italic','true',true),'language:english -italic');
  assert.equal(setFilter('- italic ocean',attributes,'italic',null),'ocean');
  assert.equal(setFilter('language:english',attributes,'language','vietnamese'),'language:english language:vietnamese');
});
test('single values replace existing field while multi values coexist',()=>{
  assert.equal(setFilter('layout:sans',attributes,'layout','serif'),'layout:serif');
  assert.equal(parseQuery('"italic"',attributes)[0].kind,'bool');
});
