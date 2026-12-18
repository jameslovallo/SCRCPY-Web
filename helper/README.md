# App helper

`AppHelper.java` is the on-device helper used by the installed-apps accordion.
It runs through `app_process` as the shell user and uses `PackageManager` to
read app labels and launcher icons.

Commands:

- `apps` prints `package<TAB>system(0|1)<TAB>label` for each app with a
  launcher entry. System apps with a launcher entry, such as Settings and
  Chrome, are included.
- `icon <package> [size]` writes a PNG launcher icon to stdout.

Build `public/adb-app-helper.dex` with the Android SDK:

```bash
ANDROID_HOME=/path/to/android-sdk bash helper/build.sh
```

The script uses `javac` and `d8` from the Android SDK build-tools. Set
`ANDROID_JAR` or `D8` to override the detected paths.
