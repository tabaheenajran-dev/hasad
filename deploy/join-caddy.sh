#!/usr/bin/env bash
# يضم البيزار إلى خادم ويب Caddy موجود على الخادم (مثل tabaheesoft) بدل تشغيل Caddy ثانٍ.
# آمن للتكرار: لا يضيف النطاق مرتين، ويأخذ نسخة من Caddyfile قبل تعديله ويرجعها إن فشل الفحص.
set -euo pipefail
cd "$(dirname "$0")"
DOMAIN=$(grep -E '^HASAD_DOMAIN=' .env | cut -d= -f2-)

WEB=$(docker ps --format '{{.Names}} {{.Ports}}' | grep -E '0\.0\.0\.0:80->' | grep -v '^deploy-caddy' | awk '{print $1}' | head -1 || true)
[ -n "$WEB" ] || { echo "لا يوجد خادم ويب آخر على المنفذ 80؛ شغّل setup.sh عاديًا."; exit 1; }
docker exec "$WEB" caddy version >/dev/null 2>&1 || { echo "البرنامج على المنفذ 80 ($WEB) ليس Caddy، أرسل اسمه للمطوّر."; exit 1; }
echo "خادم الويب الموجود: $WEB"

# ملف إعداده على الخادم
CF=$(docker inspect "$WEB" --format '{{range .Mounts}}{{if eq .Destination "/etc/caddy/Caddyfile"}}{{.Source}}{{end}}{{end}}')
if [ -z "$CF" ]; then
  D=$(docker inspect "$WEB" --format '{{range .Mounts}}{{if eq .Destination "/etc/caddy"}}{{.Source}}{{end}}{{end}}')
  [ -n "$D" ] && CF="$D/Caddyfile"
fi
[ -n "$CF" ] && [ -f "$CF" ] || { echo "لم أجد ملف Caddyfile الخاص بـ $WEB على الخادم."; exit 1; }
echo "ملف الإعداد: $CF"

NET=$(docker inspect "$WEB" --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' | awk '{print $1}')
echo "الشبكة: $NET"

# التطبيق وحده، داخل شبكة خادم الويب الموجود
docker compose rm -sf caddy >/dev/null 2>&1 || true
EDGE_NET="$NET" docker compose -f docker-compose.yml -f docker-compose.shared.yml up -d --no-deps app

if grep -qE "^[[:space:]]*$DOMAIN([ ,{]|$)" "$CF"; then
  echo "النطاق $DOMAIN موجود في الإعداد مسبقًا."
else
  BAK="$CF.bak-$(date +%Y%m%d%H%M%S)"
  cp "$CF" "$BAK"
  # إلحاق دون استبدال الملف، كي يبقى مربوطًا بالحاوية
  cat >> "$CF" <<BLOCK

# البيزار (أضافه deploy/join-caddy.sh من مشروع hasad)
$DOMAIN, www.$DOMAIN {
	encode gzip zstd
	request_body {
		max_size 70MB
	}
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Frame-Options "DENY"
		Referrer-Policy "strict-origin-when-cross-origin"
		-Server
	}
	reverse_proxy albizar-app:3000
}
BLOCK
  if ! docker exec "$WEB" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
    cat "$BAK" > "$CF"
    echo "فشل فحص الإعداد، فأُعيد الملف كما كان ولم يتغير شيء في $WEB:"
    docker exec "$WEB" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile || true
    exit 1
  fi
  echo "نسخة من الإعداد القديم: $BAK"
fi

# إن كان الملف مربوطًا بالحاوية كملف واحد وتغيّر على الخادم بعد تشغيلها، لا تراه الحاوية حتى تُعاد تشغيلها
if docker exec "$WEB" grep -q "$DOMAIN" /etc/caddy/Caddyfile; then
  docker exec "$WEB" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile || docker restart "$WEB"
else
  echo "خادم الويب لا يرى الإعداد الجديد بعد، يُعاد تشغيله (ثوانٍ)."
  docker restart "$WEB"
fi
sleep 3
echo "تم: البيزار يعمل خلف $WEB. افتح https://$DOMAIN (الشهادة تُستخرج خلال دقيقة)."
