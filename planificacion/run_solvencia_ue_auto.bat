@echo off
REM ============================================================
REM  run_solvencia_ue_auto.bat - Envoltorio DESATENDIDO del modo UE para Task Scheduler.
REM  Igual que run_solvencia_auto.bat, con la configuracion UE
REM  (diseno_informatico.md 14): universo de BOLSA UE, tabla solvencia_ue,
REM  carpeta C:\finvizanalysis\ue y logs finvizanalysis_ue*.log.
REM  "< nul": ninguna pausa espera a una tecla. Reenvia los argumentos.
REM ============================================================
call "%~dp0..\ejecutar.bat" --config config\configuracion_ue.yml %* < nul
exit /b %ERRORLEVEL%
