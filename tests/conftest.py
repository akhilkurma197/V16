"""Tests use a disk file of their own, never the one of the user."""

import os
import tempfile

os.environ["V16_STORAGE"] = tempfile.mkdtemp(prefix="v16-test-")
