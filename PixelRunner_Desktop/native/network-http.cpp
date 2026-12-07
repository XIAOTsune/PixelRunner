#include "network-http.h"
#include "codec.h"
#include <algorithm>

namespace pixelrunner {
using Json = nlohmann::json;
namespace {
struct Handle { HINTERNET value=nullptr; ~Handle(){if(value)WinHttpCloseHandle(value);} };
class HttpError : public std::runtime_error {
public:
  const bool retryViaHelper;
  const bool responseUnknown;
  HttpError(const std::string& operation, DWORD code, bool retry, bool uncertain)
    : std::runtime_error(code ? operation + " failed (Windows " + std::to_string(code) + ")" : operation),
      retryViaHelper(retry), responseUnknown(uncertain) {}
};

bool connectionFailure(DWORD code) {
  return code == ERROR_WINHTTP_CANNOT_CONNECT || code == ERROR_WINHTTP_NAME_NOT_RESOLVED ||
    code == ERROR_WINHTTP_TIMEOUT || code == ERROR_WINHTTP_CONNECTION_ERROR ||
    code == ERROR_ACCESS_DENIED || code == WSAEACCES;
}

void CALLBACK trackSend(HINTERNET, DWORD_PTR context, DWORD, void*, DWORD) {
  if (context) reinterpret_cast<HttpRequest*>(context)->sending = true;
}

void checked(BOOL result,const char* operation){if(!result)throw std::runtime_error(std::string(operation)+" failed (Windows "+std::to_string(GetLastError())+")");}
std::wstring queryText(HINTERNET request,DWORD query) {
  DWORD size=0; WinHttpQueryHeaders(request,query,WINHTTP_HEADER_NAME_BY_INDEX,nullptr,&size,WINHTTP_NO_HEADER_INDEX);
  if(!size)return {};
  std::vector<wchar_t> text(size/sizeof(wchar_t)+1,0);
  checked(WinHttpQueryHeaders(request,query,WINHTTP_HEADER_NAME_BY_INDEX,text.data(),&size,WINHTTP_NO_HEADER_INDEX),"Read response headers");
  return std::wstring(text.data());
}
Json perform(const Json& input, HttpRequest& job) {
  const auto url=utf16(input.at("url").get<std::string>());
  URL_COMPONENTS parts{};parts.dwStructSize=sizeof(parts);parts.dwSchemeLength=parts.dwHostNameLength=parts.dwUrlPathLength=parts.dwExtraInfoLength=parts.dwUserNameLength=parts.dwPasswordLength=DWORD(-1);
  checked(WinHttpCrackUrl(url.c_str(),static_cast<DWORD>(url.size()),0,&parts),"Parse URL");
  if((parts.nScheme!=INTERNET_SCHEME_HTTP&&parts.nScheme!=INTERNET_SCHEME_HTTPS)||parts.dwUserNameLength||parts.dwPasswordLength)throw std::runtime_error("Only HTTP(S) without URL credentials is supported");
  const std::wstring host(parts.lpszHostName,parts.dwHostNameLength);
  std::wstring target(parts.lpszUrlPath,parts.dwUrlPathLength);target.append(parts.lpszExtraInfo,parts.dwExtraInfoLength);if(target.empty())target=L"/";
  Handle session{WinHttpOpen(L"PixelRunner-Hybrid/" PIXELRUNNER_VERSION,WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,WINHTTP_NO_PROXY_NAME,WINHTTP_NO_PROXY_BYPASS,0)};
  if(!session.value)throw std::runtime_error("Unable to open native network session");
  const int timeout=std::clamp(input.value("timeoutMs",120000),1000,600000);
  const int connectTimeout = std::clamp(input.value("connectTimeoutMs", 30000), 1000, 30000);
  checked(WinHttpSetTimeouts(session.value, connectTimeout, connectTimeout, timeout, timeout), "Set network timeout");
  Handle connection{WinHttpConnect(session.value,host.c_str(),parts.nPort,0)};
  if(!connection.value)throw std::runtime_error("Unable to connect native network");
  const auto method=utf16(input.value("method","GET"));
  HINTERNET request=WinHttpOpenRequest(connection.value,method.c_str(),target.c_str(),nullptr,WINHTTP_NO_REFERER,WINHTTP_DEFAULT_ACCEPT_TYPES,parts.nScheme==INTERNET_SCHEME_HTTPS?WINHTTP_FLAG_SECURE:0);
  if(!request)throw std::runtime_error("Unable to create native HTTP request");
  {
    std::lock_guard<std::mutex> lock(job.mutex);
    if(job.cancelled){WinHttpCloseHandle(request);throw std::runtime_error("Request cancelled");}
    job.handle=request;
  }
  bool sent = false;
  try {
    DWORD automatic=WINHTTP_AUTOLOGON_SECURITY_LEVEL_HIGH;
    WinHttpSetOption(request,WINHTTP_OPTION_AUTOLOGON_POLICY,&automatic,sizeof(automatic));
    DWORD disabled=WINHTTP_DISABLE_COOKIES;
    checked(WinHttpSetOption(request,WINHTTP_OPTION_DISABLE_FEATURE,&disabled,sizeof(disabled)),"Disable implicit cookies");
    DWORD decompression=WINHTTP_DECOMPRESSION_FLAG_ALL;
    WinHttpSetOption(request,WINHTTP_OPTION_DECOMPRESSION,&decompression,sizeof(decompression));
    // Do not automatically forward bearer credentials through redirects.
    DWORD redirects=WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    checked(WinHttpSetOption(request,WINHTTP_OPTION_REDIRECT_POLICY,&redirects,sizeof(redirects)),"Disable automatic redirects");
    std::wstring headers;
    for(const auto& entry:input.value("headers",Json::array())) {
      const auto key=entry.at(0).get<std::string>(),value=entry.at(1).get<std::string>();
      if(key.find_first_of("\r\n:")!=std::string::npos||value.find_first_of("\r\n")!=std::string::npos)throw std::runtime_error("Invalid HTTP header");
      headers+=utf16(key+": "+value+"\r\n");
    }
    const auto body=unbase64(input.value("bodyBase64",""));
    if(body.size()>256*1024*1024)throw std::runtime_error("Upload exceeds 256 MB");
    if (job.cancelled) throw std::runtime_error("Request cancelled");
    // A fresh request may try the helper only when connection setup failed
    // before WinHTTP reported sending the request to the server or proxy.
    const bool tracking = WinHttpSetStatusCallback(request, trackSend,
      WINHTTP_CALLBACK_FLAG_SEND_REQUEST, 0) != WINHTTP_INVALID_STATUS_CALLBACK;
    if (!WinHttpSendRequest(request, headers.empty() ? WINHTTP_NO_ADDITIONAL_HEADERS : headers.c_str(),
        headers.empty() ? 0 : DWORD(-1), body.empty() ? WINHTTP_NO_REQUEST_DATA : const_cast<unsigned char*>(body.data()),
        static_cast<DWORD>(body.size()), static_cast<DWORD>(body.size()), reinterpret_cast<DWORD_PTR>(&job))) {
      const DWORD code = GetLastError();
      const bool beforeSend = tracking && !job.sending && !job.cancelled;
      throw HttpError("Send HTTP request", code, beforeSend && connectionFailure(code), !beforeSend && !job.cancelled);
    }
    sent = true;
    checked(WinHttpReceiveResponse(request,nullptr),"Receive HTTP response");
    DWORD status=0,size=sizeof(status);
    checked(WinHttpQueryHeaders(request,WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER,WINHTTP_HEADER_NAME_BY_INDEX,&status,&size,WINHTTP_NO_HEADER_INDEX),"Read HTTP status");
    const auto raw=utf8(queryText(request,WINHTTP_QUERY_RAW_HEADERS_CRLF));
    Json responseHeaders=Json::array();
    size_t position=raw.find("\r\n");
    while(position!=std::string::npos){const size_t start=position+2;position=raw.find("\r\n",start);if(position==std::string::npos||position==start)break;const auto line=raw.substr(start,position-start);const auto colon=line.find(':');if(colon!=std::string::npos){auto value=line.substr(colon+1);while(!value.empty()&&value.front()==' ')value.erase(0,1);responseHeaders.push_back({line.substr(0,colon),value});}}
    std::vector<unsigned char> output;
    unsigned char buffer[65536];
    for(;;) {
      if(job.cancelled)throw std::runtime_error("Request cancelled");
      DWORD bytes=0;checked(WinHttpReadData(request,buffer,sizeof(buffer),&bytes),"Read HTTP body");if(!bytes)break;
      if(output.size()+bytes>256*1024*1024)throw std::runtime_error("Download exceeds 256 MB");
      output.insert(output.end(),buffer,buffer+bytes);
    }
    // Guard against silent truncated bodies when CDN/proxy closes connection early
    const std::string reqMethod = input.value("method", "GET");
    if (reqMethod != "HEAD" && status >= 200 && status < 300 && status != 204) {
      bool hasContentEncoding = false;
      size_t expectedLength = 0;
      for (const auto& hdr : responseHeaders) {
        std::string k = hdr.at(0).get<std::string>();
        std::transform(k.begin(), k.end(), k.begin(), [](unsigned char ch){ return static_cast<char>(std::tolower(ch)); });
        const std::string v = hdr.at(1).get<std::string>();
        if (k == "content-encoding" && !v.empty() && v != "identity") hasContentEncoding = true;
        if (k == "content-length" && !v.empty()) {
          try { expectedLength = static_cast<size_t>(std::stoull(v)); } catch (...) { expectedLength = 0; }
        }
      }
      if (!hasContentEncoding && expectedLength > 0 && output.size() < expectedLength) {
        throw HttpError(
          "Truncated HTTP response (expected " + std::to_string(expectedLength) + " bytes, received " + std::to_string(output.size()) + " bytes)",
          0, false, true
        );
      }
    }
    {std::lock_guard<std::mutex> lock(job.mutex);if(job.handle){WinHttpCloseHandle(job.handle);job.handle=nullptr;}}
    return Json{{"status",status},{"headers",responseHeaders},{"bodyBase64",base64(output)},{"url",input.at("url")}};
  } catch (const std::exception& error) {
    std::lock_guard<std::mutex> lock(job.mutex);
    if (job.handle) {
      WinHttpCloseHandle(job.handle);
      job.handle = nullptr;
    }
    if (sent && !job.cancelled) throw HttpError(error.what(), 0, false, true);
    throw;
  }
}
}

void runHttpRequest(const Json& input, HttpRequest& request, Json& response) {
  try {
    response["result"] = perform(input, request);
  } catch (const HttpError& error) {
    response["error"] = {{"message", error.what()}, {"retryViaHelper", error.retryViaHelper},
      {"responseUnknown", error.responseUnknown}};
  } catch (const std::exception& error) {
    response["error"] = {{"message", error.what()}};
  }
}
}
