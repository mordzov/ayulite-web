/* Debounced profile loading; only the current input/account can update the scene. */
(() => {
  'use strict';
  function create({resolve, apply, clear, status, delay=650}) {
    let generation=0, timer, controller, pending, loaded, key='', target='', session='';
    function reset(value, account) {
      generation++;
      clearTimeout(timer);
      controller?.abort();
      pending=null; loaded=null;
      target=String(value||'').trim(); session=String(account||'');
      key=JSON.stringify([target,session]);
      clear();
    }
    async function load() {
      if(!target)return null;
      if(loaded)return loaded;
      if(pending)return pending;
      const revision=generation, requested=target, account=session;
      controller=new AbortController();
      status('loading','Загружаем профиль…');
      const task=(async()=>{
        try {
          const result=await resolve(requested,account,controller.signal);
          if(revision!==generation)return null;
          loaded=result; apply(result);
          status('ready',result.avatar_state==='unavailable'?'Профиль загружен; фото временно недоступно.':'Профиль загружен');
          return result;
        } catch(error) {
          if(revision!==generation || error.name==='AbortError')return null;
          status('error',error.message); throw error;
        } finally { if(revision===generation)pending=null; }
      })();
      pending=task;
      return task;
    }
    function input(value,account) {
      if(key===JSON.stringify([String(value||'').trim(),String(account||'')]))return;
      reset(value,account);
      status('idle',target?'Профиль загрузится автоматически…':'Введите ID, @username или t.me/username');
      if(target)timer=setTimeout(()=>{load().catch(()=>{});},delay);
    }
    async function ensure(value,account) {
      input(value,account); clearTimeout(timer);
      const revision=generation, result=await load();
      if(revision!==generation)throw new Error('Профиль изменился. Повторите создание изображения');
      return result;
    }
    function refresh(value,account) {reset(value,account);return ensure(value,account);}
    return {input,ensure,refresh};
  }
  if(typeof module!=='undefined'&&module.exports)module.exports={create};
  else window.AyuProfileLookup={create};
})();
