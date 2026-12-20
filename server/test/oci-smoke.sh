#!/usr/bin/env bash
# Isolated OCI filesystem smoke test. From server/ after npm ci, on a Linux machine
# with user namespaces, skopeo, umoci, curl, npm cache and PostgreSQL clients.
set -euo pipefail
[[ "$TEST_DATABASE_URL" == postgresql://*@127.0.0.1:*/* || "$TEST_DATABASE_URL" == postgresql://127.0.0.1:*/* ]]
echo '2d4351ee8806a5a7cf22f631e2b93a2fed401cce26fd8a35fed4a20c9dcd20f6  Dockerfile' | sha256sum -c -
work=$(mktemp -d)
name=container_$(node -p "crypto.randomUUID().replaceAll('-','')")
createdb --maintenance-db="$TEST_DATABASE_URL" "$name"
function cleanup(){
 if [[ -n ${pid:-} ]]; then kill "$pid" 2>/dev/null || true;wait "$pid" || true;fi
 dropdb --maintenance-db="$TEST_DATABASE_URL" "$name"
 rm -rf "$work"
}
trap cleanup EXIT
image="$work/oci"
if [[ -n ${NODE_OCI:-} ]]; then
 skopeo copy "oci:$NODE_OCI:base" "oci:$image:base"
else
 skopeo copy docker://docker.io/library/node:24-bookworm-slim "oci:$image:base"
fi
umoci unpack --rootless --image "$image:base" "$work/build"
root="$work/build/rootfs"
mkdir -p "$root/app" "$root/root/.npm"
cp -r "$(npm config get cache)/_cacache" "$root/root/.npm/"
cp package.json package-lock.json "$root/app"
env -i PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin HOME=/root npm_config_offline=true unshare -Ur chroot "$root" /bin/sh -c 'cd /app && npm ci --omit=dev --no-audit --no-fund'
rm -rf "$root/root/.npm"
cp -r migrations src "$root/app/"
rm "$root/app/src/seed-demo.ts"
umoci repack --image "$image:medstock" "$work/build"
umoci config --image "$image:medstock" --config.workingdir=/app --config.user=node --config.env=NODE_ENV=production --config.env=PORT=8080 --config.exposedports=8080/tcp --config.cmd=node --config.cmd=src/main.ts
umoci unpack --rootless --image "$image:medstock" "$work/run"
node -e 'const p=require(process.argv[1]).process; console.log(p.user,p.cwd,p.args,p.env.filter(s=>/^(NODE_ENV|NODE_VERSION|PORT)=/.test(s)))' "$work/run/config.json"
url=$(node -e "const url=new URL(process.env.TEST_DATABASE_URL);url.pathname='/'+process.argv[1];console.log(url.href)" "$name")
for attempt in 1 2; do
 env -i PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin HOME=/home/node DATABASE_URL="$url" NODE_ENV=production PORT=8080 OWNER_PHONE=9000000017 OWNER_PASSWORD="$(node -p 'crypto.randomUUID()')" unshare --map-user=1000 --map-group=1000 --keep-caps chroot "$work/run/rootfs" /bin/sh -c 'id; cd /app && exec docker-entrypoint.sh node src/main.ts' &
 pid=$!
 for i in {1..50}; do
  kill -0 "$pid"
  if curl -fs http://127.0.0.1:8080/health > "$work/health";then break;fi
  sleep 0.2
 done
 grep -q '"ok":true' "$work/health"
 echo "PASS image entrypoint and health attempt $attempt"
 kill -TERM "$pid";wait "$pid";unset pid
done
[[ $(psql "$url" -Atc 'SELECT count(*) FROM staff') == 1 ]]
echo 'PASS one owner persisted across restart'
