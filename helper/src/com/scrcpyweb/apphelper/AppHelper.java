package com.scrcpyweb.apphelper;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.os.Looper;

import java.io.ByteArrayOutputStream;
import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * On-device helper for Scrcpy Web.
 *
 * Runs through app_process as the shell user. The shell cannot read app labels
 * or launcher icons through pm, so this helper asks PackageManager directly.
 *
 * Commands:
 *   apps                 Print "package<TAB>system(0|1)<TAB>label" per launchable app.
 *   icon <package> [px]  Write a PNG launcher icon to stdout.
 */
public final class AppHelper {
    private static final int DEFAULT_ICON_SIZE = 128;
    private static final int MAX_ICON_SIZE = 512;
    private static final String CATEGORY_LEANBACK_LAUNCHER =
            "android.intent.category.LEANBACK_LAUNCHER";

    private AppHelper() {
    }

    public static void main(String[] args) {
        try {
            if (args.length == 0) {
                usage();
                System.exit(2);
            }

            String command = args[0];
            if ("apps".equals(command)) {
                listApps();
                System.exit(0);
            } else if ("icon".equals(command)) {
                if (args.length < 2) {
                    usage();
                    System.exit(2);
                }
                int size = args.length >= 3 ? parseIconSize(args[2]) : DEFAULT_ICON_SIZE;
                writeIcon(args[1], size);
                System.exit(0);
            } else {
                usage();
                System.exit(2);
            }
        } catch (Throwable error) {
            System.err.println("AppHelper error: " + describe(error));
            System.exit(1);
        }
    }

    private static void usage() {
        System.err.println("Usage: AppHelper apps | AppHelper icon <package> [size]");
    }

    private static int parseIconSize(String raw) {
        int size;
        try {
            size = Integer.parseInt(raw);
        } catch (NumberFormatException error) {
            throw new IllegalArgumentException("Invalid icon size: " + raw);
        }
        if (size < 16 || size > MAX_ICON_SIZE) {
            throw new IllegalArgumentException("Icon size must be 16.." + MAX_ICON_SIZE);
        }
        return size;
    }

    private static String describe(Throwable error) {
        StringBuilder message = new StringBuilder();
        Throwable current = error;
        while (current != null) {
            if (message.length() > 0) {
                message.append(" <- ");
            }
            message.append(current.getClass().getSimpleName());
            if (current.getMessage() != null) {
                message.append(": ").append(current.getMessage());
            }
            Throwable next = current.getCause();
            if (next == current) {
                break;
            }
            current = next;
        }
        return message.toString();
    }

    private static Context createContext() throws Exception {
        if (Looper.getMainLooper() == null) {
            Looper.prepareMainLooper();
        }
        Class<?> activityThreadClass = Class.forName("android.app.ActivityThread");
        Object activityThread = activityThreadClass.getMethod("systemMain").invoke(null);
        Context context = (Context) activityThreadClass
                .getMethod("getSystemContext")
                .invoke(activityThread);
        if (context == null) {
            context = (Context) activityThreadClass
                    .getMethod("getSystemUiContext")
                    .invoke(activityThread);
        }
        if (context == null) {
            throw new IllegalStateException("Could not get a system context.");
        }
        return context;
    }

    private static void listApps() throws Exception {
        Context context = createContext();
        PackageManager packageManager = context.getPackageManager();

        List<ResolveInfo> activities = new ArrayList<ResolveInfo>();
        Intent launcher = new Intent(Intent.ACTION_MAIN);
        launcher.addCategory(Intent.CATEGORY_LAUNCHER);
        activities.addAll(packageManager.queryIntentActivities(launcher, 0));

        Intent leanback = new Intent(Intent.ACTION_MAIN);
        leanback.addCategory(CATEGORY_LEANBACK_LAUNCHER);
        activities.addAll(packageManager.queryIntentActivities(leanback, 0));

        List<AppEntry> apps = new ArrayList<AppEntry>();
        Set<String> seen = new HashSet<String>();

        for (ResolveInfo resolveInfo : activities) {
            if (resolveInfo == null || resolveInfo.activityInfo == null) {
                continue;
            }
            ApplicationInfo appInfo = resolveInfo.activityInfo.applicationInfo;
            if (appInfo == null) {
                continue;
            }

            String packageName = appInfo.packageName;
            if (packageName == null || packageName.length() == 0 || seen.contains(packageName)) {
                continue;
            }
            seen.add(packageName);

            CharSequence rawLabel = packageManager.getApplicationLabel(appInfo);
            if (rawLabel == null || rawLabel.length() == 0) {
                rawLabel = resolveInfo.loadLabel(packageManager);
            }
            String label = sanitizeLabel(rawLabel == null ? "" : rawLabel.toString());
            if (label.length() == 0) {
                label = packageName;
            }

            boolean system = (appInfo.flags
                    & (ApplicationInfo.FLAG_SYSTEM | ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0;
            apps.add(new AppEntry(packageName, label, system));
        }

        Collections.sort(apps, new Comparator<AppEntry>() {
            @Override
            public int compare(AppEntry left, AppEntry right) {
                int byLabel = left.label.compareToIgnoreCase(right.label);
                if (byLabel != 0) {
                    return byLabel;
                }
                return left.packageName.compareTo(right.packageName);
            }
        });

        StringBuilder output = new StringBuilder();
        for (AppEntry app : apps) {
            output.append(app.packageName)
                    .append('\t')
                    .append(app.system ? '1' : '0')
                    .append('\t')
                    .append(app.label)
                    .append('\n');
        }

        FileOutputStream stdout = new FileOutputStream(FileDescriptor.out);
        stdout.write(output.toString().getBytes("UTF-8"));
        stdout.flush();
    }

    private static String sanitizeLabel(String raw) {
        StringBuilder clean = new StringBuilder(raw.length());
        boolean lastWasSpace = false;
        for (int i = 0; i < raw.length(); i += 1) {
            char c = raw.charAt(i);
            if (c == '\t' || c == '\r' || c == '\n') {
                c = ' ';
            }
            if (c == ' ') {
                if (!lastWasSpace) {
                    clean.append(c);
                }
                lastWasSpace = true;
            } else {
                clean.append(c);
                lastWasSpace = false;
            }
        }
        return clean.toString().trim();
    }

    private static void writeIcon(String packageName, int size) throws Exception {
        Context context = createContext();
        PackageManager packageManager = context.getPackageManager();
        Drawable drawable = packageManager.getApplicationIcon(packageName);

        Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        try {
            Canvas canvas = new Canvas(bitmap);
            drawable.setBounds(0, 0, size, size);
            drawable.draw(canvas);

            ByteArrayOutputStream png = new ByteArrayOutputStream();
            if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, png)) {
                throw new IllegalStateException("Could not encode icon for " + packageName);
            }

            FileOutputStream stdout = new FileOutputStream(FileDescriptor.out);
            stdout.write(png.toByteArray());
            stdout.flush();
        } finally {
            bitmap.recycle();
        }
    }

    private static final class AppEntry {
        final String packageName;
        final String label;
        final boolean system;

        AppEntry(String packageName, String label, boolean system) {
            this.packageName = packageName;
            this.label = label;
            this.system = system;
        }
    }
}
