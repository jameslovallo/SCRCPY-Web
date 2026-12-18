@echo off
setlocal

set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
  echo Could not find .NET Framework 4 csc.exe.
  exit /b 1
)

"%CSC%" /nologo /target:winexe /optimize+ /win32manifest:"%~dp0app.manifest" /out:"%~dp0ScrcpyAdbBridge.exe" ^
  /reference:System.dll ^
  /reference:System.Core.dll ^
  /reference:System.Drawing.dll ^
  /reference:System.Windows.Forms.dll ^
  "%~dp0Program.cs"

if %ERRORLEVEL% equ 0 (
  echo Built %~dp0ScrcpyAdbBridge.exe
) else (
  echo Build failed.
  exit /b %ERRORLEVEL%
)
