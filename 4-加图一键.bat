@echo off
setlocal
title 18N-MSPA - Add Photos (all in one)
chcp 65001 >nul

echo.
echo   ============================================================
echo    18N-MSPA  加图一键
echo   ============================================================
echo.
echo   用法 1：把装照片的文件夹拖到本文件上  —— 复制 + 后面全部步骤
echo   用法 2：直接双击                      —— 处理 images\ 里已有的新图
echo.
echo   本脚本会依次做：复制新图、压缩、400 档缩略图、
echo   生成 WebP、算尺寸表、按作者登记到照片清单，最后自检。
echo.
echo   文件夹名 = 作者名（如「柯雷」）；不是成员名就默认署「薯条切片」。
echo   不用改 photos.ts：标题写在一个叫「标题.txt」的文本里，一行一张：
echo      文件名=标题     例：DSC_1234.jpg=世纪大桥日落
echo   没有「标题.txt」就用文件名自动当标题；分类先留空，不影响显示。
echo.

set "ROOT=%~dp0"
rem PowerShell 会把结尾的反斜杠当成转义引号，-Root 必须传去掉末尾 \ 的路径
set "ROOT_ARG=%ROOT:~0,-1%"
cd /d "%ROOT%"

rem 文件夹名即作者名；register-photos.mjs 校验成员名，匹配不上默认署「薯条切片」
set "PHOTO_AUTHOR="
set "PHOTO_TITLES="
if not "%~1"=="" (
  set "PHOTO_AUTHOR=%~nx1"
  if exist "%~1\标题.txt" set "PHOTO_TITLES=%~1\标题.txt"
) else (
  if exist "%ROOT%标题.txt" set "PHOTO_TITLES=%ROOT%标题.txt"
)

if not "%~1"=="" (
  if not exist "%~1" goto NOTFOUND
  echo   [1/6] 复制新照片（只复制新文件，不覆盖旧的）...
  robocopy "%~1" "%ROOT%images" *.jpg *.jpeg /XC /XN /XO /NFL /NDL /NJH /NJS /NP /R:1 /W:1 >nul
  if %ERRORLEVEL% GEQ 8 goto COPYFAIL
) else (
  echo   [1/6] 跳过复制 —— 直接用 images\ 里现有的照片
)

echo   [2/6] 压缩到上网尺寸（1800px），生成 800 档缩略图...
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%tools\optimize-images.ps1" -Root "%ROOT_ARG%"
if errorlevel 1 goto FAIL

echo   [3/6] 生成 400 档缩略图（手机用）...
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%tools\make-thumb-400.ps1" -Root "%ROOT_ARG%"
if errorlevel 1 goto FAIL

echo   [4/6] 生成 WebP（需要 Python + Pillow，没有就跳过，不影响发布）...
where python >nul 2>nul
if errorlevel 1 goto NOPY
python tools\make-webp.py
if errorlevel 1 (
  echo   [警告] WebP 生成失败，照片仍会显示，只是体积大一倍。
  echo          可以让 AI 帮你跑一次 python tools\make-webp.py
)
goto AFTERWEBP

:NOPY
echo   [警告] 本机没找到 python，跳过 WebP —— 照片照常显示，只是体积大一倍。
echo          可以让 AI 帮你跑一次 python tools\make-webp.py

:AFTERWEBP
echo   [5/6] 生成尺寸表 + 按作者/标题登记新照片（标题.txt 可选）...
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%tools\make-photo-sizes.ps1" -Root "%ROOT_ARG%"
if errorlevel 1 goto FAIL
node tools\register-photos.mjs
if errorlevel 1 goto FAIL

echo   [6/6] 自检...
node tools\check-webp.mjs
if errorlevel 1 echo   [提示] 有 WebP 缺失，不影响发布，见上面的说明。

echo.
echo   ============================================================
echo    DONE. 不用碰 photos.ts，接下来只做两件事：
echo      1) 标题不满意：编辑「标题.txt」，再双击本 bat（或让 AI 跑登记脚本）
echo         即可把已登记照片的标题一起改掉；这里不用懂代码。
echo      2) 把改动推到 GitHub（或让 AI 帮你推）
echo   ============================================================
echo.
pause
exit /b 0

:NOTFOUND
echo   [错误] 找不到文件夹：%~1
pause
exit /b 1

:COPYFAIL
echo   [错误] 复制失败。
pause
exit /b 1

:FAIL
echo   [错误] 某一步失败，已停下。看上面的报错。
pause
exit /b 1
