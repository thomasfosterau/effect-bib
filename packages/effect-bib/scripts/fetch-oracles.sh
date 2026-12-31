#!/bin/sh
# Fetches the test cases the oracle tests read but may not vendor, into the
# git-ignored `.oracles/`, each at a pinned commit. Network.
set -eu
cd "$(dirname "$0")/.."

# fetch <directory> <GitHub repository> <commit> <sparse pattern>...
fetch() {
  directory=".oracles/$1" repository="$2" commit="$3"
  shift 3
  rm -rf "$directory"
  git clone -q --filter=blob:none --no-checkout "https://github.com/$repository.git" "$directory"
  git -C "$directory" sparse-checkout set --no-cone "$@"
  git -C "$directory" checkout -q "$commit"
}

# Pandoc's BibLaTeX cases, for tests/bibtex-oracle.test.ts: GPL.
fetch pandoc jgm/pandoc 66fcaff9258133aa5d2e918abb7b7d5e5c4a39fd \
  "/test/command/biblatex-*.md" "/test/command/bibtex-*.md"
# The CSL test suite and locales, for tests/csl-suite.test.ts: no licence, and CC BY-SA.
fetch csl/test-suite citation-style-language/test-suite 6eefc5b07c6969ab8999e48542acbcc131cba864 \
  "/processor-tests/humans/*.txt"
fetch csl/locales citation-style-language/locales 770274395f4f320ddd2e901a0e015b7892f0ebda \
  "/locales-*.xml"
