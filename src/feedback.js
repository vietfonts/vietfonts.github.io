// Only trusted Google Forms viewform URLs; values never become executable URLs.
export function feedbackURL(template,{font_id,field,new_value='',notes='',submitted_at=new Date().toISOString(),country=''}={}){
  if(!template)return null;
  let url;try{url=new URL(template);}catch{return null;}
  if(url.protocol!=='https:'||url.hostname!=='docs.google.com'||!/^\/forms\/(?:u\/\d+\/)?d\/e\/[^/]+\/viewform$/.test(url.pathname))return null;
  const values={font_id:String(font_id),field,new_value:typeof new_value==='string'?new_value:JSON.stringify(new_value),notes,submitted_at,country};
  for(const [key,value]of [...url.searchParams]){
    if(!/^entry\.\d+$/.test(key))continue;
    url.searchParams.set(key,value.replace(/\{([a-z_]+)\}/g,(token,name)=>values[name]??''));
  }
  return url.href;
}
