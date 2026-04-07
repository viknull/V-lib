# Patches

## foliate-js.patch

Adds TXT and MD format support to foliate-js by routing these file types
to `foliate-js/text.js` and `foliate-js/markdown.js` respectively.

### How to update foliate-js

1. Replace files in `foliate-js/` with the new version
2. Apply the patch:
   ```
   git apply patches/foliate-js.patch
   ```
3. If the patch fails (conflict in `view.js`), open `foliate-js/view.js`
   and manually add the two `else if` blocks from the patch after the `isFB2` check.
   Then regenerate:
   ```
   git diff -- foliate-js/view.js > patches/foliate-js.patch
   ```

### Custom files (not patched, just added)

- `foliate-js/text.js` — plain text adapter
- `foliate-js/markdown.js` — markdown adapter (uses `marked` npm package)

These files are not part of upstream foliate-js and should be kept as-is after updates.
