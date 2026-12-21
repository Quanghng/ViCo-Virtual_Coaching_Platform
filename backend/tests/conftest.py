from collections import Counter

import pytest


class FakeRedis:
    """Stands in for the rate-limit script only; the real one is tested in tests/integration."""

    def __init__(self):
        self.counts = Counter()

    async def eval(self, script, numkeys, key, window):
        self.counts[key] += 1
        return [self.counts[key], window]


@pytest.fixture
def fake_redis():
    return FakeRedis()
