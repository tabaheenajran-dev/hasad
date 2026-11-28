#!/usr/bin/env bash
# تنصيب البيزار على خادم Ubuntu/Debian (مثل Hostinger VPS). يُشغَّل من مجلد deploy:
#   cd hasad/deploy && sudo ./setup.sh
# يمكن إعادة تشغيله بأمان بعد كل تحديث للكود.
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n== %s\n' "$1"; }

if [ "$(id -u)" -ne 0 ]; then echo "شغّله بصلاحية المدير: sudo ./setup.sh"; exit 1; fi

say "Docker"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null

say "الإعدادات"
if [ ! -f .env ]; then
  cp .env.example .env
  echo "أُنشئ deploy/.env من المثال. راجع HASAD_DOMAIN و HASAD_MODE فيه ثم أعد التشغيل."
fi
DOMAIN=$(grep -E '^HASAD_DOMAIN=' .env | cut -d= -f2-)
MODE=$(grep -E '^HASAD_MODE=' .env | cut -d= -f2-)
echo "النطاق: $DOMAIN — الوضع: $MODE"

say "المنفذان 80 و443"
busy=$(ss -ltnp 2>/dev/null | grep -E ':(80|443)\s' | grep -v -E 'docker-proxy' || true)
if [ -n "$busy" ] && ! docker compose ps --status running 2>/dev/null | grep -q caddy; then
  echo "المنفذان 80 أو 443 مستعملان من برنامج آخر على الخادم:"
  echo "$busy"
  echo "أوقفه (مثل: systemctl disable --now apache2 nginx) أو أخبر المطوّر ليضم البيزار إلى خادم الويب الموجود."
  exit 1
fi

say "الجدار الناري"
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q 'Status: active'; then
  ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp
fi

say "البناء والتشغيل"
docker compose build
if [ "$MODE" = "live" ]; then
  # الوضع الحقيقي يرفض العمل على قاعدة فارغة: تُهيَّأ مرة واحدة باسم المدير ورقمه
  if ! docker compose run --rm --no-deps app node -e "const {DatabaseSync}=require('node:sqlite');const fs=require('fs');const p=process.env.HASAD_DB;process.exit(fs.existsSync(p)&&new DatabaseSync(p).prepare('SELECT COUNT(*) n FROM users').get().n?0:1)" 2>/dev/null; then
    read -rp "اسم المدير الأول: " ADMIN_NAME
    read -rp "رقم جوال المدير (09XXXXXXXX): " ADMIN_PHONE
    docker compose run --rm --no-deps app node server/init-live.js --name "$ADMIN_NAME" --phone "$ADMIN_PHONE"
  fi
fi
# إن كان على الخادم خادم ويب Caddy لمشروع آخر (مثل tabaheesoft) على المنفذ 80، ينضم إليه البيزار
OTHER=$(docker ps --format '{{.Names}} {{.Ports}}' | grep -E '0\.0\.0\.0:80->' | grep -v '^deploy-caddy' | awk '{print $1}' | head -1 || true)
if [ -n "$OTHER" ]; then
  ./join-caddy.sh
else
  docker compose up -d
fi
sleep 5
docker compose ps

say "النسخ الاحتياطي اليومي (3:15 فجرًا)"
COMPOSE_DIR=$(pwd)
CRON="15 3 * * * cd $COMPOSE_DIR && docker compose exec -T app node server/backup.js >> /var/log/hasad-backup.log 2>&1"
if ! command -v crontab >/dev/null 2>&1; then apt-get update -qq && apt-get install -y -qq cron && systemctl enable --now cron; fi
( crontab -l 2>/dev/null | grep -v 'server/backup.js' || true ; echo "$CRON" ) | crontab -
crontab -l | grep -q 'server/backup.js' && echo "مجدول: كل يوم 3:15 فجرًا"

say "تم"
echo "افتح: https://$DOMAIN"
echo "السجل: cd $COMPOSE_DIR && docker compose logs -f app"
if [ "$MODE" = "live" ]; then
  echo "دخول المدير: https://$DOMAIN/#/staff ← اكتب رقمه ← الرمز يظهر في السجل حتى يُربط مزوّد SMS:"
  echo "  docker compose logs app | grep 'رمز دخول موظف' | tail -1"
fi
