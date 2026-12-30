import test from 'node:test';
import assert from 'node:assert/strict';
import {cycleChoice,clearField,selectBinary,cycleButton,FontSearch} from '../src/search.js';
import {resolveLayout,rendererFor} from '../src/filter-layout.js';
const attrs=[{key:'layout',kind:'single',options:[{key:'sans'},{key:'serif'},{key:'script'}]},
 {key:'language',kind:'multi',options:[{key:'vi'},{key:'en'},{key:'fr'}]},{key:'flag',kind:'bool'}];
test('sole choice cycles include, exclude, none',()=>{
 let q=cycleChoice('hello',attrs,'layout','sans');assert.equal(q,'hello layout:sans');
 q=cycleChoice(q,attrs,'layout','sans');assert.equal(q,'hello -layout:sans');
 assert.equal(cycleChoice(q,attrs,'layout','sans'),'hello');
});
test('multiple choices toggle off without changing include/exclude mode',()=>{
 let q=cycleChoice('layout:sans',attrs,'layout','serif');assert.equal(q,'layout:sans layout:serif');
 q=cycleChoice(q,attrs,'layout','sans');assert.equal(q,'layout:serif');
 q=cycleChoice(q,attrs,'layout','serif');assert.equal(q,'-layout:serif');
 q=cycleChoice(q,attrs,'layout','script');assert.equal(q,'-layout:serif -layout:script');
 assert.equal(cycleChoice(q,attrs,'layout','serif'),'-layout:script');
});
test('Any clears a field and keeps unrelated clauses',()=>assert.equal(clearField('name:"foo bar" layout:sans -layout:serif flag',attrs,'layout'),'name:"foo bar" flag'));
test('binary controls have explicit any, true and false; unknown is not false',()=>{
 assert.equal(selectBinary('',attrs,'flag','true'),'flag');assert.equal(selectBinary('flag',attrs,'flag','false'),'-flag');
 assert.equal(selectBinary('-flag',attrs,'flag','false'),'');assert.equal(selectBinary('flag',attrs,'flag',null),'');
});
test('all choices use OR by field, AND across fields, negatives exclude any',async()=>{
 const docs=[{id:1,search:'one',tags:['layout:sans','language:vi']},{id:2,search:'two',tags:['layout:serif','language:en']},{id:3,search:'three',tags:['layout:script','language:fr']},{id:4,search:'four',tags:[]}];
 const engine=await new FontSearch(docs,{attributes:attrs},{orama_schema:{search:'string',tags:'string[]'}}).init();
 const ids=async q=>(await engine.run(q)).map(r=>r.doc.id).sort();
 assert.deepEqual(await ids('layout:sans layout:serif'),[1,2]);
 assert.deepEqual(await ids('layout:sans layout:serif language:en'),[2]);
 assert.deepEqual(await ids('-layout:sans -layout:serif'),[3,4]);
 assert.deepEqual(await ids('language:vi language:en'),[1,2]);
});
test('layout honors nested order, hidden fields, collapse defaults and excluded fields',()=>{
 const cfg={include_unlisted:true,excluded_fields:['language'],nodes:[{id:'custom',kind:'block',open:false,children:[{kind:'field',key:'flag',hidden:true},{kind:'field',key:'layout',render:'buttons'}]}]};
 const tree=resolveLayout(cfg,attrs,{});assert.equal(tree[0].open,false);assert.deepEqual(tree[0].children.map(n=>n.key),['layout']);assert.equal(tree.length,1);
 assert.equal(rendererFor(attrs[0],{}),'choices');assert.equal(rendererFor(attrs[2],{}),'buttons');assert.equal(rendererFor(attrs[2],{render:'switch'}),'switch');
});

test('one button cycles bool Any, true, false and Any while preserving other search clauses',()=>{
 let q='name:"Font"';q=cycleButton(q,attrs,'flag');assert.equal(q,'name:"Font" flag');
 q=cycleButton(q,attrs,'flag');assert.equal(q,'name:"Font" -flag');
 q=cycleButton(q,attrs,'flag');assert.equal(q,'name:"Font"');
});
test('one button cycles configured choices and clears mixed or excluded query states explicitly',()=>{
 let q='';for(const value of ['sans','serif','script']){q=cycleButton(q,attrs,'layout');assert.equal(q,'layout:'+value);}
 assert.equal(cycleButton(q,attrs,'layout'),'');
 assert.equal(cycleButton('hello -layout:sans',attrs,'layout'),'hello');
 assert.equal(cycleButton('layout:sans layout:serif',attrs,'layout'),'');
});
