import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { searchAttributes, translator } from '../src/i18n.js';
import { canonicalQuery, FontSearch } from '../src/search.js';
const packs={};for(const code of ['en','vi'])packs[code]=JSON.parse(await readFile(new URL(`../locales/${code}.json`,import.meta.url)));
const attributes=[{key:'all_cap',kind:'bool'},{key:'monospace',kind:'bool'},
 {key:'spacing',kind:'single',options:['connected','clustered','separate','separatex2'].map(key=>({key}))},
 {key:'stroke_radius',kind:'number',display_key:'weight'},
 {key:'language',kind:'multi',options:[{key:'english'},{key:'vietnamese'}]}];
const searchAttrs=searchAttributes(attributes,packs);
test('localized labels, help and options come from replaceable JSON packs',()=>{
 const vi=translator(packs,'vi'),en=translator(packs,'en');
 assert.equal(vi.label(attributes[0]),'Toàn chữ hoa');assert.equal(en.label(attributes[0]),'All caps');
 assert.equal(vi.option('spacing','separatex2'),'Tách nhiều thành phần');
 assert.ok(vi.description(attributes[0]).length>=1);assert.notDeepEqual(vi.description(attributes[0]),en.description(attributes[0]));
});
test('Vietnamese and English tag labels resolve to the same canonical query',()=>{
 assert.equal(canonicalQuery('"Toàn chữ hoa" - "Đơn cách" "Liên kết ký tự":"Tách nhiều thành phần"',searchAttrs),'all_cap -monospace spacing:separatex2');
 assert.equal(canonicalQuery('"Hệ chữ & ngôn ngữ":"Tiếng Việt"',searchAttrs),'language:vietnamese');
 assert.equal(canonicalQuery('weight:10..50',searchAttrs),'stroke_radius:10..50');
 assert.equal(canonicalQuery('"Độ đậm":10..50',searchAttrs),'stroke_radius:10..50');
 assert.equal(canonicalQuery('Tên:"não cá"',searchAttrs),'name:"não cá"');
 assert.equal(canonicalQuery('"Toàn chữ hoa":Sai',searchAttrs),'-all_cap');
});
test('localized query and canonical query return identical fonts from an English-only index',async()=>{
 const docs=[{id:1,name:'Demo',search:'demo',tags:['all_cap:true','monospace:false','spacing:separatex2','language:vietnamese']},
 {id:2,name:'Other',search:'other',tags:['all_cap:false','monospace:true','spacing:separate','language:english']}];
 const engine=await new FontSearch(docs,{attributes:searchAttrs},{orama_schema:{name:'string',search:'string',tags:'string[]'}}).init();
 const localized='"Toàn chữ hoa" -"Đơn cách" "Liên kết ký tự":"Tách nhiều thành phần"';
 assert.deepEqual((await engine.run(localized)).map(r=>r.doc.id),[1]);
 assert.deepEqual((await engine.run(canonicalQuery(localized,searchAttrs))).map(r=>r.doc.id),[1]);
});
test('all packaged tag translations have nonempty labels and bullet explanations',()=>{
 for(const [key,en] of Object.entries(packs.en.attributes)){
   assert.ok(packs.vi.attributes[key]?.label,key);assert.ok(packs.vi.attributes[key]?.description?.length,key);
   assert.ok(en.description?.length,key);
 }
});
test('canonicalization preserves editing whitespace and incomplete quoted values',()=>{
 assert.equal(canonicalQuery('all_cap ',searchAttrs),'all_cap ');
 assert.equal(canonicalQuery('  spacing:connected   ',searchAttrs),'  spacing:connected   ');
 assert.equal(canonicalQuery('name:"nao ca',searchAttrs),'name:"nao ca');
 assert.equal(canonicalQuery('"Độ đậm":',searchAttrs),'stroke_radius:');
});
