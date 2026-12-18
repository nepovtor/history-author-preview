# Retired Python prototype

Historical local reference only. **Do not install, execute as a service, replace the current webhook with it, or point it at production SQLite.** The active implementation is the PHP-only webhook documented one level up. This prototype's schema, invoice payload format and amount limits are different, so it is not a fallback or migration tool.

If its historical tests are useful, run `python3 -B -m unittest -v` in this directory with fixture-only data. The tests mock Telegram. There is intentionally no deployment procedure for this directory.
