@echo off
setlocal
cd /d "%~dp0"

echo ============================================================
echo               NEXUS RAAHAT 360 - RELEASE 1.2.5
echo ============================================================

where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js is not installed or is not on PATH.
  echo Install Node.js 22.13.0 or newer, then reopen Command Prompt.
  pause
  exit /b 1
)

node -e "const v=process.versions.node.split('.').map(Number); if(v[0]<22||(v[0]===22&&v[1]<13)) process.exit(1)"
if errorlevel 1 (
  echo ERROR: NEXUS requires Node.js 22.13.0 or newer.
  node -v
  pause
  exit /b 1
)

if not exist .env (
  copy /Y .env.example .env >nul
  echo Created .env. Configure reviewer credentials and SESSION_SECRET before continuing.
  notepad .env
)

node -e "const fs=require('fs');const s=fs.readFileSync('.env','utf8');const v=k=>(s.match(new RegExp('^'+k+'=(.*)$','m'))||[])[1]||'';const ok=v('ADMIN_USERNAME').trim()&&v('ADMIN_USERNAME').trim()!=='reviewer'&&v('ADMIN_PASSWORD').trim().length>=12&&!v('ADMIN_PASSWORD').includes('replace-')&&v('SESSION_SECRET').trim().length>=48&&!v('SESSION_SECRET').includes('replace-');if(!ok){console.error('Configure a unique ADMIN_USERNAME, ADMIN_PASSWORD (12+ chars), and SESSION_SECRET (48+ chars) in .env.');process.exit(1)}"
if errorlevel 1 (
  echo Opening .env so you can correct the setup values.
  notepad .env
  node -e "const fs=require('fs');const s=fs.readFileSync('.env','utf8');const v=k=>(s.match(new RegExp('^'+k+'=(.*)$','m'))||[])[1]||'';const ok=v('ADMIN_USERNAME').trim()&&v('ADMIN_USERNAME').trim()!=='reviewer'&&v('ADMIN_PASSWORD').trim().length>=12&&!v('ADMIN_PASSWORD').includes('replace-')&&v('SESSION_SECRET').trim().length>=48&&!v('SESSION_SECRET').includes('replace-');if(!ok)process.exit(1)"
  if errorlevel 1 (
    echo ERROR: Configuration is incomplete. Update .env and run this launcher again.
    pause
    exit /b 1
  )
)

if not exist node_modules (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo ERROR: npm install failed. Check network access and retry.
    pause
    exit /b 1
  )
)

echo Running syntax and source checks...
call npm run check
if errorlevel 1 (
  echo ERROR: A source check failed. Do not launch until corrected.
  pause
  exit /b 1
)

echo Running integration tests...
call npm test
if errorlevel 1 (
  echo ERROR: Tests failed. Review the test output before using the application.
  pause
  exit /b 1
)

echo Starting NEXUS at http://localhost:3000
call npm start
pause
