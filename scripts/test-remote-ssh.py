#!/usr/bin/env python3
"""Tests the way to another machine for real, against a throwaway SSH server.

Needs OpenSSH's sshd, `npm run host:build` and `cargo build -p fibril`. Uses a
temporary folder, keys and known hosts, and leaves your home folder, your SSH
settings and your services alone.
"""
import json
import os
import pathlib
import pwd
import shutil
import socket
import subprocess
import tempfile
import threading
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
HOST = ROOT / "build" / "host" / "host.mjs"
TARGET = pathlib.Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "target"))
APP = TARGET / "debug" / "fibril"
USER = pwd.getpwuid(os.getuid()).pw_name


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def the_app_answers_ssh(folder, ssh_port):
    """The app itself is SSH_ASKPASS. It must pass the server's fingerprint on."""
    fingerprint = subprocess.check_output(["ssh-keygen", "-lf", str(folder / "host.pub")], text=True).split()[1]
    with socket.socket() as prompts:
        prompts.bind(("127.0.0.1", 0))
        prompts.listen()
        prompts.settimeout(20)
        secret, seen = os.urandom(32).hex(), []

        def answer():
            try:
                stream, _ = prompts.accept()
                with stream:
                    stream.settimeout(10)
                    request = json.loads(stream.makefile("rb").readline(16384))
                    valid = request["secret"] == secret and request["confirm"] and fingerprint in request["prompt"]
                    seen.append(True if valid else {"confirm": request["confirm"], "prompt": request["prompt"], "expected": fingerprint})
                    stream.sendall((json.dumps("yes" if valid else None) + "\n").encode())
            except Exception as error:  # noqa: BLE001
                seen.append(str(error))

        worker = threading.Thread(target=answer, daemon=True)
        worker.start()
        result = subprocess.run(
            ["ssh", "-F", "/dev/null", "-i", str(folder / "client"), "-p", str(ssh_port), "-o", "IdentitiesOnly=yes",
             "-o", "StrictHostKeyChecking=ask", "-o", f"UserKnownHostsFile={folder}/prompt_known_hosts",
             f"{USER}@127.0.0.1", "printf", "askpass-ok"],
            env={**os.environ, "SSH_ASKPASS": str(APP), "SSH_ASKPASS_REQUIRE": "force", "DISPLAY": "fibril:0",
                 "FIBRIL_SSH_ASKPASS_ADDRESS": f"127.0.0.1:{prompts.getsockname()[1]}", "FIBRIL_SSH_ASKPASS_SECRET": secret},
            stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=25)
        worker.join(timeout=1)
        assert seen == [True], seen
        assert result.returncode == 0 and result.stdout == "askpass-ok", result.stderr
    print("The app showed the server's fingerprint and its answer reached ssh.")


def main():
    for file, hint in ((APP, "cargo build -p fibril"), (HOST, "npm run host:build")):
        if not file.is_file():
            raise SystemExit(f"Run `{hint}` first.")
    sshd = shutil.which("sshd") or "/usr/sbin/sshd"
    with tempfile.TemporaryDirectory(prefix="fibril-ssh-") as directory:
        folder = pathlib.Path(directory)
        for key in ("host", "client"):
            subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", str(folder / key)], check=True)
        ssh_port, host_port = free_port(), free_port()
        config = folder / "sshd_config"
        config.write_text(
            f"Port {ssh_port}\nListenAddress 127.0.0.1\nHostKey {folder}/host\nPidFile {folder}/pid\n"
            f"AuthorizedKeysFile {folder}/client.pub\nStrictModes no\nUsePAM no\nPasswordAuthentication no\n"
            "KbdInteractiveAuthentication no\nLogLevel ERROR\n")
        (folder / "known_hosts").write_text(f"[127.0.0.1]:{ssh_port} " + (folder / "host.pub").read_text())
        daemon = subprocess.Popen([sshd, "-D", "-e", "-f", str(config)], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)

        def host(*args):
            return subprocess.check_output(
                [shutil.which("node"), str(HOST), *args, "--data-dir", str(folder / "data"), "--port", str(host_port)],
                text=True, timeout=15)

        try:
            time.sleep(0.3)
            if daemon.poll() is not None:
                raise RuntimeError(daemon.stderr.read().decode())
            the_app_answers_ssh(folder, ssh_port)
            host("start")
            device = json.loads(host("pair", "--name", "Loopback test", "--json"))
            env = {**os.environ, "FIBRIL_TEST_SSH_TARGET": f"{USER}@127.0.0.1", "FIBRIL_TEST_SSH_PORT": str(ssh_port),
                   "FIBRIL_TEST_HOST_PORT": str(host_port), "FIBRIL_TEST_SSH_KEY": str(folder / "client"),
                   "FIBRIL_TEST_KNOWN_HOSTS": str(folder / "known_hosts"), "FIBRIL_TEST_TOKEN": device["token"],
                   "FIBRIL_TEST_ENVIRONMENT": device["environmentId"]}
            subprocess.run(["cargo", "test", "-p", "fibril", "--lib",
                            "remote_ssh::tests::loopback_transport_preserves_host_and_reconnects", "--", "--ignored"],
                           cwd=ROOT, env=env, check=True)
            assert json.loads(host("connection-info"))["port"] == host_port
            print("The host outlived both SSH tunnels.")
        finally:
            if (folder / "data/running.json").exists():
                host("stop")
                for _ in range(50):
                    if not (folder / "data/running.json").exists():
                        break
                    time.sleep(0.1)
            daemon.terminate()
            try:
                daemon.wait(timeout=3)
            except subprocess.TimeoutExpired:
                daemon.kill()
                daemon.wait()


if __name__ == "__main__":
    main()
