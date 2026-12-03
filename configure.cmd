@echo off
@echo configuring windows build

SETLOCAL

if NOT defined PRESET (
   set PRESET=base-win64
)

echo preset = %PRESET%

cmake -S "%~dp0." --preset=%PRESET% %*
