#!/usr/bin/env python3
"""Resolve the current generated-data commit once, then build immutable inputs."""
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


def build_command(ref):
    """Return the production Pages build command for one immutable input ref."""
    return [
        sys.executable,
        str(ROOT / 'build_static.py'),
        '--data-ref',
        ref,
        '--include-private',
    ]

def resolve_ref():
    directory = os.environ.get('UAS_RELEASE_DIR')
    if not directory:
        raise ValueError('Set UAS_RELEASE_DIR to a private UAS-Forge checkout')
    os.environ['UAS_RELEASE_DIR'] = str(Path(directory).resolve())
    ref = subprocess.check_output(['git','-C',directory,'rev-parse','HEAD'], text=True).strip()
    if not re.fullmatch(r'[a-f0-9]{40}', ref) or os.environ.get('UAS_RELEASE_REF',ref) != ref:
        raise ValueError('Expected the requested immutable UAS-Forge commit')
    return ref

if __name__ == '__main__':
    ref = resolve_ref()
    print(f'Building public and gated private inputs from UAS-Forge commit {ref}', flush=True)
    subprocess.run(build_command(ref), cwd=ROOT, check=True)
