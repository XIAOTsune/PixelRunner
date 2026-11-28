function encodeUtf8(value) {
  const output=[];
  for(const character of String(value)) {
    const c=character.codePointAt(0);
    if(c<128)output.push(c);else if(c<2048)output.push(192|(c>>6),128|(c&63));
    else if(c<65536)output.push(224|(c>>12),128|((c>>6)&63),128|(c&63));
    else output.push(240|(c>>18),128|((c>>12)&63),128|((c>>6)&63),128|(c&63));
  }
  return new Uint8Array(output);
}
function decodeUtf8(bytes) {
  let output="";
  for(let i=0;i<bytes.length;) {
    const a=bytes[i++];let point=a;
    if(a>=240)point=((a&7)<<18)|((bytes[i++]&63)<<12)|((bytes[i++]&63)<<6)|(bytes[i++]&63);
    else if(a>=224)point=((a&15)<<12)|((bytes[i++]&63)<<6)|(bytes[i++]&63);
    else if(a>=192)point=((a&31)<<6)|(bytes[i++]&63);
    output+=String.fromCodePoint(point);
  }
  return output.replace(/^\uFEFF/,"");
}
function encodeBase64(bytes) {
  let text="";for(let i=0;i<bytes.length;i+=32768)text+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(text);
}
function decodeBase64(text) {const binary=atob(text);const bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return bytes;}
function join(parts) {const result=new Uint8Array(parts.reduce((size,part)=>size+part.byteLength,0));let at=0;for(const part of parts){result.set(part,at);at+=part.byteLength;}return result;}
function bytesFrom(value) {
  if(value instanceof ArrayBuffer)return new Uint8Array(value);
  if(ArrayBuffer.isView(value))return new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
  if(value instanceof TransportBlob)return value.bytes;
  return encodeUtf8(String(value));
}
class TransportBlob {
  constructor(parts=[],options={}) {this.bytes=join(parts.map(bytesFrom));this.type=String(options.type||"").toLowerCase();this.size=this.bytes.byteLength;}
  async arrayBuffer(){return this.bytes.slice().buffer;}
  async text(){return decodeUtf8(this.bytes);}
  slice(start=0,end=this.size,type=""){return new TransportBlob([this.bytes.slice(start,end)],{type});}
  stream(){if(typeof ReadableStream!=="function")throw new Error("当前 UXP 不支持流式压缩");const bytes=this.bytes;return new ReadableStream({start(controller){controller.enqueue(bytes);controller.close();}});}
}
class TransportFormData {
  constructor(){this.fields=[];}
  append(name,value,filename){this.fields.push([String(name),value,filename]);}
  entries(){return this.fields.map(([name,value])=>[name,value])[Symbol.iterator]();}
}
class TransportHeaders {
  constructor(input={}) {
    this.values=new Map();
    const entries=input instanceof TransportHeaders?[...input.values]:Array.isArray(input)?input:typeof input.entries==="function"?[...input.entries()]:Object.entries(input);
    for(const [name,value]of entries)this.set(name,value);
  }
  set(name,value){this.values.set(String(name).toLowerCase(),String(value));}
  get(name){return this.values.get(String(name).toLowerCase())??null;}
  delete(name){this.values.delete(String(name).toLowerCase());}
  has(name){return this.values.has(String(name).toLowerCase());}
  entries(){return this.values.entries();}
  [Symbol.iterator](){return this.entries();}
}

export function createNativeFetch(addon,{defaultTimeoutMs=120000}={}) {
  const pending=new Map();let sequence=0;
  async function requestOnce(url,options={}) {
    if(options.signal?.aborted)throw new Error("Request cancelled");
    const id=`http-${Date.now()}-${++sequence}`;
    const headers=new TransportHeaders(options.headers);
    let body;
    if(options.body instanceof TransportFormData) {
      const boundary=`----PixelRunner${Date.now()}${sequence}`;
      const chunks=[];
      const quote=(value)=>String(value).replace(/[\r\n]/g,"").replace(/"/g,"%22");
      for(const [name,value,filename]of options.body.fields) {
        const blob=value instanceof TransportBlob;
        const disposition=`Content-Disposition: form-data; name="${quote(name)}"${blob?`; filename="${quote(filename||"image.png")}"`:""}`;
        chunks.push(encodeUtf8(`--${boundary}\r\n${disposition}\r\n${blob?`Content-Type: ${value.type||"application/octet-stream"}\r\n`:""}\r\n`));
        chunks.push(bytesFrom(value));chunks.push(encodeUtf8("\r\n"));
      }
      chunks.push(encodeUtf8(`--${boundary}--\r\n`));body=join(chunks);headers.set("content-type",`multipart/form-data; boundary=${boundary}`);
    } else if(options.body!=null) body=bytesFrom(options.body);
    if(body?.byteLength>256*1024*1024)throw new Error("上传图片超过 256 MB");
    const timeoutMs=Math.max(1000,Math.min(600000,Number(options.timeoutMs)||defaultTimeoutMs));
    return new Promise((resolve,reject)=>{
      const cleanup=()=>{clearTimeout(timer);options.signal?.removeEventListener?.("abort",abort);pending.delete(id);};
      const cancel=(message)=>{cleanup();try{addon.cancelHttp(id);}catch(_){}reject(new Error(message));};
      const abort=()=>cancel("Request cancelled");
      const timer=setTimeout(()=>cancel("Native network request timed out"),timeoutMs+1000);
      pending.set(id,{resolve:(result)=>{cleanup();resolve(result);},reject:(error)=>{cleanup();reject(error);}});
      options.signal?.addEventListener?.("abort",abort,{once:true});
      try {addon.startHttp(JSON.stringify({id,url:String(url),method:String(options.method||"GET").toUpperCase(),headers:[...headers],bodyBase64:body?encodeBase64(body):"",timeoutMs}));}
      catch(error){cleanup();reject(error);}
    });
  }
  async function nativeFetch(input,options={}) {
    let url=String(input),current={...options,headers:new TransportHeaders(options.headers)};
    let redirected=false;
    for(let hop=0;hop<=5;hop++) {
      const result=await requestOnce(url,current);
      const headers=new TransportHeaders(result.headers);
      if([301,302,303,307,308].includes(result.status)&&headers.get("location")&&current.redirect!=="manual") {
        if(current.redirect==="error"||hop===5)throw new Error("HTTP redirect limit exceeded");
        const next=new URL(headers.get("location"),url);
        if(!["http:","https:"].includes(next.protocol)||new URL(url).protocol==="https:"&&next.protocol!=="https:")throw new Error("Unsafe HTTP redirect");
        if(next.origin!==new URL(url).origin){current.headers.delete("authorization");current.headers.delete("cookie");current.headers.delete("x-api-key");}
        if(result.status===303||[301,302].includes(result.status)&&String(current.method).toUpperCase()==="POST"){current.method="GET";delete current.body;current.headers.delete("content-type");}
        url=next.href;redirected=true;continue;
      }
      const bytes=decodeBase64(result.bodyBase64||"");
      return {ok:result.status>=200&&result.status<300,status:result.status,statusText:"",url,redirected,headers,
        async arrayBuffer(){return bytes.slice().buffer;},async text(){return decodeUtf8(bytes);},async json(){return JSON.parse(decodeUtf8(bytes));},async blob(){return new TransportBlob([bytes],{type:headers.get("content-type")||""});}};
    }
  }
  return {fetch:nativeFetch,
    receive(message){const entry=pending.get(message.id);if(!entry)return;message.error?entry.reject(new Error(message.error.message)):entry.resolve(message.result);},
    dispose(){for(const [id,entry]of [...pending]){try{addon.cancelHttp(id);}catch(_){}entry.reject(new Error("插件已关闭"));}}
  };
}
export function installNativeNetwork(addon) {
  const transport=createNativeFetch(addon);
  globalThis.fetch=transport.fetch;
  globalThis.FormData=TransportFormData;
  globalThis.Blob=TransportBlob;
  globalThis.Headers=TransportHeaders;
  return transport;
}
export {TransportBlob,TransportFormData,TransportHeaders};
