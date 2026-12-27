# Offline Mandarin readings

`table.js` contains the single-character results of the ICU Han-Latin
transliterator (ICU data 72.1, CLDR 42) for 43,997 Han characters. See
[ICU](https://github.com/unicode-org/icu/tree/release-72-1/icu4c)
and the accompanying `LICENSE` for the Unicode copyright and permission notice.

The data has been modified. Tone marks are removed, ü is represented by v,
entries without a Latin reading are omitted, and characters are grouped by
reading. The application separately adjusts some common words and surnames.
These suggestions are editable. They cannot infer every name pronunciation.

To reproduce the groups, run `python vendor/pinyin/build.py` on Windows with
Python 3 and ICU data 72.1. The plugin ships the generated table in its client
bundle. Neither Python nor the operating system's transliterator is required
at runtime. Labels are processed locally.
