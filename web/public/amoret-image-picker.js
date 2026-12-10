/* Amoret Android WebView image-picker compatibility, no APK update required. */
(function(){
  'use strict';
  if(window.__amoretImagePickerV2)return;
  var ua=navigator.userAgent||'';
  if(!window.FeiyuBridge&&!(/\bAndroid\b/i.test(ua)&&/;\s*wv\b|\bVersion\/4\.0\b/i.test(ua)))return;
  if(typeof DataTransfer!=='function'||typeof File!=='function')return;
  window.__amoretImagePickerV2=true;
  var nativeClick=HTMLInputElement.prototype.click;
  var active=null, bypass=false;
  function imageInput(el){
    return el instanceof HTMLInputElement&&el.type==='file'&&!el.disabled&&!el.hasAttribute('data-amoret-proxy')&&
      /(?:^|,)\s*(?:image\/[^,]+|\.(?:png|jpe?g|webp|gif|bmp|heic|heif|avif))\s*(?:,|$)/i.test(el.accept||'')&&
      (el.accept||'').split(',').every(function(t){return /^\s*(?:image\/|\.(?:png|jpe?g|webp|gif|bmp|heic|heif|avif)\s*$)/i.test(t);});
  }
  function isImage(f){return !!f&&( /^image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|heic|heif|x-ms-bmp|tiff|x-icon|vnd.microsoft.icon)$/i.test(f.type||'')||(!f.type&&/\.(?:png|jpe?g|webp|gif|bmp|avif|heic|heif|tiff?)$/i.test(f.name||'')));}
  function detectImageMime(bytes,type,name){
    var a=new Uint8Array(bytes), eq=function(i,s){return i+s.length<=a.length&&Array.from(s).every(function(c,k){return a[i+k]===c.charCodeAt(0);});};
    if(a.length>=8&&a[0]===137&&eq(1,'PNG')&&a[4]===13&&a[5]===10&&a[6]===26&&a[7]===10)return 'image/png';
    if(a.length>=3&&a[0]===255&&a[1]===216&&a[2]===255)return 'image/jpeg';
    if(eq(0,'GIF87a')||eq(0,'GIF89a'))return 'image/gif';
    if(eq(0,'RIFF')&&eq(8,'WEBP'))return 'image/webp';
    if(eq(0,'BM'))return 'image/bmp';
    if(eq(4,'ftyp')&&(eq(8,'avif')||eq(8,'avis')))return 'image/avif';
    if(eq(4,'ftyp')&&['heic','heix','hevc','hevx','mif1','msf1'].some(function(x){return eq(8,x);}))return 'image/heic';
    if(eq(0,'II')&&a[2]===42&&a[3]===0||eq(0,'MM')&&a[2]===0&&a[3]===42)return 'image/tiff';
    var t=String(type||'').toLowerCase().split(';')[0];
    if(a.length&&/^image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|heic|heif|tiff)$/.test(t))return t==='image/jpg'?'image/jpeg':t;
    return '';
  }
  function make(tag,text,style){var n=document.createElement(tag);if(text)n.textContent=text;if(style)n.style.cssText=style;return n;}
  function button(text,fn){var b=make('button',text,'appearance:none;border:0;border-radius:12px;padding:13px 12px;width:100%;font:inherit;line-height:1.4;background:#f6e2eb;color:#71364f;cursor:pointer;');b.type='button';b.addEventListener('click',fn);return b;}
  function close(){if(!active)return;var old=active;active=null;old.root.remove();}
  function open(target){
    if(active)close();
    if(!document.body)return;
    var root=make('div','','position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.42);display:flex;align-items:center;justify-content:center;padding:18px;box-sizing:border-box;');
    var panel=make('section','','box-sizing:border-box;width:100%;max-width:360px;max-height:88vh;overflow:auto;padding:20px;border-radius:22px;background:#fff9fb;color:#482f3c;display:flex;flex-direction:column;gap:12px;font:15px/1.45 system-ui,sans-serif;text-align:left;');
    panel.setAttribute('role','dialog');panel.setAttribute('aria-label','图片上传');
    root.appendChild(panel);document.body.appendChild(root);
    var session={root:root,target:target};active=session;
    panel.appendChild(make('strong','图片上传 · 兼容模式 2','font-size:19px;'));
    var status=make('div','优先使用相册选择；若安卓未返回图片，请尝试系统文件选择。','font-size:13px;color:#8a5d70;overflow-wrap:anywhere;');status.setAttribute('role','status');
    // Native file picker runs in the old APK; use real, visible HTML file controls
    // with two different MIME requests instead of relying on an invisible input.
    function picker(title,accept){
      var wrap=make('div','','display:flex;flex-direction:column;gap:6px;border-radius:12px;padding:10px;background:#f6e2eb;');
      wrap.appendChild(make('strong',title,'font-size:14px;'));
      var input=make('input','','display:block;box-sizing:border-box;width:100%;max-width:100%;font:13px system-ui,sans-serif;color:#71364f;');
      input.type='file';input.accept=accept;input.multiple=target.multiple;
      input.setAttribute('data-amoret-proxy','1');input.setAttribute('aria-label',title);
      input.addEventListener('click',function(){input.value='';status.textContent='正在等待安卓返回所选文件…';});
      input.addEventListener('cancel',function(){if(active===session)status.textContent='系统未返回文件（可能已取消）。请尝试下方的系统文件入口。';});
      input.addEventListener('change',async function(){
        if(active!==session)return;
        var selected=Array.from(input.files||[]);
        if(!selected.length){status.textContent='安卓未返回图片。请尝试另一种选择方式。';return;}
        status.textContent='已收到 '+selected.length+' 个文件，正在读取图片…';
        try{
          // Read the content provider immediately and detach the file from its URI.
          // Some Android document providers return an empty or generic MIME type.
          var files=[];
          for(var f of selected){
            if(f.size>64*1024*1024)throw Error('单张图片超过64MB');
            var bytes=await new Promise(function(resolve,reject){
              var reader=new FileReader();
              reader.onload=function(){resolve(reader.result);};
              reader.onerror=function(){reject(Error('安卓返回的图片无法读取'));};
              reader.onabort=function(){reject(Error('读取已取消'));};
              reader.readAsArrayBuffer(f);
            });
            if(active!==session)return;
            var mime=detectImageMime(bytes,f.type,f.name);
            if(!mime)throw Error('所选文件不是支持的图片格式');
            files.push(new File([bytes],f.name||('image-'+Date.now()+'.'+mime.split('/')[1]),{type:mime,lastModified:f.lastModified||Date.now()}));
          }
          deliver(files);
        }catch(e){if(active===session)status.textContent='读取失败：'+String(e.message||e)+'。请尝试另一种入口。';}
      });
      wrap.appendChild(input);panel.appendChild(wrap);
    }
    picker('相册选择（图片）','image/*');
    picker('系统文件选择（可从 DCIM / Pictures 选择）','*/*');
    function deliver(files){
      if(active!==session)return;
      var chosen=Array.from(files||[]).filter(isImage);
      if(!chosen.length){status.textContent='未收到可读取的图片，请尝试另一个入口。';return;}
      if(!target.multiple)chosen=chosen.slice(0,1);
      try{
        var dt=new DataTransfer();chosen.forEach(function(f){dt.items.add(f);});
        target.files=dt.files;
        if(!target.files.length)throw Error('无法写入文件选择结果');
        close();
        target.dispatchEvent(new Event('input',{bubbles:true}));
        target.dispatchEvent(new Event('change',{bubbles:true}));
      }catch(e){if(active===session)status.textContent='当前 WebView 无法转交图片，请尝试原上传入口。';}
    }
    panel.appendChild(button('使用原来的上传入口',function(){
      close();bypass=true;try{nativeClick.call(target);}finally{bypass=false;}
    }));
    var field=make('textarea','','box-sizing:border-box;width:100%;min-height:70px;resize:vertical;border:1px solid #e5c7d4;border-radius:12px;padding:10px;background:white;color:#482f3c;font:14px/1.45 system-ui,sans-serif;');
    field.placeholder='长按此处粘贴图片或 HTTPS 图片链接';
    field.setAttribute('aria-label','粘贴图片或链接');panel.appendChild(field);
    field.addEventListener('paste',function(e){
      var fs=Array.from(e.clipboardData&&e.clipboardData.files||[]);
      if(!fs.length)fs=Array.from(e.clipboardData&&e.clipboardData.items||[]).filter(function(i){return i.kind==='file'&&i.type.indexOf('image/')===0;}).map(function(i){return i.getAsFile();});
      if(fs.some(isImage)){e.preventDefault();deliver(fs);}
    });
    panel.addEventListener('dragover',function(e){if(e.dataTransfer&&Array.from(e.dataTransfer.types||[]).includes('Files'))e.preventDefault();});
    panel.addEventListener('drop',function(e){if(e.dataTransfer&&e.dataTransfer.files.length){e.preventDefault();deliver(e.dataTransfer.files);}});
    var importButton=button('导入图片链接',async function(){
      var value=field.value.trim();
      if(!/^https:\/\/|^data:image\/(?:png|jpeg|webp|gif|bmp|avif);base64,/i.test(value)){status.textContent='请输入 HTTPS 图片直链或有效的图片数据。';return;}
      if(value.length>28*1024*1024){status.textContent='图片数据太大。';return;}
      importButton.disabled=true;status.textContent='正在读取图片…';
      var controller=new AbortController(),timer=setTimeout(function(){controller.abort();},20000);
      try{
        var response=await fetch(value,{credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
        if(!response.ok)throw Error('图片无法读取');
        var length=Number(response.headers.get('content-length')||0);
        if(length>20*1024*1024)throw Error('图片超过20MB');
        var blob=await response.blob();
        if(blob.size>20*1024*1024)throw Error('图片超过20MB');
        var mime=(blob.type||'').toLowerCase().split(';')[0];
        if(!/^image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|heic|heif|tiff)$/.test(mime))throw Error('链接未返回支持的图片');
        var ext=mime.split('/')[1].replace('jpeg','jpg');
        deliver([new File([blob],'image-'+Date.now()+'.'+ext,{type:mime})]);
      }catch(e){if(active===session)status.textContent='此图片链接无法直接读取，可能禁止跨站访问。请更换链接或尝试相册。';}
      finally{clearTimeout(timer);importButton.disabled=false;}
    });
    panel.appendChild(importButton);panel.appendChild(status);
    panel.appendChild(button('取消',close));
    root.addEventListener('click',function(e){if(e.target===root)close();});
  }
  // Capture both actual taps and attached hidden input.click() calls. Detached
  // inputs created by Vue helpers need the narrow prototype fallback below.
  document.addEventListener('click',function(e){
    if(bypass||!imageInput(e.target))return;
    e.preventDefault();e.stopImmediatePropagation();open(e.target);
  },true);
  HTMLInputElement.prototype.click=function(){
    if(!bypass&&imageInput(this)&&!this.isConnected&&document.body){open(this);return;}
    return nativeClick.apply(this,arguments);
  };
})();