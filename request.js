/* One bounded request; cancellation stays attached to the calling screen. */
(() => {
  'use strict';
  async function request(url, options={}, timeout=15000) {
    const controller=new AbortController();
    const parent=options.signal;
    const cancel=()=>controller.abort(parent?.reason);
    if(parent?.aborted)cancel();else parent?.addEventListener('abort',cancel,{once:true});
    let expired=false;
    const timer=setTimeout(()=>{expired=true;controller.abort();},timeout);
    try {
      const response=await fetch(url,{...options,signal:controller.signal});
      // Read the body inside the same deadline, including a stalled response stream.
      const body=await response.text();
      return {response,body};
    } catch(error) {
      if(expired){const failure=new Error('Сервер долго не отвечает. Попробуйте ещё раз');failure.name='RequestTimeoutError';throw failure;}
      throw error;
    } finally {clearTimeout(timer);parent?.removeEventListener('abort',cancel);}
  }
  if(typeof module!=='undefined'&&module.exports)module.exports={request};
  else window.AyuRequest={request};
})();
