// Overlay history is separate from the query string. Searching may replace the
// current URL without discarding the layer that Back should dismiss first.
export function overlayController({onChange}){
  const stateKey='fontlabOverlays';
  let stack=[],closing=false;
  const state=()=>({...history.state,[stateKey]:stack});
  const apply=()=>onChange(stack);
  history.replaceState(state(),'');
  window.addEventListener('popstate',event=>{
    closing=false;stack=event.state?.[stateKey]??[];apply();
  });
  return {
    get stack(){return stack;},
    open(id,value=null){
      if(closing||stack.some(item=>item.id===id))return;
      stack=[...stack,{id,value}];history.pushState(state(),'');apply();
    },
    close(){if(!closing&&stack.length){closing=true;history.back();}},
    remove(id){
      stack=stack.filter(item=>item.id!==id);closing=false;
      history.replaceState(state(),'');apply();
    }
  };
}
