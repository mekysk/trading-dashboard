@echo off
chcp 65001 >nul
rem ============================================================
rem  ดึง 13F จาก SEC แล้ว push ขึ้น repo — รันจากเครื่องตัวเอง
rem
rem  ทำไมต้องรันที่นี่: SEC บล็อกไอพีของศูนย์ข้อมูล GitHub Actions
rem  จึงดึงไม่ได้ (403 ทั้ง 24 กองทุน เมื่อ 16 พ.ย. 2026) แต่ไอพีบ้านผ่านปกติ
rem
rem  วางไฟล์นี้ไว้ในโฟลเดอร์ scripts ของ repo แล้วชี้ Task Scheduler มาที่ไฟล์นี้
rem  ไม่ต้องแก้พาธอะไร มันหาตำแหน่ง repo จากที่ตัวเองอยู่
rem ============================================================
setlocal
set "REPO=%~dp0.."
cd /d "%REPO%" || (echo หาโฟลเดอร์ repo ไม่เจอ & exit /b 1)

set "LOG=%REPO%\f13-local.log"
echo. >> "%LOG%"
echo [%date% %time%] ===== เริ่ม ===== >> "%LOG%"

git pull --rebase --quiet origin main >> "%LOG%" 2>&1
if errorlevel 1 echo [%date% %time%] เตือน: git pull ไม่ผ่าน จะลองต่อไป >> "%LOG%"

node scripts\f13.mjs >> "%LOG%" 2>&1
if errorlevel 1 (
  echo [%date% %time%] ล้มเหลว: สคริปต์ f13.mjs คืนค่าผิดพลาด >> "%LOG%"
  exit /b 1
)

git diff --quiet -- f13.json f13-status.json
if errorlevel 1 (
  git add f13.json f13-status.json
  git commit -m "13F ดึงจากเครื่องตัวเอง %date%" >> "%LOG%" 2>&1
  git push origin main >> "%LOG%" 2>&1
  if errorlevel 1 (
    echo [%date% %time%] ล้มเหลว: push ไม่ขึ้น >> "%LOG%"
    exit /b 1
  )
  echo [%date% %time%] สำเร็จ: push ข้อมูลใหม่ขึ้น repo แล้ว >> "%LOG%"
) else (
  echo [%date% %time%] ไม่มีอะไรเปลี่ยน (งวดเดิม) >> "%LOG%"
)
endlocal
