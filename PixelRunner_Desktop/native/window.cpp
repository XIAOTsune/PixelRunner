#include "core.h"
#include "codec.h"
#include "network.h"
#include "websocket.h"
#include <WebView2.h>
#include <shellapi.h>
#include <shlobj.h>
#include <json.hpp>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <thread>
#include <mutex>
#include <deque>
#include <filesystem>
#include <memory>
#include <functional>
#include <windowsx.h>
#include <map>
#include <algorithm>
#include <cctype>
#include <cwctype>
#include <fstream>
#include <objbase.h>

#ifdef __MINGW32__
__CRT_UUID_DECL(ICoreWebView2_3,0xa0d6df20,0x3b92,0x416d,0xaa,0x0c,0x43,0x7a,0x9c,0x72,0x78,0x57)
__CRT_UUID_DECL(ICoreWebView2Settings4,0xcb56846c,0x4168,0x4d53,0xb0,0x4f,0x03,0xb6,0xd6,0x79,0x6f,0xf2)
__CRT_UUID_DECL(ICoreWebView2CapturePreviewCompletedHandler,0x697e05e9,0x3d8f,0x45fa,0x96,0xf4,0x8f,0xfe,0x1e,0xde,0xda,0xf5)
__CRT_UUID_DECL(ICoreWebView2WebMessageReceivedEventHandler,0x57213f19,0x00e6,0x49fa,0x8e,0x07,0x89,0x8e,0xa0,0x1e,0xcb,0xd2)
__CRT_UUID_DECL(ICoreWebView2NavigationStartingEventHandler,0x9adbe429,0xf36d,0x432b,0x9d,0xdc,0xf8,0x88,0x1f,0xbd,0x76,0xe3)
__CRT_UUID_DECL(ICoreWebView2NewWindowRequestedEventHandler,0xd4c185fe,0xc81c,0x4989,0x97,0xaf,0x2d,0x3f,0xa7,0xab,0x56,0x51)
__CRT_UUID_DECL(ICoreWebView2ProcessFailedEventHandler,0x79e0aea4,0x990b,0x42d9,0xaa,0x1d,0x0f,0xcc,0x2e,0x5b,0xc7,0xf1)
__CRT_UUID_DECL(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,0x6c4819f3,0xc9b7,0x4260,0x81,0x27,0xc9,0xf5,0xbd,0xe7,0xf6,0x8c)
__CRT_UUID_DECL(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,0x4e8a3389,0xc9d8,0x4bd2,0xb6,0xb5,0x12,0x4f,0xee,0x6c,0xc1,0x4d)
#endif

namespace pixelrunner {
using Json=nlohmann::json;
namespace {
constexpr UINT showMessage=WM_APP+1,sendMessage=WM_APP+2,stopMessage=WM_APP+3,captureMessage=WM_APP+4;
const wchar_t* origin=L"https://pixelrunner.local";
std::mutex stateMutex;
std::mutex queueMutex;
std::deque<std::string> hostMessages;
size_t hostBytes=0;
std::thread uiThread;
struct UiLifecycle {
  std::mutex mutex;
  std::condition_variable cv;
  bool started = false;
  bool exited = false;
};
std::shared_ptr<UiLifecycle> uiLifecycle;
std::atomic<HWND> hwnd{nullptr};
std::atomic<bool> ready{false},running{false},stopping{false};
std::atomic<int> pendingWebViewCallbacks{0};
std::wstring root;
std::string errorText;
ICoreWebView2Controller* controller=nullptr;
ICoreWebView2* webview=nullptr;
HMODULE loader=nullptr;
HMODULE windowModule=nullptr;
std::deque<std::string> waiting;
size_t waitingBytes=0;

void fail(const std::string& message){std::lock_guard<std::mutex> lock(stateMutex);errorText=message;}
void check(HRESULT hr,const char* operation){if(FAILED(hr))throw std::runtime_error(std::string(operation)+" (HRESULT "+std::to_string(static_cast<unsigned>(hr))+")");}
template<class Interface,class... Args> class Callback final:public Interface {
  std::atomic<ULONG> references{1};
  std::function<HRESULT(Args...)> callback;
public:
  explicit Callback(std::function<HRESULT(Args...)> fn):callback(std::move(fn)){}
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid,void** output) override {
    if(!output)return E_POINTER;*output=nullptr;
    if(IsEqualIID(iid,__uuidof(IUnknown))||IsEqualIID(iid,__uuidof(Interface))){*output=static_cast<Interface*>(this);AddRef();return S_OK;}return E_NOINTERFACE;
  }
  ULONG STDMETHODCALLTYPE AddRef() override{return ++references;}
  ULONG STDMETHODCALLTYPE Release() override{auto value=--references;if(!value)delete this;return value;}
  HRESULT STDMETHODCALLTYPE Invoke(Args... args) override{try{return callback(args...);}catch(const std::exception& error){fail(error.what());return E_FAIL;}catch(...){fail("Native window callback failed");return E_FAIL;}}
};
bool localSource(LPCWSTR source){return source&&std::wstring(source).rfind(std::wstring(origin)+L"/",0)==0;}
void sendWindowState(){
  const auto window=hwnd.load();if(!ready||!webview||!window)return;
  const auto state=utf16(Json{{"type","pixelrunner.window.state"},{"topmost",(GetWindowLongPtrW(window,GWL_EXSTYLE)&WS_EX_TOPMOST)!=0},{"maximized",IsZoomed(window)!=FALSE}}.dump());
  webview->PostWebMessageAsString(state.c_str());
}
void handleWindowAction(const Json& message){
  const auto window=hwnd.load();if(!window)return;
  const auto type=message.value("type","");
  if(type=="pixelrunner.window.pin")SetWindowPos(window,message.value("enabled",false)?HWND_TOPMOST:HWND_NOTOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE);
  else if(type=="pixelrunner.window.minimize")ShowWindow(window,SW_MINIMIZE);
  else if(type=="pixelrunner.window.maximize")ShowWindow(window,IsZoomed(window)?SW_RESTORE:SW_MAXIMIZE);
  else if(type=="pixelrunner.window.close")ShowWindow(window,SW_HIDE);
  else if(type=="pixelrunner.window.drag"){ReleaseCapture();SendMessageW(window,WM_NCLBUTTONDOWN,HTCAPTION,0);}
  else if(type=="pixelrunner.window.resize"&&!IsZoomed(window)){
    const std::map<std::string,WPARAM> edges={{"n",HTTOP},{"s",HTBOTTOM},{"e",HTRIGHT},{"w",HTLEFT},{"ne",HTTOPRIGHT},{"nw",HTTOPLEFT},{"se",HTBOTTOMRIGHT},{"sw",HTBOTTOMLEFT}};
    const auto edge=edges.find(message.value("edge",""));if(edge!=edges.end()){ReleaseCapture();SendMessageW(window,WM_NCLBUTTONDOWN,edge->second,0);}
  }
  sendWindowState();
}
void flush(){
  if(!ready||!webview)return;
  while(!waiting.empty()){const auto message=utf16(waiting.front());check(webview->PostWebMessageAsString(message.c_str()),"Send window message");waitingBytes-=waiting.front().size();waiting.pop_front();}
}
void initializeWebView(HWND window){
  const auto loaderPath=(std::filesystem::path(root)/L"win/x64/WebView2Loader.dll").wstring();
  loader=LoadLibraryExW(loaderPath.c_str(),nullptr,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_DEFAULT_DIRS);
  if(!loader)throw std::runtime_error("WebView2Loader.dll is missing");
  using CreateEnvironment=HRESULT(STDAPICALLTYPE*)(PCWSTR,PCWSTR,ICoreWebView2EnvironmentOptions*,ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler*);
  const auto create=reinterpret_cast<CreateEnvironment>(GetProcAddress(loader,"CreateCoreWebView2EnvironmentWithOptions"));
  if(!create)throw std::runtime_error("WebView2 loader does not export its creation API");
  PWSTR appData=nullptr;check(SHGetKnownFolderPath(FOLDERID_LocalAppData,0,nullptr,&appData),"Locate user data");
  auto userData=(std::filesystem::path(appData)/L"PixelRunnerHybrid/WebView2").wstring();CoTaskMemFree(appData);
#ifdef PIXELRUNNER_NATIVE_TEST
  userData=(std::filesystem::current_path()/L".build/webview-test"/std::to_wstring(GetCurrentProcessId())).wstring();
#endif
  std::filesystem::create_directories(userData);
  auto environmentCallback=new Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,HRESULT,ICoreWebView2Environment*>([window](HRESULT hr,ICoreWebView2Environment* environment){
    struct PendingGuard{ ~PendingGuard(){ --pendingWebViewCallbacks; } } envGuard;
    check(hr,"Create WebView2 environment; install Microsoft Edge WebView2 Runtime if missing");
    if(stopping||!IsWindow(window))return S_OK;
    if(!environment)throw std::runtime_error("WebView2 environment is null");
    auto controlCallback=new Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,HRESULT,ICoreWebView2Controller*>([window](HRESULT result,ICoreWebView2Controller* value){
      struct PendingGuard{ ~PendingGuard(){ --pendingWebViewCallbacks; } } ctrlGuard;
      check(result,"Create WebView2 controller");if(stopping||!IsWindow(window))return S_OK;
      if(!value)throw std::runtime_error("WebView2 controller is null");
      controller=value;controller->AddRef();check(controller->get_CoreWebView2(&webview),"Read WebView2");
      RECT rect{};GetClientRect(window,&rect);check(controller->put_Bounds(rect),"Size WebView2");
      ICoreWebView2Settings* settings=nullptr;check(webview->get_Settings(&settings),"Read WebView2 settings");settings->put_IsStatusBarEnabled(FALSE);settings->put_AreDevToolsEnabled(FALSE);settings->put_AreDefaultContextMenusEnabled(FALSE);
      ICoreWebView2Settings4* formSettings=nullptr;
      if(SUCCEEDED(settings->QueryInterface(__uuidof(ICoreWebView2Settings4),reinterpret_cast<void**>(&formSettings)))){formSettings->put_IsPasswordAutosaveEnabled(FALSE);formSettings->put_IsGeneralAutofillEnabled(FALSE);formSettings->Release();}
      settings->Release();
      ICoreWebView2_3* mapping=nullptr;check(webview->QueryInterface(__uuidof(ICoreWebView2_3),reinterpret_cast<void**>(&mapping)),"WebView2 Runtime is too old");
      const HRESULT mapped=mapping->SetVirtualHostNameToFolderMapping(L"pixelrunner.local",root.c_str(),COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS);mapping->Release();check(mapped,"Map packaged workspace");
      auto messages=new Callback<ICoreWebView2WebMessageReceivedEventHandler,ICoreWebView2*,ICoreWebView2WebMessageReceivedEventArgs*>([](ICoreWebView2*,ICoreWebView2WebMessageReceivedEventArgs* args){
        LPWSTR source=nullptr;check(args->get_Source(&source),"Read message source");const bool allowed=localSource(source);CoTaskMemFree(source);if(!allowed)return S_OK;
        LPWSTR raw=nullptr;check(args->TryGetWebMessageAsString(&raw),"Read window message");const auto message=utf8(raw?raw:L"");CoTaskMemFree(raw);
        auto envelope=Json::parse(message);
        if(envelope.value("type","")=="pixelrunner.native.ready"){ready=true;flush();sendWindowState();}
        else if(envelope.value("type","").rfind("pixelrunner.window.",0)==0)handleWindowAction(envelope);
        else if(envelope.contains("method")||envelope.value("type","")=="pixelrunner.webview.ready"||envelope.value("type","")=="pixelrunner.webview.failed"){queueHostMessage(message);}
        return S_OK;
      });
      EventRegistrationToken token{};HRESULT added=webview->add_WebMessageReceived(messages,&token);messages->Release();check(added,"Connect native window messages");
      auto navigation=new Callback<ICoreWebView2NavigationStartingEventHandler,ICoreWebView2*,ICoreWebView2NavigationStartingEventArgs*>([](ICoreWebView2*,ICoreWebView2NavigationStartingEventArgs* args){LPWSTR uri=nullptr;args->get_Uri(&uri);if(!localSource(uri))args->put_Cancel(TRUE);CoTaskMemFree(uri);return S_OK;});
      added=webview->add_NavigationStarting(navigation,&token);navigation->Release();check(added,"Restrict workspace navigation");
      auto popup=new Callback<ICoreWebView2NewWindowRequestedEventHandler,ICoreWebView2*,ICoreWebView2NewWindowRequestedEventArgs*>([](ICoreWebView2*,ICoreWebView2NewWindowRequestedEventArgs* args){args->put_Handled(TRUE);return S_OK;});
      added=webview->add_NewWindowRequested(popup,&token);popup->Release();check(added,"Restrict popup navigation");
      auto failed=new Callback<ICoreWebView2ProcessFailedEventHandler,ICoreWebView2*,ICoreWebView2ProcessFailedEventArgs*>([](ICoreWebView2*,ICoreWebView2ProcessFailedEventArgs*){ready=false;fail("WebView2 process stopped; reopen the PixelRunner window");return S_OK;});
      added=webview->add_ProcessFailed(failed,&token);failed->Release();check(added,"Watch WebView2 lifecycle");
      check(webview->Navigate(L"https://pixelrunner.local/app.html"),"Open workspace");return S_OK;
    });
    ++pendingWebViewCallbacks;
    const HRESULT pending=environment->CreateCoreWebView2Controller(window,controlCallback);controlCallback->Release();
    if(FAILED(pending))--pendingWebViewCallbacks;
    check(pending,"Start WebView2 controller");return S_OK;
  });
  ++pendingWebViewCallbacks;
  const HRESULT pending=create(nullptr,userData.c_str(),nullptr,environmentCallback);environmentCallback->Release();
  if(FAILED(pending))--pendingWebViewCallbacks;
  check(pending,"Start WebView2; install Microsoft Edge WebView2 Runtime if missing");
}
LRESULT CALLBACK windowProc(HWND window,UINT message,WPARAM wParam,LPARAM lParam){
  try{
    switch(message){
      case WM_NCCALCSIZE:if(wParam)return 0;break;
      case WM_NCHITTEST:{
        if(IsZoomed(window))return HTCLIENT;
        RECT rect{};GetWindowRect(window,&rect);const int x=GET_X_LPARAM(lParam),y=GET_Y_LPARAM(lParam),edge=std::max(4,int(GetDpiForWindow(window)*5/96));
        const bool left=x<rect.left+edge,right=x>=rect.right-edge,top=y<rect.top+edge,bottom=y>=rect.bottom-edge;
        if(top)return left?HTTOPLEFT:right?HTTOPRIGHT:HTTOP;if(bottom)return left?HTBOTTOMLEFT:right?HTBOTTOMRIGHT:HTBOTTOM;if(left)return HTLEFT;if(right)return HTRIGHT;return HTCLIENT;
      }
      case WM_SIZE:if(controller){RECT rect{};GetClientRect(window,&rect);controller->put_Bounds(rect);}sendWindowState();return 0;
      case WM_GETMINMAXINFO:{
        auto info=reinterpret_cast<MINMAXINFO*>(lParam);const UINT dpi=GetDpiForWindow(window);info->ptMinTrackSize={MulDiv(340,dpi?dpi:96,96),MulDiv(420,dpi?dpi:96,96)};
        MONITORINFO monitor{sizeof(MONITORINFO)};if(GetMonitorInfoW(MonitorFromWindow(window,MONITOR_DEFAULTTONEAREST),&monitor)){info->ptMaxPosition={monitor.rcWork.left-monitor.rcMonitor.left,monitor.rcWork.top-monitor.rcMonitor.top};info->ptMaxSize={monitor.rcWork.right-monitor.rcWork.left,monitor.rcWork.bottom-monitor.rcWork.top};}return 0;
      }
      case WM_CLOSE:ShowWindow(window,SW_HIDE);return 0;
      case showMessage:ShowWindow(window,IsIconic(window)?SW_RESTORE:SW_SHOW);SetForegroundWindow(window);sendWindowState();return 0;
      case sendMessage:{std::unique_ptr<std::string> text(reinterpret_cast<std::string*>(lParam));if(waitingBytes+text->size()>256*1024*1024)throw std::runtime_error("Window output queue is full");waitingBytes+=text->size();waiting.push_back(std::move(*text));flush();return 0;}
      case stopMessage:DestroyWindow(window);return 0;
#ifdef PIXELRUNNER_NATIVE_TEST
      case captureMessage:{
        std::unique_ptr<std::wstring> filename(reinterpret_cast<std::wstring*>(lParam));if(!webview)throw std::runtime_error("WebView2 is not ready for preview");
        IStream* raw=nullptr;check(CreateStreamOnHGlobal(nullptr,TRUE,&raw),"Create preview stream");
        auto stream=std::shared_ptr<IStream>(raw,[](IStream* value){value->Release();});
        auto callback=new Callback<ICoreWebView2CapturePreviewCompletedHandler,HRESULT>([stream,target=*filename](HRESULT result){
          check(result,"Capture workspace preview");HGLOBAL memory=nullptr;check(GetHGlobalFromStream(stream.get(),&memory),"Read preview stream");
          STATSTG stats{};check(stream->Stat(&stats,STATFLAG_NONAME),"Read preview size");auto bytes=GlobalLock(memory);if(!bytes)throw std::runtime_error("Unable to lock preview image");
          std::ofstream file(std::filesystem::path(target),std::ios::binary);file.write(reinterpret_cast<const char*>(bytes),stats.cbSize.QuadPart);GlobalUnlock(memory);if(!file)throw std::runtime_error("Unable to save preview image");return S_OK;
        });
        const auto pending=webview->CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,stream.get(),callback);callback->Release();check(pending,"Start workspace preview capture");return 0;
      }
#endif
      case WM_DESTROY:PostQuitMessage(0);return 0;
    }
  }catch(const std::exception& error){fail(error.what());}catch(...){fail("Unexpected window error");}
  return DefWindowProcW(window,message,wParam,lParam);
}
void runUi(std::shared_ptr<UiLifecycle> life){
  auto signalStarted=[&life](){
    if(!life)return;
    {std::lock_guard<std::mutex> lock(life->mutex);life->started=true;}
    life->cv.notify_all();
  };
  running=true;
  const HRESULT com=CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED);
  try{
    check(com,"Initialize native UI thread");
    GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS|GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,reinterpret_cast<LPCWSTR>(&windowProc),&windowModule);
    WNDCLASSW cls{};cls.lpfnWndProc=windowProc;cls.hInstance=windowModule;cls.lpszClassName=L"PixelRunnerHybridWindow";cls.hCursor=LoadCursorW(nullptr,IDC_ARROW);cls.hbrBackground=reinterpret_cast<HBRUSH>(COLOR_WINDOW+1);
    if(!RegisterClassW(&cls)&&GetLastError()!=ERROR_CLASS_ALREADY_EXISTS)throw std::runtime_error("Unable to register window class");
    RECT workArea{0,0,1920,1080};
    SystemParametersInfoW(SPI_GETWORKAREA,0,&workArea,0);
    const int workWidth=std::max(420,int(workArea.right-workArea.left));
    const int workHeight=std::max(520,int(workArea.bottom-workArea.top));
    const UINT sysDpi=GetDpiForSystem();
    const int dpi=sysDpi?int(sysDpi):96;
    const int targetWidth=std::min(workWidth-32,MulDiv(400,dpi,96));
    const int targetHeight=std::min(int(workHeight*0.9),MulDiv(820,dpi,96));
    const int posX=workArea.right-targetWidth-MulDiv(24,dpi,96);
    const int posY=workArea.top+std::max(0,(workHeight-targetHeight)/2);
    const auto window=CreateWindowExW(WS_EX_TOPMOST,cls.lpszClassName,L"像素起子 · Windows 工作台",WS_POPUP|WS_THICKFRAME|WS_SYSMENU|WS_MINIMIZEBOX|WS_MAXIMIZEBOX,posX,posY,targetWidth,targetHeight,nullptr,nullptr,cls.hInstance,nullptr);
    if(!window)throw std::runtime_error("Unable to create native workspace window");
    hwnd=window;ShowWindow(window,SW_SHOW);UpdateWindow(window);signalStarted();
    initializeWebView(window);
    MSG message{};while(GetMessageW(&message,nullptr,0,0)>0){TranslateMessage(&message);DispatchMessageW(&message);}
  }catch(const std::exception& error){fail(error.what());if(hwnd&&IsWindow(hwnd))DestroyWindow(hwnd);signalStarted();}
  ready=false;hwnd=nullptr;
  if(webview){webview->Release();webview=nullptr;}if(controller){controller->Close();controller->Release();controller=nullptr;}
  if(loader&&pendingWebViewCallbacks.load()==0){FreeLibrary(loader);loader=nullptr;}
  waiting.clear();waitingBytes=0;
  MSG residual{};while(PeekMessageW(&residual,nullptr,sendMessage,sendMessage,PM_REMOVE))delete reinterpret_cast<std::string*>(residual.lParam);
  if(windowModule){UnregisterClassW(L"PixelRunnerHybridWindow",windowModule);windowModule=nullptr;}
  if(SUCCEEDED(com))CoUninitialize();
  running=false;
  if(life){{std::lock_guard<std::mutex> lock(life->mutex);life->exited=true;}life->cv.notify_all();}
}
}
void queueHostMessage(std::string message){std::lock_guard<std::mutex> lock(queueMutex);if(hostBytes+message.size()>256*1024*1024)throw std::runtime_error("Host input queue is full");hostBytes+=message.size();hostMessages.push_back(std::move(message));}
bool showWindow(const std::wstring& pluginRoot){
  if(stopping)throw std::runtime_error("Native workspace is stopping");
  if(const HWND target=hwnd.load()){PostMessageW(target,showMessage,0,0);return true;}
  if(uiThread.joinable())uiThread.join();
  uiLifecycle.reset();
  if(!std::filesystem::is_regular_file(std::filesystem::path(pluginRoot)/L"manifest.json"))throw std::runtime_error("Plugin root does not contain manifest.json");
  root=std::filesystem::canonical(pluginRoot).wstring();{std::lock_guard<std::mutex> lock(stateMutex);errorText.clear();}
  auto life=std::make_shared<UiLifecycle>();
  uiLifecycle=life;
  uiThread=std::thread(runUi,life);
  bool didStart=false;
  {std::unique_lock<std::mutex> lock(life->mutex);didStart=life->cv.wait_for(lock,std::chrono::milliseconds(5000),[&]{return life->started;});}
  if(!didStart||!hwnd.load())throw std::runtime_error("Native window initialization failed");return true;
}
// Use ShowWindowAsync so plugin.destroy() never blocks on a cross-thread SendMessage
// to the UI thread while Photoshop is shutting down.
bool closeWindow(){if(const HWND target=hwnd.load())ShowWindowAsync(target,SW_HIDE);return true;}
bool openLocalFolder(const std::wstring& folderPath){
  if(folderPath.empty())throw std::runtime_error("Folder path is empty");
  const DWORD attrs=GetFileAttributesW(folderPath.c_str());
  if(attrs==INVALID_FILE_ATTRIBUTES||(attrs&FILE_ATTRIBUTE_DIRECTORY)==0)throw std::runtime_error("Folder does not exist");
  const HINSTANCE launched=ShellExecuteW(nullptr,L"open",folderPath.c_str(),nullptr,nullptr,SW_SHOWNORMAL);
  return reinterpret_cast<INT_PTR>(launched)>32;
}
static bool writeFileNew(const std::filesystem::path& filePath,const char* data,size_t size,bool withUtf8Bom){
  HANDLE file=CreateFileW(filePath.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
  if(file==INVALID_HANDLE_VALUE)return false;
  DWORD written=0;
  bool ok=true;
  if(withUtf8Bom){
    static constexpr unsigned char bom[3]={0xEF,0xBB,0xBF};
    ok=WriteFile(file,bom,3,&written,nullptr)&&written==3;
  }
  if(ok&&size>0){
    ok=WriteFile(file,data,static_cast<DWORD>(size),&written,nullptr)&&written==size;
  }
  CloseHandle(file);
  return ok;
}
static std::wstring createUniqueToken(){
  GUID guid{};
  if(SUCCEEDED(CoCreateGuid(&guid))){
    wchar_t buf[64]{};
    const int n=StringFromGUID2(guid,buf,static_cast<int>(std::size(buf)));
    if(n>2){
      std::wstring raw(buf+1,static_cast<size_t>(n-3));
      raw.erase(std::remove(raw.begin(),raw.end(),L'-'),raw.end());
      return raw;
    }
  }
  return std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(GetTickCount64());
}
static std::wstring resolvePowerShellExe(){
  wchar_t sysBuf[MAX_PATH*2]{};
  const UINT len=GetSystemDirectoryW(sysBuf,static_cast<UINT>(std::size(sysBuf)));
  if(len>0&&len<std::size(sysBuf)){
    const auto candidate=std::filesystem::path(sysBuf)/L"WindowsPowerShell"/L"v1.0"/L"powershell.exe";
    std::error_code ec;
    if(std::filesystem::is_regular_file(candidate,ec))return candidate.wstring();
  }
  return L"powershell.exe";
}
static bool isSha256Hex(const std::string& value){
  if(value.size()!=64)return false;
  for(unsigned char ch:value){if(!std::isxdigit(ch))return false;}
  return true;
}
bool launchUpdateInstaller(const std::wstring& payload){
  if(payload.empty())throw std::runtime_error("Update archive path is empty");
  std::wstring zipPath=payload;
  std::string expectedSha256;
  const std::string payloadUtf8=utf8(payload);
  if(!payloadUtf8.empty()&&payloadUtf8.front()=='{'){
    const auto parsed=Json::parse(payloadUtf8);
    if(!parsed.is_object())throw std::runtime_error("Invalid update installer payload");
    zipPath=utf16(parsed.value("zipPath",""));
    expectedSha256=parsed.value("expectedSha256","");
    std::transform(expectedSha256.begin(),expectedSha256.end(),expectedSha256.begin(),[](unsigned char c){return static_cast<char>(std::tolower(c));});
    if(!expectedSha256.empty()&&!isSha256Hex(expectedSha256))throw std::runtime_error("Invalid update archive SHA-256");
  }
  if(zipPath.empty())throw std::runtime_error("Update archive path is empty");
  std::error_code ec;
  const std::filesystem::path canonicalZip=std::filesystem::canonical(zipPath,ec);
  if(ec||!std::filesystem::is_regular_file(canonicalZip,ec))throw std::runtime_error("Update archive does not exist");
  std::wstring ext=canonicalZip.extension().wstring();
  std::transform(ext.begin(),ext.end(),ext.begin(),[](wchar_t c){return static_cast<wchar_t>(towlower(c));});
  if(ext!=L".zip")throw std::runtime_error("Update archive must be a .zip file");

  std::wstring psDir;
  wchar_t exeBuf[MAX_PATH*4]{};
  const DWORD exeLen=GetModuleFileNameW(nullptr,exeBuf,static_cast<DWORD>(std::size(exeBuf)));
  if(exeLen>0&&exeLen<std::size(exeBuf)){
    const std::filesystem::path exePath(exeBuf);
    std::wstring exeName=exePath.filename().wstring();
    std::transform(exeName.begin(),exeName.end(),exeName.begin(),[](wchar_t c){return static_cast<wchar_t>(towlower(c));});
    if(exeName==L"photoshop.exe")psDir=exePath.parent_path().wstring();
  }

  wchar_t tempBuf[MAX_PATH*2]{};
  const DWORD tempLen=GetTempPathW(static_cast<DWORD>(std::size(tempBuf)),tempBuf);
  if(tempLen==0||tempLen>=std::size(tempBuf))throw std::runtime_error("Unable to resolve TEMP folder");
  const std::filesystem::path updateRoot=std::filesystem::path(tempBuf)/L"PixelRunnerUpdate";
  std::filesystem::create_directories(updateRoot,ec);
  if(ec)throw std::runtime_error("Unable to prepare update temp directory");

  const std::filesystem::path runDir=updateRoot/(L"run-"+createUniqueToken());
  if(!std::filesystem::create_directory(runDir,ec)||ec)throw std::runtime_error("Unable to create isolated update directory");
  const std::filesystem::path scriptPath=runDir/L"run-update.ps1";
  const std::filesystem::path configPath=runDir/L"config.json";
  const std::wstring psExe=resolvePowerShellExe();

  const std::string configJson=Json{
    {"zipPath",utf8(canonicalZip.wstring())},
    {"psDir",utf8(psDir)},
    {"runDir",utf8(runDir.wstring())},
    {"psExe",utf8(psExe)},
    {"expectedSha256",expectedSha256}
  }.dump();
  const std::string scriptBody=
    "$ErrorActionPreference = 'Stop'\r\n"
    "$ProgressPreference = 'SilentlyContinue'\r\n"
    "Add-Type -AssemblyName System.IO.Compression.FileSystem\r\n"
    "Add-Type -AssemblyName System.Windows.Forms\r\n"
    "$configPath = Join-Path $PSScriptRoot 'config.json'\r\n"
    "$config = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json\r\n"
    "$zipPath = [string]$config.zipPath\r\n"
    "$psDir = [string]$config.psDir\r\n"
    "$runDir = [string]$config.runDir\r\n"
    "$psExe = [string]$config.psExe\r\n"
    "$expectedSha256 = [string]$config.expectedSha256\r\n"
    "$extractDir = Join-Path $runDir 'extract'\r\n"
    "try {\r\n"
    "  if ($expectedSha256) {\r\n"
    "    $stream = [IO.File]::OpenRead($zipPath)\r\n"
    "    $sha = [Security.Cryptography.SHA256]::Create()\r\n"
    "    try { $actualSha = ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant() }\r\n"
    "    finally { $sha.Dispose(); $stream.Dispose() }\r\n"
    "    if ($actualSha -ne $expectedSha256) { throw '安装包 SHA-256 复核不匹配，已取消自动更新。' }\r\n"
    "  }\r\n"
    "  [System.IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $extractDir)\r\n"
    "  $installScript = Get-ChildItem -LiteralPath $extractDir -Filter 'install.ps1' -Recurse -File | Where-Object { $_.Directory.Name -eq 'files' } | Select-Object -First 1\r\n"
    "  if (!$installScript) { throw '安装包中未找到 files\\install.ps1，请重新下载安装包。' }\r\n"
    "  $filesDir = $installScript.Directory.FullName\r\n"
    "  if (!(Test-Path -LiteralPath (Join-Path $filesDir 'operations.ps1')) -or !(Test-Path -LiteralPath (Join-Path $filesDir 'checksums.json'))) { throw '安装包结构不完整，请重新下载安装包。' }\r\n"
    "  $psArgs = @('-NoProfile','-ExecutionPolicy','Bypass','-File',$installScript.FullName,'-WaitForExit')\r\n"
    "  if ($psDir) { $psArgs += @('-PhotoshopPath',$psDir) }\r\n"
    "  & $psExe @psArgs\r\n"
    "} catch {\r\n"
    "  [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, '像素起子自动更新失败', 'OK', 'Error') | Out-Null\r\n"
    "} finally {\r\n"
    "  if ($runDir -and (Test-Path -LiteralPath $runDir)) { Remove-Item -LiteralPath $runDir -Recurse -Force -ErrorAction SilentlyContinue }\r\n"
    "}\r\n";

  if(!writeFileNew(configPath,configJson.data(),configJson.size(),false)||
     !writeFileNew(scriptPath,scriptBody.data(),scriptBody.size(),true)){
    std::filesystem::remove_all(runDir,ec);
    throw std::runtime_error("Unable to write update bootstrap files");
  }

  const std::wstring params=L"-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \""+scriptPath.wstring()+L"\"";
  const HINSTANCE launched=ShellExecuteW(nullptr,L"runas",psExe.c_str(),params.c_str(),nullptr,SW_HIDE);
  if(reinterpret_cast<INT_PTR>(launched)<=32){
    std::filesystem::remove_all(runDir,ec);
    return false;
  }
  return true;
}
bool postWindowMessage(const std::string& message){
  const HWND target=hwnd.load();
  if(stopping||!target)throw std::runtime_error("Native window is not open");
  auto text=std::make_unique<std::string>(message);if(!PostMessageW(target,sendMessage,0,reinterpret_cast<LPARAM>(text.get())))throw std::runtime_error("Unable to queue native response");text.release();return true;
}
std::string takeWindowMessages(){std::lock_guard<std::mutex> lock(queueMutex);Json result=Json::array();while(!hostMessages.empty()){result.push_back(std::move(hostMessages.front()));hostMessages.pop_front();}hostBytes=0;return result.dump();}
std::string getWindowStatus(){std::lock_guard<std::mutex> lock(stateMutex);const auto window=hwnd.load();return Json{{"open",window!=nullptr},{"visible",window!=nullptr&&IsWindowVisible(window)!=FALSE&&IsIconic(window)==FALSE},{"topmost",window!=nullptr&&(GetWindowLongPtrW(window,GWL_EXSTYLE)&WS_EX_TOPMOST)!=0},{"maximized",window!=nullptr&&IsZoomed(window)!=FALSE},{"frameless",window!=nullptr&&(GetWindowLongPtrW(window,GWL_STYLE)&WS_CAPTION)==0},{"ready",ready.load()},{"running",running.load()},{"error",errorText}}.dump();}
void stopRuntime(){
  stopping=true;
  stopSockets();
  stopHttp();
  if(const HWND target=hwnd.load())PostMessageW(target,stopMessage,0,0);
  bool joined=true;
  if(uiThread.joinable()){
    const auto life=uiLifecycle;
    bool exited=false;
    if(life){
      std::unique_lock<std::mutex> lock(life->mutex);
      exited=life->cv.wait_for(lock,std::chrono::milliseconds(2000),[&]{return life->exited;});
    }
    if(exited){
      uiThread.join();
    }else{
      // Avoid hanging Photoshop shutdown indefinitely if WebView2 teardown stalls.
      uiThread.detach();
      joined=false;
    }
  }
  uiLifecycle.reset();
  if(joined)stopping=false;
  std::lock_guard<std::mutex> lock(queueMutex);hostMessages.clear();hostBytes=0;
}
#ifdef PIXELRUNNER_NATIVE_TEST
void captureWindowPreview(const std::wstring& filename){auto value=std::make_unique<std::wstring>(filename);if(!PostMessageW(hwnd,captureMessage,0,reinterpret_cast<LPARAM>(value.get())))throw std::runtime_error("Unable to queue preview capture");value.release();}
#endif
}
