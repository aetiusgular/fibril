# The Mac icon

`AppIcon.icon` is the source, made with Icon Composer. `Assets.car` is compiled
from it and goes into the app, so a build needs no Xcode 26. After a change to
the source, compile again on a Mac, with full paths:

```sh
mkdir -p /tmp/icon/out && cp -R "$PWD/AppIcon.icon" /tmp/icon/Icon.icon
xcrun actool /tmp/icon/Icon.icon --compile /tmp/icon/out \
  --output-partial-info-plist /tmp/icon/out/info.plist \
  --app-icon Icon --include-all-app-icons --target-device mac \
  --minimum-deployment-target 26.0 --platform macosx
cp /tmp/icon/out/Assets.car Assets.car
```

`../icons/icon.icns` is for Macs before macOS 26. Its tile has no outline: with
one, newer versions of macOS put the icon in a gray frame.
