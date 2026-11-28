#include "user-data.h"
#include "codec.h"
#include <shlobj.h>
#include <wincrypt.h>
#include <json.hpp>
#include <filesystem>
#include <fstream>
#include <memory>
#include <algorithm>

namespace pixelrunner {
namespace {
using Json=nlohmann::json;
constexpr size_t maximum=256*1024*1024;
constexpr char magic[]="PXRDAT1";
struct Handle {HANDLE value=INVALID_HANDLE_VALUE;~Handle(){if(value!=INVALID_HANDLE_VALUE&&value)CloseHandle(value);}};
std::filesystem::path folder(){
#ifdef PIXELRUNNER_NATIVE_TEST
  wchar_t testRoot[32768]{};const auto length=GetEnvironmentVariableW(L"PIXELRUNNER_TEST_DATA_ROOT",testRoot,32768);
  if(!length||length>=32768)throw std::runtime_error("Native data test root is required");
  return std::filesystem::absolute(testRoot);
#else
  PWSTR raw=nullptr;const auto result=SHGetKnownFolderPath(FOLDERID_RoamingAppData,0,nullptr,&raw);
  if(FAILED(result))throw std::runtime_error("Unable to locate user data directory");
  const auto directory=std::filesystem::path(raw)/L"PixelRunnerDesktop";CoTaskMemFree(raw);return directory;
#endif
}
struct Lock {
  Handle mutex;
  explicit Lock(const std::filesystem::path& directory){
    auto path=directory.wstring();CharLowerBuffW(path.data(),static_cast<DWORD>(path.size()));
    unsigned long long hash=14695981039346656037ULL;for(const auto character:path){hash^=static_cast<unsigned>(character);hash*=1099511628211ULL;}
    const auto name=L"Local\\PixelRunnerDesktop.UserData."+std::to_wstring(hash);
    mutex.value=CreateMutexW(nullptr,FALSE,name.c_str());if(!mutex.value)throw std::runtime_error("Unable to lock user data");
    const auto result=WaitForSingleObject(mutex.value,5000);if(result!=WAIT_OBJECT_0&&result!=WAIT_ABANDONED)throw std::runtime_error("User data is busy, please retry");
  }
  ~Lock(){if(mutex.value&&mutex.value!=INVALID_HANDLE_VALUE)ReleaseMutex(mutex.value);}
};
void validateEntries(const Json& entries){
  if(!entries.is_object())throw std::runtime_error("User data entries must be an object");
  for(const auto& entry:entries.items())if(entry.key().empty()||entry.key().size()>1024||!entry.value().is_string())throw std::runtime_error("Invalid user data key or value");
}
std::vector<unsigned char> protect(const std::string& text){
  DATA_BLOB input{static_cast<DWORD>(text.size()),reinterpret_cast<BYTE*>(const_cast<char*>(text.data()))},output{};
  if(!CryptProtectData(&input,L"PixelRunner Desktop user data",nullptr,nullptr,nullptr,CRYPTPROTECT_UI_FORBIDDEN,&output))throw std::runtime_error("Unable to encrypt user data");
  std::vector<unsigned char> bytes(output.pbData,output.pbData+output.cbData);LocalFree(output.pbData);return bytes;
}
Json decode(const std::filesystem::path& filename){
  const auto length=std::filesystem::file_size(filename);if(length<sizeof(magic)||length>maximum+1024*1024)throw std::runtime_error("Invalid user data file size");
  std::ifstream stream(filename,std::ios::binary);std::vector<unsigned char> bytes(static_cast<size_t>(length));
  if(!stream.read(reinterpret_cast<char*>(bytes.data()),bytes.size())||!std::equal(std::begin(magic),std::end(magic),bytes.begin()))throw std::runtime_error("Unable to read user data file");
  DATA_BLOB input{static_cast<DWORD>(bytes.size()-sizeof(magic)),bytes.data()+sizeof(magic)},output{};
  if(!CryptUnprotectData(&input,nullptr,nullptr,nullptr,nullptr,CRYPTPROTECT_UI_FORBIDDEN,&output))throw std::runtime_error("Unable to decrypt user data for this Windows account");
  std::string plaintext(reinterpret_cast<char*>(output.pbData),output.cbData);SecureZeroMemory(output.pbData,output.cbData);LocalFree(output.pbData);
  auto data=Json::parse(plaintext);SecureZeroMemory(plaintext.data(),plaintext.size());
  if(data.value("version",0)!=1||!data.contains("entries"))throw std::runtime_error("Unsupported user data format");validateEntries(data["entries"]);return data;
}
struct Snapshot {Json data={{"version",1},{"entries",Json::object()}};bool exists=false,recovered=false,primaryValid=false;};
Snapshot load(const std::filesystem::path& directory){
  const auto main=directory/L"data.v1.dat",backup=directory/L"data.v1.bak";Snapshot snapshot;
  if(std::filesystem::exists(main)){try{snapshot.data=decode(main);snapshot.exists=snapshot.primaryValid=true;return snapshot;}catch(...){if(!std::filesystem::exists(backup))throw;}}
  if(std::filesystem::exists(backup)){snapshot.data=decode(backup);snapshot.exists=snapshot.recovered=true;}
  return snapshot;
}
void save(const std::filesystem::path& directory,const Snapshot& snapshot){
  auto plaintext=snapshot.data.dump();if(plaintext.size()>maximum)throw std::runtime_error("User data exceeds 256 MB");
  auto encrypted=protect(plaintext);SecureZeroMemory(plaintext.data(),plaintext.size());
  const auto main=directory/L"data.v1.dat",backup=directory/L"data.v1.bak";
  const auto suffix=L".new-"+std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(GetCurrentThreadId());
  const auto temporary=directory/(L"data.v1.dat"+suffix),backupTemporary=directory/(L"data.v1.bak"+suffix);
  try{
    {Handle file{CreateFileW(temporary.c_str(),GENERIC_WRITE,0,nullptr,CREATE_ALWAYS,FILE_ATTRIBUTE_NORMAL|FILE_FLAG_WRITE_THROUGH,nullptr)};
      if(file.value==INVALID_HANDLE_VALUE)throw std::runtime_error("Unable to create user data file");
      DWORD count=0;
      if(!WriteFile(file.value,magic,sizeof(magic),&count,nullptr)||count!=sizeof(magic)||!WriteFile(file.value,encrypted.data(),static_cast<DWORD>(encrypted.size()),&count,nullptr)||count!=encrypted.size()||!FlushFileBuffers(file.value))throw std::runtime_error("Unable to write user data file");
    }
    if(snapshot.primaryValid){
      if(!CopyFileW(main.c_str(),backupTemporary.c_str(),FALSE)||!MoveFileExW(backupTemporary.c_str(),backup.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))throw std::runtime_error("Unable to back up user data");
    }
    if(!MoveFileExW(temporary.c_str(),main.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))throw std::runtime_error("Unable to commit user data");
  }catch(...){DeleteFileW(temporary.c_str());DeleteFileW(backupTemporary.c_str());throw;}
}
}
std::string readUserData(){const auto directory=folder();std::filesystem::create_directories(directory);Lock lock(directory);const auto snapshot=load(directory);return Json{{"exists",snapshot.exists},{"recovered",snapshot.recovered},{"entries",snapshot.data["entries"]}}.dump();}
void writeUserData(const std::string& message){
  const auto update=Json::parse(message);const auto& entries=update.at("entries");validateEntries(entries);
  const auto directory=folder();std::filesystem::create_directories(directory);Lock lock(directory);auto snapshot=load(directory);
  for(const auto& entry:entries.items())if(!update.value("onlyMissing",false)||!snapshot.data["entries"].contains(entry.key()))snapshot.data["entries"][entry.key()]=entry.value();
  save(directory,snapshot);
}
}
