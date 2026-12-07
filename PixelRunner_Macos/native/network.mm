#import <Foundation/Foundation.h>
#include "network.h"
#include "websocket.h"
#include "core.h"
#include <json.hpp>
#include <algorithm>
#include <functional>
#include <mutex>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

// All Foundation callbacks run on a private serial operation queue. No callback
// invokes UXP: completion strings are put on the queue consumed by the host.
namespace {
using Json=nlohmann::json;
constexpr NSUInteger maximumBody=256ULL*1024*1024;
constexpr NSUInteger maximumSocketTextMessage=1024*1024;
constexpr NSUInteger maximumSocketMessage=32ULL*1024*1024;

NSString* ns(const std::string& value){
  NSString* result=[[NSString alloc] initWithBytes:value.data() length:value.size() encoding:NSUTF8StringEncoding];
  if(!result)throw std::runtime_error("Invalid UTF-8 network argument");
  return result;
}
std::string utf8(NSString* value){
  NSData* bytes=[value dataUsingEncoding:NSUTF8StringEncoding];
  if(!bytes.length)return {};
  return std::string(static_cast<const char*>(bytes.bytes),bytes.length);
}
void validateId(const std::string& id){
  if(id.empty()||id.size()>120||id.find('\0')!=std::string::npos)throw std::runtime_error("Invalid native request ID");
}
NSURL* validatedUrl(const std::string& text,bool socket){
  if(text.empty()||text.size()>65536||text.find('\0')!=std::string::npos)throw std::runtime_error("Invalid network URL");
  NSURLComponents* components=[NSURLComponents componentsWithString:ns(text)];
  NSString* scheme=components.scheme.lowercaseString;
  const bool valid=socket?([scheme isEqualToString:@"ws"]||[scheme isEqualToString:@"wss"]):([scheme isEqualToString:@"http"]||[scheme isEqualToString:@"https"]);
  if(!valid||!components.host.length||components.user.length||components.password.length||!components.URL)
    throw std::runtime_error("Only HTTP(S) or WS(S) URLs without embedded credentials are supported");
  return components.URL;
}
bool headerName(const std::string& name){
  if(name.empty())return false;
  for(const auto c:name)if(!((c>='a'&&c<='z')||(c>='A'&&c<='Z')||(c>='0'&&c<='9')||std::string("!#$%&'*+-.^_`|~").find(c)!=std::string::npos))return false;
  return true;
}
std::string errorMessage(NSError* error){
  // NSError.localizedDescription/userInfo may contain signed URLs. Keep only a
  // stable diagnostic code; request bodies, headers and URLs are never logged.
  if([error.domain isEqualToString:NSURLErrorDomain]){
    switch(error.code){
      case NSURLErrorTimedOut:return "Native network request timed out";
      case NSURLErrorCancelled:return "Request cancelled";
      case NSURLErrorCannotFindHost:case NSURLErrorDNSLookupFailed:return "Native network DNS lookup failed";
      case NSURLErrorCannotConnectToHost:return "Native network connection failed";
      case NSURLErrorNotConnectedToInternet:case NSURLErrorNetworkConnectionLost:return "Native network connection unavailable";
      case NSURLErrorServerCertificateUntrusted:case NSURLErrorServerCertificateHasBadDate:case NSURLErrorServerCertificateHasUnknownRoot:case NSURLErrorServerCertificateNotYetValid:case NSURLErrorSecureConnectionFailed:return "Native network TLS certificate verification failed";
      default:return "Native network failed (macOS "+std::to_string(error.code)+")";
    }
  }
  return "Native network request failed";
}
bool connectionFailure(NSError* error) {
  if (![error.domain isEqualToString:NSURLErrorDomain]) return false;
  const auto code = error.code;
  return code == NSURLErrorCannotFindHost || code == NSURLErrorDNSLookupFailed ||
    code == NSURLErrorCannotConnectToHost || code == NSURLErrorNotConnectedToInternet ||
    code == NSURLErrorTimedOut;
}
void socketEvent(const std::string& id,const char* event,const std::string& data={},bool binary=false){
  try{
    Json message{{"type","pixelrunner.native.socket"},{"id",id},{"event",event}};
    if(std::string(event)=="message"){
      message["data"]=data;
      if(binary)message["binary"]=true;
    }
    pixelrunner::queueHostMessage(message.dump());
  }catch(...){/* Host teardown or a full queue must not escape a delegate. */}
}
}

@interface PRHTTPJob : NSObject {
@public
  std::string identifier;
  std::function<void(std::string)> complete;
}
@property(nonatomic,strong) NSURLSessionDataTask* task;
@property(nonatomic,strong) NSHTTPURLResponse* response;
@property(nonatomic,strong) NSMutableData* bytes;
@property(nonatomic,copy) NSString* failure;
@property(nonatomic) BOOL cancelled;
@property(nonatomic,strong) NSURLSessionTaskMetrics* metrics;
@end
@implementation PRHTTPJob
@end

@interface PRSocketJob : NSObject {
@public
  std::string identifier;
}
@property(nonatomic,strong) NSURLSessionWebSocketTask* task;
@property(nonatomic) BOOL opened;
@property(nonatomic) BOOL cancelled;
@end
@implementation PRSocketJob
@end

@interface PRNetworkController : NSObject <NSURLSessionDataDelegate,NSURLSessionWebSocketDelegate> {
  std::mutex _mutex;
  BOOL _stopping;
  NSURLSession* _session;
  NSOperationQueue* _callbacks;
  dispatch_semaphore_t _invalidated;
  dispatch_group_t _pendingReceives;
  NSMutableDictionary<NSNumber*,PRHTTPJob*>* _httpTasks;
  NSMutableDictionary<NSString*,NSNumber*>* _httpIds;
  NSMutableDictionary<NSNumber*,PRSocketJob*>* _socketTasks;
  NSMutableDictionary<NSString*,NSNumber*>* _socketIds;
}
- (instancetype)initWithSockets:(BOOL)sockets;
- (void)startHTTP:(const Json&)request completion:(std::function<void(std::string)>)completion;
- (void)cancelHTTP:(const std::string&)identifier;
- (void)openSocket:(const Json&)request;
- (void)closeSocket:(const std::string&)identifier;
- (void)receiveSocket:(PRSocketJob*)job;
- (void)finishSocket:(NSURLSessionWebSocketTask*)task error:(BOOL)failed;
- (void)shutdown;
@end

@implementation PRNetworkController
- (instancetype)initWithSockets:(BOOL)sockets {
  if((self=[super init])){
    _httpTasks=[NSMutableDictionary dictionary];_httpIds=[NSMutableDictionary dictionary];
    _socketTasks=[NSMutableDictionary dictionary];_socketIds=[NSMutableDictionary dictionary];
    _callbacks=[[NSOperationQueue alloc] init];_callbacks.maxConcurrentOperationCount=1;
    _callbacks.name=sockets?@"PixelRunner native WebSocket callbacks":@"PixelRunner native HTTP callbacks";
    _callbacks.qualityOfService=NSQualityOfServiceUserInitiated;
    _invalidated=dispatch_semaphore_create(0);
    _pendingReceives=dispatch_group_create();
    NSURLSessionConfiguration* config=[NSURLSessionConfiguration ephemeralSessionConfiguration];
    config.HTTPCookieStorage=nil;config.HTTPShouldSetCookies=NO;
    config.URLCredentialStorage=nil;config.URLCache=nil;
    config.requestCachePolicy=NSURLRequestReloadIgnoringLocalCacheData;
    config.HTTPMaximumConnectionsPerHost=sockets?100:32;
    config.timeoutIntervalForRequest=sockets?8:120;
    config.timeoutIntervalForResource=sockets?24*60*60:600;
    // No connectionProxyDictionary is set: NSURLSession follows system proxy
    // settings, including PAC, while retaining standard certificate validation.
    config.HTTPAdditionalHeaders=@{@"User-Agent":[@"PixelRunner-macOS/" stringByAppendingString:ns(PIXELRUNNER_VERSION)]};
    _session=[NSURLSession sessionWithConfiguration:config delegate:self delegateQueue:_callbacks];
  }
  return self;
}
- (void)startHTTP:(const Json&)input completion:(std::function<void(std::string)>)completion {
  const auto id=input.at("id").get<std::string>();validateId(id);
  NSURL* url=validatedUrl(input.at("url").get<std::string>(),false);
  NSMutableURLRequest* request=[NSMutableURLRequest requestWithURL:url];
  const auto method=input.value("method",std::string("GET"));
  if(!headerName(method))throw std::runtime_error("Invalid HTTP method");
  request.HTTPMethod=ns(method);
  const int requestTimeoutMs = input.contains("connectTimeoutMs")
    ? std::min(std::clamp(input.value("timeoutMs", 120000), 1000, 600000), std::clamp(input.value("connectTimeoutMs", 30000), 1000, 30000))
    : std::clamp(input.value("timeoutMs", 120000), 1000, 600000);
  request.timeoutInterval = requestTimeoutMs / 1000.0;
  request.HTTPShouldHandleCookies=NO;
  for(const auto& header:input.value("headers",Json::array())){
    const auto name=header.at(0).get<std::string>(),value=header.at(1).get<std::string>();
    if(!headerName(name)||value.find_first_of("\r\n")!=std::string::npos||value.find('\0')!=std::string::npos)throw std::runtime_error("Invalid HTTP header");
    [request setValue:ns(value) forHTTPHeaderField:ns(name)];
  }
  const auto encoded=input.value("bodyBase64",std::string());
  if(encoded.size()>((maximumBody+2)/3)*4)throw std::runtime_error("Upload exceeds 256 MB");
  if(!encoded.empty()){
    NSData* body=[[NSData alloc] initWithBase64EncodedString:ns(encoded) options:0];
    if(!body)throw std::runtime_error("Invalid base64 HTTP body");
    if(body.length>maximumBody)throw std::runtime_error("Upload exceeds 256 MB");
    request.HTTPBody=body;
  }
  PRHTTPJob* job=[[PRHTTPJob alloc] init];job->identifier=id;job->complete=std::move(completion);job.bytes=[NSMutableData data];
  {
    std::lock_guard<std::mutex> lock(_mutex);
    if(_stopping)throw std::runtime_error("Native network is stopping");
    if(_httpTasks.count>=32||_httpIds[ns(id)])throw std::runtime_error("Native HTTP queue is full or ID repeated");
    job.task=[_session dataTaskWithRequest:request];
    if(!job.task)throw std::runtime_error("Unable to create native HTTP task");
    NSNumber* taskId=@(job.task.taskIdentifier);_httpTasks[taskId]=job;_httpIds[ns(id)]=taskId;
  }
  [job.task resume];
}
- (void)cancelHTTP:(const std::string&)identifier {
  PRHTTPJob* job;
  {std::lock_guard<std::mutex> lock(_mutex);NSNumber* key=_httpIds[ns(identifier)];job=key?_httpTasks[key]:nil;job.cancelled=YES;}
  [job.task cancel];
}
- (void)openSocket:(const Json&)input {
  const auto id=input.at("id").get<std::string>();validateId(id);
  NSURL* url=validatedUrl(input.at("url").get<std::string>(),true);
  NSMutableURLRequest* request=[NSMutableURLRequest requestWithURL:url];request.timeoutInterval=8;request.HTTPShouldHandleCookies=NO;
  PRSocketJob* job=[[PRSocketJob alloc] init];job->identifier=id;
  {
    std::lock_guard<std::mutex> lock(_mutex);
    if(_stopping)throw std::runtime_error("Native WebSocket is stopping");
    if(_socketTasks.count>=100||_socketIds[ns(id)])throw std::runtime_error("Native WebSocket queue is full or ID repeated");
    job.task=[_session webSocketTaskWithRequest:request];
    if(!job.task)throw std::runtime_error("Unable to create native WebSocket task");
    job.task.maximumMessageSize=maximumSocketMessage;
    NSNumber* taskId=@(job.task.taskIdentifier);_socketTasks[taskId]=job;_socketIds[ns(id)]=taskId;
  }
  [job.task resume];
}
- (void)closeSocket:(const std::string&)identifier {
  PRSocketJob* job;
  {
    std::lock_guard<std::mutex> lock(_mutex);NSNumber* taskId=_socketIds[ns(identifier)];job=taskId?_socketTasks[taskId]:nil;
    if(job){job.cancelled=YES;[_socketTasks removeObjectForKey:taskId];[_socketIds removeObjectForKey:ns(identifier)];}
  }
  if(job){[job.task cancelWithCloseCode:NSURLSessionWebSocketCloseCodeNormalClosure reason:nil];[job.task cancel];socketEvent(identifier,"close");}
}
- (void)receiveSocket:(PRSocketJob*)job {
  {
    std::lock_guard<std::mutex> lock(_mutex);
    if(_stopping||job.cancelled||_socketTasks[@(job.task.taskIdentifier)]!=job)return;
    dispatch_group_enter(_pendingReceives);
  }
  dispatch_group_t pending=_pendingReceives;
  __weak PRNetworkController* weakSelf=self;
  [job.task receiveMessageWithCompletionHandler:^(NSURLSessionWebSocketMessage* message,NSError* error){
    struct Leave {dispatch_group_t group;~Leave(){dispatch_group_leave(group);}} leave{pending};
    PRNetworkController* controller=weakSelf;if(!controller)return;
    try{
      {
        std::lock_guard<std::mutex> lock(controller->_mutex);
        if(controller->_stopping||job.cancelled||controller->_socketTasks[@(job.task.taskIdentifier)]!=job)return;
      }
      if(error){[controller finishSocket:job.task error:job.task.closeCode==NSURLSessionWebSocketCloseCodeInvalid];return;}
      if(message.type==NSURLSessionWebSocketMessageTypeString){
        NSData* bytes=[message.string dataUsingEncoding:NSUTF8StringEncoding];
        if(!bytes||bytes.length>maximumSocketTextMessage){[controller finishSocket:job.task error:YES];return;}
        socketEvent(job->identifier,"message",bytes.length?std::string(static_cast<const char*>(bytes.bytes),bytes.length):std::string(),false);
      }else if(message.type==NSURLSessionWebSocketMessageTypeData){
        NSData* data=message.data;
        if(!data||data.length>maximumSocketMessage){[controller finishSocket:job.task error:YES];return;}
        NSString* encoded=[data base64EncodedStringWithOptions:0];
        socketEvent(job->identifier,"message",utf8(encoded),true);
      }else{
        [controller finishSocket:job.task error:YES];return;
      }
      [controller receiveSocket:job];
    }catch(...){[controller finishSocket:job.task error:YES];}
  }];
}
- (void)finishSocket:(NSURLSessionWebSocketTask*)task error:(BOOL)failed {
  PRSocketJob* job;
  {
    std::lock_guard<std::mutex> lock(_mutex);NSNumber* key=@(task.taskIdentifier);job=_socketTasks[key];
    if(!job)return;[_socketTasks removeObjectForKey:key];[_socketIds removeObjectForKey:ns(job->identifier)];
    if(_stopping||job.cancelled)return;
  }
  if(failed)socketEvent(job->identifier,"error");socketEvent(job->identifier,"close");
  [task cancelWithCloseCode:failed?NSURLSessionWebSocketCloseCodeGoingAway:NSURLSessionWebSocketCloseCodeNormalClosure reason:nil];
  [task cancel];
}
- (void)URLSession:(NSURLSession*)session dataTask:(NSURLSessionDataTask*)task didReceiveResponse:(NSURLResponse*)response completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler {
  std::lock_guard<std::mutex> lock(_mutex);PRHTTPJob* job=_httpTasks[@(task.taskIdentifier)];
  if(_stopping||!job||job.cancelled){completionHandler(NSURLSessionResponseCancel);return;}
  if(![response isKindOfClass:[NSHTTPURLResponse class]]){job.failure=@"Native HTTP response was invalid";completionHandler(NSURLSessionResponseCancel);return;}
  if(response.expectedContentLength>static_cast<int64_t>(maximumBody)){job.failure=@"Download exceeds 256 MB";completionHandler(NSURLSessionResponseCancel);return;}
  job.response=(NSHTTPURLResponse*)response;completionHandler(NSURLSessionResponseAllow);
}
- (void)URLSession:(NSURLSession*)session dataTask:(NSURLSessionDataTask*)task didReceiveData:(NSData*)data {
  PRHTTPJob* job;BOOL cancel=NO;
  {
    std::lock_guard<std::mutex> lock(_mutex);job=_httpTasks[@(task.taskIdentifier)];if(_stopping||!job||job.cancelled)return;
    if(data.length>maximumBody-job.bytes.length){job.failure=@"Download exceeds 256 MB";cancel=YES;}else [job.bytes appendData:data];
  }
  if(cancel)[task cancel];
}
- (void)URLSession:(NSURLSession*)session task:(NSURLSessionTask*)task didFinishCollectingMetrics:(NSURLSessionTaskMetrics*)metrics {
  std::lock_guard<std::mutex> lock(_mutex);
  PRHTTPJob* job = _httpTasks[@(task.taskIdentifier)];
  if (job) job.metrics = metrics;
}
- (void)URLSession:(NSURLSession*)session task:(NSURLSessionTask*)task didCompleteWithError:(NSError*)error {
  if([task isKindOfClass:[NSURLSessionWebSocketTask class]]){[self finishSocket:(NSURLSessionWebSocketTask*)task error:error!=nil];return;}
  PRHTTPJob* job;
  {
    std::lock_guard<std::mutex> lock(_mutex);NSNumber* key=@(task.taskIdentifier);job=_httpTasks[key];if(!job)return;
    [_httpTasks removeObjectForKey:key];[_httpIds removeObjectForKey:ns(job->identifier)];if(_stopping)return;
  }
  try{
    Json message{{"type","pixelrunner.native.http"},{"id",job->identifier}};
    if (job.failure.length || error || !job.response) {
      // A connection error alone is insufficient after a retry or a lost
      // response. Require metrics for every attempt and no request start.
      bool beforeSend = job.metrics && !job.response && !task.countOfBytesSent;
      for (NSURLSessionTaskTransactionMetrics* transaction in job.metrics.transactionMetrics) {
        if (transaction.requestStartDate || transaction.countOfRequestHeaderBytesSent) beforeSend = false;
      }
      const bool cancelled = job.cancelled || ([error.domain isEqualToString:NSURLErrorDomain] && error.code == NSURLErrorCancelled);
      const auto detail = job.failure.length ? utf8(job.failure) : (error ? errorMessage(error) : "Native HTTP response was empty");
      message["error"] = {{"message", detail}, {"retryViaHelper", beforeSend && !cancelled && connectionFailure(error)},
        {"responseUnknown", !beforeSend && !cancelled}};
    } else {
      Json headers=Json::array();for(id key in job.response.allHeaderFields){id value=job.response.allHeaderFields[key];headers.push_back({utf8([key description]),utf8([value description])});}
      message["result"]={{"status",job.response.statusCode},{"headers",headers},{"bodyBase64",utf8([job.bytes base64EncodedStringWithOptions:0])},{"url",utf8(job.response.URL.absoluteString)}};
    }
    job->complete(message.dump());
  }catch(...){/* The host may already be shutting down. */}
}
- (void)URLSession:(NSURLSession*)session task:(NSURLSessionTask*)task willPerformHTTPRedirection:(NSHTTPURLResponse*)response newRequest:(NSURLRequest*)request completionHandler:(void (^)(NSURLRequest*))completionHandler {
  // Redirect policy belongs to native-fetch.js, which removes credentials when
  // crossing origins and rejects HTTPS-to-HTTP downgrades.
  completionHandler(nil);
}
- (void)URLSession:(NSURLSession*)session task:(NSURLSessionTask*)task didReceiveChallenge:(NSURLAuthenticationChallenge*)challenge completionHandler:(void (^)(NSURLSessionAuthChallengeDisposition,NSURLCredential*))completionHandler {
  if([challenge.protectionSpace.authenticationMethod isEqualToString:NSURLAuthenticationMethodServerTrust])completionHandler(NSURLSessionAuthChallengePerformDefaultHandling,nil);
  else completionHandler(NSURLSessionAuthChallengeCancelAuthenticationChallenge,nil);
}
- (void)URLSession:(NSURLSession*)session webSocketTask:(NSURLSessionWebSocketTask*)task didOpenWithProtocol:(NSString*)protocol {
  PRSocketJob* job;
  {std::lock_guard<std::mutex> lock(_mutex);job=_socketTasks[@(task.taskIdentifier)];if(_stopping||!job||job.cancelled)return;job.opened=YES;}
  socketEvent(job->identifier,"open");[self receiveSocket:job];
}
- (void)URLSession:(NSURLSession*)session webSocketTask:(NSURLSessionWebSocketTask*)task didCloseWithCode:(NSURLSessionWebSocketCloseCode)closeCode reason:(NSData*)reason {
  [self finishSocket:task error:NO];
}
- (void)URLSession:(NSURLSession*)session didBecomeInvalidWithError:(NSError*)error {
  dispatch_semaphore_signal(_invalidated);
}
- (void)shutdown {
  NSURLSession* session;
  {
    std::lock_guard<std::mutex> lock(_mutex);if(_stopping)return;_stopping=YES;session=_session;
    for(PRHTTPJob* job in _httpTasks.allValues)job.cancelled=YES;
    for(PRSocketJob* job in _socketTasks.allValues)job.cancelled=YES;
    [_httpTasks removeAllObjects];[_httpIds removeAllObjects];[_socketTasks removeAllObjects];[_socketIds removeAllObjects];
  }
  // Never dispatch synchronously to the Cocoa main thread. Even if Photoshop
  // calls terminate on its main thread, callbacks can drain on _callbacks.
  // Waiting for invalidation prevents late blocks from executing unloaded code.
  [session invalidateAndCancel];
  dispatch_semaphore_wait(_invalidated,DISPATCH_TIME_FOREVER);
  dispatch_group_wait(_pendingReceives,DISPATCH_TIME_FOREVER);
  [_callbacks waitUntilAllOperationsAreFinished];
  _session=nil;
}
@end

namespace pixelrunner {
namespace {
std::mutex controllerMutex;
PRNetworkController* httpController=nil;
PRNetworkController* socketController=nil;
bool stoppingHttp=false,stoppingSockets=false;
PRNetworkController* controller(bool sockets){
  std::lock_guard<std::mutex> lock(controllerMutex);
  if(sockets?stoppingSockets:stoppingHttp)throw std::runtime_error("Native network is stopping");
  PRNetworkController* value=sockets?socketController:httpController;
  if(!value){value=[[PRNetworkController alloc] initWithSockets:sockets];if(sockets)socketController=value;else httpController=value;}
  return value;
}
void stop(bool sockets){
  PRNetworkController* value;
  {std::lock_guard<std::mutex> lock(controllerMutex);if(sockets?stoppingSockets:stoppingHttp)return;if(sockets){stoppingSockets=true;value=socketController;socketController=nil;}else{stoppingHttp=true;value=httpController;httpController=nil;}}
  [value shutdown];
  {std::lock_guard<std::mutex> lock(controllerMutex);if(sockets)stoppingSockets=false;else stoppingHttp=false;}
}
}
void startHttp(const std::string& message,std::function<void(std::string)> complete){@autoreleasepool{[controller(false) startHTTP:Json::parse(message) completion:std::move(complete)];}}
void cancelHttp(const std::string& identifier){@autoreleasepool{PRNetworkController* value;{std::lock_guard<std::mutex> lock(controllerMutex);value=httpController;}[value cancelHTTP:identifier];}}
void stopHttp(){@autoreleasepool{stop(false);}}
void openSocket(const std::string& message){@autoreleasepool{[controller(true) openSocket:Json::parse(message)];}}
void closeSocket(const std::string& identifier){@autoreleasepool{PRNetworkController* value;{std::lock_guard<std::mutex> lock(controllerMutex);value=socketController;}[value closeSocket:identifier];}}
void stopSockets(){@autoreleasepool{stop(true);}}
}
