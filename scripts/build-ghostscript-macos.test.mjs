import test from 'node:test';
import assert from 'node:assert/strict';
import { foreignLibraries } from './build-ghostscript-macos.mjs';

test('accepts macOS libraries and reports Homebrew, MacPorts and relative ones', () => {
  const system = `/tmp/gs:
\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)
\t/System/Library/Frameworks/CoreFoundation.framework/Versions/A/CoreFoundation (compatibility version 150.0.0, current version 3000.0.0)
`;
  assert.deepEqual(foreignLibraries(system), []);
  assert.deepEqual(foreignLibraries(`${system}\t/usr/local/opt/libpng/lib/libpng16.16.dylib (compatibility version 59.0.0, current version 59.0.0)
\t/opt/local/lib/libz.1.dylib (compatibility version 1.0.0, current version 1.3.1)
\t@rpath/libidn.12.dylib (compatibility version 1.0.0, current version 1.0.0)
`), ['/usr/local/opt/libpng/lib/libpng16.16.dylib', '/opt/local/lib/libz.1.dylib', '@rpath/libidn.12.dylib']);
});
