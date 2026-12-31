// Node has this global too, and an open channel would keep the process alive after the tests.
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
