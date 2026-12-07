@echo off
cd /d %~dp0
where gcc >nul 2>nul
if errorlevel 1 (
  echo GCC was not found. Install MinGW-w64 or MSYS2 GCC and add it to PATH.
  pause
  exit /b 1
)
gcc -O2 -Wall -Wextra -std=c11 -Iinclude src\server.c src\labos.c src\json.c -o labos_server.exe -lws2_32 -lm
if errorlevel 1 (
  echo Build failed.
) else (
  echo Build complete: labos_server.exe
)
pause
