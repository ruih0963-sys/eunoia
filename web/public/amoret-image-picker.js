/* Amoret Android WebView image-picker compatibility, no APK update required. */
(function(){
  'use strict';
  if(window.__amoretImagePickerV1)return;
  var ua=navigator.userAgent||'';
  if(!window.FeiyuBridge&&!(/\bAndroid\b/i.test(ua)&&/;\s*wv\b|\bVersion\/4\.0\b/i.test(ua)))return;
  if(typeof DataTransfer!=='function'||typeof File!=='function')return;
  window.__amoretImagePickerV1=true;
  var nativeClick=HTMLInputElement.prototype.click;
  var active=null, bypass=false;
  function imageInput(el){
    return el instanceof HTMLInputElement&&el.type==='file'&&!el.disabled&&!el.hasAttribute('data-amoret-proxy')&&
      /(?:^|,)\s*(?:image\/[^,]+|\.(?:png|jpe?g|webp|gif|bmp|heic|heif|avif))\s*(?:,|$)/i.test(el.accept||'')&&
      (el.accept||'').split(',').every(function(t){return /^\s*(?:image\/|\.(?:png|jpe?g|webp|gif|bmp|heic|heif|avif)\s*$)/i.test(t);});
  }
  function isImage(f){return !!f&&( /^image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|heic|heif|x-ms-bmp|tiff|x-icon|vnd.microsoft.icon)$/i.test(f.type||'')||(!f.type&&/\.(?:png|jpe?g|webp|gif|bmp|avif|heic|heif|tiff?)$/i.test(f.name||'')));}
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
    panel.appendChild(make('strong','图片上传 · 兼容模式','font-size:19px;'));
    var status=make('div','如果相册选择失败，可在下方粘贴图片或图片链接。','font-size:13px;color:#8a5d70;overflow-wrap:anywhere;');status.setAttribute('role','status');
    var local=make('input','','position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;');
    local.type='file';local.accept=target.accept||'image/*';local.multiple=target.multiple;local.setAttribute('data-amoret-proxy','1');local.setAttribute('aria-label','从系统相册或文件选择图片');
    var label=make('label','从相册 / 系统文件选择','position:relative;display:block;border-radius:12px;padding:13px 12px;background:#e7abc3;color:#4a2536;text-align:center;cursor:pointer;overflow:hidden;');
    label.appendChild(local);panel.appendChild(label);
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
    local.addEventListener('change',function(){deliver(local.files);});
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