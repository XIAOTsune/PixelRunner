#include "user-data.h"
#include <Foundation/Foundation.h>
#include <Security/Security.h>
#include <CommonCrypto/CommonCryptor.h>
#include <CommonCrypto/CommonHMAC.h>
#include <CommonCrypto/CommonDigest.h>
#include <json.hpp>
#include <filesystem>
#include <vector>
#include <array>
#include <string>
#include <stdexcept>
#include <chrono>
#include <thread>
#include <algorithm>
#include <cerrno>
#include <cstring>
#include <cstdlib>
#include <unistd.h>
#include <pwd.h>
#include <fcntl.h>
#include <sys/file.h>
#include <sys/stat.h>

namespace pixelrunner {
namespace {
using Json=nlohmann::json;
using Bytes=std::vector<unsigned char>;
constexpr size_t maximum=256*1024*1024;
constexpr unsigned char magic[]={'P','X','R','M','A','C','1',0};
constexpr size_t headerSize=sizeof(magic)+kCCBlockSizeAES128,tagSize=CC_SHA256_DIGEST_LENGTH;
struct File {
  int fd=-1;
  explicit File(int value=-1):fd(value){}
  File(const File&)=delete;File& operator=(const File&)=delete;
  ~File(){if(fd>=0)::close(fd);}
};
void wipe(void* memory,size_t length){volatile unsigned char* cursor=static_cast<volatile unsigned char*>(memory);while(length--)*cursor++=0;}
struct Key {
  std::array<unsigned char,64> bytes{};
  Key()=default;Key(const Key&)=delete;Key& operator=(const Key&)=delete;
  Key(Key&& other)noexcept:bytes(other.bytes){wipe(other.bytes.data(),other.bytes.size());}
  ~Key(){wipe(bytes.data(),bytes.size());}
};
std::filesystem::path folder(){
#ifdef PIXELRUNNER_NATIVE_TEST
  const char* root=std::getenv("PIXELRUNNER_TEST_DATA_ROOT");if(!root||!*root)throw std::runtime_error("Native data test root is required");return std::filesystem::absolute(root);
#else
  const auto user=getpwuid(getuid());if(!user||!user->pw_dir||!*user->pw_dir)throw std::runtime_error("Unable to locate macOS user data directory");
  return std::filesystem::path(user->pw_dir)/"Library/Application Support/PixelRunnerDesktop";
#endif
}
void prepare(const std::filesystem::path& directory){
  std::filesystem::create_directories(directory);struct stat info{};
  if(lstat(directory.c_str(),&info)||!S_ISDIR(info.st_mode)||info.st_uid!=getuid())throw std::runtime_error("User data directory must belong to the current macOS user and cannot be a link");
  if(chmod(directory.c_str(),0700))throw std::runtime_error("Unable to protect user data directory permissions");
}
struct Lock {
  File file;
  explicit Lock(const std::filesystem::path& directory):file(open((directory/"data.v1.lock").c_str(),O_RDWR|O_CREAT|O_CLOEXEC|O_NOFOLLOW,0600)){
    if(file.fd<0)throw std::runtime_error("Unable to open user data lock");
    struct stat info{};if(fstat(file.fd,&info)||!S_ISREG(info.st_mode)||info.st_uid!=getuid())throw std::runtime_error("User data lock must belong to the current macOS user");
    if(fchmod(file.fd,0600))throw std::runtime_error("Unable to protect user data lock");
    const auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(5);
    while(flock(file.fd,LOCK_EX|LOCK_NB)){
      if(errno==EINTR)continue;if(errno!=EWOULDBLOCK&&errno!=EAGAIN)throw std::runtime_error("Unable to lock user data");
      if(std::chrono::steady_clock::now()>=deadline)throw std::runtime_error("User data is busy, please retry");std::this_thread::sleep_for(std::chrono::milliseconds(20));
    }
  }
};
NSString* keychainService(const std::filesystem::path& directory){
#ifdef PIXELRUNNER_NATIVE_TEST
  const auto path=directory.string();unsigned char digest[CC_SHA256_DIGEST_LENGTH];CC_SHA256(path.data(),static_cast<CC_LONG>(path.size()),digest);std::string suffix;const char* alphabet="0123456789abcdef";for(const auto byte:digest){suffix.push_back(alphabet[byte>>4]);suffix.push_back(alphabet[byte&15]);}
  return [@"com.tsune.pixelrunner.desktop.macos.tests." stringByAppendingString:[NSString stringWithUTF8String:suffix.c_str()]];
#else
  (void)directory;return @"com.tsune.pixelrunner.desktop.macos";
#endif
}
Key encryptionKey(const std::filesystem::path& directory,bool mayCreate){
  @autoreleasepool {
    NSString* service=keychainService(directory);
    NSDictionary* match=@{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService:service,(__bridge id)kSecAttrAccount:@"user-data-encryption-key.v1",
      (__bridge id)kSecMatchLimit:(__bridge id)kSecMatchLimitOne,(__bridge id)kSecReturnData:@YES,
      (__bridge id)kSecUseAuthenticationUI:(__bridge id)kSecUseAuthenticationUIAllow};
    CFTypeRef value=nullptr;const OSStatus status=SecItemCopyMatching((__bridge CFDictionaryRef)match,&value);
    if(status==errSecSuccess){NSData* data=CFBridgingRelease(value);if(data.length!=64)throw std::runtime_error("Keychain data key has an unexpected size");Key key;std::memcpy(key.bytes.data(),data.bytes,key.bytes.size());return key;}
    if(value)CFRelease(value);
    if(status!=errSecItemNotFound)throw std::runtime_error("Unable to unlock PixelRunner data in macOS Keychain. Unlock the login keychain and reopen the workspace.");
    if(!mayCreate)throw std::runtime_error("PixelRunner data encryption key is missing from macOS Keychain. The saved file was not changed.");
    Key key;if(SecRandomCopyBytes(kSecRandomDefault,key.bytes.size(),key.bytes.data())!=errSecSuccess)throw std::runtime_error("Unable to generate user data encryption key");
    NSData* data=[NSData dataWithBytes:key.bytes.data() length:key.bytes.size()];
    NSDictionary* item=@{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService:service,(__bridge id)kSecAttrAccount:@"user-data-encryption-key.v1",
      (__bridge id)kSecAttrLabel:@"PixelRunner Desktop user data",(__bridge id)kSecAttrSynchronizable:@NO,
      (__bridge id)kSecValueData:data};
    const OSStatus added=SecItemAdd((__bridge CFDictionaryRef)item,nullptr);
    if(added==errSecDuplicateItem)return encryptionKey(directory,false);
    if(added!=errSecSuccess)throw std::runtime_error("Unable to save the data encryption key in macOS Keychain. No plaintext fallback is used.");
    return key;
  }
}
void validateEntries(const Json& entries){
  if(!entries.is_object())throw std::runtime_error("User data entries must be an object");
  for(const auto& entry:entries.items())if(entry.key().empty()||entry.key().size()>1024||!entry.value().is_string())throw std::runtime_error("Invalid user data key or value");
}
bool ownedFileExists(const std::filesystem::path& filename){struct stat info{};if(!lstat(filename.c_str(),&info)){if(!S_ISREG(info.st_mode)||info.st_uid!=getuid())throw std::runtime_error("User data file must belong to the current user and cannot be a link");return true;}if(errno==ENOENT)return false;throw std::runtime_error("Unable to inspect user data file");}
Bytes readFile(const std::filesystem::path& filename){
  File file(open(filename.c_str(),O_RDONLY|O_CLOEXEC|O_NOFOLLOW));if(file.fd<0)throw std::runtime_error("Unable to open user data file");struct stat info{};
  if(fstat(file.fd,&info)||!S_ISREG(info.st_mode)||info.st_uid!=getuid()||info.st_size<0||uint64_t(info.st_size)>maximum+1024*1024)throw std::runtime_error("Invalid user data file");
  Bytes bytes(static_cast<size_t>(info.st_size));size_t at=0;while(at<bytes.size()){const auto count=read(file.fd,bytes.data()+at,bytes.size()-at);if(count<0&&errno==EINTR)continue;if(count<=0)throw std::runtime_error("Unable to read user data file");at+=static_cast<size_t>(count);}return bytes;
}
bool equalsTag(const unsigned char* a,const unsigned char* b,size_t length){unsigned difference=0;while(length--)difference|=*a++^*b++;return difference==0;}
Bytes encrypt(const std::string& text,const Key& key){
  Bytes output(headerSize+text.size()+kCCBlockSizeAES128+tagSize);std::copy(std::begin(magic),std::end(magic),output.begin());
  auto* iv=output.data()+sizeof(magic);if(SecRandomCopyBytes(kSecRandomDefault,kCCBlockSizeAES128,iv)!=errSecSuccess)throw std::runtime_error("Unable to create user data IV");
  size_t written=0;const auto status=CCCrypt(kCCEncrypt,kCCAlgorithmAES,kCCOptionPKCS7Padding,key.bytes.data(),kCCKeySizeAES256,iv,text.data(),text.size(),output.data()+headerSize,output.size()-headerSize-tagSize,&written);
  if(status!=kCCSuccess)throw std::runtime_error("Unable to encrypt user data");output.resize(headerSize+written+tagSize);
  CCHmac(kCCHmacAlgSHA256,key.bytes.data()+32,32,output.data(),output.size()-tagSize,output.data()+output.size()-tagSize);return output;
}
Json decode(const std::filesystem::path& filename,const Key& key){
  const auto bytes=readFile(filename);if(bytes.size()<headerSize+kCCBlockSizeAES128+tagSize||!std::equal(std::begin(magic),std::end(magic),bytes.begin())||(bytes.size()-headerSize-tagSize)%kCCBlockSizeAES128)throw std::runtime_error("Invalid user data file format");
  std::array<unsigned char,tagSize> tag{};CCHmac(kCCHmacAlgSHA256,key.bytes.data()+32,32,bytes.data(),bytes.size()-tagSize,tag.data());if(!equalsTag(tag.data(),bytes.data()+bytes.size()-tagSize,tagSize))throw std::runtime_error("User data integrity check failed");
  std::string plaintext(bytes.size()-headerSize-tagSize,'\0');size_t written=0;
  const auto status=CCCrypt(kCCDecrypt,kCCAlgorithmAES,kCCOptionPKCS7Padding,key.bytes.data(),kCCKeySizeAES256,bytes.data()+sizeof(magic),bytes.data()+headerSize,bytes.size()-headerSize-tagSize,plaintext.data(),plaintext.size(),&written);
  if(status!=kCCSuccess){wipe(plaintext.data(),plaintext.size());throw std::runtime_error("Unable to decrypt user data");}
  plaintext.resize(written);Json data;
  try{data=Json::parse(plaintext);}catch(...){wipe(plaintext.data(),plaintext.size());throw;}wipe(plaintext.data(),plaintext.size());
  if(data.value("version",0)!=1||!data.contains("entries"))throw std::runtime_error("Unsupported user data format");validateEntries(data["entries"]);return data;
}
struct Snapshot {Json data={{"version",1},{"entries",Json::object()}};bool exists=false,recovered=false,primaryValid=false;};
Snapshot load(const std::filesystem::path& directory,const Key& key){
  Snapshot result;const auto main=directory/"data.v1.dat",backup=directory/"data.v1.bak";
  if(ownedFileExists(main)){try{result.data=decode(main,key);result.exists=result.primaryValid=true;return result;}catch(...){if(!ownedFileExists(backup))throw;}}
  if(ownedFileExists(backup)){result.data=decode(backup,key);result.exists=result.recovered=true;}return result;
}
void writeSynced(const std::filesystem::path& filename,const Bytes& bytes){
  File file(open(filename.c_str(),O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC|O_NOFOLLOW,0600));if(file.fd<0)throw std::runtime_error("Unable to create temporary user data file");
  size_t at=0;while(at<bytes.size()){const auto count=write(file.fd,bytes.data()+at,bytes.size()-at);if(count<0&&errno==EINTR)continue;if(count<=0)throw std::runtime_error("Unable to write user data file");at+=static_cast<size_t>(count);}
  if(fsync(file.fd))throw std::runtime_error("Unable to flush user data file");
}
void commit(const std::filesystem::path& directory,const Snapshot& snapshot,const Key& key){
  auto plaintext=snapshot.data.dump();if(plaintext.size()>maximum)throw std::runtime_error("User data exceeds 256 MB");Bytes bytes;
  try{bytes=encrypt(plaintext,key);}catch(...){wipe(plaintext.data(),plaintext.size());throw;}wipe(plaintext.data(),plaintext.size());
  unsigned char random[8];if(SecRandomCopyBytes(kSecRandomDefault,sizeof(random),random)!=errSecSuccess)throw std::runtime_error("Unable to create temporary data name");
  std::string suffix=".new-"+std::to_string(getpid())+"-";for(const auto byte:random)suffix+=std::to_string(byte);
  const auto main=directory/"data.v1.dat",backup=directory/"data.v1.bak",temporary=directory/("data.v1.dat"+suffix),backupTemporary=directory/("data.v1.bak"+suffix);
  try{
    writeSynced(temporary,bytes);
    if(snapshot.primaryValid){writeSynced(backupTemporary,readFile(main));if(rename(backupTemporary.c_str(),backup.c_str()))throw std::runtime_error("Unable to commit user data backup");}
    if(rename(temporary.c_str(),main.c_str()))throw std::runtime_error("Unable to commit user data");
    File directoryFile(open(directory.c_str(),O_RDONLY|O_DIRECTORY|O_CLOEXEC));if(directoryFile.fd>=0&&fsync(directoryFile.fd)&&errno!=EINVAL)throw std::runtime_error("Unable to flush user data directory");
  }catch(...){unlink(temporary.c_str());unlink(backupTemporary.c_str());throw;}
}
}
std::string readUserData(){
  @autoreleasepool {
    const auto directory=folder();prepare(directory);Lock lock(directory);const bool saved=ownedFileExists(directory/"data.v1.dat")||ownedFileExists(directory/"data.v1.bak");
    if(!saved)return Json{{"exists",false},{"recovered",false},{"entries",Json::object()}}.dump();
    const auto key=encryptionKey(directory,false);const auto snapshot=load(directory,key);
    return Json{{"exists",snapshot.exists},{"recovered",snapshot.recovered},{"entries",snapshot.data["entries"]}}.dump();
  }
}
void writeUserData(const std::string& message){
  @autoreleasepool {
    const auto update=Json::parse(message);const auto& entries=update.at("entries");validateEntries(entries);
    const auto directory=folder();prepare(directory);Lock lock(directory);const bool saved=ownedFileExists(directory/"data.v1.dat")||ownedFileExists(directory/"data.v1.bak");const auto key=encryptionKey(directory,!saved);auto snapshot=load(directory,key);
    for(const auto& entry:entries.items())if(!update.value("onlyMissing",false)||!snapshot.data["entries"].contains(entry.key()))snapshot.data["entries"][entry.key()]=entry.value();
    commit(directory,snapshot,key);
  }
}
}
