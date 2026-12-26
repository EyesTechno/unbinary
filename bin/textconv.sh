#!/bin/sh
# Git runs this for each side of a diff. If it failed, the whole diff would
# stop, so it always prints something and always succeeds.
here=$(dirname "$0")
node=$(cat "$here/node-path" 2>/dev/null)
[ -x "$node" ] || node=node
"$node" "$here/unbinary.js" textconv -- "$1" 2>/dev/null && exit 0
size=$(($(wc -c < "$1")))
hash=$(git hash-object --no-filters -- "$1")
echo "unbinary could not run. Run its setup again, with Node.js 22.13 or later. $size bytes, git hash $hash"
