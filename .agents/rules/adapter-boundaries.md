---
description: Where Pico's ACP protocol code ends and its engine and domain code begin, so each is testable without the other.
---

# Adapter boundaries

Workbench's code-quality rule says what good code looks like in general. In Pico's adapter, its separation of concerns means:

- **Protocol code does not do engine work.** Code that speaks ACP translates and dispatches; what it dispatches to lives elsewhere and is testable without a connected client.
- **Core logic does not import the transport.** Domain types and invariants stay plain, so a test constructs them without a session, a socket, or a running model.
