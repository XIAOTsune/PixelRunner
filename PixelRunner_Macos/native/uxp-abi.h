#pragma once
#include <cstddef>
#include <cstdint>

// Independently declared prefix of Adobe's public UXP addon C ABI. Only the
// slots actually read are typed; unused entries preserve their table offsets.
// The host owns a larger table. Never copy or assume its unobserved tail.
// Reference: public UxpAddonShared.h ABI, Hybrid SDK 0.1.0; macOS arm64 / x86_64.
namespace pixelrunner {
using Env = void*;
using Value = void*;
using CallbackInfo = void*;
using Status = unsigned int;
using Callback = Value (*)(Env, CallbackInfo);
using Slot = void (*)();
struct AddonApiPrefix {
  Slot createInt32;
  Status (*getCallbackInfo)(Env, CallbackInfo, size_t*, Value*, Value*, void**);
  Status (*throwError)(Env, const char*, const char*);
  Slot getInt32;
  Status (*createFunction)(Env, const char*, size_t, Callback, void*, Value*);
  Status (*setNamedProperty)(Env, Value, const char*, Value);
  Slot lastError;
  Status (*getUndefined)(Env, Value*);
  Slot getNull;
  Slot getGlobal;
  Status (*getBoolean)(Env, bool, Value*);
  Slot createObject, createArray, createArrayWithLength, createDouble;
  Slot createUint32, createInt64, createLatin1;
  Status (*createUtf8)(Env, const char*, size_t, Value*);
  Slot createUtf16, createSymbol, createError, createTypeError, createRangeError;
  Slot typeOf, getDouble, getUint32, getInt64, getBool, getLatin1;
  Status (*getUtf8)(Env, Value, char*, size_t, size_t*);
};
static_assert(sizeof(void*) == 8, "Only 64-bit hosts are supported");
static_assert(offsetof(AddonApiPrefix, createUtf8) == 18 * sizeof(void*));
static_assert(offsetof(AddonApiPrefix, getUtf8) == 30 * sizeof(void*));
static_assert(sizeof(AddonApiPrefix) == 31 * sizeof(void*));
}
