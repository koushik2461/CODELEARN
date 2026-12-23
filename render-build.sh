#!/bin/sh
set -eu

publish_dir="_site"
files="index.html style.css script.js api-client.js"

if [ -e "$publish_dir" ] || [ -L "$publish_dir" ]; then
  printf '%s\n' "Refusing to overwrite existing _site directory." >&2
  exit 1
fi

for file in $files; do
  if [ ! -f "$file" ] || [ -L "$file" ]; then
    printf 'Missing or unsafe source file: %s\n' "$file" >&2
    exit 1
  fi
done

mkdir "$publish_dir"
for file in $files; do
  cp "$file" "$publish_dir/$file"
done
