export async function loadLanguages(manifest, baseURL){
  const packs={};
  await Promise.all(Object.entries(manifest.languages??{en:'locales/en.json',vi:'locales/vi.json'}).map(async([code,path])=>{
    const response=await fetch(new URL(path,baseURL));if(!response.ok)throw new Error(`Cannot load ${code} translations`);
    packs[code]=await response.json();
  }));
  return packs;
}
export function searchAttributes(attributes,packs){
  const augmented=attributes.map(a=>({...a,
    aliases:[...(a.aliases??[]),a.display_key,...Object.values(packs).map(p=>p.attributes?.[a.key]?.label)].filter(Boolean),
    options:(a.options??(a.kind==='bool'?[{key:'true'},{key:'false'}]:[])).map(o=>({...o,alias:[...(o.alias??[]),...Object.values(packs).flatMap(p=>[p.options?.[a.key]?.[o.key],...(a.kind==='bool'?[p.ui?.[o.key]]:[])])].filter(Boolean)}))
  }));
  for(const key of ['name','family','style','author','collection','desc','search']){
    if(augmented.some(a=>a.key===key))continue;
    augmented.push({key,kind:'text',searchField:key,aliases:Object.values(packs).map(p=>p.ui?.[key]).filter(Boolean)});
  }
  return augmented;
}
export function translator(packs,language){
  const pack=packs[language]??packs.en??{};
  return {
    ui:key=>pack.ui?.[key]??packs.en?.ui?.[key]??key,
    label:attr=>pack.attributes?.[attr.key]?.label??packs.en?.attributes?.[attr.key]?.label??attr.label??attr.key,
    option:(key,value)=>pack.options?.[key]?.[value]??packs.en?.options?.[key]?.[value]??(value==='true'||value==='false'?pack.ui?.[value]??packs.en?.ui?.[value]??value:String(value).replaceAll('_',' ')),
    description:attr=>{const d=pack.attributes?.[attr.key]?.description,en=packs.en?.attributes?.[attr.key]?.description;return d?.length?d:en?.length?en:[pack.ui?.tag_help??packs.en?.ui?.tag_help??'Filter by this database attribute.'];}
  };
}
