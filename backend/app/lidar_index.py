"""Immutable octree index of source point IDs, built with bounded work buffers.

Leaves retain ALL original point IDs. Node samples are display derivatives only.
Coordinates continue to come from the immutable float64 analysis asset.
"""
import hashlib
import json
from pathlib import Path
import numpy as np
from .lidar_io import source_points, apply_transform

BLOCK = 50_000


def file_hash(path):
    result = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            result.update(block)
    return result.hexdigest()


def build_index(analysis, point_count, bounds, directory, progress=lambda value: None, leaf_size=50000):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=False)
    source = source_points(Path(analysis), point_count)
    root = directory / 'r.ids'
    with root.open('xb') as stream:
        for start in range(0, point_count, BLOCK):
            stream.write(np.arange(start, min(point_count, start + BLOCK), dtype='<u8').tobytes())
    nodes, completed = {}, 0
    def partition(name, count, box, depth):
        nonlocal completed
        path = directory / f'{name}.ids'
        ids = np.memmap(path, mode='r', dtype='<u8', shape=(count,))
        sample = np.array(ids[np.linspace(0, count - 1, min(count, 2000), dtype=np.int64)], copy=True)
        sample_path = directory / f'{name}.sample'
        sample_path.write_bytes(sample.tobytes())
        node = {'bounds': box, 'count': count, 'sample_count': len(sample), 'children': []}
        nodes[name] = node
        if count <= leaf_size or depth >= 14 or max(np.asarray(box[3:])-box[:3]) < 1e-6:
            del ids
            node['leaf'] = True
            completed += count
            progress(min(0.99, completed / point_count))
            return
        midpoint = (np.asarray(box[:3])+box[3:]) / 2
        handles = [(directory / f'{name}{i}.ids').open('xb') for i in range(8)]
        sizes = [0] * 8
        lower = [np.full(3, np.inf) for _ in range(8)]
        upper = [np.full(3, -np.inf) for _ in range(8)]
        try:
            for start in range(0, count, BLOCK):
                selected = np.array(ids[start:start+BLOCK], copy=True)
                xyz = source[selected, :3]
                codes = (xyz[:, 0] >= midpoint[0]).astype(np.uint8) + 2*(xyz[:, 1] >= midpoint[1]).astype(np.uint8) + 4*(xyz[:, 2] >= midpoint[2]).astype(np.uint8)
                for i, output in enumerate(handles):
                    mask = codes == i
                    subset = selected[mask]
                    if len(subset):
                        output.write(subset.tobytes())
                        sizes[i] += len(subset)
                        lower[i] = np.minimum(lower[i], xyz[mask].min(axis=0))
                        upper[i] = np.maximum(upper[i], xyz[mask].max(axis=0))
        finally:
            for handle in handles: handle.close()
            del ids
        # These paths are generated within the new derivative directory only.
        path.unlink()
        for i, size in enumerate(sizes):
            child = f'{name}{i}'
            if size:
                node['children'].append(child)
                partition(child, size, [*lower[i].tolist(), *upper[i].tolist()], depth+1)
            else:
                (directory / f'{child}.ids').unlink()
    partition('r', point_count, list(bounds), 0)
    manifest = {'version': 1, 'source_point_count': point_count, 'leaf_size': leaf_size, 'nodes': nodes}
    (directory / 'index.json').write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf-8')
    manifest['files'] = {p.name: file_hash(p) for p in directory.iterdir() if p.is_file()}
    progress(1)
    return manifest


def indexed_blocks(directory, source, crop, matrix, already_applied):
    """Yield only matching source IDs; world bounds remain exact after transform."""
    directory = Path(directory)
    index = json.loads((directory / 'index.json').read_text(encoding='utf-8'))
    corners = np.array([[x,y,z] for x in (crop[0],crop[3]) for y in (crop[1],crop[4]) for z in (crop[2],crop[5])])
    if matrix and not already_applied:
        inverse = np.linalg.inv(np.array(matrix).reshape(4,4)).reshape(-1).tolist()
        corners = apply_transform(corners, inverse)
    local_lo, local_hi = corners.min(axis=0), corners.max(axis=0)
    pending = ['r']
    while pending:
        name = pending.pop()
        node = index['nodes'][name]
        box = node['bounds']
        if np.any(np.asarray(box[:3]) > local_hi) or np.any(np.asarray(box[3:]) < local_lo):
            continue
        if node['children']:
            pending.extend(reversed(node['children']))
            continue
        ids = np.memmap(directory / f'{name}.ids', dtype='<u8', mode='r', shape=(node['count'],))
        for start in range(0, len(ids), BLOCK):
            selected = np.asarray(ids[start:start+BLOCK])
            xyz = apply_transform(source[selected, :3], matrix, already_applied)
            yield selected[np.all((xyz >= crop[:3]) & (xyz <= crop[3:]), axis=1)]
        del ids
