import importlib.util
import io
import os
from pathlib import Path
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('pages_build', Path(__file__).resolve().parents[1]/'tools/build_pages.py')
build=importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)

class PagesBuildTests(unittest.TestCase):
    def test_pin_matches_checkout(self):
        with patch.dict(os.environ, {'UAS_RELEASE_DIR':'here','UAS_RELEASE_REF':'a'*40},clear=True), patch.object(build.subprocess,'check_output',return_value='a'*40) as git:
            self.assertEqual(build.resolve_ref(),'a'*40)
            git.assert_called_once()

    def test_invalid_pin_and_missing_checkout_fail_closed(self):
        for env in ({'UAS_RELEASE_DIR':'here','UAS_RELEASE_REF':'main'}, {'UAS_RELEASE_DIR':'here','UAS_RELEASE_REF':'b'*40}, {}):
            with patch.dict(os.environ,env,clear=True),patch.object(build.subprocess,'check_output',return_value='a'*40), self.assertRaises(ValueError):
                build.resolve_ref()

    def test_production_build_includes_fail_closed_private_export(self):
        ref = 'c' * 40
        command = build.build_command(ref)
        self.assertEqual(command[:2], [build.sys.executable, str(build.ROOT/'build_static.py')])
        self.assertEqual(command[command.index('--data-ref') + 1], ref)
        self.assertIn('--include-private', command)
