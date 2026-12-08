#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#include <windows.h>
#include <shlobj.h>
#include <string>

static bool FileExists(const std::wstring& p) {
  DWORD a = GetFileAttributesW(p.c_str());
  return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY);
}

static std::wstring ModuleDir() {
  wchar_t buf[MAX_PATH];
  DWORD n = GetModuleFileNameW(NULL, buf, MAX_PATH);
  if (!n) return L".";
  std::wstring s(buf, n);
  size_t pos = s.find_last_of(L"\\/");
  return pos == std::wstring::npos ? L"." : s.substr(0, pos);
}

static std::wstring ProfileDir() {
  wchar_t buf[MAX_PATH];
  if (SUCCEEDED(SHGetFolderPathW(NULL, CSIDL_PROFILE, NULL, 0, buf))) return buf;
  DWORD n = GetEnvironmentVariableW(L"USERPROFILE", buf, MAX_PATH);
  return n ? std::wstring(buf, n) : L"";
}

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
  std::wstring dir = ModuleDir();
  std::wstring electron = dir + L"\\node_modules\\electron\\dist\\electron.exe";

  if (!FileExists(electron)) {
    std::wstring profile = ProfileDir();
    if (!profile.empty()) {
      std::wstring candidate = profile + L"\\projects\\LabIDE";
      std::wstring exe = candidate + L"\\node_modules\\electron\\dist\\electron.exe";
      if (FileExists(exe)) {
        dir = candidate;
        electron = exe;
      }
    }
  }

  if (!FileExists(electron)) {
    MessageBoxW(NULL,
                L"LabIDE: не найден electron.exe.\n\n"
                L"Ожидался путь:\nnode_modules\\electron\\dist\\electron.exe\n\n"
                L"Выполните в папке проекта: npm install",
                L"LabIDE", MB_ICONERROR);
    return 1;
  }

  std::wstring cmd = L"\"" + electron + L"\" \"" + dir + L"\"";
  STARTUPINFOW si;
  ZeroMemory(&si, sizeof(si));
  si.cb = sizeof(si);
  PROCESS_INFORMATION pi;
  ZeroMemory(&pi, sizeof(pi));

  if (!CreateProcessW(electron.c_str(), &cmd[0], NULL, NULL, FALSE, 0, NULL, dir.c_str(), &si, &pi)) {
    MessageBoxW(NULL, L"LabIDE: не удалось запустить Electron.", L"LabIDE", MB_ICONERROR);
    return 2;
  }

  CloseHandle(pi.hThread);
  CloseHandle(pi.hProcess);
  return 0;
}
