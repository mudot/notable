#!/bin/sh
set -eu

DISPLAY=:99
export DISPLAY
rm -f /tmp/.X99-lock /tmp/.X11-unix/X99
Xvfb :99 -screen 0 1024x768x16 -nolisten tcp >/tmp/xvfb.log 2>&1 &
XVFB_PID=$!

ready=0
for _ in $(seq 1 20); do
  if ! kill -0 "$XVFB_PID" 2>/dev/null; then
    echo "[container] Xvfb terminou inesperadamente" >&2
    cat /tmp/xvfb.log >&2 || true
    exit 1
  fi
  if xdpyinfo -display :99 >/dev/null 2>&1; then ready=1; break; fi
  sleep 0.5
done
if [ "$ready" -ne 1 ]; then
  echo "[container] Xvfb não ficou pronto no display :99" >&2
  cat /tmp/xvfb.log >&2 || true
  exit 1
fi
echo "[container] Xvfb pronto: :99 (1024x768x16)"

echo "[container] Opções de compressão/qualidade anunciadas pelo x11vnc:"
if x11vnc -opts 2>&1 | grep -E 'compresslevel|quality'; then
  :
else
  echo "[container] Esta build não anuncia compresslevel/quality; serão usadas as predefinições."
fi
x11vnc -display :99 -forever -shared -rfbport 5900 -localhost -nopw -noxdamage -wait 50 -quiet >/tmp/x11vnc.log 2>&1 &
VNC_PID=$!
ready=0
for _ in $(seq 1 20); do
  if ! kill -0 "$VNC_PID" 2>/dev/null; then
    echo "[container] x11vnc terminou inesperadamente" >&2
    cat /tmp/x11vnc.log >&2 || true
    exit 1
  fi
  if node -e 'const s=require("net").connect(5900,"127.0.0.1",()=>{s.end();process.exit(0)});s.setTimeout(300,()=>process.exit(1));s.on("error",()=>process.exit(1))' >/dev/null 2>&1; then ready=1; break; fi
  sleep 0.5
done
if [ "$ready" -ne 1 ]; then
  echo "[container] x11vnc não ficou pronto em 127.0.0.1:5900" >&2
  cat /tmp/x11vnc.log >&2 || true
  exit 1
fi
echo "[container] x11vnc pronto em localhost:5900 (não exposto publicamente)"
exec node dist/index.js
