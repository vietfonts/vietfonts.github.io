import test from 'node:test';
import assert from 'node:assert/strict';
import { FontSearch } from '../src/search.js';
import { feedbackURL } from '../src/feedback.js';
const vector=(a,b=0)=>[a,b,...new Array(1022).fill(0)];
const docs=[
  {id:1,name:'Book',search:'classic book serif',tags:['layout:serif','italic:false'],'text-vector':vector(1)},
  {id:2,name:'Screen',search:'modern screen sans',tags:['layout:sans','italic:true'],'text-vector':vector(0,1)},
  {id:3,name:'Unindexed',search:'classic book serif',tags:['layout:serif']},
];
const taxonomy={attributes:[{key:'layout',kind:'single',options:[{key:'serif'},{key:'sans'}]},{key:'italic',kind:'bool'}]};
const manifest={orama_schema:{name:'string',search:'string',tags:'string[]','text-vector':'vector[1024]'},semantic_search:{count:2,property:'text-vector',similarity:0.5}};

test('AI replaces free fuzzy text with one semantic query and retains hard filters',async()=>{
  const engine=await new FontSearch(docs,taxonomy,manifest).init();let calls=[];
  const embed=async text=>{calls.push(text);return vector(1);};
  assert.deepEqual((await engine.run('thanh lịch cổ điển',{ai:true,embed})).map(r=>r.doc.id),[1]);
  assert.deepEqual(calls,['thanh lịch cổ điển']);
  assert.deepEqual((await engine.run('thanh lịch layout:sans',{ai:true,embed})).map(r=>r.doc.id),[]);
  assert.deepEqual((await engine.run('thanh lịch -italic',{ai:true,embed})).map(r=>r.doc.id),[1]);
  assert.deepEqual((await engine.run('thanh lịch "classic book"',{ai:true,embed})).map(r=>r.doc.id),[1]);
  assert.deepEqual((await engine.run('thanh lịch -book',{ai:true,embed})).map(r=>r.doc.id),[]);
});

test('tag-only and exact queries avoid model loading; fuzzy mode stays usable',async()=>{
  const engine=await new FontSearch(docs,taxonomy,manifest).init();
  const embed=()=>{throw new Error('Should not load model');};
  assert.equal((await engine.run('layout:serif',{ai:true,embed})).length,2);
  assert.equal((await engine.run('"classic book"',{ai:true,embed})).length,2);
  assert.equal((await engine.run('classik',{ai:false,embed})).length,2);
});

test('missing vectors never silently fall back to fuzzy search',async()=>{
  const engine=await new FontSearch(docs,taxonomy,{...manifest,semantic_search:{count:0}}).init();
  await assert.rejects(engine.run('classic',{ai:true,embed:()=>vector(1)}),/unavailable/);
});

test('Google Form prefill encodes canonical fields and opens only Google viewform links',()=>{
  const template='https://docs.google.com/forms/d/e/ABC/viewform?usp=pp_url&entry.1={font_id}&entry.2={field}&entry.3={new_value}&entry.4={submitted_at}&entry.5={country}';
  const result=new URL(feedbackURL(template,{font_id:45,field:'language',new_value:'vi; en & test',submitted_at:'2026-11-04T12:00:00Z'}));
  assert.equal(result.searchParams.get('entry.1'),'45');
  assert.equal(result.searchParams.get('entry.2'),'language');
  assert.equal(result.searchParams.get('entry.3'),'vi; en & test');
  assert.equal(result.searchParams.get('entry.4'),'2026-11-04T12:00:00Z');
  assert.equal(result.searchParams.get('entry.5'),'');
  assert.equal(feedbackURL('javascript:alert(1)',{}),null);
  assert.equal(feedbackURL('https://docs.google.com.evil.example/forms/d/e/x/viewform',{}),null);
});
