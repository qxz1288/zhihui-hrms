import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
const CHROME="C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", PORT=9341;
const chrome=spawn(CHROME,["--headless=new","--disable-gpu","--remote-debugging-port="+PORT,"--user-data-dir=E:\\web_program\\report\\.cp-dbg","--window-size=1240,1150","--hide-scrollbars","--force-device-scale-factor=2","about:blank"],{stdio:"ignore"});
for(let i=0;i<80;i++){ try{ const r=await fetch(`http://127.0.0.1:${PORT}/json/version`); if(r.ok) break; }catch{} await sleep(200); }
const t=await (await fetch(`http://127.0.0.1:${PORT}/json/new?url=about:blank`,{method:"PUT"})).json();
const ws=new WebSocket(t.webSocketDebuggerUrl); let id=0; const pend=new Map();
const send=(m,p={})=>{const i=++id; ws.send(JSON.stringify({id:i,method:m,params:p})); return new Promise((res,rej)=>pend.set(i,{res,rej}));};
await new Promise(r=>ws.addEventListener("open",r));
ws.addEventListener("message",e=>{const m=JSON.parse(e.data); if(m.id&&pend.has(m.id)){const{res,rej}=pend.get(m.id); pend.delete(m.id); m.error?rej(new Error(m.error.message)):res(m.result);} });
await send("Page.enable"); await send("Runtime.enable");
await send("Page.navigate",{url:"file:///E:/web_program/report/tools/fig-structure.html"});
await sleep(1500);
const r=await send("Runtime.evaluate",{expression:"JSON.stringify({body:document.body.getBoundingClientRect().height,html:document.documentElement.scrollHeight,inner:innerHeight})",returnByValue:true});
console.log(r.result.value);
ws.close(); chrome.kill();
