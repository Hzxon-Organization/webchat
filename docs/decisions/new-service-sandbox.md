### D: The production service runs in a strict systemd sandbox

Status: Proposed.

`deploy/setup.sh` writes `webchat.service` with no capabilities and no devices. The system is
read-only except the files folder, and kernel settings and other users' processes are hidden. The
service may open only Unix and IP sockets, and its system calls are systemd's `@system-service` set
without `@privileged`. `systemd-analyze security` rates it 1.4 (OK), down from 8.3 (EXPOSED). Why:
the server faces the internet through Funnel and holds every account's sealed keys, so a hole in it
or a dependency should reach as little of the machine as possible. It keeps the network, which
GitHub and push need, and writable executable memory, which V8's JIT needs. A blocked call fails
with EPERM rather than killing Node, so libuv and V8 fall back. Cost: a server change that starts a
process, opens another kind of socket or writes outside the files folder works in development but
fails in production, until the unit allows it.
