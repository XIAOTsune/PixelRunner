#include "network-http.h"
#include "network-pipe.h"

int main() {
  using namespace pixelrunner;
  const HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
  const HANDLE output = GetStdHandle(STD_OUTPUT_HANDLE);
  if (GetFileType(input) != FILE_TYPE_PIPE || GetFileType(output) != FILE_TYPE_PIPE) return 1;

  // One bounded request per child. The parent owns the job and cancels it if needed.
  try {
    const auto request = nlohmann::json::parse(readHttpFrame(input));
    nlohmann::json response;
    HttpRequest state;
    runHttpRequest(request, state, response);
    writeHttpFrame(output, response.dump());
    return 0;
  } catch (...) {
    return 1;
  }
}
