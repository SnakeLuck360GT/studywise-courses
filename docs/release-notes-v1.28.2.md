## What's new

**End-of-course tests on the marketplace course page.** A marketplace course now lists its end-of-course tests under **End-of-course tests**, next to the end-of-week ones.

**Whole-course tests go with the course.** A test you wrote on the whole course goes to the course on the marketplace. Anyone can press **Add to my course** to put it in one of their courses, ready to take. **Download missing weeks** and **Download all weeks** bring the course's tests too.

**Week tests go in their weeks.** A test you wrote for particular weeks goes inside each of those weeks you've published. It's listed with them ("for Week 3 · comes with the week") and comes with them when someone adds them. When it lands in your course, it covers your weeks with the same names.

The marketplace needs an update before tests are listed and kept with courses ([studywise-server#2](https://github.com/SnakeLuck360GT/studywise-server/issues/2)). Until then, the app keeps doing what 1.28.1 did: whole-course tests go inside one week you've published, and still come to anyone who adds that week. Once the marketplace is updated, the app notices the next time it opens and moves them to the course. You don't need to do anything.

Uploading tests stays on unless you untick **Upload my end-of-course tests automatically** in Settings → Marketplace. Your goes, scores and progress, and what you wrote a test from, never go up.

## Download

Windows: if you have 1.8.3 or later, Studywise offers this update by itself: it downloads in the background and installs when you restart. Otherwise, download `Studywise-Courses-Setup.exe` and run it. If Windows warns you, click More info, then Run anyway.

Arch Linux: build it with the PKGBUILD in `packaging/arch`.

There's no Mac or Android download in this release yet; they follow. Until then, Macs stay on 1.27.7.

Your courses, decks and progress stay. The app isn't signed.
