package com.studywise.courses;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Keeps a file the app made (notes exported as Markdown, a folder as a .zip):
 * in Downloads/Studywise from Android 10, which needs no permission; before
 * that, the share sheet, so you pick where it goes. src/mobile/saveFile.ts calls it.
 */
@CapacitorPlugin(name = "FileSave")
public class FileSavePlugin extends Plugin {

    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("name");
        String mime = call.getString("mime", "application/octet-stream");
        String data = call.getString("base64");
        if (name == null || data == null) {
            call.reject("Nothing to save", "bad");
            return;
        }
        // Just a file name: nothing that leads into another folder.
        String safe = name.replaceAll("[/\\\\:*?\"<>|\\x00-\\x1f]+", "-").trim();
        if (safe.isEmpty() || safe.startsWith(".")) safe = "Studywise export" + safe;
        final String file = safe;
        worker.execute(() -> {
            try {
                byte[] bytes = Base64.decode(data, Base64.DEFAULT);
                JSObject out = new JSObject();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver r = getContext().getContentResolver();
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Downloads.DISPLAY_NAME, file);
                    v.put(MediaStore.Downloads.MIME_TYPE, mime);
                    v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Studywise");
                    v.put(MediaStore.Downloads.IS_PENDING, 1);
                    Uri uri = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    if (uri == null) throw new Exception("Android didn't make room for the file in Downloads.");
                    try (OutputStream os = r.openOutputStream(uri)) {
                        if (os == null) throw new Exception("Couldn't write to Downloads.");
                        os.write(bytes);
                    }
                    v.clear();
                    v.put(MediaStore.Downloads.IS_PENDING, 0);
                    r.update(uri, v, null, null);
                    out.put("where", "downloads");
                } else {
                    Context c = getContext();
                    File dir = new File(c.getCacheDir(), "exports");
                    if (!dir.exists() && !dir.mkdirs()) throw new Exception("Couldn't make room for the file.");
                    File f = new File(dir, file);
                    try (FileOutputStream os = new FileOutputStream(f)) {
                        os.write(bytes);
                    }
                    Uri uri = FileProvider.getUriForFile(c, c.getPackageName() + ".fileprovider", f);
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType(mime);
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.putExtra(Intent.EXTRA_TITLE, file);
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    Intent chooser = Intent.createChooser(send, file);
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    c.startActivity(chooser);
                    out.put("where", "shared");
                }
                call.resolve(out);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Couldn't save the file.", "failed", e);
            }
        });
    }
}
