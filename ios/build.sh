#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p ios/build
xcrun swiftc -O ios/App/Library.swift ios/App/ReadingCache.swift ios/App/Paragraph.swift ios/App/Records.swift ios/App/Archive.swift ios/App/SearchIndex.swift ios/Tests/main.swift -o ios/build/check
ios/build/check
cd ios
# The source has a baked-in white rounded frame. Present a full-bleed square to actool.
sips -c 1200 1200 -s format jpeg -s formatOptions best Logo.png --out build/icon-square.jpg
sips -z 1024 1024 -s format png build/icon-square.jpg --out App/Assets.xcassets/AppIcon.appiconset/Icon.png
sips -z 512 512 -s format png build/icon-square.jpg --out build/Starter/Artwork.png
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
test -s "$app/Starter/Artwork.png"
for source in qs hqwg djyj studytimes; do
  test -s "$app/Starter/$source.json"
  test -s "$app/Starter/$source.jpg"
done
test "$(plutil -extract UIBackgroundModes.0 raw "$app/Info.plist")" = audio
for font in sans.otf serif.otf round.ttf kai.ttf; do
  test -s "$app/$font"
  test -s "$app/${font%.*}-OFL.txt"
done
xcrun lipo "$app/Zhigeng" -verify_arch arm64
ditto -c -k --keepParent Payload Zhigeng-unsigned.ipa
unzip -tq Zhigeng-unsigned.ipa
shasum -a 256 Zhigeng-unsigned.ipa > SHA256.txt
