from __future__ import annotations

import hashlib
import secrets
import struct

from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305

_MASK = 0xFFFFFFFF


def _rotl(value: int, bits: int) -> int:
    return ((value << bits) | (value >> (32 - bits))) & _MASK


def _quarter(state: list[int], a: int, b: int, c: int, d: int) -> None:
    state[a] = (state[a] + state[b]) & _MASK
    state[d] = _rotl(state[d] ^ state[a], 16)
    state[c] = (state[c] + state[d]) & _MASK
    state[b] = _rotl(state[b] ^ state[c], 12)
    state[a] = (state[a] + state[b]) & _MASK
    state[d] = _rotl(state[d] ^ state[a], 8)
    state[c] = (state[c] + state[d]) & _MASK
    state[b] = _rotl(state[b] ^ state[c], 7)


def _hchacha20(key: bytes, nonce: bytes) -> bytes:
    state = [0x61707865, 0x3320646E, 0x79622D32, 0x6B206574]
    state += list(struct.unpack("<8I", key))
    state += list(struct.unpack("<4I", nonce))
    working = list(state)
    for _ in range(10):
        _quarter(working, 0, 4, 8, 12)
        _quarter(working, 1, 5, 9, 13)
        _quarter(working, 2, 6, 10, 14)
        _quarter(working, 3, 7, 11, 15)
        _quarter(working, 0, 5, 10, 15)
        _quarter(working, 1, 6, 11, 12)
        _quarter(working, 2, 7, 8, 13)
        _quarter(working, 3, 4, 9, 14)
    return struct.pack("<8I", working[0], working[1], working[2], working[3], working[12], working[13], working[14], working[15])


def _xkey(secret: str) -> bytes:
    return hashlib.sha256(secret.encode("utf-8")).digest()


def seal(secret: str, data: bytes) -> bytes:
    nonce = secrets.token_bytes(24)
    subkey = _hchacha20(_xkey(secret), nonce[:16])
    box = ChaCha20Poly1305(subkey)
    return nonce + box.encrypt(b"\x00\x00\x00\x00" + nonce[16:], data, None)


def unseal(secret: str, sealed: bytes) -> bytes:
    subkey = _hchacha20(_xkey(secret), sealed[:16])
    box = ChaCha20Poly1305(subkey)
    return box.decrypt(b"\x00\x00\x00\x00" + sealed[16:24], sealed[24:], None)
