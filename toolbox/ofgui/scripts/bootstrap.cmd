@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "ERRORLEVEL="
set "NODE_OPTIONS="
set "NODE_PATH="
call :prepare 1>&2
if not "%errorlevel%"=="0" exit /b 1
if "%~1"=="--editor-job" goto editor
"%node%" --no-global-search-paths "%~dp0ofgui.cjs" %*
exit /b %errorlevel%

:editor
if not exist "%~dp0..\run.cjs" exit /b 1
"%node%" --no-global-search-paths "%~dp0..\run.cjs" "%~2"
exit /b %errorlevel%

:prepare
set "node=%FGUI_NODE%"
if not defined node for %%N in (node.exe) do set "node=%%~$PATH:N"
call :valid
if "%errorlevel%"=="0" exit /b 0
if not defined USERPROFILE exit /b 1
set "runtime=%USERPROFILE%\.local\share\ofgui\runtime"
set "name=node-v24.24.0-win-x64"
set "node=%runtime%\%name%\node.exe"
call :valid
if "%errorlevel%"=="0" exit /b 0
set "sys=%SystemRoot%\System32"
set "RANDOM="
set "stage=%runtime%\.install-%RANDOM%-%RANDOM%-%RANDOM%"
mkdir "%stage%" || exit /b 1
call :install
if not "%errorlevel%"=="0" goto cleanup
call :valid
exit /b %errorlevel%
:cleanup
del /q "%stage%\node.zip" "%stage%\sha256.txt" "%stage%\node.exe" "%stage%\LICENSE" 2>nul
rd "%stage%"
call :valid
exit /b %errorlevel%

:valid
if not defined node exit /b 1
if not exist "%node%" exit /b 1
"%node%" -e "process.exit(Number(process.versions.node.split('.')[0] != '24' || process.arch != 'x64'))"
exit /b %errorlevel%

:install
set "zip=%stage%\node.zip"
if defined OFGUI_NODE_ARCHIVE goto offline
"%sys%\curl.exe" -q -fsSL --proto "=https" --proto-redir "=https" --max-time 240 --retry 2 -o "%zip%" "https://nodejs.org/dist/v24.24.0/%name%.zip" || exit /b 1
goto verify
:offline
copy /b /y "%OFGUI_NODE_ARCHIVE%" "%zip%" >nul || exit /b 1
:verify
"%sys%\certutil.exe" -hashfile "%zip%" SHA256 >"%stage%\sha256.txt" || exit /b 1
"%sys%\findstr.exe" /i /l /x /c:"97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc" "%stage%\sha256.txt" >nul
if errorlevel 1 (
    echo Node.js SHA-256 mismatch
    exit /b 1
)
"%sys%\tar.exe" -xf "%zip%" -C "%stage%" --strip-components 1 "%name%/node.exe" "%name%/LICENSE" || exit /b 1
if not exist "%stage%\node.exe" exit /b 1
del /q "%zip%" "%stage%\sha256.txt"
ren "%stage%" "%name%" || exit /b 1
exit /b 0
