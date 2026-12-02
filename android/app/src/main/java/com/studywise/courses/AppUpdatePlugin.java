package com.studywise.courses;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;

/**
 * Downloads a new version of the app, checks it, and opens Android's installer.
 * src/mobile/updater.ts decides when. A download is only kept if its contents
 * match the release, it's this app, it's newer, and it's signed with the same
 * key as the copy that's installed.
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    /** The only place updates come from. GitHub then redirects to its file server, also over https. */
    private static final String RELEASES = "https://github.com/SnakeLuck360GT/studywise-courses/releases/download/";
    private static final long MAX_BYTES = 200L * 1024 * 1024;

    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    private static class Refused extends Exception {

        final String code;

        Refused(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    /** What's installed, and whether a checked download is waiting to be installed. */
    @PluginMethod
    public void info(PluginCall call) {
        worker.execute(() -> {
            try {
                PackageInfo me = installed();
                JSObject out = new JSObject();
                out.put("versionCode", PackageInfoCompat.getLongVersionCode(me));
                out.put("versionName", me.versionName);
                Set<String> keys = signers(me);
                out.put("signer", keys.isEmpty() ? null : keys.iterator().next());
                out.put("canInstall", canInstall());
                File apk = apk();
                if (apk.exists()) {
                    try {
                        out.put("downloaded", check(apk).versionName);
                    } catch (Refused e) {
                        // Already installed, or no good: make room.
                        apk.delete();
                    }
                }
                call.resolve(out);
            } catch (Exception e) {
                call.reject(e.getMessage(), "failed", e);
            }
        });
    }

    /** Download the app at `url` (a release of Studywise) and check it. Sends "progress" events. */
    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url", "");
        String sha256 = call.getString("sha256", "").toLowerCase(Locale.ROOT);
        if (!url.startsWith(RELEASES) || url.contains("..") || !sha256.matches("[0-9a-f]{64}")) {
            call.reject("That isn't a Studywise release.", "refused");
            return;
        }
        worker.execute(() -> {
            File part = new File(folder(), "update.part");
            try {
                fetch(url, part, sha256);
                PackageInfo pkg = check(part);
                File apk = apk();
                apk.delete();
                if (!part.renameTo(apk)) throw new IOException("Couldn't save the update.");
                JSObject out = new JSObject();
                out.put("version", pkg.versionName);
                call.resolve(out);
            } catch (Refused e) {
                call.reject(e.getMessage(), e.code, e);
            } catch (Exception e) {
                call.reject(e.getMessage(), "failed", e);
            } finally {
                part.delete();
            }
        });
    }

    /** Open Android's installer on the download. `needsPermission`: this app isn't allowed to install apps yet. */
    @PluginMethod
    public void install(PluginCall call) {
        worker.execute(() -> {
            try {
                File apk = apk();
                if (!apk.exists()) throw new Refused("missing", "The download isn't there any more.");
                // Checked again: this is the moment that matters.
                check(apk);
                JSObject out = new JSObject();
                boolean allowed = canInstall();
                out.put("needsPermission", !allowed);
                if (allowed) {
                    Context c = getContext();
                    Uri uri = FileProvider.getUriForFile(c, c.getPackageName() + ".fileprovider", apk);
                    Intent i = new Intent(Intent.ACTION_VIEW);
                    i.setDataAndType(uri, "application/vnd.android.package-archive");
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    c.startActivity(i);
                }
                call.resolve(out);
            } catch (Refused e) {
                call.reject(e.getMessage(), e.code, e);
            } catch (Exception e) {
                call.reject(e.getMessage(), "failed", e);
            }
        });
    }

    /** Android's "Install unknown apps" switch for this app. Android may close the app when it's turned on. */
    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        Context c = getContext();
        try {
            Intent i;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + c.getPackageName()));
            } else {
                i = new Intent(Settings.ACTION_SECURITY_SETTINGS);
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("Couldn't open Android's settings.", "failed", e);
        }
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdown();
    }

    // -----------------------------------------------------------------------

    private File folder() {
        File dir = new File(getContext().getCacheDir(), "updates");
        dir.mkdirs();
        return dir;
    }

    private File apk() {
        return new File(folder(), "Studywise.apk");
    }

    private boolean canInstall() {
        // Before Android 8 there was one switch for the whole phone, and the installer asks for it itself.
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getContext().getPackageManager().canRequestPackageInstalls();
    }

    private static int signatureFlags() {
        // Both: on Android 9, only the old one is filled in for a file that isn't installed.
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? PackageManager.GET_SIGNING_CERTIFICATES | PackageManager.GET_SIGNATURES
            : PackageManager.GET_SIGNATURES;
    }

    private PackageInfo installed() throws PackageManager.NameNotFoundException {
        return getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), signatureFlags());
    }

    /** The download's details, if it can replace this app. */
    private PackageInfo check(File file) throws Refused, PackageManager.NameNotFoundException {
        PackageInfo me = installed();
        PackageInfo pkg = getContext().getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(), signatureFlags());
        if (pkg == null) throw new Refused("refused", "The download isn't an app Android can read.");
        if (!me.packageName.equals(pkg.packageName)) throw new Refused("refused", "The download isn't Studywise.");
        if (PackageInfoCompat.getLongVersionCode(pkg) <= PackageInfoCompat.getLongVersionCode(me)) throw new Refused(
            "old",
            "The download isn't newer than this version."
        );
        Set<String> theirs = signers(pkg);
        // If Android won't say who signed it, its installer still checks.
        if (!theirs.isEmpty() && !theirs.equals(signers(me))) throw new Refused("signature", "The download is signed with a different key.");
        return pkg;
    }

    @SuppressWarnings("deprecation")
    private static Set<String> signers(PackageInfo p) {
        Signature[] list = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && p.signingInfo != null) list = p.signingInfo.getApkContentsSigners();
        if (list == null || list.length == 0) list = p.signatures;
        Set<String> out = new HashSet<>();
        if (list == null) return out;
        for (Signature s : list) {
            try {
                out.add(hex(MessageDigest.getInstance("SHA-256").digest(s.toByteArray())));
            } catch (java.security.NoSuchAlgorithmException e) {
                throw new IllegalStateException(e);
            }
        }
        return out;
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format(Locale.ROOT, "%02x", x));
        return s.toString();
    }

    private void fetch(String url, File to, String sha256) throws Exception {
        HttpsURLConnection c = (HttpsURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15_000);
        c.setReadTimeout(30_000);
        c.setRequestProperty("Accept", "application/octet-stream");
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try {
            if (c.getResponseCode() != 200) throw new IOException("GitHub answered " + c.getResponseCode());
            long total = c.getContentLengthLong();
            if (total > MAX_BYTES) throw new IOException("The download is too big.");
            long done = 0;
            int shown = -1;
            byte[] buf = new byte[64 * 1024];
            try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(to)) {
                int n;
                while ((n = in.read(buf)) > 0) {
                    done += n;
                    if (done > MAX_BYTES) throw new IOException("The download is too big.");
                    out.write(buf, 0, n);
                    digest.update(buf, 0, n);
                    int percent = total > 0 ? (int) ((done * 100) / total) : -1;
                    if (percent != shown) {
                        shown = percent;
                        JSObject ev = new JSObject();
                        ev.put("percent", percent);
                        notifyListeners("progress", ev);
                    }
                }
            }
        } finally {
            c.disconnect();
        }
        if (!hex(digest.digest()).equals(sha256)) throw new Refused("damaged", "The download is damaged.");
    }
}
