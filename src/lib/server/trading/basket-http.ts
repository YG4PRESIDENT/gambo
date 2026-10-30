import { ApiError, apiRoute } from '../api-v1';
import { TradeError } from './bridge';
export function basketRoute(request:Request,action:()=>Promise<Response>){
  return apiRoute(request,async()=>{
    try{return await action();}
    catch(error){throw error instanceof TradeError?new ApiError(error.status,error.code,error.message):error;}
  });
}
