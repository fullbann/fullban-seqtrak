"""Check that the source in this folder rebuilds to exactly the shipped ../index.html.
Run before every release:  python verify.py   (exit code 1 = the source is out of step with the built page)"""
import os, subprocess, sys, tempfile, hashlib
here = os.path.dirname(os.path.abspath(__file__))
out = os.path.join(tempfile.gettempdir(), 'fb-seqtrak-verify.html')
subprocess.check_call([sys.executable, os.path.join(here, 'build.py'), out])
md = lambda p: hashlib.md5(open(p, 'rb').read()).hexdigest()
shipped = os.path.join(here, '..', 'index.html')
if md(out) == md(shipped): print('OK: src rebuilds to index.html exactly'); sys.exit(0)
print('MISMATCH: src does NOT rebuild to index.html. Do not edit index.html by hand; edit src/ and run build.py.'); sys.exit(1)
