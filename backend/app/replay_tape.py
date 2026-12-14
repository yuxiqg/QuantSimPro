"""Seekable replay history. The first zlib stream remains a complete legacy tape.

Full flushes reset the DEFLATE dictionary between blocks. Old versions stop at
the end of the stream. New readers use a compressed directory after it, plus
a checksum over both parts (random reads bypass zlib's whole-stream checksum).
"""
import json
import struct
import zlib
from bisect import bisect_left, bisect_right

from pydantic_core import to_json

_BLOCK = 256
# On-disk checksum granularity, independent of SQLite's database page size.
_PAGE = 1024
_CRC = struct.Struct("<I")
_MAGIC = b"QSTAPE01"
_FOOTER = struct.Struct("<II8s")


def indexed(blob):
    return blob[-len(_MAGIC):] == _MAGIC


def pack(tape):
    # Matches in OHLCV data are mostly local. A 2 KiB dictionary also costs
    # less to reset at each seek point than the default 32 KiB dictionary.
    compressor = zlib.compressobj(level=5, wbits=11, memLevel=7)
    out = bytearray()
    directory = {}

    def write(data):
        out.extend(compressor.compress(data))
        out.extend(compressor.flush(zlib.Z_FULL_FLUSH))

    def array(values):
        # Each independently readable run contains comma-separated JSON items.
        offsets = [len(out)]
        for start in range(0, len(values), _BLOCK):
            write((b"," if start else b"") + to_json(values[start:start + _BLOCK])[1:-1])
            offsets.append(len(out))
        return offsets

    write(b'{"series":{')
    for symbol, series in tape["series"].items():
        times = series["times"]
        if len(times) != len(series["bars"]):
            raise ValueError("Mismatched replay history")
        write((b"," if directory else b"") + to_json(symbol) + b":")
        meta = len(out)
        write(to_json({k: v for k, v in series.items() if k not in ("times", "bars")})[:-1])
        end_meta = len(out)
        write(b',"times":[')
        dates = array(times)
        write(b'],"bars":[')
        prices = array(series["bars"])
        write(b"]}")
        directory[symbol] = [meta, end_meta, times[::_BLOCK], dates, prices]
    write(b'},"times":')
    clock = len(out)
    write(to_json(tape["times"]))
    end_clock = len(out)
    out.extend(compressor.compress(b"}"))
    out.extend(compressor.flush())
    # Older readers stop at the end of the compressed directory. Append a
    # page checksum table and protect both directory and table with a CRC.
    index = bytearray(zlib.compress(to_json([clock, end_clock, directory])))
    with memoryview(out) as data:
        for pos in range(0, len(data), _PAGE):
            index.extend(_CRC.pack(zlib.crc32(data[pos:pos + _PAGE])))
    index.extend(_CRC.pack(zlib.crc32(index)))
    out.extend(index)
    out.extend(_FOOTER.pack(len(index), zlib.crc32(out), _MAGIC))
    return bytes(out)


def _directory(blob):
    """Accept either a full in-memory tape or a seekable SQLite BLOB."""
    end = len(blob) - _FOOTER.size
    size, checksum, magic = _FOOTER.unpack(blob[end:])
    if magic != _MAGIC or not 0 < size < end:
        raise ValueError("Damaged replay history")
    boundary = end - size
    index = blob[boundary:end]
    decoder = zlib.decompressobj()
    directory = json.loads(decoder.decompress(index))
    checks = decoder.unused_data
    if not decoder.eof:
        raise ValueError("Incomplete replay directory")
    if not checks or isinstance(blob, (bytes, bytearray, memoryview)):
        # P2 has only a whole-file checksum. Full snapshots still verify it.
        data = memoryview(blob if isinstance(blob, (bytes, bytearray, memoryview)) else blob[:])
        if zlib.crc32(data[:end]) != checksum:
            raise ValueError("Damaged replay history")
        return directory, lambda lo, hi: data[lo:hi]

    pages = (boundary + _PAGE - 1) // _PAGE
    if (len(checks) != (pages + 1) * _CRC.size
            or zlib.crc32(index[:-_CRC.size]) != _CRC.unpack_from(checks, -_CRC.size)[0]):
        raise ValueError("Damaged replay directory")

    def checked(lo, hi):
        if not 0 <= lo < hi <= boundary:
            raise ValueError("Invalid replay offset")
        base = lo // _PAGE * _PAGE
        stop = min(boundary, (hi + _PAGE - 1) // _PAGE * _PAGE)
        data = memoryview(blob[base:stop])
        for pos in range(0, len(data), _PAGE):
            expected = _CRC.unpack_from(checks, (base + pos) // _PAGE * _CRC.size)[0]
            if zlib.crc32(data[pos:pos + _PAGE]) != expected:
                raise ValueError("Damaged replay history")
        return data[lo - base:hi - base]

    return directory, checked


def read(blob, clock, *, step=False, limit=1500, symbol=None, session_start=None, include_timeline=True):
    """Read only the price blocks needed by the target clock and visible window."""
    (start, end, entries), block = _directory(blob)

    def fragment(lo, hi):
        return zlib.decompressobj(-zlib.MAX_WBITS).decompress(block(lo, hi))

    def items(offsets, first, last):
        raw = fragment(offsets[first], offsets[last + 1])
        return json.loads(b"[" + raw.lstrip(b",") + b"]")

    def prices_in_window(offsets, first, last, skip, end, total):
        raw = fragment(offsets[first], offsets[last + 1]).lstrip(b",")
        # Each block is compact JSON of flat numeric OHLCV rows. Slice at
        # row boundaries before allocating potentially thousands of values.
        if end - skip > _BLOCK:
            return json.loads(b"[" + raw + b"]")[skip:end]
        if skip or end < total:
            rows = raw[1:-1].split(b"],[")
            if len(rows) != total:
                raise ValueError("Mismatched replay history")
            raw = b"[" + b"],[".join(rows[skip:end]) + b"]"
        return json.loads(b"[" + raw + b"]")

    # Charts and catalogs only need per-symbol timestamps. Actions also
    # need the global clock to determine the next tick and completion.
    timeline = json.loads(fragment(start, end)) if step or include_timeline else []
    if step:
        i = bisect_right(timeline, clock)
        if i < len(timeline):
            clock = timeline[i]

    result = {}
    for key, (lo, hi, starts, dates, prices) in entries.items():
        if symbol is not None and key != symbol:
            continue
        series = result[key] = json.loads(fragment(lo, hi) + b"}")
        last = bisect_right(starts, clock) - 1
        if last < 0:
            series.update(times=[], bars=[])
            continue
        tail = items(dates, last, last)
        visible = bisect_right(tail, clock)
        missing = max(0, limit - visible) if limit is not None else None
        first = 0 if missing is None else max(0, last - (missing + _BLOCK - 1) // _BLOCK)
        if session_start:
            # Include the preceding close even after a holiday or a halt.
            midnight = session_start(key, tail[visible - 1])
            first = min(first, max(0, bisect_left(starts, midnight) - 1))
        previous = items(dates, first, last - 1) if first < last else []
        times = previous + tail
        stop = len(previous) + visible
        skip = max(0, stop - limit) if limit else 0
        if session_start:
            skip = min(skip, max(0, bisect_left(times, midnight) - 1))
        series.update(times=times[skip:stop],
                      bars=prices_in_window(prices, first, last, skip, stop, len(times)))
    return {"times": timeline, "series": result}
