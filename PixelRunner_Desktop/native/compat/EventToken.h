#pragma once
// Windows Runtime event token ABI used by WebView2. This compatibility
// declaration fills the header omitted from some MinGW distributions.
typedef struct EventRegistrationToken { __int64 value; } EventRegistrationToken;
