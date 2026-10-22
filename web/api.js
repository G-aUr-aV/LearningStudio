export async function api(path,{method='GET',body,raw=false,allowConflict=false,signal}={}){
  let response;
  try{response=await fetch(path,{method,signal,headers:method==='GET'?{}:{'x-studio-request':'1',...(!raw?{'content-type':'application/json'}:{})},body:body===undefined?undefined:raw?body:JSON.stringify(body)});}catch(error){if(error.name==='AbortError')throw error;throw new Error('The local service is unavailable. Your unsaved changes remain on this page.');}
  const value=await response.json();if(response.status===401&&!path.startsWith('/api/access'))window.dispatchEvent(new Event('studio:locked'));if(!response.ok&&!(allowConflict&&response.status===409)){const error=new Error(value.error?.message??'The request could not finish.');error.code=value.error?.code;throw error;}return value;
}
export function mergeState(current,patch){
  const result={...current,...patch,notes:{...current.notes,...patch.notes}};
  for(const key of ['lessons','answers']){result[key]={...current[key]};for(const [id,value] of Object.entries(patch[key]??{}))result[key][id]={...current[key]?.[id],...value};}
  return result;
}
export function navigate(path){window.location.hash=path;}
export function route(){const value=window.location.hash.slice(1)||'/';const [path,query]=value.split('?');return {parts:path.split('/').filter(Boolean),query:new URLSearchParams(query??'')};}
