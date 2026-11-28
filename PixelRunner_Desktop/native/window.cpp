#include "core.h"
#include "codec.h"
#include "network.h"
#include "websocket.h"
#include <WebView2.h>
#include <shlobj.h>
#include <json.hpp>
#include <atomic>
#include <thread>
#include <mutex>
#include <deque>
#include <filesystem>
#include <memory>
#include <functional>

#ifdef __MINGW32__
__CRT_UUID_DECL(ICoreWebView2_3,0xa0d6df20,0x3b92,0x416d,0xaa,0x0c,0x43,0x7a,0x9c,0x72,0x78,0x57)
__CRT_UUID_DECL(ICoreWebView2Settings4,0xcb56846c,0x4168,0x4d53,0xb0,0x4f,0x03,0xb6,0xd6,0x79,0x6f,0xf2)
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
constexpr UINT showMessage=WM_APP+1,sendMessage=WM_APP+2,stopMessage=WM_APP+3;
const wchar_t* origin=L"https://pixelrunner.local";
std::mutex stateMutex;
std::mutex queueMutex;
std::deque<std::string> hostMessages;
size_t hostBytes=0;
std::thread uiThread;
std::atomic<HWND> hwnd{nullptr};
std::atomic<bool> ready{false},running{false},stopping{false};
std::wstring root;
std::string errorText;
ICoreWebView2Controller* controller=nullptr;
ICoreWebView2* webview=nullptr;
HMODULE loader=nullptr;
HANDLE started=nullptr;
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
    check(hr,"Create WebView2 environment; install Microsoft Edge WebView2 Runtime if missing");
    if(stopping||!IsWindow(window))return S_OK;
    if(!environment)throw std::runtime_error("WebView2 environment is null");
    auto controlCallback=new Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,HRESULT,ICoreWebView2Controller*>([window](HRESULT result,ICoreWebView2Controller* value){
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
        if(envelope.value("type","")=="pixelrunner.native.ready"){ready=true;flush();}
        else if(envelope.value("type","")=="pixelrunner.window.pin"){SetWindowPos(hwnd.load(),envelope.value("enabled",false)?HWND_TOPMOST:HWND_NOTOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE);}
        else if(envelope.contains("method")||envelope.value("type","")=="pixelrunner.webview.ready"){queueHostMessage(message);}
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
    const HRESULT pending=environment->CreateCoreWebView2Controller(window,controlCallback);controlCallback->Release();check(pending,"Start WebView2 controller");return S_OK;
  });
  const HRESULT pending=create(nullptr,userData.c_str(),nullptr,environmentCallback);environmentCallback->Release();check(pending,"Start WebView2; install Microsoft Edge WebView2 Runtime if missing");
}
LRESULT CALLBACK windowProc(HWND window,UINT message,WPARAM wParam,LPARAM lParam){
  try{
    switch(message){
      case WM_SIZE:if(controller){RECT rect{};GetClientRect(window,&rect);controller->put_Bounds(rect);}return 0;
      case WM_GETMINMAXINFO:{auto info=reinterpret_cast<MINMAXINFO*>(lParam);info->ptMinTrackSize={480,560};return 0;}
      case WM_CLOSE:ShowWindow(window,SW_HIDE);return 0;
      case showMessage:ShowWindow(window,SW_RESTORE);SetForegroundWindow(window);return 0;
      case sendMessage:{std::unique_ptr<std::string> text(reinterpret_cast<std::string*>(lParam));if(waitingBytes+text->size()>256*1024*1024)throw std::runtime_error("Window output queue is full");waitingBytes+=text->size();waiting.push_back(std::move(*text));flush();return 0;}
      case stopMessage:DestroyWindow(window);return 0;
      case WM_DESTROY:PostQuitMessage(0);return 0;
    }
  }catch(const std::exception& error){fail(error.what());}catch(...){fail("Unexpected window error");}
  return DefWindowProcW(window,message,wParam,lParam);
}
void runUi(){
  running=true;
  const HRESULT com=CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED);
  try{
    check(com,"Initialize native UI thread");
    GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS|GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,reinterpret_cast<LPCWSTR>(&windowProc),&windowModule);
    WNDCLASSW cls{};cls.lpfnWndProc=windowProc;cls.hInstance=windowModule;cls.lpszClassName=L"PixelRunnerHybridWindow";cls.hCursor=LoadCursorW(nullptr,IDC_ARROW);cls.hbrBackground=reinterpret_cast<HBRUSH>(COLOR_WINDOW+1);
    if(!RegisterClassW(&cls)&&GetLastError()!=ERROR_CLASS_ALREADY_EXISTS)throw std::runtime_error("Unable to register window class");
    const auto window=CreateWindowExW(WS_EX_TOPMOST,cls.lpszClassName,L"像素起子 · Windows 工作台",WS_OVERLAPPEDWINDOW,CW_USEDEFAULT,CW_USEDEFAULT,1050,850,nullptr,nullptr,cls.hInstance,nullptr);
    if(!window)throw std::runtime_error("Unable to create native workspace window");
    hwnd=window;ShowWindow(window,SW_SHOW);UpdateWindow(window);SetEvent(started);
    initializeWebView(window);
    MSG message{};while(GetMessageW(&message,nullptr,0,0)>0){TranslateMessage(&message);DispatchMessageW(&message);}
  }catch(const std::exception& error){fail(error.what());if(hwnd&&IsWindow(hwnd))DestroyWindow(hwnd);SetEvent(started);}
  ready=false;hwnd=nullptr;
  if(webview){webview->Release();webview=nullptr;}if(controller){controller->Close();controller->Release();controller=nullptr;}
  if(loader){FreeLibrary(loader);loader=nullptr;}waiting.clear();waitingBytes=0;
  MSG residual{};while(PeekMessageW(&residual,nullptr,sendMessage,sendMessage,PM_REMOVE))delete reinterpret_cast<std::string*>(residual.lParam);
  if(windowModule){UnregisterClassW(L"PixelRunnerHybridWindow",windowModule);windowModule=nullptr;}
  if(SUCCEEDED(com))CoUninitialize();running=false;
}
}
void queueHostMessage(std::string message){std::lock_guard<std::mutex> lock(queueMutex);if(hostBytes+message.size()>256*1024*1024)throw std::runtime_error("Host input queue is full");hostBytes+=message.size();hostMessages.push_back(std::move(message));}
bool showWindow(const std::wstring& pluginRoot){
  if(stopping)throw std::runtime_error("Native workspace is stopping");
  if(hwnd){PostMessageW(hwnd,showMessage,0,0);return true;}
  if(uiThread.joinable())uiThread.join();
  if(started){CloseHandle(started);started=nullptr;}
  if(!std::filesystem::is_regular_file(std::filesystem::path(pluginRoot)/L"manifest.json"))throw std::runtime_error("Plugin root does not contain manifest.json");
  root=std::filesystem::canonical(pluginRoot).wstring();{std::lock_guard<std::mutex> lock(stateMutex);errorText.clear();}
  started=CreateEventW(nullptr,TRUE,FALSE,nullptr);if(!started)throw std::runtime_error("Unable to create native startup event");
  uiThread=std::thread(runUi);const DWORD result=WaitForSingleObject(started,5000);
  if(result!=WAIT_OBJECT_0||!hwnd)throw std::runtime_error("Native window initialization failed");return true;
}
bool closeWindow(){if(hwnd)ShowWindow(hwnd,SW_HIDE);return true;}
bool postWindowMessage(const std::string& message){
  if(stopping||!hwnd)throw std::runtime_error("Native window is not open");
  auto text=std::make_unique<std::string>(message);if(!PostMessageW(hwnd,sendMessage,0,reinterpret_cast<LPARAM>(text.get())))throw std::runtime_error("Unable to queue native response");text.release();return true;
}
std::string takeWindowMessages(){std::lock_guard<std::mutex> lock(queueMutex);Json result=Json::array();while(!hostMessages.empty()){result.push_back(std::move(hostMessages.front()));hostMessages.pop_front();}hostBytes=0;return result.dump();}
std::string getWindowStatus(){std::lock_guard<std::mutex> lock(stateMutex);const auto window=hwnd.load();return Json{{"open",window!=nullptr},{"visible",window!=nullptr&&IsWindowVisible(window)!=FALSE},{"topmost",window!=nullptr&&(GetWindowLongPtrW(window,GWL_EXSTYLE)&WS_EX_TOPMOST)!=0},{"ready",ready.load()},{"running",running.load()},{"error",errorText}}.dump();}
void stopRuntime(){stopping=true;stopSockets();stopHttp();if(hwnd)PostMessageW(hwnd,stopMessage,0,0);if(uiThread.joinable())uiThread.join();if(started){CloseHandle(started);started=nullptr;}stopping=false;std::lock_guard<std::mutex> lock(queueMutex);hostMessages.clear();hostBytes=0;}
}
