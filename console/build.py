# Build the single-file console: python3 build.py  ->  console/index.html
import os, pathlib
here = pathlib.Path(__file__).parent
src = (here/'src/console.src.html').read_text()
parts = {'THREE': 'vendor/three.min.js', 'SHOP': 'src/route.js', 'FX': 'src/fx.js', 'UI2': 'src/ui2.js', 'API': 'src/api-adapter.js'}
for k, f in parts.items():
    tag = '<script>/*%s*/</script>' % k
    assert tag in src, tag
    src = src.replace(tag, '<script>' + (here/f).read_text() + '</script>')
(here/'index.html').write_text(src)
print('built console/index.html', len(src)//1024, 'KB')
