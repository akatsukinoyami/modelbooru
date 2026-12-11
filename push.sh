#!/bin/sh
# Copies the project to the server and rebuilds the containers.
# Usage: ./push.sh            (HOST=other ./push.sh for another ssh host alias, DIR=... for another folder)
set -eu
HOST="${HOST:-asuka}"
DIR="${DIR:-/volume1/configs/modelbooru}"
cd "$(dirname "$0")"

git push

# the server has no rsync: send a tar stream over ssh.
# data/ (database, aria2 session), models/ and .env (ARIA2_SECRET, tokens, MODELS_DIR) live on the server: never overwrite or delete them

ssh "$HOST" "mkdir -p '$DIR' && find '$DIR' -mindepth 1 -maxdepth 1 ! -name data ! -name models ! -name .env -exec rm -rf {} +"

# top-level names, not ".": the target dir belongs to root, tar may not chmod it

FILES=$(ls -A | grep -vxE 'data|models|\.env|\.git|node_modules|\.svelte-kit|build|\.DS_Store')

# shellcheck disable=SC2086 # names have no spaces

COPYFILE_DISABLE=1 tar -cz --no-xattrs --no-mac-metadata --no-fflags --exclude .DS_Store $FILES \
  | ssh "$HOST" "tar -xzm --no-same-owner -C '$DIR'"
# non-login ssh on Synology has no /usr/local/bin in PATH
ssh "$HOST" "export PATH=/usr/local/bin:\$PATH && cd '$DIR' && docker-compose up -d --build"
