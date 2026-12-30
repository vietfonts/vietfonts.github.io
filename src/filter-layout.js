export function resolveLayout(config,attributes,numeric){
  const byKey=new Map(attributes.map(a=>[a.key,a])),seen=new Set();
  const visit=nodes=>nodes.flatMap(node=>{
    if(node.kind==='block')return [{...node,children:visit(node.children??[])}];
    seen.add(node.key);return byKey.has(node.key)&&!node.hidden?[node]:[];
  }).filter(node=>!node.hidden);
  let nodes;
  if(config?.nodes){nodes=visit(config.nodes);if(config.include_unlisted!==false)for(const a of attributes)if(!seen.has(a.key)&&!config.excluded_fields?.includes(a.key)&&a.kind!=='text')nodes.push({id:'auto-'+a.key,kind:'field',key:a.key});}
  else{
    const shape=attributes.filter(a=>numeric?.[a.key]?.group==='shape').sort((a,b)=>numeric[a.key].order-numeric[b.key].order);
    nodes=[{id:'shape',kind:'block',label:'Shape',labels:{en:'Shape',vi:'Hình dáng'},open:true,children:shape.map(a=>({kind:'field',key:a.key}))},...attributes.filter(a=>!shape.includes(a)&&a.kind!=='text').map(a=>({kind:'field',key:a.key}))];
  }
  return nodes;
}
export function configFields(nodes){return nodes.flatMap(n=>n.kind==='field'?[n]:configFields(n.children??[]));}
export function rendererFor(attr,node={}){
  if(node.render&&node.render!=='auto')return node.render;
  if(['number','int'].includes(attr.kind))return 'slider';
  return attr.kind==='bool'||attr.options?.length===2?'buttons':'choices';
}
