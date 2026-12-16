#!/usr/bin/env bash
# GitHub Pages 산출물을 만든다: 루트=web, admin/=admin-web, 루트 404.html.
# 사용: PAGES_BASE_PATH=/pkpkdupr/ PAGES_SITE_ORIGIN=https://<owner>.github.io bash scripts/pages/assemble.sh [출력 디렉터리]
# PAGES_SITE_ORIGIN은 링크 미리보기(og:url·og:image) 절대 주소의 origin이다. pages.yml이 저장소 owner로 만든다.
# VITE_API_BASE_URL·VITE_SUPABASE_URL·VITE_SUPABASE_ANON_KEY는 호출 환경에서 넘긴다(필수).
# VITE_FUNCTION_REGION은 선택이라 필수 목록에 없고, 비어 있으면 API URL에 리전 파라미터를 붙이지 않는다.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
out_dir="${1:-$repo_root/.pages-dist}"

base_path="${PAGES_BASE_PATH:?PAGES_BASE_PATH가 필요합니다 (예: /pkpkdupr/)}"
base_path="/${base_path#/}"
base_path="${base_path%/}/"

site_origin="${PAGES_SITE_ORIGIN:?PAGES_SITE_ORIGIN이 필요합니다 (예: https://kakaopkpk.github.io)}"
site_origin="$(printf '%s' "${site_origin%/}" | tr '[:upper:]' '[:lower:]')"
site_url="${site_origin}${base_path}"

missing=()
for name in VITE_API_BASE_URL VITE_SUPABASE_URL VITE_SUPABASE_ANON_KEY; do
  if [ -z "${!name:-}" ]; then
    missing+=("$name")
  fi
done
if [ "${#missing[@]}" -gt 0 ]; then
  echo "다음 env가 필요합니다: ${missing[*]}" >&2
  exit 1
fi

cd "$repo_root"
VITE_BASE_PATH="$base_path" VITE_SITE_URL="$site_url" pnpm --filter @pkpkdupr/web build
VITE_BASE_PATH="${base_path}admin/" pnpm --filter @pkpkdupr/admin-web build

rm -rf "$out_dir"
mkdir -p "$out_dir/admin"
cp -R apps/web/dist/. "$out_dir/"
cp -R apps/admin-web/dist/. "$out_dir/admin/"
# 404.html(딥링크 첫 방문)에도 web index.html의 링크 미리보기 태그(og:start~og:end)를 그대로 넣는다.
og_meta="$(awk '/og:start/{f=1} f{print} /og:end/{f=0}' "$out_dir/index.html")"
if [ -z "$og_meta" ]; then
  echo "web index.html에서 링크 미리보기 태그를 찾지 못했습니다" >&2
  exit 1
fi
OG_META="$og_meta" awk '/__OG_META__/{print ENVIRON["OG_META"]; next} {print}' scripts/pages/404.html \
  | sed "s|__PAGES_BASE_PATH__|${base_path}|g" > "$out_dir/404.html"

if grep -q "__SITE_URL__" "$out_dir/index.html" "$out_dir/404.html"; then
  echo "링크 미리보기 주소(__SITE_URL__)가 바뀌지 않았습니다" >&2
  exit 1
fi
# og:image가 가리키는 파일이 산출물에 있어야 한다(이미지 이름 버전을 올려도 index.html 값을 따른다).
og_image_url="$(sed -n 's|.*property="og:image" content="\([^"]*\)".*|\1|p' "$out_dir/index.html")"
og_image_file="${og_image_url#"$site_url"}"
if [ -z "$og_image_url" ] || [ "$og_image_file" = "$og_image_url" ] || [ ! -f "$out_dir/$og_image_file" ]; then
  echo "링크 미리보기 이미지(${og_image_url:-og:image 없음})가 산출물에 없습니다" >&2
  exit 1
fi

echo "Pages 산출물: $out_dir (base $base_path, 사이트 $site_url)"
