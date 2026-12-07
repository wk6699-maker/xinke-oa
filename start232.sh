#!/bin/sh
cd /home/wangke/xinke-oa || exit 1
export PATH=/home/wangke/.local/node22/bin:/usr/local/bin:/usr/bin:/bin:$PATH
pkill -f "node_modules/vite/bin/vite.js" 2>/dev/null
sleep 1
nohup npm run dev > /tmp/dev-232.log 2>&1 &
sleep 8
echo "api=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8788/)"
echo "log:"
tail -c 200 /tmp/dev-232.log
