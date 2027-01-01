/** Download plain JSON locally; never post file contents to another service. */
export function downloadJsonFile(text:string,filename:string):void{
 const blob=new Blob([text],{type:'application/json;charset=utf-8'})
 const href=URL.createObjectURL(blob),anchor=document.createElement('a')
 anchor.href=href;anchor.download=filename;document.body.append(anchor)
 try{anchor.click()}finally{
  anchor.remove()
  // Safari may not have opened the download immediately.
  setTimeout(()=>URL.revokeObjectURL(href),60_000)
 }
}
