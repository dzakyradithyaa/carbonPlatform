"""Bounded, short-lived source-ID selections for paged point-cloud previews.

No point coordinates, full-source memberships, or authorization decisions are
cached. Separate keys can compute concurrently; identical requests share work.
"""
from collections import OrderedDict
from concurrent.futures import Future
from dataclasses import dataclass
from pathlib import Path
from threading import Lock
from time import monotonic
from typing import Callable, Hashable, Iterable

import numpy as np


@dataclass(frozen=True)
class PreviewSelection:
    matched_count: int
    indices: np.ndarray


def file_signature(path: Path) -> tuple:
    """Include identity and modification metadata, including missing indexes."""
    path = path.resolve()
    try:
        stat = path.stat()
        return str(path), stat.st_size, stat.st_mtime_ns
    except FileNotFoundError:
        return str(path), None, None


def sample_matching_blocks(blocks: Callable[[], Iterable[np.ndarray]], budget: int) -> PreviewSelection:
    """Two chunked passes, allocating IDs only for the bounded display budget."""
    count = sum(len(block) for block in blocks())
    targets = np.linspace(0, count - 1, min(count, budget), dtype=np.int64) if count else np.empty(0, dtype=np.int64)
    selected = np.empty(len(targets), dtype=np.int64)
    seen = 0
    if len(targets):
        for block in blocks():
            end = seen + len(block)
            left, right = np.searchsorted(targets, [seen, end])
            selected[left:right] = block[targets[left:right] - seen]
            seen = end
            if seen > targets[-1]:
                break
    selected.flags.writeable = False
    return PreviewSelection(count, selected)


class PreviewSelectionCache:
    def __init__(self, max_entries=8, max_bytes=32 * 1024 * 1024, ttl_seconds=60, clock=monotonic):
        self.max_entries = max_entries
        self.max_bytes = max_bytes
        self.ttl_seconds = ttl_seconds
        self.clock = clock
        self._entries = OrderedDict()
        self._inflight: dict[Hashable, Future] = {}
        self._bytes = 0
        self._lock = Lock()

    def _expire(self, now):
        for key, (created, value) in list(self._entries.items()):
            if now - created >= self.ttl_seconds:
                self._bytes -= value.indices.nbytes
                del self._entries[key]

    def get_or_compute(self, key: Hashable, build: Callable[[], PreviewSelection]) -> PreviewSelection:
        with self._lock:
            self._expire(self.clock())
            if key in self._entries:
                self._entries.move_to_end(key)
                return self._entries[key][1]
            future = self._inflight.get(key)
            owner = future is None
            if owner:
                future = Future()
                self._inflight[key] = future
        if not owner:
            return future.result()
        try:
            value = build()
            value.indices.flags.writeable = False
            with self._lock:
                self._expire(self.clock())
                if value.indices.nbytes <= self.max_bytes and self.max_entries > 0:
                    while self._entries and (len(self._entries) >= self.max_entries or self._bytes + value.indices.nbytes > self.max_bytes):
                        _, (_, old) = self._entries.popitem(last=False)
                        self._bytes -= old.indices.nbytes
                    self._entries[key] = (self.clock(), value)
                    self._bytes += value.indices.nbytes
                del self._inflight[key]
            future.set_result(value)
            return value
        except BaseException as exc:
            with self._lock:
                self._inflight.pop(key, None)
            future.set_exception(exc)
            raise


preview_selection_cache = PreviewSelectionCache()
