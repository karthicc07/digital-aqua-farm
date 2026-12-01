@echo off
title Digital Aqua Farm Server
cd /d "%~dp0"
echo Starting Digital Aqua Farm on http://localhost:3000 ...
start "" http://localhost:3000
node server.js
pause
