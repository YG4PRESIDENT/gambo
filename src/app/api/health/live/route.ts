export const runtime='nodejs';
export const dynamic='force-dynamic';
/** Process liveness only. Never use this as venue/customer/financial readiness. */
export function GET(){return Response.json({ok:true,scope:'process-liveness'},{headers:{'Cache-Control':'no-store'}});}
