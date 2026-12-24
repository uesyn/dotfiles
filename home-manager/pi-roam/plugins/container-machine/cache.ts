// Run in the container as the selected user. The digest is a positional argument,
// never shell source. Never trust a pre-existing shared or symlinked cache.
export const cacheScript = `
set -eu
umask 077
uid=$(id -u)
private_dir() {
  [ ! -L "$1" ] && mkdir -p "$1" 2>/dev/null &&
    [ -d "$1" ] && [ -w "$1" ] && [ -x "$1" ] &&
    [ "$(stat -c '%u:%a' "$1")" = "$uid:700" ]
}
home_cache() {
  case "\${HOME:-}" in /|''|[!/]*) return 1;; esac
  [ -d "$HOME" ] && [ ! -L "$HOME/.cache" ] &&
    private_dir "$HOME/.cache/pi-roam" && private_dir "$HOME/.cache/pi-roam/bin"
}
if home_cache; then
  dir="$HOME/.cache/pi-roam/bin"
else
  dir="/tmp/pi-roam-cache-$uid"
  private_dir "$dir" || { echo 'Cannot create a private pi-env cache (mode 700)' >&2; exit 1; }
fi
if command -v sha256sum >/dev/null 2>&1; then
  digest() { sha256sum < "$1"; }
elif command -v shasum >/dev/null 2>&1; then
  digest() { shasum -a 256 < "$1"; }
elif command -v openssl >/dev/null 2>&1; then
  digest() { openssl dgst -sha256 -r < "$1"; }
else
  echo 'pi-env verification requires sha256sum, shasum or openssl' >&2
  exit 1
fi
expected=$1
file="$dir/pi-env-$expected"
shift
matches() {
  [ ! -L "$1" ] && [ -f "$1" ] && actual=$(digest "$1") && [ "\${actual%% *}" = "$expected" ]
}
ready() {
  matches "$file" && [ "$(stat -c '%u:%a' "$file")" = "$uid:700" ]
}
case "$1" in
  check)
    if ready; then echo present; else echo missing; fi ;;
  upload)
    tmp=$(mktemp "$dir/.upload.XXXXXXXX")
    trap 'rm -f "$tmp"' EXIT
    cat > "$tmp"
    matches "$tmp" || { echo 'pi-env upload failed SHA-256 verification' >&2; exit 1; }
    chmod 700 "$tmp"
    mv -fT "$tmp" "$file" ;;
  launch)
    shift
    ready || { echo 'pi-env cache changed before launch' >&2; exit 1; }
    exec "$file" "$@" ;;
  *) exit 1 ;;
esac
`;
