## Fixed

**Ollama on the phone said your API key was rejected, whatever key you used.** The Android app didn't say which app it was when it called Ollama Cloud, and ollama.com turns such calls away before it looks at the key. The phone now says it's Studywise, so your key is checked properly, and the model list in Settings → AI loads too. If you saw "Ollama rejected the API key" on the phone, update, then press **Test it** again. You don't need to change your key.

If ollama.com (or a proxy in front of your own server) ever turns a request away like that again, Studywise now says so, instead of blaming your key.

## Download

Windows: if you have 1.8.3 or later, Studywise offers this update by itself: it downloads in the background and installs when you restart. Otherwise, download `Studywise-Courses-Setup.exe` and run it. If Windows warns you, click More info, then Run anyway.

Android: if you have 1.20.0 or later, Studywise offers this update by itself. It uses the same signing key, so you don't need to reinstall. Otherwise, download `Studywise-android.apk` and open it.

There's no Mac download in this release; it follows in a later one.

Your courses, decks and progress stay. The app isn't signed.
