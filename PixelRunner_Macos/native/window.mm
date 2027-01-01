#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#include "core.h"
#include "network.h"
#include "network-helper.h"
#include "websocket.h"
#include <json.hpp>
#include <filesystem>
#include <mutex>
#include <deque>
#include <atomic>
#include <set>
#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <ctime>
#include <vector>
#include <crt_externs.h>
#include <fcntl.h>
#include <stdlib.h>
#include <spawn.h>
#include <sys/stat.h>
#include <unistd.h>

namespace {
using Json=nlohmann::json;
constexpr size_t queueLimit=256*1024*1024;
std::mutex stateMutex,queueMutex,outputMutex;
std::deque<std::string> hostMessages,waiting;
size_t hostBytes=0,waitingBytes=0;
std::atomic<bool> windowOpen{false},windowVisible{false},windowReady{false},windowPinned{true},windowMaximized{false};
std::atomic<bool> flushScheduled{false};
std::atomic<uint64_t> runtimeGeneration{0};
std::string lastError;
NSString* ns(const std::string& value){return [[NSString alloc] initWithBytes:value.data() length:value.size() encoding:NSUTF8StringEncoding];}
std::string utf8(NSString* value){if(!value)return {};const char* bytes=[value UTF8String];if(!bytes)throw std::runtime_error("Invalid UTF-8 text");return bytes;}
bool localURL(NSURL* url){return [url.scheme.lowercaseString isEqualToString:@"pixelrunner"]&&[url.host.lowercaseString isEqualToString:@"local"]&&url.user==nil&&url.password==nil;}
void fail(const std::string& text){std::lock_guard<std::mutex> lock(stateMutex);lastError=text;}
// Never dispatch_sync to the Cocoa main queue: during Photoshop quit/unload,
// the main thread blocks inside UXP runtime teardown waiting for the plugin
// thread to finish destroy() and uxp_addon_terminate().
void onMainAsync(dispatch_block_t action){if(NSThread.isMainThread)action();else dispatch_async(dispatch_get_main_queue(),action);}
}

@interface PRNativeWindow:NSWindow
@end
@implementation PRNativeWindow
-(BOOL)canBecomeKeyWindow{return YES;}
-(BOOL)canBecomeMainWindow{return YES;}
@end

@interface PRDragRegion:NSView
@property(nonatomic,copy) void(^toggleMaximize)(void);
@end
@implementation PRDragRegion
-(BOOL)isOpaque{return NO;}
-(BOOL)acceptsFirstMouse:(NSEvent*)event{return YES;}
-(void)mouseDown:(NSEvent*)event{if(event.clickCount==2){if(self.toggleMaximize)self.toggleMaximize();}else [self.window performWindowDragWithEvent:event];}
@end

@interface PRWorkspace:NSObject<WKScriptMessageHandler,WKURLSchemeHandler,WKNavigationDelegate,WKUIDelegate,NSWindowDelegate>
@property(nonatomic,strong) PRNativeWindow* window;
@property(nonatomic,strong) WKWebView* webview;
@property(nonatomic,copy) NSString* root;
@property(nonatomic) NSRect restoreFrame;
@property(nonatomic) BOOL stopping;
@property(nonatomic) uint64_t generation;
-(BOOL)isActive;
-(void)open:(NSString*)root;
-(void)stop;
-(void)send:(const std::string&)message;
-(void)flush;
-(void)publishState;
-(void)toggleMaximize;
-(void)applicationWillTerminate:(NSNotification*)notification;
@end

static PRWorkspace* workspace=nil;
@implementation PRWorkspace
-(void)dealloc{
  [[NSNotificationCenter defaultCenter] removeObserver:self];
}
-(BOOL)isActive{
  return !self.stopping&&self.generation==runtimeGeneration.load();
}
-(void)updateState{
  if(![self isActive])return;
  std::lock_guard<std::mutex> lock(stateMutex);windowOpen=self.window!=nil;windowVisible=self.window.isVisible&&!self.window.isMiniaturized;windowPinned=self.window.level==NSFloatingWindowLevel;
}
-(void)publishState{
  if(![self isActive]||!self.webview||!windowReady)return;
  [self updateState];[self send:Json{{"type","pixelrunner.window.state"},{"topmost",windowPinned.load()},{"maximized",windowMaximized.load()}}.dump()];
}
-(void)open:(NSString*)root{
  if(![self isActive])return;
  if(self.window){[self.window deminiaturize:nil];[self.window makeKeyAndOrderFront:nil];[self updateState];[self publishState];return;}
  self.stopping=NO;self.root=root;
  [[NSNotificationCenter defaultCenter] removeObserver:self name:NSApplicationWillTerminateNotification object:nil];
  [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(applicationWillTerminate:) name:NSApplicationWillTerminateNotification object:nil];
  const NSWindowStyleMask style=NSWindowStyleMaskBorderless|NSWindowStyleMaskResizable|NSWindowStyleMaskMiniaturizable;
  const NSRect screenFrame=NSScreen.mainScreen?NSScreen.mainScreen.visibleFrame:NSMakeRect(0,0,1440,900);
  const CGFloat width=std::min<CGFloat>(400,std::max<CGFloat>(340,screenFrame.size.width-40));
  const CGFloat height=std::min<CGFloat>(820,std::max<CGFloat>(560,screenFrame.size.height-48));
  const CGFloat originX=NSMaxX(screenFrame)-width-20;
  const CGFloat originY=NSMinY(screenFrame)+std::floor((screenFrame.size.height-height)*0.5);
  self.window=[[PRNativeWindow alloc] initWithContentRect:NSMakeRect(originX,originY,width,height) styleMask:style backing:NSBackingStoreBuffered defer:NO];
  self.window.title=@"像素起子 · macOS 工作台";self.window.releasedWhenClosed=NO;self.window.delegate=self;
  self.window.minSize=NSMakeSize(340,420);self.window.level=NSFloatingWindowLevel;self.window.hasShadow=YES;
  self.window.collectionBehavior=NSWindowCollectionBehaviorFullScreenAuxiliary;self.window.backgroundColor=[NSColor colorWithWhite:0.07 alpha:1.0];
  WKWebViewConfiguration* config=[[WKWebViewConfiguration alloc] init];
  config.websiteDataStore=WKWebsiteDataStore.nonPersistentDataStore;
  [config.userContentController addScriptMessageHandler:self name:@"pixelrunner"];
  [config setURLSchemeHandler:self forURLScheme:@"pixelrunner"];
  config.preferences.javaScriptCanOpenWindowsAutomatically=NO;
  self.webview=[[WKWebView alloc] initWithFrame:self.window.contentView.bounds configuration:config];
  self.webview.autoresizingMask=NSViewWidthSizable|NSViewHeightSizable;
  self.webview.navigationDelegate=self;self.webview.UIDelegate=self;self.webview.allowsBackForwardNavigationGestures=NO;
  [self.window.contentView addSubview:self.webview];
  // WK script messages arrive asynchronously, so NSApp.currentEvent may no
  // longer be a mouse-down. A transparent native strip provides reliable drag
  // and double-click maximize without depending on WebKit event timing.
  PRDragRegion* drag=[[PRDragRegion alloc] initWithFrame:NSMakeRect(4,self.window.contentView.bounds.size.height-32,self.window.contentView.bounds.size.width-128,32)];
  drag.autoresizingMask=NSViewWidthSizable|NSViewMinYMargin;
  __weak PRWorkspace* weakSelf=self;drag.toggleMaximize=^{[weakSelf toggleMaximize];};[self.window.contentView addSubview:drag];
  if(![self isActive]){[self stop];return;}
  [self.window makeKeyAndOrderFront:nil];
  {std::lock_guard<std::mutex> lock(stateMutex);windowReady=false;windowMaximized=false;lastError.clear();}
  [self updateState];[self.webview loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@"pixelrunner://local/app.html"]]];
}
-(void)send:(const std::string&)message{
  if(![self isActive]||!self.webview)return;
  const auto script="window.PixelRunnerNativeReceive&&window.PixelRunnerNativeReceive("+Json(message).dump()+");";
  [self.webview evaluateJavaScript:ns(script) completionHandler:nil];
}
-(void)flush{
  if(![self isActive]||!self.webview||!windowReady)return;
  std::deque<std::string> pending;
  {
    std::lock_guard<std::mutex> lock(outputMutex);
    if(waiting.empty())return;
    pending.swap(waiting);
    waitingBytes=0;
  }
  for(const auto& item:pending){
    if(![self isActive]||!self.webview)break;
    [self send:item];
  }
}
-(void)toggleMaximize{
  if(![self isActive]||!self.window)return;
  if(windowMaximized){[self.window setFrame:self.restoreFrame display:YES animate:NO];windowMaximized=false;}
  else{self.restoreFrame=self.window.frame;windowMaximized=true;[self.window setFrame:(self.window.screen?:NSScreen.mainScreen).visibleFrame display:YES animate:NO];}
  [self publishState];
}
-(void)stop{
  if(self.stopping)return;
  self.stopping=YES;
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  [self.webview stopLoading];self.webview.navigationDelegate=nil;self.webview.UIDelegate=nil;
  [self.webview.configuration.userContentController removeScriptMessageHandlerForName:@"pixelrunner"];
  [self.webview removeFromSuperview];self.webview=nil;self.window.delegate=nil;[self.window orderOut:nil];[self.window close];self.window=nil;
  if(self.generation==runtimeGeneration.load()){
    {std::lock_guard<std::mutex> lock(outputMutex);waiting.clear();waitingBytes=0;}
    {std::lock_guard<std::mutex> lock(stateMutex);windowOpen=windowVisible=windowReady=windowMaximized=false;}
  }
}
-(void)applicationWillTerminate:(NSNotification*)notification{
  [self stop];
  if(workspace==self)workspace=nil;
}
-(BOOL)windowShouldClose:(NSWindow*)window{[window orderOut:nil];[self updateState];return NO;}
-(void)windowDidResize:(NSNotification*)notification{[self publishState];}
-(void)windowDidMiniaturize:(NSNotification*)notification{[self updateState];}
-(void)windowDidDeminiaturize:(NSNotification*)notification{[self updateState];[self publishState];}
-(void)webViewWebContentProcessDidTerminate:(WKWebView*)webView{if(![self isActive])return;windowReady=false;fail("WKWebView 内容进程已退出，请重新启动 Photoshop 后打开工作台。");}
-(void)webView:(WKWebView*)webView didFailNavigation:(WKNavigation*)navigation withError:(NSError*)error{if(![self isActive])return;if(error.code!=NSURLErrorCancelled)fail("macOS 工作台页面加载失败，请重新安装后重试。");}
-(void)webView:(WKWebView*)webView didFailProvisionalNavigation:(WKNavigation*)navigation withError:(NSError*)error{[self webView:webView didFailNavigation:navigation withError:error];}
-(void)webView:(WKWebView*)webView decidePolicyForNavigationAction:(WKNavigationAction*)action decisionHandler:(void(^)(WKNavigationActionPolicy))decisionHandler{
  decisionHandler(localURL(action.request.URL)?WKNavigationActionPolicyAllow:WKNavigationActionPolicyCancel);
}
-(WKWebView*)webView:(WKWebView*)webView createWebViewWithConfiguration:(WKWebViewConfiguration*)configuration forNavigationAction:(WKNavigationAction*)action windowFeatures:(WKWindowFeatures*)features{return nil;}
-(void)userContentController:(WKUserContentController*)controller didReceiveScriptMessage:(WKScriptMessage*)message{
  if(![self isActive]||!message.frameInfo.isMainFrame||!localURL(message.frameInfo.request.URL)||![message.body isKindOfClass:NSString.class])return;
  try{
    const auto raw=utf8(message.body);if(raw.size()>queueLimit)throw std::runtime_error("Native message exceeds 256 MB");const auto envelope=Json::parse(raw);const auto type=envelope.value("type","");
    if(type=="pixelrunner.native.ready"){windowReady=true;[self flush];[self publishState];return;}
    if(type.rfind("pixelrunner.window.",0)==0){
      if(type=="pixelrunner.window.pin")self.window.level=envelope.value("enabled",false)?NSFloatingWindowLevel:NSNormalWindowLevel;
      else if(type=="pixelrunner.window.close")[self.window orderOut:nil];
      else if(type=="pixelrunner.window.minimize")[self.window miniaturize:nil];
      else if(type=="pixelrunner.window.maximize")[self toggleMaximize];
      else if(type=="pixelrunner.window.drag"){
        NSEvent* current=NSApp.currentEvent;if(current&&(current.type==NSEventTypeLeftMouseDown||current.type==NSEventTypeLeftMouseDragged))[self.window performWindowDragWithEvent:current];
      }
      else if(type=="pixelrunner.window.resize"&&!windowMaximized){
        const auto edge=envelope.value("edge","");const std::set<std::string> edges={"n","s","e","w","ne","nw","se","sw"};
        if(edges.count(edge)&&(([NSEvent pressedMouseButtons]&1)!=0)){
          const NSPoint start=NSEvent.mouseLocation;const NSRect initial=self.window.frame;
          while([self isActive]&&(([NSEvent pressedMouseButtons]&1)!=0)){
            NSEvent* event=[self.window nextEventMatchingMask:NSEventMaskLeftMouseDragged|NSEventMaskLeftMouseUp untilDate:[NSDate dateWithTimeIntervalSinceNow:0.05] inMode:NSEventTrackingRunLoopMode dequeue:YES];
            if(!event)continue;
            if(event.type==NSEventTypeLeftMouseUp)break;
            const NSPoint pointer=NSEvent.mouseLocation;const CGFloat dx=pointer.x-start.x,dy=pointer.y-start.y;NSRect rect=initial;
            if(edge.find('e')!=std::string::npos)rect.size.width=std::max<CGFloat>(self.window.minSize.width,initial.size.width+dx);
            if(edge.find('w')!=std::string::npos){rect.size.width=std::max<CGFloat>(self.window.minSize.width,initial.size.width-dx);rect.origin.x=NSMaxX(initial)-rect.size.width;}
            if(edge.find('n')!=std::string::npos)rect.size.height=std::max<CGFloat>(self.window.minSize.height,initial.size.height+dy);
            if(edge.find('s')!=std::string::npos){rect.size.height=std::max<CGFloat>(self.window.minSize.height,initial.size.height-dy);rect.origin.y=NSMaxY(initial)-rect.size.height;}
            [self.window setFrame:rect display:YES];
          }
        }
      }
      [self updateState];[self publishState];return;
    }
    if(envelope.contains("method")||type=="pixelrunner.webview.ready"||type=="pixelrunner.webview.failed")pixelrunner::queueHostMessage(raw);
  }catch(const std::exception& error){fail(error.what());}catch(...){fail("macOS 窗口消息处理失败");}
}
-(void)webView:(WKWebView*)webView startURLSchemeTask:(id<WKURLSchemeTask>)task{
  try{
    NSURL* url=task.request.URL;if(!localURL(url))throw std::runtime_error("Untrusted workspace URL");
    NSString* relative=url.path.stringByRemovingPercentEncoding;if(!relative||[relative rangeOfString:[NSString stringWithFormat:@"%C",(unichar)0]].location!=NSNotFound)throw std::runtime_error("Invalid workspace path");
    while([relative hasPrefix:@"/"])relative=[relative substringFromIndex:1];
    const auto root=std::filesystem::canonical(utf8(self.root)),filename=std::filesystem::weakly_canonical(root/utf8(relative));
    const auto within=filename.lexically_relative(root);if(within.empty()||within.is_absolute()||*within.begin()==".."||!std::filesystem::is_regular_file(filename))throw std::runtime_error("Workspace resource not found");
    if(std::filesystem::file_size(filename)>queueLimit)throw std::runtime_error("Workspace resource too large");
    NSString* ext=url.pathExtension.lowercaseString;NSDictionary* types=@{@"wasm":@"application/wasm",@"html":@"text/html",@"js":@"application/javascript",@"json":@"application/json",@"css":@"text/css",@"svg":@"image/svg+xml",@"png":@"image/png",@"jpg":@"image/jpeg",@"jpeg":@"image/jpeg",@"webp":@"image/webp",@"mp3":@"audio/mpeg",@"mp4":@"video/mp4",@"woff2":@"font/woff2"};
    NSData* data=[NSData dataWithContentsOfFile:ns(filename.string()) options:NSDataReadingMappedIfSafe error:nullptr];if(!data)throw std::runtime_error("Unable to read packaged resource");
    NSURLResponse* response=[[NSURLResponse alloc] initWithURL:url MIMEType:types[ext]?:@"application/octet-stream" expectedContentLength:data.length textEncodingName:([@[@"html",@"js",@"json",@"css",@"svg"] containsObject:ext]?@"utf-8":nil)];
    [task didReceiveResponse:response];[task didReceiveData:data];[task didFinish];
  }catch(...){[task didFailWithError:[NSError errorWithDomain:NSURLErrorDomain code:NSURLErrorFileDoesNotExist userInfo:nil]];}
}
-(void)webView:(WKWebView*)webView stopURLSchemeTask:(id<WKURLSchemeTask>)task{}
@end

static void openWorkspaceOnMain(const std::string& rootPath,uint64_t generation,std::string* syncFailure){
  if(runtimeGeneration.load()!=generation)return;
  @try{
    if(workspace&&workspace.generation!=generation){[workspace stop];workspace=nil;}
    if(!workspace){workspace=[PRWorkspace new];workspace.generation=generation;}
    [workspace open:ns(rootPath)];
  }@catch(NSException* error){
    const std::string message="Unable to initialize Cocoa workspace";
    fail(message);
    if(syncFailure)*syncFailure=message;
  }
}

namespace pixelrunner {
void queueHostMessage(std::string message){std::lock_guard<std::mutex> lock(queueMutex);if(hostBytes+message.size()>queueLimit)throw std::runtime_error("Host input queue is full");hostBytes+=message.size();hostMessages.push_back(std::move(message));}
bool showWindow(const std::string& pluginRoot){
  @autoreleasepool {
    const auto root=std::filesystem::canonical(pluginRoot);
    if(!std::filesystem::is_regular_file(root/"manifest.json"))throw std::runtime_error("Plugin root does not contain manifest.json");
    const std::string rootPath=root.string();
    const uint64_t generation=runtimeGeneration.load();
    {std::lock_guard<std::mutex> lock(stateMutex);lastError.clear();}
    if(NSThread.isMainThread){
      std::string failure;
      openWorkspaceOnMain(rootPath,generation,&failure);
      if(!failure.empty())throw std::runtime_error(failure);
    }else{
      dispatch_async(dispatch_get_main_queue(),^{openWorkspaceOnMain(rootPath,generation,nullptr);});
    }
    return true;
  }
}
bool closeWindow(){
  @autoreleasepool {
    const uint64_t generation=runtimeGeneration.load();
    windowVisible=false;
    onMainAsync(^{
      if(runtimeGeneration.load()!=generation)return;
      if(!workspace||workspace.generation!=generation)return;
      [workspace.window orderOut:nil];
      [workspace updateState];
    });
    return true;
  }
}
bool openLocalFolder(const std::string& folderPath){
  @autoreleasepool {
    if(folderPath.empty())throw std::runtime_error("Folder path is empty");
    NSString* path=ns(folderPath);
    BOOL isDirectory=NO;
    if(![[NSFileManager defaultManager] fileExistsAtPath:path isDirectory:&isDirectory]||!isDirectory)throw std::runtime_error("Folder does not exist");
    NSURL* url=[NSURL fileURLWithPath:path isDirectory:YES];
    if(!url)throw std::runtime_error("Invalid folder path");
    if(NSThread.isMainThread){
      return [[NSWorkspace sharedWorkspace] openURL:url]!=NO;
    }
    dispatch_async(dispatch_get_main_queue(),^{
      [[NSWorkspace sharedWorkspace] openURL:url];
    });
    return true;
  }
}
static std::string shellSingleQuote(const std::string& value){
  std::string out="'";
  for(char ch:value){if(ch=='\'')out+="'\\''";else out.push_back(ch);}
  out.push_back('\'');
  return out;
}
static bool isSha256Hex(const std::string& value){
  if(value.size()!=64)return false;
  for(unsigned char ch:value){if(!std::isxdigit(ch))return false;}
  return true;
}
bool launchUpdateInstaller(const std::string& payload){
  if(payload.empty())throw std::runtime_error("Update archive path is empty");
  std::string zipPath=payload;
  std::string expectedSha256;
  if(!payload.empty()&&payload.front()=='{'){
    const auto parsed=Json::parse(payload);
    if(!parsed.is_object())throw std::runtime_error("Invalid update installer payload");
    zipPath=parsed.value("zipPath","");
    expectedSha256=parsed.value("expectedSha256","");
    std::transform(expectedSha256.begin(),expectedSha256.end(),expectedSha256.begin(),[](unsigned char c){return static_cast<char>(std::tolower(c));});
    if(!expectedSha256.empty()&&!isSha256Hex(expectedSha256))throw std::runtime_error("Invalid update archive SHA-256");
  }
  if(zipPath.empty())throw std::runtime_error("Update archive path is empty");
  std::error_code ec;
  const std::filesystem::path canonicalZip=std::filesystem::canonical(zipPath,ec);
  if(ec||!std::filesystem::is_regular_file(canonicalZip,ec))throw std::runtime_error("Update archive does not exist");
  std::string ext=canonicalZip.extension().string();
  std::transform(ext.begin(),ext.end(),ext.begin(),[](unsigned char c){return static_cast<char>(std::tolower(c));});
  if(ext!=".zip")throw std::runtime_error("Update archive must be a .zip file");

  std::string psAppPath;
  @autoreleasepool {
    NSString* bundlePath=[[NSBundle mainBundle] bundlePath];
    if(bundlePath&&[[bundlePath lastPathComponent] hasPrefix:@"Adobe Photoshop"]&&[bundlePath hasSuffix:@".app"]){
      psAppPath=utf8(bundlePath);
    }
  }

  char dirTemplate[]="/tmp/pixelrunner-macos-update.XXXXXX";
  char* createdDir=::mkdtemp(dirTemplate);
  if(!createdDir)throw std::runtime_error("Unable to create isolated macOS update directory");
  const std::filesystem::path runDir(createdDir);
  const std::string scriptPath=(runDir/"run-update.sh").string();
  const std::string scriptBody=
    "#!/bin/bash\n"
    "set -euo pipefail\n"
    "trap '' HUP\n"
    "ZIP_PATH="+shellSingleQuote(canonicalZip.string())+"\n"
    "PS_APP="+shellSingleQuote(psAppPath)+"\n"
    "RUN_DIR="+shellSingleQuote(runDir.string())+"\n"
    "EXPECTED_SHA256="+shellSingleQuote(expectedSha256)+"\n"
    "EXTRACT_DIR=\"$RUN_DIR/extract\"\n"
    "cleanup() { /bin/rm -rf -- \"$RUN_DIR\" >/dev/null 2>&1 || true; }\n"
    "trap cleanup EXIT\n"
    "if [ -n \"$EXPECTED_SHA256\" ]; then\n"
    "  ACTUAL_SHA256=\"$(/usr/bin/shasum -a 256 \"$ZIP_PATH\" | /usr/bin/awk '{print $1}')\"\n"
    "  if [ \"$ACTUAL_SHA256\" != \"$EXPECTED_SHA256\" ]; then\n"
    "    /usr/bin/osascript -e 'display dialog \"安装包 SHA-256 复核不匹配，已取消自动更新。\" with title \"像素起子自动更新失败\" buttons {\"好\"} default button \"好\"' >/dev/null 2>&1 || true\n"
    "    exit 1\n"
    "  fi\n"
    "fi\n"
    "/bin/mkdir -p \"$EXTRACT_DIR\"\n"
    "/usr/bin/ditto -xk \"$ZIP_PATH\" \"$EXTRACT_DIR\"\n"
    "INSTALL_SH=\"$(/usr/bin/find \"$EXTRACT_DIR\" -type f -path '*/files/install.sh' -print -quit)\"\n"
    "if [ -z \"$INSTALL_SH\" ]; then\n"
    "  /usr/bin/osascript -e 'display dialog \"安装包中未找到 files/install.sh，请重新下载完整安装包。\" with title \"像素起子自动更新失败\" buttons {\"好\"} default button \"好\"' >/dev/null 2>&1 || true\n"
    "  exit 1\n"
    "fi\n"
    "FILES_DIR=\"$(/usr/bin/dirname \"$INSTALL_SH\")\"\n"
    "if [ ! -f \"$FILES_DIR/operations.sh\" ] || [ ! -f \"$FILES_DIR/checksums.sha256\" ]; then\n"
    "  /usr/bin/osascript -e 'display dialog \"安装包结构不完整，请重新下载完整安装包。\" with title \"像素起子自动更新失败\" buttons {\"好\"} default button \"好\"' >/dev/null 2>&1 || true\n"
    "  exit 1\n"
    "fi\n"
    "LOG_FILE=\"$RUN_DIR/install.log\"\n"
    "set +e\n"
    "if [ -n \"$PS_APP\" ]; then\n"
    "  /bin/bash \"$INSTALL_SH\" --app \"$PS_APP\" --wait-for-exit >\"$LOG_FILE\" 2>&1\n"
    "else\n"
    "  /bin/bash \"$INSTALL_SH\" --wait-for-exit >\"$LOG_FILE\" 2>&1\n"
    "fi\n"
    "STATUS=$?\n"
    "set -e\n"
    "if [ \"$STATUS\" -ne 0 ]; then\n"
    "  ERR_MSG=\"$(/usr/bin/tail -n 3 \"$LOG_FILE\" 2>/dev/null || true)\"\n"
    "  if [ -z \"$ERR_MSG\" ]; then ERR_MSG=\"自动安装未能完成（退出码 $STATUS），请手动解压安装包运行安装程序。\"; fi\n"
    "  /usr/bin/osascript - \"$ERR_MSG\" <<'APPLESCRIPT' >/dev/null 2>&1 || true\n"
    "on run argv\n"
    "  display dialog item 1 of argv with title \"像素起子自动更新失败\" buttons {\"好\"} default button \"好\"\n"
    "end run\n"
    "APPLESCRIPT\n"
    "  exit \"$STATUS\"\n"
    "fi\n";
  const int fd=::open(scriptPath.c_str(),O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0700);
  if(fd<0){
    std::filesystem::remove_all(runDir,ec);
    throw std::runtime_error("Unable to create macOS update bootstrap script");
  }
  size_t totalWritten=0;
  while(totalWritten<scriptBody.size()){
    const ssize_t n=::write(fd,scriptBody.data()+totalWritten,scriptBody.size()-totalWritten);
    if(n<=0){
      ::close(fd);
      std::filesystem::remove_all(runDir,ec);
      throw std::runtime_error("Failed to write macOS update bootstrap script");
    }
    totalWritten+=static_cast<size_t>(n);
  }
  ::close(fd);

  posix_spawn_file_actions_t actions;
  if(::posix_spawn_file_actions_init(&actions)!=0){
    std::filesystem::remove_all(runDir,ec);
    throw std::runtime_error("Unable to initialize macOS spawn file actions");
  }
  ::posix_spawn_file_actions_addopen(&actions,STDIN_FILENO,"/dev/null",O_RDONLY,0);
  ::posix_spawn_file_actions_addopen(&actions,STDOUT_FILENO,"/dev/null",O_WRONLY,0);
  ::posix_spawn_file_actions_addopen(&actions,STDERR_FILENO,"/dev/null",O_WRONLY,0);

  posix_spawnattr_t attr;
  if(::posix_spawnattr_init(&attr)!=0){
    ::posix_spawn_file_actions_destroy(&actions);
    std::filesystem::remove_all(runDir,ec);
    throw std::runtime_error("Unable to initialize macOS spawn attributes");
  }
  short spawnFlags=POSIX_SPAWN_CLOEXEC_DEFAULT;
#ifdef POSIX_SPAWN_SETSID
  spawnFlags|=POSIX_SPAWN_SETSID;
#endif
  ::posix_spawnattr_setflags(&attr,spawnFlags);

  pid_t childPid=0;
  char bashArg[]="/bin/bash";
  std::vector<char> scriptArg(scriptPath.begin(),scriptPath.end());
  scriptArg.push_back('\0');
  char* argv[]={bashArg,scriptArg.data(),nullptr};
  const int spawned=::posix_spawn(&childPid,"/bin/bash",&actions,&attr,argv,*_NSGetEnviron());
  ::posix_spawnattr_destroy(&attr);
  ::posix_spawn_file_actions_destroy(&actions);
  if(spawned!=0){
    std::filesystem::remove_all(runDir,ec);
    throw std::runtime_error("Unable to launch macOS update script");
  }
  return true;
}
bool postWindowMessage(const std::string& message){
  @autoreleasepool {
    if(!windowOpen.load())throw std::runtime_error("Native window is not open");
    const uint64_t generation=runtimeGeneration.load();
    {
      std::lock_guard<std::mutex> lock(outputMutex);
      if(!windowOpen.load()||runtimeGeneration.load()!=generation)throw std::runtime_error("Native window is not open");
      if(message.size()>queueLimit||waitingBytes>queueLimit-message.size()){
        fail("Window output queue is full");
        return true;
      }
      waiting.push_back(message);
      waitingBytes+=message.size();
    }
    if(NSThread.isMainThread){
      if(workspace&&workspace.generation==runtimeGeneration.load())[workspace flush];
    }else if(!flushScheduled.exchange(true)){
      dispatch_async(dispatch_get_main_queue(),^{
        flushScheduled.store(false);
        if(workspace&&workspace.generation==runtimeGeneration.load())[workspace flush];
      });
    }
    return true;
  }
}
std::string takeWindowMessages(){std::lock_guard<std::mutex> lock(queueMutex);Json result=Json::array();while(!hostMessages.empty()){result.push_back(std::move(hostMessages.front()));hostMessages.pop_front();}hostBytes=0;return result.dump();}
std::string getWindowStatus(){std::lock_guard<std::mutex> lock(stateMutex);return Json{{"open",windowOpen.load()},{"visible",windowVisible.load()},{"topmost",windowPinned.load()},{"maximized",windowMaximized.load()},{"frameless",true},{"ready",windowReady.load()},{"running",windowOpen.load()},{"error",lastError}}.dump();}
void stopRuntime(){
  @autoreleasepool {
    const uint64_t stopGen=++runtimeGeneration;
    {
      std::lock_guard<std::mutex> lock(stateMutex);
      windowOpen=false;
      windowVisible=false;
      windowReady=false;
      windowMaximized=false;
    }
    {
      std::lock_guard<std::mutex> lock(outputMutex);
      waiting.clear();
      waitingBytes=0;
    }
    stopHelperSockets();
    stopSockets();
    stopHelperHttp();
    stopHttp();
    onMainAsync(^{
      if(workspace&&workspace.generation<stopGen){
        [workspace stop];
        workspace=nil;
      }
    });
    {
      std::lock_guard<std::mutex> lock(queueMutex);
      hostMessages.clear();
      hostBytes=0;
    }
  }
}
}
