#!/bin/sh
set -e
rm -rf dist
for d in admin partner rider; do
  mkdir -p dist/$d
  cp -r $d/. dist/$d/
  cp -r assets dist/$d/assets
done
echo "built: $(ls dist | tr '\n' ' ')"
