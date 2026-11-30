// 缓存策略（2026-11-30 改）
//  · 打开页面：先走网络（最多等 5 秒），拿不到就用上次缓存的那一份
//    —— 这样主站一时连不上，已经用过的用户不会看到白屏
//  · version.json：永远直连，不能读缓存，否则会看到旧版本号
//  · 其它同源静态资源：先用缓存，后台顺手更新
//  · 支持把镜像上取回的页面写进「本域名」的缓存（set-shell 消息），
//    这样即使主站连不上，也能在当前域名下更新，不用换域名，本地对话也不会丢
const CACHE = 'dsclone-shell-v2';
const SHELL = ['./', './index.html'];

self.addEventListener('install', function(e){
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function(c){
    return c.addAll(SHELL).catch(function(){});
  }));
});

self.addEventListener('activate', function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.map(function(k){ return k === CACHE ? null : caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});

function shellUrl(rel){
  return new URL(rel, self.registration.scope).href;
}

function putShell(html){
  return caches.open(CACHE).then(function(c){
    var res = new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    return c.put(new Request(shellUrl('./index.html')), res.clone())
      .then(function(){ return c.put(new Request(shellUrl('./')), res.clone()); });
  });
}

self.addEventListener('message', function(e){
  var d = e.data || {};
  if(d.type === 'set-shell' && d.html){
    e.waitUntil(putShell(d.html));
  }
  if(d.type === 'ping' && e.source){
    try{ e.source.postMessage({ type: 'pong', cache: CACHE }); }catch(err){}
  }
});

function withTimeout(p, ms){
  return Promise.race([p, new Promise(function(_, rej){
    setTimeout(function(){ rej(new Error('timeout')); }, ms);
  })]);
}

self.addEventListener('fetch', function(e){
  var req = e.request;
  if(req.method !== 'GET') return;
  var url;
  try{ url = new URL(req.url); }catch(err){ return; }
  if(url.origin !== self.location.origin) return;      // 跨域（API、图片等）完全放行
  if(/version\.json$/.test(url.pathname)) return;      // 版本号永远直连

  var isNav = req.mode === 'navigate' || /\/deepseek\/(index\.html)?$/.test(url.pathname);
  if(isNav){
    e.respondWith(
      withTimeout(fetch(req), 5000).then(function(res){
        if(res && res.ok){
          var cp = res.clone();
          caches.open(CACHE).then(function(c){ c.put(req, cp); }).catch(function(){});
        }
        return res;
      }).catch(function(){
        return caches.match(shellUrl('./index.html')).then(function(c){
          if(c) return c;
          return caches.match(req).then(function(c2){ return c2 || Response.error(); });
        });
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(function(cached){
      var net = fetch(req).then(function(res){
        if(res && res.ok){
          var cp = res.clone();
          caches.open(CACHE).then(function(c){ c.put(req, cp); }).catch(function(){});
        }
        return res;
      }).catch(function(){ return cached || Response.error(); });
      return cached || net;
    })
  );
});
