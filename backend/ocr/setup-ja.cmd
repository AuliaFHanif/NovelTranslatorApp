@echo off
REM Japanese (manga) OCR path: torch CUDA + manga-ocr, ~2.5 GB.
REM Run this after setup.cmd. Safe to re-run.
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  echo No venv yet - run setup.cmd first.
  exit /b 1
)

REM torch comes from PyTorch's index: the PyPI Windows wheel is CPU-only, and
REM recognition runs ~90 ms/line on the GPU vs seconds on the CPU.
uv pip install --python .venv\Scripts\python.exe --index-url https://download.pytorch.org/whl/cu128 torch torchvision
if errorlevel 1 (
  echo.
  echo torch (CUDA) install FAILED - see the uv output above.
  exit /b 1
)

uv pip install --python .venv\Scripts\python.exe -r requirements-ja.txt
if errorlevel 1 (
  echo.
  echo manga-ocr install FAILED - see the uv output above.
  exit /b 1
)

.venv\Scripts\python.exe -c "import torch, manga_ocr; print('torch', torch.__version__, '| cuda available:', torch.cuda.is_available(), '|', torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU only')"
if errorlevel 1 (
  echo.
  echo Japanese OCR installed but FAILED to import - see the traceback above.
  exit /b 1
)
echo.
echo Japanese (manga) OCR ready.
