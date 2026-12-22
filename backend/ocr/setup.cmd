@echo off
REM One-time OCR engine setup: repo-local venv + the worker's deps.
REM Safe to re-run; nothing is installed system-wide.
cd /d "%~dp0"
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe -r requirements.txt
if errorlevel 1 (
  echo.
  echo OCR engine setup FAILED - see the uv output above.
  exit /b 1
)

REM Verify the engine actually imports, and say which provider it will use.
REM DirectML is the GPU path; if it is missing the import still works, on CPU.
.venv\Scripts\python.exe -c "import importlib.metadata as m, onnxruntime as ort, pymupdf; p = ort.get_available_providers(); print('engine: rapidocr', m.version('rapidocr'), '| pymupdf', pymupdf.version[0]); print('providers:', p); print('GPU (DirectML):', 'YES' if 'DmlExecutionProvider' in p else 'no - will run on CPU')"
if errorlevel 1 (
  echo.
  echo OCR engine installed but FAILED to import - see the traceback above.
  exit /b 1
)

echo.
echo OCR engine ready: %~dp0.venv\Scripts\python.exe
echo Japanese (manga) pages need the optional ja path - run setup-ja.cmd ^(~2.5 GB^).
