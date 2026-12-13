#!/bin/sh
# Xcode Cloud runs this after it downloads the code. It builds the app's
# screens and links the Capacitor packages that Xcode expects to find in
# node_modules (the same thing `npm run app:sync` does on a Mac).
set -e
brew install node
cd "$CI_PRIMARY_REPOSITORY_PATH"
npm ci
npm run app:sync
