import {createServer}from'node:http';
if(process.env.GAMBO_CI_CONTAINER_SMOKE!=='true')throw new Error('Isolated CI fixture only, never a hosted financial gateway.');
createServer(async(req,res)=>{try{
 if(!req.url?.startsWith('/rest/v1/')){res.writeHead(404).end();return;}
 const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>1048576)throw new Error('Bound');chunks.push(chunk);}
 const headers={};for(const key of['authorization','content-type','prefer','accept'])if(typeof req.headers[key]==='string')headers[key]=req.headers[key];
 const r=await fetch(`http://rest:3000${req.url.slice('/rest/v1'.length)}`,{method:req.method,headers,body:['GET','HEAD'].includes(req.method)?undefined:Buffer.concat(chunks),redirect:'error',signal:AbortSignal.timeout(8000)});
 res.writeHead(r.status,{'Content-Type':r.headers.get('content-type')??'application/json'});res.end(Buffer.from(await r.arrayBuffer()));
 }catch{res.writeHead(503).end('{}');}}).listen(3015,'0.0.0.0');
