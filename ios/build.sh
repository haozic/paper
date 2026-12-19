#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p ios/build
xcrun swiftc ios/App/Library.swift ios/App/Paragraph.swift ios/App/Records.swift ios/App/Archive.swift ios/App/SearchIndex.swift ios/Tests/main.swift -o ios/build/check
ios/build/check
cd ios
sips -z 1024 1024 Logo.png --out App/Assets.xcassets/AppIcon.appiconset/Icon.png
xcodegen generate
xcodebuild -project Zhigeng.xcodeproj -scheme Zhigeng -configuration Release \
  -destination 'generic/platform=iOS' -derivedDataPath build/DerivedData \
  OTHER_SWIFT_FLAGS="-Xfrontend -warn-long-expression-type-checking=1000" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CURRENT_PROJECT_VERSION="${GITHUB_RUN_NUMBER:-1}" build
cd build
mkdir -p Payload
ditto DerivedData/Build/Products/Release-iphoneos/Zhigeng.app Payload/Zhigeng.app
app=Payload/Zhigeng.app
plutil -lint "$app/Info.plist"
test "$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")" = cn.zhouhao.paper.zhigeng
test -s "$app/Assets.car"
test "$(plutil -extract UIBackgroundModes.0 raw "$app/Info.plist")" = audio
for font in sans.otf serif.otf round.ttf kai.ttf; do
  test -s "$app/$font"
  test -s "$app/${font%.*}-OFL.txt"
done
xcrun lipo "$app/Zhigeng" -verify_arch arm64
ditto -c -k --keepParent Payload Zhigeng-unsigned.ipa
unzip -tq Zhigeng-unsigned.ipa
shasum -a 256 Zhigeng-unsigned.ipa > SHA256.txt
