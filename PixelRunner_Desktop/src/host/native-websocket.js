export function createNativeWebSocket(addon){
  const sockets=new Map();let sequence=0;
  class NativeWebSocket {
    static CONNECTING=0;static OPEN=1;static CLOSING=2;static CLOSED=3;
    constructor(url){
      this.readyState=0;this.onopen=this.onmessage=this.onerror=this.onclose=null;
      this.id=`socket-${Date.now()}-${++sequence}`;sockets.set(this.id,this);
      try{addon.openSocket(JSON.stringify({id:this.id,url:String(url)}));}catch(error){sockets.delete(this.id);this.readyState=3;throw error;}
    }
    close(){if(this.readyState>=2)return;this.readyState=2;try{addon.closeSocket(this.id);}finally{sockets.delete(this.id);this.readyState=3;}}
  }
  return {WebSocket:NativeWebSocket,receive(message){
    const socket=sockets.get(message.id);if(!socket)return;
    if(message.event==="open"){socket.readyState=1;socket.onopen?.({});}
    else if(message.event==="message")socket.onmessage?.({data:message.data});
    else if(message.event==="error")socket.onerror?.({});
    else if(message.event==="close"){socket.readyState=3;sockets.delete(message.id);socket.onclose?.({});}
  },dispose(){for(const socket of [...sockets.values()])socket.close();}};
}
