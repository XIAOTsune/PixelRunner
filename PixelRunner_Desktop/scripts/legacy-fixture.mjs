import fs from "node:fs/promises";
import path from "node:path";
function vint(n){n=BigInt(n);const bytes=[];do{let byte=Number(n&127n);n>>=7n;if(n)byte|=128;bytes.push(byte);}while(n);return Buffer.from(bytes);}
function u32(n){const value=Buffer.alloc(4);value.writeUInt32LE(n>>>0);return value;}
function u64(n){const value=Buffer.alloc(8);value.writeBigUInt64LE(BigInt(n));return value;}
function crc(bytes){let value=0xffffffff;for(const byte of bytes){value^=byte;for(let bit=0;bit<8;bit++)value=(value>>>1)^((value&1)?0x82f63b78:0);}value=(~value)>>>0;return (((value>>>15)|(value<<17))+0xa282ead8)>>>0;}
function str(value){const bytes=Buffer.isBuffer(value)?value:Buffer.from(value);return Buffer.concat([vint(bytes.length),bytes]);}
function block(entries){return Buffer.concat([...entries.map(([key,value])=>Buffer.concat([vint(0),vint(key.length),vint(value.length),key,value])),u32(0),u32(1)]);}
function snappyLiteral(bytes){let header;if(bytes.length<=60)header=Buffer.from([(bytes.length-1)<<2]);else{const n=bytes.length-1,count=n<=255?1:n<=65535?2:3;header=Buffer.concat([Buffer.from([(59+count)<<2]),u32(n).subarray(0,count)]);}return Buffer.concat([vint(bytes.length),header,bytes]);}
function withTrailer(bytes,compressed=false){const body=compressed?snappyLiteral(bytes):bytes;const covered=Buffer.concat([body,Buffer.from([compressed?1:0])]);return Buffer.concat([covered,u32(crc(covered))]);}
function table(entries){const data=block(entries),first=withTrailer(data,true),index=withTrailer(block([[entries.at(-1)[0],Buffer.concat([vint(0),vint(first.length-5)])]]));const footer=Buffer.alloc(48);Buffer.concat([vint(0),vint(0),vint(first.length),vint(index.length-5)]).copy(footer);Buffer.from([0x57,0xfb,0x80,0x8b,0x24,0x75,0x47,0xdb]).copy(footer,40);return Buffer.concat([first,index,footer]);}
function log(records){const output=[];let position=0;for(const record of records){let at=0,first=true;do{let available=32768-position;if(available<7){output.push(Buffer.alloc(available));position=0;available=32768;}const length=Math.min(available-7,record.length-at),last=at+length===record.length,type=first?(last?1:2):(last?4:3);const covered=Buffer.concat([Buffer.from([type]),record.subarray(at,at+length)]),header=Buffer.alloc(7);header.writeUInt32LE(crc(covered));header.writeUInt16LE(length,4);header[6]=type;output.push(header,record.subarray(at,at+length));position=(position+7+length)%32768;at+=length;first=false;}while(at<record.length);}return Buffer.concat(output);}
const value=(text)=>Buffer.concat([Buffer.from([0]),Buffer.from(text,"utf16le")]);
const internal=(key,sequence)=>Buffer.concat([Buffer.from("/"+key),u64((BigInt(sequence)<<8n)|1n)]);
export async function createLegacyFixture(base){
  const directory=path.join(base,"26/External/com.tsune.pixelrunner/LocalStorage");await fs.mkdir(directory,{recursive:true});
  const initial={
    rh_api_key:"original-native-test-key",
    rh_ai_apps_v2:'[{"id":"old-app"}]',
    rh_prompt_templates:'[{"id":"removed-prompt"}]',
    "pixelrunner.license.installationId.v1":"11111111-2222-4333-8444-555555555555",
    "pixelrunner.license.activation.v1":"private-test-license"
  };
  const rows=Object.entries(initial).map(([key,text],index)=>[internal(key,index+1),value(text)]).sort(([a],[b])=>Buffer.compare(a,b));const sst=table(rows);await fs.writeFile(path.join(directory,"000001.ldb"),sst);
  const expected={
    rh_api_key:initial.rh_api_key,
    rh_ai_apps_v2:'[{"id":"最新原版应用 🎨"}]',
    "pixelrunner.promptBundles.v1":JSON.stringify([{id:"long-fragmented-bundle",text:"示例".repeat(22000)}]),
    "pixelrunner.license.installationId.v1":initial["pixelrunner.license.installationId.v1"],
    "pixelrunner.license.activation.v1":initial["pixelrunner.license.activation.v1"]
  };
  const updates=[[1,"rh_ai_apps_v2",expected.rh_ai_apps_v2],[0,"rh_prompt_templates"],[1,"pixelrunner.promptBundles.v1",expected["pixelrunner.promptBundles.v1"]]];
  const batch=Buffer.concat([u64(30),u32(updates.length),...updates.map(([type,key,text])=>Buffer.concat([Buffer.from([type]),str("/"+key),...(type?[str(value(text))]:[])]))]);
  await fs.writeFile(path.join(directory,"000003.log"),Buffer.concat([log([batch]),Buffer.from([1,2,3])]));
  // An obsolete table with a higher sequence must not resurrect an old Key.
  await fs.writeFile(path.join(directory,"000099.ldb"),table([[internal("rh_api_key",999),value("obsolete-test-key")]]));
  const manifest=Buffer.concat([vint(2),vint(3),vint(4),vint(32),vint(7),vint(0),vint(1),vint(sst.length),str(rows[0][0]),str(rows.at(-1)[0])]);
  await fs.writeFile(path.join(directory,"MANIFEST-000002"),log([manifest]));await fs.writeFile(path.join(directory,"CURRENT"),"MANIFEST-000002\n");
  return {directory,expected};
}
