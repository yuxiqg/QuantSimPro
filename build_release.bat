@echo off
setlocal EnableExtensions

chcp 65001 >nul 2>&1

set "ROOT_DIR=%~dp0"
set "PYTHON_EXE=%ROOT_DIR%backend\.venv312\Scripts\python.exe"
set "PACKAGER=%ROOT_DIR%backend\package_release.py"

set "NO_PAUSE=0"
set "BUILD_FRONTEND=1"
set "NO_DEPLOY=0"
set "HAS_VERSION_OPT=0"
set "HAS_OVERWRITE=0"
set "PY_ARGS="
set "EXIT_CODE=0"

for %%A in (%*) do (
    if /I "%%~A"=="--no-pause" set "NO_PAUSE=1"
)

:parse_args
if "%~1"=="" goto :args_done
if /I "%~1"=="--no-pause" (
    shift
    goto :parse_args
)
if /I "%~1"=="--skip-frontend" (
    set "BUILD_FRONTEND=0"
    shift
    goto :parse_args
)
if /I "%~1"=="--build-frontend" (
    set "BUILD_FRONTEND=1"
    shift
    goto :parse_args
)
if /I "%~1"=="--help" goto :usage
if /I "%~1"=="-h" goto :usage
if "%~1"=="/?" goto :usage
if /I "%~1"=="--version" goto :opt_version
if /I "%~1"=="--bump" goto :opt_bump
if /I "%~1"=="--no-deploy" (
    set "NO_DEPLOY=1"
    set "PY_ARGS=%PY_ARGS% --no-deploy"
    shift
    goto :parse_args
)
if /I "%~1"=="--overwrite" (
    set "HAS_OVERWRITE=1"
    set "PY_ARGS=%PY_ARGS% --overwrite"
    shift
    goto :parse_args
)
set "PY_ARGS=%PY_ARGS% %1"
shift
goto :parse_args

:opt_version
set "OPT_VAL=%~2"
if "%OPT_VAL%"=="" goto :err_missing_version
if "%OPT_VAL:~0,1%"=="-" goto :err_missing_version
set "HAS_VERSION_OPT=1"
set "PY_ARGS=%PY_ARGS% --version %2"
shift
shift
goto :parse_args

:opt_bump
set "OPT_VAL=%~2"
if "%OPT_VAL%"=="" goto :err_missing_bump
if "%OPT_VAL:~0,1%"=="-" goto :err_missing_bump
set "HAS_VERSION_OPT=1"
set "PY_ARGS=%PY_ARGS% --bump %2"
shift
shift
goto :parse_args

:err_missing_version
echo [ERROR] Missing value after --version. Example: build_release.bat --version 1.3.0
set "EXIT_CODE=1"
goto :finish

:err_missing_bump
echo [ERROR] Missing value after --bump. Allowed: patch, minor, major
set "EXIT_CODE=1"
goto :finish

:args_done
if "%HAS_VERSION_OPT%"=="0" if "%HAS_OVERWRITE%"=="0" (
    set "PY_ARGS=%PY_ARGS% --bump patch"
)
if "%BUILD_FRONTEND%"=="1" (
    set "PY_ARGS=%PY_ARGS% --build-frontend"
)

pushd "%ROOT_DIR%" || (
    echo [ERROR] Failed to switch working directory to "%ROOT_DIR%".
    set "EXIT_CODE=1"
    goto :finish
)

echo ============================================================
echo   QuantSim Pro - Windows Desktop Release Builder
echo ============================================================
echo Project root : %ROOT_DIR%
echo Arguments    :%PY_ARGS%
echo.

if not exist "%PYTHON_EXE%" (
    echo [ERROR] Python virtualenv not found: "%PYTHON_EXE%"
    echo Please initialize the environment first:
    echo   py -3.12 -m venv backend\.venv312
    echo   .\backend\.venv312\Scripts\python.exe -m pip install -r backend\requirements.txt pyinstaller
    set "EXIT_CODE=1"
    goto :cleanup
)

if not exist "%PACKAGER%" (
    echo [ERROR] Packaging script not found: "%PACKAGER%"
    set "EXIT_CODE=1"
    goto :cleanup
)

if "%BUILD_FRONTEND%"=="1" (
    where npm.cmd >nul 2>&1
    if errorlevel 1 (
        echo [ERROR] npm.cmd not found in PATH. Please install Node.js and npm first.
        set "EXIT_CODE=1"
        goto :cleanup
    )
)

"%PYTHON_EXE%" -m PyInstaller --version >nul 2>&1
if errorlevel 1 (
    echo [ERROR] PyInstaller is not installed in backend\.venv312.
    echo Run: .\backend\.venv312\Scripts\python.exe -m pip install pyinstaller
    set "EXIT_CODE=1"
    goto :cleanup
)

echo [STEP] Running backend\package_release.py...
"%PYTHON_EXE%" "%PACKAGER%"%PY_ARGS%
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if "%EXIT_CODE%"=="0" (
    echo [OK] Build and packaging completed successfully.
    echo Release directory : "%ROOT_DIR%release"
    if "%NO_DEPLOY%"=="0" (
        echo Live app updated  : "%ROOT_DIR%release\QuantSimPro" ^(data\ preserved^)
    )
) else (
    echo [ERROR] Build failed with exit code %EXIT_CODE%.
)

:cleanup
popd

:finish
if "%NO_PAUSE%"=="0" (
    echo.
    pause
)
exit /b %EXIT_CODE%

:usage
echo Usage: build_release.bat [options]
echo.
echo Builds the frontend, packages QuantSim Pro into release\vX.Y.Z\QuantSimPro-vX.Y.Z.zip,
echo and updates release\QuantSimPro in-place while preserving release\QuantSimPro\data\.
echo.
echo Default behavior (double-click or no arguments):
echo   --bump patch --build-frontend (and deploy into release\QuantSimPro)
echo.
echo Options:
echo   --bump ^<patch^|minor^|major^>  Increment semver in VERSION and frontend\package.json
echo   --version ^<X.Y.Z^>           Set an explicit semver version before building
echo   --overwrite                 Overwrite existing release\vX.Y.Z directory (uses current VERSION if no --bump/--version)
echo   --skip-frontend             Skip "npm run build" and reuse existing frontend\dist
echo   --no-deploy                 Only build release\vX.Y.Z without updating release\QuantSimPro
echo   --no-pause                  Exit immediately without "Press any key to continue"
echo   -h, --help                  Show this help message
exit /b 0
