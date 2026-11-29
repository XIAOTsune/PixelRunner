#pragma once
#include <string>
#include <vector>
#include <stdexcept>
#include <cstdint>

namespace pixelrunner {
inline void appendUtf8(std::string& output,uint32_t point){
  if(point>0x10ffff||(point>=0xd800&&point<=0xdfff))throw std::runtime_error("Invalid Unicode code point");
  if(point<0x80)output.push_back(static_cast<char>(point));
  else if(point<0x800){output.push_back(0xc0|(point>>6));output.push_back(0x80|(point&63));}
  else if(point<0x10000){output.push_back(0xe0|(point>>12));output.push_back(0x80|((point>>6)&63));output.push_back(0x80|(point&63));}
  else{output.push_back(0xf0|(point>>18));output.push_back(0x80|((point>>12)&63));output.push_back(0x80|((point>>6)&63));output.push_back(0x80|(point&63));}
}
inline std::string utf8(const std::wstring& value){
  std::string output;for(size_t index=0;index<value.size();index++){uint32_t point=static_cast<uint32_t>(value[index]);
    if(sizeof(wchar_t)==2&&point>=0xd800&&point<=0xdbff){if(++index>=value.size())throw std::runtime_error("Incomplete UTF-16 surrogate");const auto tail=static_cast<uint32_t>(value[index]);if(tail<0xdc00||tail>0xdfff)throw std::runtime_error("Invalid UTF-16 surrogate");point=0x10000+((point-0xd800)<<10)+(tail-0xdc00);}appendUtf8(output,point);
  }return output;
}
inline std::wstring utf16(const std::string& value){
  std::wstring output;for(size_t at=0;at<value.size();){const unsigned char first=value[at++];uint32_t point=first;unsigned remaining=0;uint32_t minimum=0;
    if(first<0x80){}else if(first>=0xc2&&first<=0xdf){point=first&31;remaining=1;minimum=0x80;}else if(first>=0xe0&&first<=0xef){point=first&15;remaining=2;minimum=0x800;}else if(first>=0xf0&&first<=0xf4){point=first&7;remaining=3;minimum=0x10000;}else throw std::runtime_error("Invalid UTF-8");
    while(remaining--){if(at>=value.size())throw std::runtime_error("Incomplete UTF-8");const unsigned char byte=value[at++];if((byte&0xc0)!=0x80)throw std::runtime_error("Invalid UTF-8 continuation");point=(point<<6)|(byte&63);}
    if(point<minimum||point>0x10ffff||(point>=0xd800&&point<=0xdfff))throw std::runtime_error("Invalid UTF-8 code point");
    if(sizeof(wchar_t)==2&&point>=0x10000){point-=0x10000;output.push_back(static_cast<wchar_t>(0xd800+(point>>10)));output.push_back(static_cast<wchar_t>(0xdc00+(point&1023)));}else output.push_back(static_cast<wchar_t>(point));
  }return output;
}
inline std::string utf16leToUtf8(const std::vector<unsigned char>& value,size_t offset=0){
  if(offset>value.size()||(value.size()-offset)%2)throw std::runtime_error("Invalid UTF-16 byte length");std::string output;
  while(offset<value.size()){uint32_t point=value[offset]|(uint32_t(value[offset+1])<<8);offset+=2;
    if(point>=0xd800&&point<=0xdbff){if(offset+2>value.size())throw std::runtime_error("Incomplete UTF-16 surrogate");const uint32_t tail=value[offset]|(uint32_t(value[offset+1])<<8);offset+=2;if(tail<0xdc00||tail>0xdfff)throw std::runtime_error("Invalid UTF-16 surrogate");point=0x10000+((point-0xd800)<<10)+(tail-0xdc00);}appendUtf8(output,point);
  }return output;
}
inline std::string base64(const std::vector<unsigned char>& bytes){
  static constexpr char alphabet[]="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";std::string output;output.reserve((bytes.size()+2)/3*4);
  for(size_t i=0;i<bytes.size();i+=3){const unsigned n=(unsigned(bytes[i])<<16)|(i+1<bytes.size()?unsigned(bytes[i+1])<<8:0)|(i+2<bytes.size()?bytes[i+2]:0);output.push_back(alphabet[(n>>18)&63]);output.push_back(alphabet[(n>>12)&63]);output.push_back(i+1<bytes.size()?alphabet[(n>>6)&63]:'=');output.push_back(i+2<bytes.size()?alphabet[n&63]:'=');}return output;
}
inline std::vector<unsigned char> unbase64(const std::string& text){
  if(text.size()%4)throw std::runtime_error("Invalid Base64 size");auto digit=[](char c)->int{if(c>='A'&&c<='Z')return c-'A';if(c>='a'&&c<='z')return c-'a'+26;if(c>='0'&&c<='9')return c-'0'+52;if(c=='+')return 62;if(c=='/')return 63;return -1;};std::vector<unsigned char> output;output.reserve(text.size()/4*3);
  for(size_t i=0;i<text.size();i+=4){const int a=digit(text[i]),b=digit(text[i+1]),c=text[i+2]=='='?0:digit(text[i+2]),d=text[i+3]=='='?0:digit(text[i+3]);if(a<0||b<0||c<0||d<0||(text[i+2]=='='&&text[i+3]!='=')||((text[i+2]=='='||text[i+3]=='=')&&i+4!=text.size())||(text[i+2]=='='&&(b&15))||(text[i+3]=='='&&text[i+2]!='='&&(c&3)))throw std::runtime_error("Invalid Base64 character");const unsigned n=(a<<18)|(b<<12)|(c<<6)|d;output.push_back((n>>16)&255);if(text[i+2]!='=')output.push_back((n>>8)&255);if(text[i+3]!='=')output.push_back(n&255);}return output;
}
}
