const listeners=new Set<()=>void>();
export function invalidateLiveFuel(){listeners.forEach((callback)=>callback());}
export function observeLiveFuel(callback:()=>void){listeners.add(callback);return ()=>{listeners.delete(callback);};}
