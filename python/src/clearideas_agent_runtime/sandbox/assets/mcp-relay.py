"""Pass bounded local requests between a sandbox-accessible Unix socket and host stdio."""

from concurrent.futures import ThreadPoolExecutor
import itertools
import os
from queue import SimpleQueue
import socket
import sys
import threading

MAX_REQUEST = 128 * 1024
MAX_RESPONSE = 8 * 1024 * 1024
MAX_ID = 16
path = sys.argv[1]
maximum = int(sys.argv[2])
incoming, outgoing = sys.stdin.buffer, sys.stdout.buffer
stopping = threading.Event()
slots = threading.BoundedSemaphore(maximum)
responses = {}
responses_lock = threading.Lock()
output_lock = threading.Lock()


def relay(connection, request_id):
    try:
        with connection:
            connection.settimeout(2)
            with connection.makefile("rb") as client:
                frame = client.readline(MAX_REQUEST + 1)
            if not frame.endswith(b"\n") or len(frame) > MAX_REQUEST:
                return
            reply = SimpleQueue()
            with responses_lock:
                if stopping.is_set():
                    return
                responses[request_id] = reply
            with output_lock:
                outgoing.write(request_id + b"\t" + frame)
                outgoing.flush()
            response = reply.get()
            if response is not None:
                connection.sendall(response)
    except OSError:
        # An abandoned client must not stop other callers.
        pass
    finally:
        with responses_lock:
            responses.pop(request_id, None)
        slots.release()


def accept_clients(listener, workers):
    request_ids = itertools.count(1)
    while not stopping.is_set():
        if not slots.acquire(timeout=0.1):
            continue
        try:
            connection, _ = listener.accept()
        except TimeoutError:
            slots.release()
            continue
        workers.submit(relay, connection, str(next(request_ids)).encode("ascii"))


with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener:
    os.umask(0o077)
    listener.bind(path)
    try:
        listener.listen(32)
        listener.settimeout(0.1)
        outgoing.write(b'{"ready":true}\n')
        outgoing.flush()
        with ThreadPoolExecutor(max_workers=maximum) as workers:
            acceptor = threading.Thread(target=accept_clients, args=(listener, workers))
            acceptor.start()
            try:
                while True:
                    frame = incoming.readline(MAX_ID + 1 + MAX_RESPONSE + 1)
                    request_id, delimiter, response = frame.partition(b"\t")
                    if not delimiter or not response.endswith(b"\n") or len(response) > MAX_RESPONSE:
                        break
                    with responses_lock:
                        reply = responses.pop(request_id, None)
                    if reply is not None:
                        reply.put(response)
            finally:
                stopping.set()
                with responses_lock:
                    for reply in responses.values():
                        reply.put(None)
                acceptor.join()
    finally:
        os.unlink(path)
