#!/usr/bin/env python3
"""One keychain read must raise one dialog, not two.

Uses a throwaway keychain with its own password, and switches keychain dialogs off,
so it never touches the login keychain and never puts anything on screen.

macOS checks an item's ACL, then its partition list (who created it). To observe the
second check alone, the "open" item here has an ACL that admits every app: a read that
still fails was stopped by the partition list, which on a real item is dialog two.
"""
import ctypes
import os
import subprocess
import sys
from ctypes import byref, c_uint32, c_void_p

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "lib"))
import keychain as k  # noqa: E402

APPLE = k.APPLE_PYTHON
PASSWORD = b"throwaway"
k.sec.SecKeychainSetUserInteractionAllowed(ctypes.c_ubyte(0))


def open_keychain(path):
    ref = c_void_p()
    assert k.sec.SecKeychainOpen(path.encode(), byref(ref)) == 0
    return ref


def find(path, service, read=False):
    length, data, item = c_uint32(), c_void_p(), c_void_p()
    name = service.encode()
    st = k.sec.SecKeychainFindGenericPassword(
        open_keychain(path), len(name), name, 4, b"test",
        byref(length) if read else None, byref(data) if read else None, byref(item))
    return k._signed(st), item


def create(path, service, locked):
    access, st = k._empty_access()
    assert st == 0
    if not locked:
        acls = c_void_p()
        k.sec.SecAccessCopyACLList(access, byref(acls))
        for i in range(k.cf.CFArrayGetCount(acls)):
            acl = k.cf.CFArrayGetValueAtIndex(acls, i)
            apps, desc, sel = c_void_p(), c_void_p(), c_uint32()
            k.sec.SecACLCopyContents(acl, byref(apps), byref(desc), byref(sel))
            assert k.sec.SecACLSetContents(acl, None, desc, 0) == 0
    name = service.encode()
    attrs = (k.SecKeychainAttribute * 2)()
    for i, (tag, val) in enumerate(((k.ATTR_SERVICE, name), (k.ATTR_ACCOUNT, b"test"))):
        attrs[i] = k.SecKeychainAttribute(
            tag, len(val), ctypes.cast(ctypes.create_string_buffer(val), c_void_p))
    item = c_void_p()
    return k._signed(k.sec.SecKeychainItemCreateFromContent(
        k.CLASS_GENERIC_PASSWORD, byref(k.SecKeychainAttributeList(2, attrs)), 1, b"x",
        open_keychain(path), access, byref(item)))


def child(python, *args):
    out = subprocess.run([python, os.path.abspath(__file__), *args],
                         capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    return out.stdout.strip()


def main():
    if len(sys.argv) > 1:
        verb, path, service = sys.argv[1:4]
        print(create(path, service, sys.argv[4] == "locked") if verb == "create"
              else find(path, service, read=True)[0])
        return 0
    brew = next((p for p in ("/opt/homebrew/bin/python3", "/usr/local/bin/python3")
                 if os.path.exists(p)), None)
    if sys.platform != "darwin" or not brew:
        print("SKIP: needs macOS and a non-Apple python3")
        return 0
    failed = 0

    def check(name, got, want):
        nonlocal failed
        ok = got == want
        failed += not ok
        print("%s %s%s" % ("PASS" if ok else "FAIL", name, "" if ok else
                           " (got %r, want %r)" % (got, want)))

    denied = str(k.ERR_AUTH_FAILED)
    # macOS only keeps partition lists in keychains under ~/Library/Keychains.
    path = os.path.expanduser("~/Library/Keychains/cp-identity-test-%d.keychain-db" % os.getpid())
    subprocess.run(["security", "create-keychain", "-p", PASSWORD.decode(), path], check=True)
    try:
        subprocess.run(["security", "unlock-keychain", "-p", PASSWORD.decode(), path], check=True)
        check("setup: Homebrew creates both items",
              (child(brew, "create", path, "open", "open"),
               child(brew, "create", path, "lock", "locked")), ("0", "0"))
        check("BUG: another Python is stopped by the partition list",
              child(APPLE, "read", path, "open"), denied)
        check("a wrong password changes nothing",
              (k._set_apple_partition(find(path, "open")[1], b"wrong") != 0,
               k._partitions(find(path, "open")[1]) != k.APPLE_PARTITION), (True, True))
        for name in ("open", "lock"):
            check("repair %s" % name,
                  (k._set_apple_partition(find(path, name)[1], PASSWORD),
                   k._partitions(find(path, name)[1])), (0, k.APPLE_PARTITION))
        check("FIXED: Apple's Python passes the partition list",
              child(APPLE, "read", path, "open"), "0")
        check("the lock still refuses a read without a human",
              child(APPLE, "read", path, "lock"), denied)
    finally:
        subprocess.run(["security", "delete-keychain", path], check=False)
    # The real entry point, started by Homebrew, must end up running as Apple's.
    probe = ("import os,runpy,sys; f=sys.argv[1]; sys.argv=[f,'exists','x'];"
             "os.execv=lambda p,a:(print(p,*a[1:3]),sys.exit(0));"
             "runpy.run_path(f,run_name='__main__')")
    out = subprocess.run([brew, "-c", probe, os.path.join(HERE, "lib", "keychain.py")],
                         capture_output=True, text=True)
    check("keychain.py switches to Apple's Python", out.stdout.strip(), APPLE + " -X cp_apple")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
