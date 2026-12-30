import { FontSearch, fold, parseQuery, tokenize, quote, setFilter, canonicalQuery, cycleChoice, clearField, selectBinary, cycleButton } from './search.js';
import { browserEmbedder } from './semantic.js';
import { downloadURL } from './download.js';
import { feedbackURL } from './feedback.js';
import { resolveLayout, configFields, rendererFor } from './filter-layout.js';
import { loadExport } from './data.js';
import { loadLanguages, searchAttributes, translator } from './i18n.js';
import { overlayController } from './overlays.js';
const $=id=>document.getElementById(id);
const el=(tag,attrs={},...children)=>{const n=document.createElement(tag);for(const[k,v]of Object.entries(attrs)){if(k==='text')n.textContent=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else n.setAttribute(k,String(v));}n.append(...children.flat().filter(v=>v!=null));return n;};
let engine,manifest,attributes=[],baseURL,results=[],shown=0,revision=0,suggestionIndex=-1,suggestions=[],buttons=[],sliders=[];
let packs={},language='en',tr=translator({},'en'),activeDialogDoc=null;
const input=$('search');
const initialURL=new URL(location.href);
input.value=initialURL.searchParams.get('q')??'';
const mobileLayout=matchMedia('(max-width:700px)');
let inputMethod='keyboard',savedScroll=null,drawerReturnFocus=null,editMode=false,dismissedTap=null;
const fieldHelp=el('dialog',{id:'field-help','aria-labelledby':'field-help-title'});
document.body.append(fieldHelp);
const overlays=overlayController({onChange:applyOverlays});
function applyOverlays(stack){
  hideTooltip();hideSuggestions();
  const drawer=mobileLayout.matches&&stack.some(item=>item.id==='filters');
  const wasDrawer=document.body.classList.contains('show-filters');
  if(drawer&&!wasDrawer)drawerReturnFocus=document.activeElement;
  document.body.classList.toggle('show-filters',drawer);
  $('filter-backdrop').hidden=!drawer;
  $('mobile-filters').setAttribute('aria-expanded',String(drawer));
  document.querySelector('main').inert=drawer;
  document.querySelector('.topbar').inert=drawer;
  $('filters').inert=mobileLayout.matches&&!drawer;
  if(drawer){$('filters').setAttribute('role','dialog');$('filters').setAttribute('aria-modal','true');}
  else{$('filters').removeAttribute('role');$('filters').removeAttribute('aria-modal');}
  if(stack.length&&savedScroll===null){
    savedScroll={x:scrollX,y:scrollY};
    document.body.style.setProperty('--locked-scroll-top',`-${savedScroll.y}px`);
    document.body.classList.add('overlay-scroll-locked');
  }else if(!stack.length&&savedScroll!==null){
    const position=savedScroll;savedScroll=null;
    document.body.classList.remove('overlay-scroll-locked');document.body.style.removeProperty('--locked-scroll-top');
    window.scrollTo(position.x,position.y);
  }
  for(const id of ['font-dialog','help','field-help']){
    const entry=stack.find(item=>item.id===id),dialog=$(id);
    if(!entry){if(dialog.open)dialog.close();continue;}
    if(id==='font-dialog'&&(!dialog.open||activeDialogDoc?.id!==entry.value)){
      const doc=engine?.docs.find(doc=>String(doc.id)===String(entry.value));
      if(!doc)continue;
      renderFont(doc);
    }
    if(id==='field-help')renderFieldHelp(entry.value);
    if(!dialog.open)dialog.showModal();
  }
  if(drawer&&!wasDrawer)$('filters-close').focus({preventScroll:true});
  if(!drawer&&wasDrawer){drawerReturnFocus?.focus({preventScroll:true});drawerReturnFocus=null;}
  if(engine)writeQueryURL();
}
function closeOverlay(){overlays.close();}
function openDrawer(){if(mobileLayout.matches)overlays.open('filters');}
$('filters').inert=mobileLayout.matches;
mobileLayout.addEventListener('change',()=>{
  if(!mobileLayout.matches)overlays.remove('filters');
  else $('filters').inert=!document.body.classList.contains('show-filters');
  if(engine)updateViewLabels();
});
const headerObserver=new ResizeObserver(()=>{
  document.documentElement.style.setProperty('--topbar-height',document.querySelector('.topbar').getBoundingClientRect().height+'px');
});
headerObserver.observe(document.querySelector('.topbar'));
function updateVisualViewport(){
  if(!window.visualViewport)return;
  document.documentElement.style.setProperty('--visual-height',window.visualViewport.height+'px');
  document.documentElement.style.setProperty('--visual-offset-top',window.visualViewport.offsetTop+'px');hideTooltip();
}
window.visualViewport?.addEventListener('resize',updateVisualViewport);
window.visualViewport?.addEventListener('scroll',updateVisualViewport);
updateVisualViewport();
document.addEventListener('pointerdown',event=>{inputMethod=event.pointerType;dismissedTap=null;},true);
document.addEventListener('click',event=>{
  // Removing a touch backdrop can retarget its delayed click to the card below.
  // Consume that click; a new pointerdown always starts a separate gesture.
  if(dismissedTap&&performance.now()-dismissedTap.time<1000&&Math.hypot(event.clientX-dismissedTap.x,event.clientY-dismissedTap.y)<12){
    dismissedTap=null;event.preventDefault();event.stopImmediatePropagation();
  }
},true);
document.addEventListener('keydown',event=>{
  inputMethod='keyboard';dismissedTap=null;
  if(event.key==='Escape'&&overlays.stack.length){event.preventDefault();closeOverlay();return;}
  if(event.key==='Tab'&&overlays.stack.at(-1)?.id==='filters'){
    const nodes=[...$('filters').querySelectorAll('button,input,select,summary,a[href],[tabindex="0"]')].filter(n=>!n.disabled&&n.getClientRects().length&&!n.closest('[hidden]'));
    const first=nodes[0],last=nodes.at(-1);
    if(event.shiftKey&&(document.activeElement===first||!$('filters').contains(document.activeElement))){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&(document.activeElement===last||!$('filters').contains(document.activeElement))){event.preventDefault();first?.focus();}
  }
},true);
// Dismiss on a completed tap, never a swipe. Some touch browsers suppress the
// compatibility click immediately after a pan, so use pointerup for touch.
function dismissOnTap(node){
  let start=null;
  node.addEventListener('pointerdown',event=>{start={x:event.clientX,y:event.clientY,id:event.pointerId};});
  node.addEventListener('pointermove',event=>{if(start&&Math.hypot(event.clientX-start.x,event.clientY-start.y)>10)start=null;});
  node.addEventListener('pointercancel',()=>start=null);
  node.addEventListener('pointerup',event=>{
    const tap=start&&start.id===event.pointerId&&Math.hypot(event.clientX-start.x,event.clientY-start.y)<=10;start=null;
    if(tap&&event.pointerType==='touch'){
      dismissedTap={x:event.clientX,y:event.clientY,time:performance.now()};event.preventDefault();closeOverlay();
    }
  });
  node.addEventListener('click',event=>{if(event.pointerType!=='touch')closeOverlay();});
}
dismissOnTap($('filter-backdrop'));dismissOnTap($('filters-close'));
for(const id of ['font-dialog','help','field-help']){
  const dialog=$(id);let backdropStart=false;
  const outside=event=>{const r=dialog.getBoundingClientRect();return event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom;};
  dialog.addEventListener('pointerdown',event=>{backdropStart=event.target===dialog&&outside(event);});
  dialog.addEventListener('click',event=>{
    if(backdropStart&&event.target===dialog&&outside(event))closeOverlay();backdropStart=false;
  });
  dialog.addEventListener('cancel',event=>{event.preventDefault();closeOverlay();});
  dialog.addEventListener('submit',event=>{if(event.target.matches('form[method="dialog"]')){event.preventDefault();closeOverlay();}});
}
let layout=[],embed,cycleButtons=[];
const fieldConfig=key=>configFields(manifest?.filters?.nodes??layout).find(n=>n.key===key)??{};
const nodeLabel=node=>node.labels?.[language]||node.label||node.labels?.en;
const label=attr=>nodeLabel(fieldConfig(attr.key))||tr.label(attr);
const option=(key,value)=>tr.option(key,value);
const t=key=>tr.ui(key);
const queryAttrs=()=>engine?.attrs??attributes;
let imageObserver;
if('IntersectionObserver'in window)imageObserver=new IntersectionObserver(entries=>{for(const e of entries)if(e.isIntersecting){const img=e.target;img.src=img.dataset.src;imageObserver.unobserve(img);}},{rootMargin:'300px'});
function imageURL(relative){
  // Exported previews are local assets, never active schemes or remote trackers.
  if(!relative||relative.startsWith('/')||relative.includes('\\'))return null;
  const url=new URL(relative,baseURL);
  return url.origin===baseURL.origin&&url.pathname.startsWith(new URL('.',baseURL).pathname)?url.href:null;
}
function addToken(key,value,negative=false){
  const attr=attributes.find(a=>a.key===key);
  input.value=attr&&['single','multi'].includes(attr.kind)&&value!==null?cycleChoice(input.value,queryAttrs(),key,value):setFilter(input.value,queryAttrs(),key,value,negative);
  hideSuggestions();runSearch();
}
function chooseBinary(key,value){input.value=selectBinary(input.value,queryAttrs(),key,value);hideSuggestions();runSearch();}
function clearChoice(key){input.value=clearField(input.value,queryAttrs(),key);hideSuggestions();runSearch();}
function syncFilters(){
  const clauses=parseQuery(input.value,queryAttrs());
  for(const {button,attr}of cycleButtons){
    const active=clauses.filter(c=>c.key===attr.key),values=attr.kind==='bool'?['true','false']:(attr.options??[]).map(o=>o.key);
    const single=active.length===1?active[0]:null;
    const negative=Boolean(single&&(attr.kind==='bool'?single.value==='false':single.negative));
    const text=active.length?active.map(c=>(c.negative&&attr.kind!=='bool'?'− ':'')+option(attr.key,c.value)).join(' / '):t('any');
    button.textContent=text;button.dataset.value=single?.value??'';
    button.dataset.state=active.length?(single?'selected':'mixed'):'any';
    button.dataset.negative=String(negative);button.setAttribute('aria-pressed',String(active.length>0));
    button.setAttribute('aria-label',label(attr)+': '+text);
    button.style.setProperty('--filter-state-hue',String(135+70*Math.max(0,values.indexOf(single?.value))));
  }
  for(const {button,key,value,kind,any}of buttons){
    const active=clauses.filter(c=>c.key===key);
    const match=any?active.length===0:active.find(c=>c.value===value);
    button.setAttribute('aria-pressed',String(Boolean(match)));button.dataset.negative=String(Boolean(!any&&match&&(kind==='bool'?match.value==='false':match.negative)));
    if(kind==='bool'&&!any)button.setAttribute('aria-label',`${key}: ${value}`);
  }
  for(const {key,lo,hi,value,meta}of sliders){
    const clause=clauses.find(c=>c.key===key&&c.kind==='range'&&!c.negative&&c.range);
    lo.value=clause?.range[0]??meta.min;hi.value=clause?.range[1]??meta.max;
    value.textContent=clause?`${clause.range[0]} – ${clause.range[1]}`:t('any');
  }
}
async function runSearch(){
  const current=++revision;
  if(!engine)return;
  const canonical=canonicalQuery(input.value,queryAttrs());
  if(canonical!==input.value){input.value=canonical;hideSuggestions();}
  syncFilters();$('status').textContent=t('searching');
  try{
    const found=await engine.run(input.value,{ai:$('ai-search').checked,embed});if(current!==revision)return;results=found;
    writeQueryURL();
    render();
  }catch(error){if(current===revision){$('status').textContent='Search failed: '+error.message;$('status').classList.add('error');}}
}
function writeQueryURL(){
  const u=new URL(location.href);if(input.value)u.searchParams.set('q',input.value);else u.searchParams.delete('q');
  if($('ai-search').checked)u.searchParams.set('ai','1');else u.searchParams.delete('ai');
  history.replaceState(history.state,'',u);
}
function displayed(){
  let rows=results;const filter=fold($('preview-filter').value);
  if(filter)rows=rows.filter(r=>fold(r.doc.name).includes(filter));
  const sort=$('sort').value;
  if(sort!=='relevance')rows=[...rows].sort((a,b)=>String(a.doc[sort]??'').localeCompare(String(b.doc[sort]??'')));
  return rows;
}
function tagLabel(key,value){
  const attr=attributes.find(a=>a.key===key)??{key};
  return attr.kind==='bool'?`${label(attr)}: ${option(key,value)}`:option(key,value);
}
function downloadButton(doc){
  const href=downloadURL(doc.url);if(!href)return null;
  return el('a',{class:'font-download',href,download:'',target:'_blank',rel:'noopener noreferrer',text:'↓ '+t('download'),
    'aria-label':t('download')+': '+(doc.name??doc.id),onclick:event=>event.stopPropagation()});
}
function card(doc){
  const info=el('div',{class:'font-info'},el('h2',{text:doc.name||`Font #${doc.id}`}));
  const metadata=[doc.family,doc.style,doc.author].filter(Boolean);
  if(metadata.length)info.append(el('p',{text:metadata.join(' · ')}));
  const tags=el('div',{class:'font-tags'});
  for(const tag of (doc.tags??[]).slice(0,8)){
    const at=tag.indexOf(':'),key=tag.slice(0,at),value=tag.slice(at+1),attr=attributes.find(a=>a.key===key);
    tags.append(el('button',{text:tagLabel(key,value),onclick:event=>{event.stopPropagation();addToken(key,attr?.kind==='bool'?'true':value,attr?.kind==='bool'&&value==='false');}}));
  }
  info.append(tags);
  const download=downloadButton(doc);if(download)info.append(download);
  const preview=el('div',{class:'font-preview'}),url=imageURL(doc.img);
  if(url){
    const img=el('img',{'data-src':url,alt:doc.name??t('fonts'),loading:'lazy',decoding:'async',width:'900',height:'180'});
    img.addEventListener('error',()=>preview.replaceChildren(el('span',{class:'muted',text:t('preview_missing')})),{once:true});
    preview.append(img);if(imageObserver)imageObserver.observe(img);else img.src=url;
  }else preview.append(el('span',{class:'preview-placeholder',text:doc.name||t('no_preview')}));
  const node=el('article',{class:'font-card',tabindex:'0','aria-haspopup':'dialog','aria-label':`${t('font_details')}: ${doc.name??doc.id}`},info,preview);
  let press=null,dragged=false;
  node.addEventListener('pointerdown',event=>{press={x:event.clientX,y:event.clientY};dragged=false;});
  node.addEventListener('pointermove',event=>{if(press&&Math.hypot(event.clientX-press.x,event.clientY-press.y)>10)dragged=true;});
  node.addEventListener('pointercancel',()=>{dragged=true;press=null;});
  node.addEventListener('click',event=>{
    if(dragged||overlays.stack.length||event.target.closest('button,a,input,select,textarea'))return;
    openFont(doc);
  });
  node.addEventListener('keydown',event=>{if(!overlays.stack.length&&event.target===node&&['Enter',' '].includes(event.key)){event.preventDefault();openFont(doc);}});
  return node;
}
function openFont(doc){
  if(overlays.stack.length)return;
  overlays.open('font-dialog',doc.id);
}
function renderFont(doc,preserveEdit=false){
  if(!preserveEdit)editMode=false;
  activeDialogDoc=doc;
  $('font-dialog').classList.toggle('editing',editMode);
  $('font-dialog-title').textContent=doc.name??`Font #${doc.id}`;
  const root=$('font-dialog-content');root.replaceChildren();
  const url=imageURL(doc.img);
  if(url)root.append(el('div',{class:'detail-preview'},el('img',{src:url,alt:doc.name??t('fonts'),decoding:'async'})));
  const download=downloadButton(doc),actions=el('div',{class:'font-download-actions'});
  if(download)actions.append(download);
  const edit=el('button',{type:'button',class:'font-edit',text:t('edit'),'aria-pressed':String(editMode),onclick:()=>{
    editMode=!editMode;$('font-dialog').classList.toggle('editing',editMode);edit.setAttribute('aria-pressed',String(editMode));
    root.querySelectorAll('.feedback-pencil').forEach(link=>link.hidden=!editMode);
  }});
  actions.append(edit);root.append(actions);
  const metadata=el('dl',{class:'font-metadata'});
  const add=(key,value,field,raw=value)=>{
    if(value===undefined||value===null||value==='')return;
    const cell=el('dd',{text:String(value)});
    if(field){
      const href=feedbackURL(manifest.feedback?.google_form_url,{font_id:doc.id,field,new_value:raw});
      if(href){const pencil=el('a',{class:'feedback-pencil',href,target:'_blank',rel:'noopener noreferrer','aria-label':t('suggest_edit')+': '+key,title:t('suggest_edit'),text:'✏️'});pencil.hidden=!editMode;cell.append(pencil);}
    }
    metadata.append(el('dt',{text:key}),cell);
  };
  for(const key of ['name','family','style','author','collection','desc'])add(t(key),doc[key],key==='desc'?'description':key);
  for(const tag of doc.tags??[]){const at=tag.indexOf(':'),key=tag.slice(0,at),value=tag.slice(at+1);add(label(attributes.find(a=>a.key===key)??{key}),option(key,value),key,attributes.find(a=>a.key===key)?.kind==='multi'?(doc.tags??[]).filter(tag=>tag.startsWith(key+':')).map(tag=>tag.slice(key.length+1)).join('; '):value);}
  for(const [key,value]of Object.entries(doc.n??{})){
    const attr=attributes.find(a=>a.key===key)??{key};
    add(label(attr),`${value}${attr.unit?' '+attr.unit:''}${doc.v?.[key]!==undefined?' · '+doc.v[key]+' / '+manifest.numeric[key].levels+' '+t('levels'):''}`,key,String(value));
  }
  for(const [key,value]of Object.entries(doc.t??{}))add(label(attributes.find(a=>a.key===key)??{key}),value,key);
  root.append(metadata);
  if(!root.querySelector('.feedback-pencil'))edit.hidden=true;
}
function render(append=false){
  const rows=displayed();
  if(!append){imageObserver?.disconnect();$('results').replaceChildren();shown=0;}
  const end=Math.min(shown+60,rows.length);const fragment=document.createDocumentFragment();
  for(const row of rows.slice(shown,end))fragment.append(card(row.doc));$('results').append(fragment);shown=end;
  $('more').hidden=shown>=rows.length;
  $('status').classList.remove('error');$('status').textContent=`${rows.length.toLocaleString()} ${t('fonts').toLowerCase()}${input.value?' '+t('match'):''} · ${shown.toLocaleString()} ${t('shown')}`;
  $('active-query').textContent=input.value?`${parseQuery(input.value,queryAttrs()).length} ${t('terms')}`:'';
  const count=parseQuery(input.value,queryAttrs()).filter(c=>c.kind!=='text').length;
  $('filter-count').hidden=!count;$('filter-count').textContent=` (${count})`;
  if(!rows.length)$('results').append(el('div',{class:'empty-state'},el('h2',{text:t('no_match')}),el('p',{text:t('try_less')})));
}
function buildFilters(){
  buttons=[];sliders=[];cycleButtons=[];const root=$('filter-groups');root.replaceChildren();
  layout=resolveLayout(manifest.filters,attributes,manifest.numeric);
  const destinations=new Map();
  const buildTree=(nodes,parent)=>{let buttonGrid=null;for(const node of nodes){
    if(node.kind==='block'){
      buttonGrid=null;
      const block=el('details',{class:'filter-block'+(node.id==='shape'?' shape-section':''),'data-block-id':node.id},el('summary',{text:nodeLabel(node)||t('filters')}));
      block.open=node.open!==false;parent.append(block);buildTree(node.children??[],block);
    }else{
      const attr=attributes.find(a=>a.key===node.key);
      const compact=attr&&rendererFor(attr,node)==='buttons';
      if(compact&&!buttonGrid){buttonGrid=el('div',{class:'filter-button-grid'});parent.append(buttonGrid);}
      if(!compact)buttonGrid=null;
      const slot=el('div',{'data-field-slot':node.key});(buttonGrid??parent).append(slot);destinations.set(node.key,slot);
    }
  }};buildTree(layout,root);
  const configs=configFields(layout);
  for(const node of configs){
    const attr=attributes.find(a=>a.key===node.key);if(!attr)continue;
    if(attr.kind==='text')continue;
    const key=attr.key;
    if(rendererFor(attr,node)==='buttons'){
      const title=el('div',{class:'filter-cycle-title',text:label(attr),id:'filter-title-'+key});
      const button=el('button',{type:'button',class:'cycle-button',text:t('any'),'aria-pressed':'false',onclick:()=>{
        input.value=cycleButton(input.value,queryAttrs(),key);hideSuggestions();runSearch();
      }});
      const field=el('section',{class:'filter-group filter-cycle-field','data-field':key},title,button);
      attachTooltip(title,attr);attachTooltip(button,attr);
      cycleButtons.push({button,attr});destinations.get(key).replaceWith(field);continue;
    }
    const group=el('details',{class:'filter-group','data-field':key,open:''},el('summary',{},el('span',{text:label(attr)})));
    const options=el('div',{class:'filter-options'});
    const renderer=rendererFor(attr,node);
    if(['number','int'].includes(attr.kind)){
      const meta=manifest.numeric?.[key];if(!meta)continue;
      const value=el('span',{class:'muted',text:t('any')});group.firstChild.append(value);
      const hist=el('div',{class:'histogram','aria-hidden':'true'});const max=Math.max(...meta.histogram,1);
      hist.append(...meta.histogram.map(count=>el('i',{style:`height:${Math.max(2,count/max*100)}%`})));
      const lo=el('input',{type:'range',min:meta.min,max:meta.max,step:meta.step,value:meta.min,'aria-label':key+' minimum'});
      const hi=el('input',{type:'range',min:meta.min,max:meta.max,step:meta.step,value:meta.max,'aria-label':key+' maximum'});
      const apply=event=>{
        if(Number(lo.value)>Number(hi.value)){if(event.target===lo)hi.value=lo.value;else lo.value=hi.value;}
        const query=`${lo.value}..${hi.value}`;
        // Remove an earlier range before adding a changed one, preserving other terms.
        input.value=setFilter(input.value,queryAttrs(),key,null);
        if(Number(lo.value)!==meta.min||Number(hi.value)!==meta.max)input.value=setFilter(input.value,queryAttrs(),key,query);
        runSearch();
      };
      lo.addEventListener('input',apply);hi.addEventListener('input',apply);
      group.append(hist,el('div',{class:'range-inputs'},lo,hi),el('div',{class:'range-labels'},el('span',{text:meta.min}),el('span',{text:meta.max})),el('p',{class:'metric-hint',text:meta.levels?`${meta.levels} ${t('levels')} · ${t('original')} ${meta.source_min.toPrecision(4)} – ${meta.source_max.toPrecision(4)}${attr.unit?' '+attr.unit:''}`:attr.unit??''}));
      group.append(el('button',{class:'range-reset',text:t('reset_range'),onclick:()=>addToken(key,null)}));
      const endpoints={stroke_radius:['light','heavy','G'],contrast_ratio:['high','even','O'],x_height_ratio:['small','large','Hx'],proportion:['narrow','wide','m']};
      if(endpoints[key]){
        const [left,right,sample]=endpoints[key];
        const labels=group.querySelector('.range-labels');labels.replaceChildren(el('span',{text:t(left)}),el('span',{text:t(right)}));
        const examples=el('div',{class:'shape-examples '+key,'aria-hidden':'true'},...[0,1,2].map(i=>el('span',{'data-level':i,text:sample})));
        group.append(examples);
      }
      const measured=engine.docs.filter(d=>Number.isFinite(d.n?.[key])).length;
      group.append(el('p',{class:'metric-hint',text:`${t('not_measured')}: ${(manifest.n_fonts-measured).toLocaleString()}`}));
      sliders.push({key,lo,hi,value,meta});
    }else if(attr.kind==='bool'||attr.options?.length===2){
      const values=attr.kind==='bool'?['true','false']:attr.options.map(o=>o.key);
      options.classList.add('binary-options');if(renderer==='switch')options.classList.add('switch-options');
      const any=el('button',{class:'binary-button',text:t('any'),'aria-pressed':'false',onclick:()=>clearChoice(key)});
      buttons.push({button:any,key,any:true});options.append(any);
      for(const value of values){
        const count=engine.tags.get(key+':'+value)?.size??0;
        const button=el('button',{class:'binary-button','data-value':value, 'aria-pressed':'false',onclick:()=>chooseBinary(key,value)},el('span',{text:option(key,value)}),el('small',{text:count.toLocaleString()}));
        attachTooltip(button,attr,value);options.append(button);buttons.push({button,key,value,kind:attr.kind});
      }
      group.append(options);
    }else{
      const any=el('button',{class:'tag-button',text:t('any'),'aria-pressed':'false',onclick:()=>clearChoice(key)});
      options.append(any);buttons.push({button:any,key,any:true});
      for(const value of attr.options??[]){
        const count=engine.tags.get(key+':'+value.key)?.size??0;
        const button=el('button',{class:'tag-button','data-value':value.key,'aria-pressed':'false',onclick:()=>addToken(key,value.key)},el('span',{text:tr.option(key,value.key)}),el('small',{text:count.toLocaleString()}));
        attachTooltip(button,attr,value.key);options.append(button);buttons.push({button,key,value:value.key,kind:attr.kind});
      }
      group.append(options);
    }
    attachTooltip(group.firstChild,attr);destinations.get(key).replaceWith(group);
  }
  $('filter-loading').hidden=true;
  if(!root.children.length)root.append(el('p',{class:'muted',text:'No filter fields exported.'}));
}
function hideSuggestions(){$('suggestions').hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');suggestionIndex=-1;}
function completeTag(suggestion){
  const caret=input.selectionStart??input.value.length;
  const token=tokenize(input.value).find(t=>t.start<=caret&&t.end>=caret);
  const start=token?.start??caret,end=token?.end??caret;
  const negative=token?.negative?'-':'';
  const text=negative+suggestion.token+(suggestion.token.endsWith(':')?'':' ');
  input.value=input.value.slice(0,start)+text+input.value.slice(end).replace(/^\s+/,'');
  input.focus();input.setSelectionRange(start+text.length,start+text.length);hideSuggestions();runSearch();
}
function showSuggestions(){
  if(!engine)return;
  const caret=input.selectionStart??input.value.length;
  const token=tokenize(input.value).find(t=>t.start<=caret&&t.end>=caret);
  if(!token){hideSuggestions();return;}
  const term=fold(token.value);const all=[];
  for(const attr of attributes){
    if(attr.kind==='bool')all.push({token:attr.key,label:label(attr)});
    else if(['single','multi'].includes(attr.kind))for(const option of attr.options??[])all.push({token:attr.key+':'+quote(option.key),label:label(attr)+' · '+tr.option(attr.key,option.key)});
    else all.push({token:attr.key+':',label:label(attr)});
  }
  suggestions=all.filter(s=>fold(s.token)!==term&&(fold(s.token).includes(term)||fold(s.label).includes(term))).slice(0,10);
  if(!suggestions.length){hideSuggestions();return;}
  suggestionIndex=-1;const box=$('suggestions');box.replaceChildren(...suggestions.map((s,i)=>el('button',{id:'suggestion-'+i,role:'option','aria-selected':'false',onpointerdown:e=>{if(e.pointerType==='mouse')e.preventDefault();},onclick:()=>completeTag(s)},el('span',{text:s.label}),el('small',{text:s.token}))));
  box.hidden=false;input.setAttribute('aria-expanded','true');
}
let timer;
input.addEventListener('input',()=>{showSuggestions();clearTimeout(timer);timer=setTimeout(runSearch,$('ai-search').checked?400:120);});
input.addEventListener('click',showSuggestions);
input.addEventListener('keydown',event=>{
  if(event.key==='Escape'){hideSuggestions();return;}
  if(!$('suggestions').hidden&&['ArrowDown','ArrowUp'].includes(event.key)){
    event.preventDefault();suggestionIndex=(suggestionIndex+(event.key==='ArrowDown'?1:-1)+suggestions.length)%suggestions.length;
    [...$('suggestions').children].forEach((n,i)=>n.setAttribute('aria-selected',String(i===suggestionIndex)));input.setAttribute('aria-activedescendant','suggestion-'+suggestionIndex);
  }
  if(event.key==='Enter'){event.preventDefault();clearTimeout(timer);if(suggestionIndex>=0&&!$('suggestions').hidden)completeTag(suggestions[suggestionIndex]);else{hideSuggestions();runSearch();}}
});
input.addEventListener('blur',()=>setTimeout(()=>{if(document.activeElement!==input)hideSuggestions();},150));
document.addEventListener('keydown',e=>{if(!overlays.stack.length&&e.key==='/'&&!['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)){e.preventDefault();input.focus();}});
$('reset').addEventListener('click',()=>{input.value='';$('preview-filter').value='';hideSuggestions();runSearch();});
$('ai-search').addEventListener('change',runSearch);
$('sort').addEventListener('change',()=>render());$('preview-filter').addEventListener('input',()=>render());$('more').addEventListener('click',()=>render(true));
const zoom=$('preview-zoom');
function applyZoom(){document.documentElement.style.setProperty('--preview-scale',Number(zoom.value)/100);$('zoom-value').textContent=zoom.value+'%';try{localStorage.setItem('fontlab.previewZoom',zoom.value);}catch{}}
try{const saved=Number(localStorage.getItem('fontlab.previewZoom'));if(saved>=40&&saved<=200)zoom.value=saved;}catch{}
zoom.addEventListener('input',applyZoom);applyZoom();
for(const mode of ['list','grid'])$(mode).addEventListener('click',()=>{$('results').classList.toggle('grid',mode==='grid');for(const id of ['list','grid'])$(id).setAttribute('aria-pressed',String(id===mode));});
$('mobile-filters').addEventListener('click',openDrawer);
$('help-open').addEventListener('click',()=>overlays.open('help'));
async function main(){
  baseURL=new URL('manifest.json',location.href);
  const data=await loadExport(baseURL,message=>$('status').textContent=message);
  manifest=data.manifest;attributes=data.taxonomy.attributes;
  packs=await loadLanguages(manifest,baseURL);
  const langNames={en:'English',vi:'Tiếng Việt'};
  const langSelect=$('language');
  langSelect.replaceChildren(...Object.keys(packs).map(code=>el('option',{value:code,text:packs[code]?.ui?.language_name??langNames[code]??code})));
  try{language=localStorage.getItem('fontlab.static.language')??'en';}catch{}
  if(!packs[language])language=packs.en?'en':Object.keys(packs)[0]??'en';tr=translator(packs,language);
  $('status').textContent='Building search index…';
  // Let the loading message paint before indexing a large collection.
  await new Promise(resolve=>requestAnimationFrame(resolve));
  layout=resolveLayout(manifest.filters,attributes,manifest.numeric);
  const searchAttrs=searchAttributes(attributes,packs).map(a=>{const node=fieldConfig(a.key);return {...a,aliases:[...(a.aliases??[]),node.label,...Object.values(node.labels??{})].filter(Boolean)};});
  engine=await new FontSearch(data.documents,{attributes:searchAttrs},manifest).init();
  const ai=$('ai-search');ai.disabled=!manifest.semantic_search?.count;ai.checked=!ai.disabled&&new URL(location.href).searchParams.get('ai')==='1';ai.title=ai.disabled?'Build and export search vectors in Font Lab first.':'';
  if(!ai.disabled)embed=browserEmbedder({...manifest.semantic_search,...(manifest.semantic_search.model_base_url?{model_base_url:new URL(manifest.semantic_search.model_base_url,baseURL).href}:{})},progress=>{if(ai.checked&&parseQuery(input.value,queryAttrs()).some(c=>c.kind==='text'&&c.field==='search'&&!c.exact&&!c.negative))$('status').textContent=t('loading_ai')+' '+progress.progress+'%';});
  applyLanguage();await runSearch();
}
main().catch(error=>{$('status').classList.add('error');$('status').textContent=`Cannot load database: ${error.message}. Export from Font Lab, then serve the exported folder over HTTP.`;$('filter-loading').textContent='Database unavailable';});

function attachTooltip(node,attr,value){
  node.addEventListener('mouseenter',()=>{if(inputMethod!=='touch'&&matchMedia('(hover:hover)').matches)showTooltip(node,attr,value);});
  node.addEventListener('focus',()=>{if(inputMethod==='keyboard'&&matchMedia('(pointer:fine)').matches)showTooltip(node,attr,value);});
  node.addEventListener('mouseleave',hideTooltip);node.addEventListener('blur',hideTooltip);
  if(node.tagName!=='BUTTON')node.append(el('button',{type:'button',class:'filter-info','aria-label':t('explain')+': '+label(attr),text:'ⓘ',onclick:event=>{
    event.preventDefault();event.stopPropagation();overlays.open('field-help',{key:attr.key,value});
  }}));
}
function helpLines(attr){return fieldConfig(attr.key).help?.[language]?.length?fieldConfig(attr.key).help[language]:fieldConfig(attr.key).help?.en?.length?fieldConfig(attr.key).help.en:tr.description(attr);}
function renderFieldHelp({key,value}){
  const attr=attributes.find(a=>a.key===key)??{key};
  fieldHelp.replaceChildren(el('form',{method:'dialog',class:'dialog-header'},el('h2',{id:'field-help-title',text:label(attr)+(value!==undefined?' · '+option(key,value):'')}),el('button',{class:'close','aria-label':t('close'),text:'×'})),el('ul',{},...helpLines(attr).map(line=>el('li',{text:line}))));
}
function hideTooltip(){
  $('tag-tooltip').hidden=true;document.querySelectorAll('[aria-describedby="tag-tooltip"]').forEach(n=>n.removeAttribute('aria-describedby'));
}
function showTooltip(node,attr,value){
  hideTooltip();const box=$('tag-tooltip');
  box.replaceChildren(el('strong',{text:label(attr)+(value!==undefined?' · '+option(attr.key,value):'')}),el('ul',{},...helpLines(attr).map(line=>el('li',{text:line}))));
  box.hidden=false;node.setAttribute('aria-describedby','tag-tooltip');
  const rect=node.getBoundingClientRect();box.style.left=Math.max(8,Math.min(rect.right+12,innerWidth-box.offsetWidth-8))+'px';
  box.style.top=Math.max(8,Math.min(rect.top,innerHeight-box.offsetHeight-8))+'px';
}
function applyLanguage(){
  tr=translator(packs,language);document.documentElement.lang=language;$('language').value=language;
  document.querySelectorAll('[data-ui]').forEach(node=>node.textContent=t(node.dataset.ui));
  $('preview-zoom').setAttribute('aria-label',t('preview_size'));$('preview-zoom').parentElement.title=t('preview_size');
  $('ai-search').title=t($('ai-search').disabled?'ai_unavailable':'ai_help');
  input.placeholder=t('search_placeholder');$('preview-filter').placeholder=t('filter_names');
  $('total').textContent=`${manifest.n_fonts.toLocaleString()} ${t('fonts').toLowerCase()} · ${attributes.length} ${t('attributes')}`;
  $('help').replaceChildren(el('form',{method:'dialog',class:'dialog-header'},el('h2',{id:'help-title',text:t('guide_title')}),el('button',{class:'close','aria-label':t('close'),text:'×'})),el('p',{text:t('all_terms')}),el('dl',{},...[
    ['nao ca','guide_fuzzy'],['"não cá" · name:"nao ca"','guide_exact'],['-serif · - "display font"','guide_exclude'],['all_cap · -all_cap','guide_bool'],['language:vietnamese language:english','guide_multi'],['proportion:10..50','guide_range'],['AI search','guide_ai']
  ].flatMap(([example,key])=>[el('dt',{text:example}),el('dd',{text:t(key)})])),el('p',{text:t('guide_note')}));
  document.querySelector('#font-dialog .close').setAttribute('aria-label',t('close'));
  $('filters-close').setAttribute('aria-label',t('close')+' · '+t('filters'));
  $('help-open').setAttribute('aria-label',t('guide'));$('help-open').title=t('guide');
  updateViewLabels();
  hideTooltip();hideSuggestions();buildFilters();syncFilters();
}
function updateViewLabels(){
  $('grid').setAttribute('aria-label',t(mobileLayout.matches?'preview_large':'grid_view'));$('grid').title=$('grid').getAttribute('aria-label');
  $('list').setAttribute('aria-label',t(mobileLayout.matches?'preview_compact':'list_view'));$('list').title=$('list').getAttribute('aria-label');
}
$('language').addEventListener('change',()=>{
  language=$('language').value;try{localStorage.setItem('fontlab.static.language',language);}catch{}
  applyLanguage();render();if(activeDialogDoc&&$('font-dialog').open)renderFont(activeDialogDoc,true);
});
$('font-dialog').addEventListener('close',()=>{if(!$('font-dialog').open){activeDialogDoc=null;editMode=false;}});
document.addEventListener('keydown',event=>{if(event.key==='Escape')hideTooltip();});
window.addEventListener('scroll',hideTooltip,true);
