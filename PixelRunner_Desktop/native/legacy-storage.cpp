#include "legacy-storage.h"
#include "codec.h"
#include <shlobj.h>
#include <json.hpp>
#include <filesystem>
#include <map>
#include <set>
#include <algorithm>
#include <cstring>

namespace pixelrunner {
namespace {
using Bytes=std::vector<unsigned char>;using Json=nlohmann::json;
constexpr size_t limit=256*1024*1024;
constexpr const char* kInstallKey="pixelrunner.license.installationId.v1";
constexpr const char* kActivationKey="pixelrunner.license.activation.v1";
uint32_t u32(const Bytes& b,size_t at){if(at+4>b.size())throw std::runtime_error("Truncated LevelDB integer");return uint32_t(b[at])|(uint32_t(b[at+1])<<8)|(uint32_t(b[at+2])<<16)|(uint32_t(b[at+3])<<24);}
uint64_t u64(const Bytes& b,size_t at){return uint64_t(u32(b,at))|(uint64_t(u32(b,at+4))<<32);}
uint64_t varint(const Bytes& b,size_t& at){uint64_t n=0;for(unsigned shift=0;shift<64;shift+=7){if(at>=b.size())throw std::runtime_error("Truncated LevelDB varint");const auto value=b[at++];n|=uint64_t(value&127)<<shift;if(!(value&128))return n;}throw std::runtime_error("Invalid LevelDB varint");}
Bytes slice(const Bytes& b,size_t at,size_t length){if(at>b.size()||length>b.size()-at)throw std::runtime_error("Invalid LevelDB slice");return Bytes(b.begin()+at,b.begin()+at+length);}
Bytes bytestring(const Bytes& b,size_t& at){const auto length=varint(b,at);auto value=slice(b,at,length);at+=length;return value;}
struct FileHandle{HANDLE value=INVALID_HANDLE_VALUE;~FileHandle(){if(value!=INVALID_HANDLE_VALUE&&value)CloseHandle(value);}};
Bytes fileBytes(const std::filesystem::path& filename){
  FileHandle handle{CreateFileW(filename.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr)};
  if(handle.value==INVALID_HANDLE_VALUE)throw std::runtime_error("Unable to open original plugin data");
  LARGE_INTEGER size{};
  if(!GetFileSizeEx(handle.value,&size)||size.QuadPart<0||static_cast<uint64_t>(size.QuadPart)>limit)throw std::runtime_error("Original plugin data file is too large");
  Bytes bytes(static_cast<size_t>(size.QuadPart));
  size_t offset=0;
  while(offset<bytes.size()){
    const DWORD chunk=static_cast<DWORD>(std::min<size_t>(bytes.size()-offset,16*1024*1024));
    DWORD read=0;
    if(!ReadFile(handle.value,bytes.data()+offset,chunk,&read,nullptr))throw std::runtime_error("Unable to read original plugin data");
    if(!read)break;
    offset+=read;
  }
  bytes.resize(offset);
  return bytes;
}
uint32_t crc(const Bytes& b){uint32_t value=~uint32_t(0);for(const auto byte:b){value^=byte;for(int bit=0;bit<8;bit++)value=(value>>1)^(0x82f63b78U&uint32_t(-int(value&1)));}value=~value;return ((value>>15)|(value<<17))+0xa282ead8U;}
Bytes unsnappy(const Bytes& input){
  size_t at=0,position=0;const auto length=varint(input,at);if(length>limit)throw std::runtime_error("Original plugin block is too large");Bytes output(length);
  while(at<input.size()){
    const auto tag=input[at++];size_t size=0,offset=0;const unsigned kind=tag&3;
    if(kind==0){size=(tag>>2)+1;if(size>60){const auto count=size-60;size=1;if(count>4||at+count>input.size())throw std::runtime_error("Invalid Snappy literal");for(size_t i=0;i<count;i++)size+=size_t(input[at++])<<(8*i);}if(size>input.size()-at||size>output.size()-position)throw std::runtime_error("Invalid Snappy length");std::copy_n(input.begin()+at,size,output.begin()+position);at+=size;position+=size;continue;}
    if(kind==1){if(at>=input.size())throw std::runtime_error("Truncated Snappy copy");size=((tag>>2)&7)+4;offset=((tag&224)<<3)|input[at++];}
    else if(kind==2){if(at+2>input.size())throw std::runtime_error("Truncated Snappy copy");size=(tag>>2)+1;offset=input[at]|(size_t(input[at+1])<<8);at+=2;}
    else {size=(tag>>2)+1;offset=u32(input,at);at+=4;}
    if(!offset||offset>position||size>output.size()-position)throw std::runtime_error("Invalid Snappy copy");for(size_t i=0;i<size;i++)output[position+i]=output[position-offset+i];position+=size;
  }
  if(position!=length)throw std::runtime_error("Snappy length mismatch");return output;
}
std::vector<std::pair<Bytes,Bytes>> entries(const Bytes& block){
  if(block.size()<4)throw std::runtime_error("Invalid LevelDB block");const auto restarts=u32(block,block.size()-4);if(restarts>(block.size()-4)/4)throw std::runtime_error("Invalid LevelDB restart table");
  const auto end=block.size()-4-restarts*4;size_t at=0;Bytes previous;std::vector<std::pair<Bytes,Bytes>> result;
  while(at<end){const auto shared=varint(block,at),unshared=varint(block,at),size=varint(block,at);if(shared>previous.size()||unshared>end-at||size>end-at-unshared)throw std::runtime_error("Invalid LevelDB entry");Bytes key(previous.begin(),previous.begin()+shared);key.insert(key.end(),block.begin()+at,block.begin()+at+unshared);at+=unshared;auto value=slice(block,at,size);at+=size;result.push_back({key,std::move(value)});previous=std::move(key);}return result;
}
Bytes tableBlock(const Bytes& file,size_t offset,size_t size){
  if(offset>file.size()||file.size()-offset<5||size>file.size()-offset-5)throw std::runtime_error("Invalid table block handle");
  const auto covered=slice(file,offset,size+1);if(crc(covered)!=u32(file,offset+size+1))throw std::runtime_error("Original plugin data checksum failed");auto data=slice(file,offset,size);
  if(file[offset+size]==0)return data;if(file[offset+size]==1)return unsnappy(data);throw std::runtime_error("Unsupported table compression");
}
std::vector<Bytes> logRecords(const Bytes& file){
  std::vector<Bytes> records;Bytes pending;bool fragmented=false;
  for(size_t base=0;base<file.size();base+=32768){const auto end=std::min(base+32768,file.size());size_t at=base;
    while(at+7<=end){const auto expected=u32(file,at);const size_t length=file[at+4]|(size_t(file[at+5])<<8);const auto type=file[at+6];if(!type&&!length)break;
      if(at+7+length>end)break;auto payload=slice(file,at+7,length);Bytes covered{type};covered.insert(covered.end(),payload.begin(),payload.end());
      if(crc(covered)!=expected){if(at+7+length==file.size())break;throw std::runtime_error("Original plugin log checksum failed");}
      if(type==1){records.push_back(std::move(payload));pending.clear();fragmented=false;}
      else if(type==2){pending=std::move(payload);fragmented=true;}
      else if((type==3||type==4)&&fragmented){if(pending.size()+payload.size()>limit)throw std::runtime_error("Original plugin record is too large");pending.insert(pending.end(),payload.begin(),payload.end());if(type==4){records.push_back(std::move(pending));pending.clear();fragmented=false;}}
      else throw std::runtime_error("Invalid original plugin log record");at+=7+length;
    }
  }return records;
}
struct Record{uint64_t sequence=0;bool deleted=false;Bytes value;};using Records=std::map<std::string,Record>;
void apply(Records& records,const Bytes& key,const Bytes& value,uint64_t sequence,bool deleted){
  const std::string name(key.begin(),key.end());const auto prior=records.find(name);if(prior==records.end()||sequence>=prior->second.sequence)records[name]={sequence,deleted,value};
}
void table(const Bytes& file,Records& records){
  static constexpr unsigned char magic[]={0x57,0xfb,0x80,0x8b,0x24,0x75,0x47,0xdb};
  if(file.size()<48||!std::equal(std::begin(magic),std::end(magic),file.end()-8))throw std::runtime_error("Invalid original plugin table");
  size_t footer=file.size()-48;varint(file,footer);varint(file,footer);const auto offset=varint(file,footer),size=varint(file,footer);
  for(const auto& item:entries(tableBlock(file,offset,size))){size_t handle=0;const auto blockOffset=varint(item.second,handle),blockSize=varint(item.second,handle);
    for(const auto& entry:entries(tableBlock(file,blockOffset,blockSize))){if(entry.first.size()<8)throw std::runtime_error("Invalid internal storage key");const auto version=u64(entry.first,entry.first.size()-8);apply(records,slice(entry.first,0,entry.first.size()-8),entry.second,version>>8,(version&255)==0);}
  }
}
std::wstring numbered(uint64_t number,const wchar_t* extension){auto text=std::to_wstring(number);if(text.size()<6)text=std::wstring(6-text.size(),L'0')+text;return text+extension;}
std::string decodeLatin1(const unsigned char* data,size_t length){
  std::string text;text.reserve(length);
  for(size_t i=0;i<length;i++){const auto byte=data[i];if(byte<128)text.push_back(static_cast<char>(byte));else{text.push_back(static_cast<char>(192|(byte>>6)));text.push_back(static_cast<char>(128|(byte&63)));}}
  return text;
}
std::string decodeUtf16Le(const unsigned char* data,size_t length){
  if(length%2)throw std::runtime_error("Invalid UTF-16 storage value");
  std::wstring wide(length/2,L'\0');if(length)std::memcpy(wide.data(),data,length);return utf8(wide);
}
std::string normalizeStorageKey(const std::string& raw){
  std::string key=raw;
  const std::string latinSep("\0\x01",2),utf16Sep("\0\0",2);
  if(!key.empty()&&key.front()=='_'){
    const auto latinPos=key.find(latinSep,1);
    if(latinPos!=std::string::npos)key=decodeLatin1(reinterpret_cast<const unsigned char*>(key.data()+latinPos+2),key.size()-latinPos-2);
    else{
      const auto utf16Pos=key.find(utf16Sep,1);
      if(utf16Pos!=std::string::npos&&(key.size()-utf16Pos-2)%2==0)key=decodeUtf16Le(reinterpret_cast<const unsigned char*>(key.data()+utf16Pos+2),key.size()-utf16Pos-2);
    }
  }else if(!key.empty()&&key.front()=='\x01'){
    key=decodeLatin1(reinterpret_cast<const unsigned char*>(key.data()+1),key.size()-1);
  }else if(!key.empty()&&key.front()=='\x00'&&(key.size()-1)%2==0){
    key=decodeUtf16Le(reinterpret_cast<const unsigned char*>(key.data()+1),key.size()-1);
  }
  while(!key.empty()&&key.front()=='/')key.erase(0,1);
  return key;
}
bool isNumericStem(const std::wstring& stem){return !stem.empty()&&std::all_of(stem.begin(),stem.end(),[](wchar_t ch){return ch>=L'0'&&ch<=L'9';});}
Json readSnapshot(const std::filesystem::path& directory){
  for(int attempt=0;attempt<3;attempt++)try{
    const auto current=fileBytes(directory/L"CURRENT");std::string manifest(current.begin(),current.end());while(!manifest.empty()&&(manifest.back()=='\n'||manifest.back()=='\r'))manifest.pop_back();
    if(manifest.rfind("MANIFEST-",0)!=0||manifest.find_first_not_of("0123456789",9)!=std::string::npos)throw std::runtime_error("Invalid original plugin manifest");
    const auto manifestBytes=fileBytes(directory/utf16(manifest));std::set<uint64_t> files;uint64_t logNumber=0,previousLog=0;
    for(const auto& record:logRecords(manifestBytes)){size_t at=0;while(at<record.size()){
      const auto tag=varint(record,at);
      if(tag==1)bytestring(record,at);
      else if(tag==2)logNumber=varint(record,at);
      else if(tag==9)previousLog=varint(record,at);
      else if(tag==3||tag==4)varint(record,at);
      else if(tag==5){varint(record,at);bytestring(record,at);}
      else if(tag==6){varint(record,at);files.erase(varint(record,at));}
      else if(tag==7){varint(record,at);files.insert(varint(record,at));varint(record,at);bytestring(record,at);bytestring(record,at);}
      else throw std::runtime_error("Unsupported original plugin manifest entry");
    }}
    Records records;
    for(const auto number:files){auto filename=directory/numbered(number,L".ldb");if(!std::filesystem::exists(filename))filename=directory/numbered(number,L".sst");table(fileBytes(filename),records);}
    for(const auto& entry:std::filesystem::directory_iterator(directory))if(entry.is_regular_file()&&entry.path().extension()==L".log"&&isNumericStem(entry.path().stem().wstring())){
      const auto number=std::stoull(entry.path().stem().wstring());if(number<logNumber&&number!=previousLog)continue;
      for(const auto& record:logRecords(fileBytes(entry.path()))){if(record.size()<12)throw std::runtime_error("Invalid original plugin write batch");const auto sequence=u64(record,0);const auto count=u32(record,8);size_t at=12;
        for(uint32_t index=0;index<count;index++){if(at>=record.size())throw std::runtime_error("Truncated original plugin write batch");const auto type=record[at++];if(type>1)throw std::runtime_error("Invalid original plugin write type");auto key=bytestring(record,at);Bytes value;if(type)value=bytestring(record,at);apply(records,key,value,sequence+index,!type);}if(at!=record.size())throw std::runtime_error("Invalid original plugin batch length");
      }
    }
    if(fileBytes(directory/L"CURRENT")!=current||fileBytes(directory/utf16(manifest))!=manifestBytes)continue;
    Json output=Json::object();
    for(const auto& [name,record]:records){if(record.deleted||record.value.empty())continue;const auto key=normalizeStorageKey(name);if(key.rfind("rh_",0)!=0&&key.rfind("pixelrunner.",0)!=0&&key!="ai_apps"&&key!="runninghub_ai_apps")continue;if(key.rfind("pixelrunner.desktop.",0)==0)continue;
      const auto& value=record.value;std::string text;
      if(value[0]==1)text=decodeLatin1(value.data()+1,value.size()-1);
      else if(value[0]==0)text=decodeUtf16Le(value.data()+1,value.size()-1);
      else text=std::string(value.begin(),value.end());
      output[key]=text;
    }return output;
  }catch(...){if(attempt==2)throw;Sleep(30);}
  throw std::runtime_error("Original plugin data is changing; retry after saving settings");
}
bool nonEmptyEntry(const Json& object,const char* key){return object.contains(key)&&object[key].is_string()&&!object[key].get_ref<const std::string&>().empty();}
struct Candidate{std::string source;Json entries;};
void scanRoot(const std::filesystem::path& base,const std::string& labelPrefix,int preferred,std::vector<Candidate>& results,bool& hadError){
  if(!std::filesystem::exists(base))return;
  std::vector<int> versions;
  for(const auto& entry:std::filesystem::directory_iterator(base)){const auto name=entry.path().filename().string();if(entry.is_directory()&&!name.empty()&&name.find_first_not_of("0123456789")==std::string::npos){const int version=std::stoi(name);if(version>0&&version<100)versions.push_back(version);}}
  std::sort(versions.begin(),versions.end(),[preferred](int a,int b){if(a==preferred)return b!=preferred;if(b==preferred)return false;return a>b;});
  for(const int version:versions)for(const auto kind:{L"External",L"Internal",L"Developer"}){
    const auto directory=base/std::to_wstring(version)/kind/L"com.tsune.pixelrunner/LocalStorage";
    if(!std::filesystem::is_regular_file(directory/L"CURRENT"))continue;
    try{auto values=readSnapshot(directory);if(!values.empty())results.push_back({labelPrefix+" "+std::to_string(version),std::move(values)});}
    catch(...){hadError=true;}
  }
}
}
std::string readPhotoshopData(const std::string& request){
  const auto options=Json::parse(request);const int preferred=options.value("majorVersion",0);
  std::vector<Candidate> candidates;bool hadError=false;
#ifdef PIXELRUNNER_NATIVE_TEST
  wchar_t testRoot[32768]{};const auto length=GetEnvironmentVariableW(L"PIXELRUNNER_LEGACY_TEST_ROOT",testRoot,32768);if(!length||length>=32768)throw std::runtime_error("Legacy data test root is required");
  scanRoot(std::filesystem::path(testRoot),"Photoshop",preferred,candidates,hadError);
#else
  PWSTR raw=nullptr;if(FAILED(SHGetKnownFolderPath(FOLDERID_RoamingAppData,0,nullptr,&raw)))throw std::runtime_error("Unable to locate Photoshop user data");
  const auto storageRoot=std::filesystem::path(raw)/L"Adobe/UXP/PluginsStorage";CoTaskMemFree(raw);
  scanRoot(storageRoot/L"PHSP","Photoshop",preferred,candidates,hadError);
  scanRoot(storageRoot/L"PHSPBeta","Photoshop Beta",preferred,candidates,hadError);
#endif
  if(candidates.empty()){
    if(hadError)throw std::runtime_error("读取原版像素起子资料失败，请先关闭原版插件后重试。原资料未修改。");
    return Json{{"found",false},{"entries",Json::object()}}.dump();
  }
  auto scoreCandidate=[](const Candidate& candidate){
    int score=0;
    if(nonEmptyEntry(candidate.entries,kInstallKey)&&nonEmptyEntry(candidate.entries,kActivationKey))score+=4;
    if(nonEmptyEntry(candidate.entries,"rh_api_key"))score+=2;
    if(nonEmptyEntry(candidate.entries,"pixelrunner.thirdParty.grs.apiKey"))score+=1;
    if(nonEmptyEntry(candidate.entries,"pixelrunner.runninghub.apiProfiles.v1")){const auto& profiles=candidate.entries["pixelrunner.runninghub.apiProfiles.v1"].get_ref<const std::string&>();if(profiles.find("\"apiKey\":\"")!=std::string::npos&&profiles.find("\"apiKey\":\"\"")==std::string::npos)score+=1;}
    return score;
  };
  std::stable_sort(candidates.begin(),candidates.end(),[&](const Candidate& a,const Candidate& b){return scoreCandidate(a)>scoreCandidate(b);});
  Json merged=Json::object();
  // Keep license installationId and activation strictly paired from the same original PS store.
  bool licenseLocked=false;
  for(const auto& candidate:candidates){
    if(nonEmptyEntry(candidate.entries,kInstallKey)&&nonEmptyEntry(candidate.entries,kActivationKey)){
      merged[kInstallKey]=candidate.entries[kInstallKey];
      merged[kActivationKey]=candidate.entries[kActivationKey];
      licenseLocked=true;
      break;
    }
  }
  if(!licenseLocked){
    for(const auto& candidate:candidates){
      if(nonEmptyEntry(candidate.entries,kInstallKey)){merged[kInstallKey]=candidate.entries[kInstallKey];break;}
    }
  }
  for(const auto& candidate:candidates){
    for(const auto& item:candidate.entries.items()){
      if(item.key()==kInstallKey||item.key()==kActivationKey)continue;
      if(!item.value().is_string())continue;
      const auto& incoming=item.value().get_ref<const std::string&>();
      if(!merged.contains(item.key())||(merged[item.key()].get_ref<const std::string&>().empty()&&!incoming.empty())){
        merged[item.key()]=incoming;
      }
    }
  }
  return Json{{"found",true},{"source",candidates.front().source},{"entries",merged}}.dump();
}
}
