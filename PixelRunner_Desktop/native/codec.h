#pragma once
#include <windows.h>
#include <string>
#include <vector>
#include <stdexcept>

namespace pixelrunner {
inline std::wstring utf16(const std::string& value) {
  if(value.empty()) return {};
  int size=MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), nullptr, 0);
  if(!size) throw std::runtime_error("Invalid UTF-8");
  std::wstring output(size,L'\0');
  MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,value.data(),static_cast<int>(value.size()),output.data(),size);
  return output;
}
inline std::string utf8(const std::wstring& value) {
  if(value.empty()) return {};
  int size=WideCharToMultiByte(CP_UTF8,0,value.data(),static_cast<int>(value.size()),nullptr,0,nullptr,nullptr);
  if(!size) throw std::runtime_error("Invalid UTF-16");
  std::string output(size,'\0');
  WideCharToMultiByte(CP_UTF8,0,value.data(),static_cast<int>(value.size()),output.data(),size,nullptr,nullptr);
  return output;
}
inline std::string base64(const std::vector<unsigned char>& bytes) {
  static constexpr char alphabet[]="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string output;
  output.reserve((bytes.size()+2)/3*4);
  for(size_t i=0;i<bytes.size();i+=3) {
    const unsigned n=(unsigned(bytes[i])<<16)|(i+1<bytes.size()?unsigned(bytes[i+1])<<8:0)|(i+2<bytes.size()?bytes[i+2]:0);
    output.push_back(alphabet[(n>>18)&63]); output.push_back(alphabet[(n>>12)&63]);
    output.push_back(i+1<bytes.size()?alphabet[(n>>6)&63]:'='); output.push_back(i+2<bytes.size()?alphabet[n&63]:'=');
  }
  return output;
}
inline std::vector<unsigned char> unbase64(const std::string& text) {
  if(text.size()%4) throw std::runtime_error("Invalid base64 size");
  auto decode=[](char c)->int { if(c>='A'&&c<='Z')return c-'A';if(c>='a'&&c<='z')return c-'a'+26;if(c>='0'&&c<='9')return c-'0'+52;if(c=='+')return 62;if(c=='/')return 63;return -1; };
  std::vector<unsigned char> output;
  output.reserve(text.size()/4*3);
  for(size_t i=0;i<text.size();i+=4) {
    int a=decode(text[i]),b=decode(text[i+1]),c=text[i+2]=='='?0:decode(text[i+2]),d=text[i+3]=='='?0:decode(text[i+3]);
    if(a<0||b<0||c<0||d<0||(text[i+2]=='='&&text[i+3]!='=')||((text[i+2]=='='||text[i+3]=='=')&&i+4!=text.size()))throw std::runtime_error("Invalid base64 character");
    unsigned n=(a<<18)|(b<<12)|(c<<6)|d;
    output.push_back((n>>16)&255); if(text[i+2]!='=')output.push_back((n>>8)&255);if(text[i+3]!='=')output.push_back(n&255);
  }
  return output;
}
}
