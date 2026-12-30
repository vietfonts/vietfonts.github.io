import test from 'node:test';
import assert from 'node:assert/strict';
import { overlayController } from '../src/overlays.js';

test('Back dismisses nested overlays first; query replacement preserves their history',()=>{
  const entries=[{state:{other:'retained'},url:'/?q=initial'}];let index=0,pop;
  globalThis.window={addEventListener:(name,fn)=>{assert.equal(name,'popstate');pop=fn;}};
  globalThis.history={
    get state(){return entries[index].state;},
    replaceState(state,unused,url){entries[index]={state:structuredClone(state),url:url??entries[index].url};},
    pushState(state,unused,url){entries.splice(index+1);entries.push({state:structuredClone(state),url:url??entries[index].url});index++;},
    back(){if(index){index--;pop({state:entries[index].state});}}
  };
  try{
    let visible=[];
    const controller=overlayController({onChange:stack=>visible=stack.map(item=>item.id)});
    controller.open('filters');
    history.replaceState(history.state,'','/?q=all_cap');
    assert.deepEqual(history.state.fontlabOverlays,[{id:'filters',value:null}]);
    controller.open('field-help',{key:'all_cap'});
    controller.open('field-help',{key:'all_cap'});
    assert.equal(entries.length,3,'opening an existing layer must not add history');
    controller.close();assert.deepEqual(visible,['filters']);
    controller.close();assert.deepEqual(visible,[]);
    assert.equal(history.state.other,'retained');
    controller.open('font-dialog',42);
    assert.deepEqual(controller.stack,[{id:'font-dialog',value:42}]);
    history.back();assert.deepEqual(visible,[]);
    controller.open('filters');controller.remove('filters');
    assert.deepEqual(visible,[]);
    assert.deepEqual(history.state.fontlabOverlays,[]);
  }finally{delete globalThis.window;delete globalThis.history;}
});
