#!/bin/sh
set -eu

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this script with sudo so it can write /etc/redis/haat-users.acl." >&2
  exit 1
fi
if [ ! -t 0 ]; then
  echo "Run this script from an interactive terminal." >&2
  exit 1
fi

printf "Redis application password: " >&2
trap 'stty echo 2>/dev/null || true' EXIT HUP INT TERM
stty -echo
IFS= read -r password
stty echo
trap - EXIT HUP INT TERM
printf "\n" >&2
if [ -z "$password" ]; then
  echo "A non-empty password is required." >&2
  exit 1
fi

hash=$(printf '%s' "$password" | sha256sum | cut -d ' ' -f 1)
unset password
install -o redis -g redis -m 0640 /dev/null /etc/redis/haat-users.acl
printf 'user default off\nuser haat on #%s ~haat:* +@read +@write +eval +evalsha +script|load +ping +client +hello +info\n' "$hash" > /etc/redis/haat-users.acl
unset hash
echo "Wrote restricted Redis ACL to /etc/redis/haat-users.acl. Restart Redis after installing its config."
